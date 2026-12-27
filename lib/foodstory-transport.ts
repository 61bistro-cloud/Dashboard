import "server-only";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { Writable } from "node:stream";
import {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import SftpClient from "ssh2-sftp-client";
import {
  FOODSTORY_CATALOG_FILES,
  FOODSTORY_REVENUE_FILES,
  foodstoryCatalogKey,
  foodstoryRevenueKey,
  type FoodstoryFile,
} from "@/lib/foodstory-batch";
import {
  foodstoryProfileSchema,
  foodstorySyncEnabled,
  resolveFoodstorySecrets,
  discoverFoodstoryBundles,
  type FoodstoryProfile,
  type FoodstoryObject,
} from "@/lib/foodstory-source";

const MAX_BYTES = 10 * 1024 * 1024,
  TIMEOUT_MS = 12_000;
export class FoodstoryTransportError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}
const failure = (kind: string): never => {
  throw new FoodstoryTransportError(`foodstory.errTransport${kind}`);
};
function networkError(error: unknown): never {
  if (error instanceof FoodstoryTransportError) throw error;
  const e = error as {
    name?: string;
    code?: string | number;
    $metadata?: { httpStatusCode?: number };
    message?: string;
  };
  if (
    e?.name === "AbortError" ||
    e?.name === "TimeoutError" ||
    e?.code === "ETIMEDOUT"
  )
    return failure("Timeout");
  if (
    e?.code === 2 ||
    e?.code === "ENOENT" ||
    e?.name === "NoSuchKey" ||
    e?.name === "NotFound"
  )
    return failure("Missing");
  if (e?.$metadata?.httpStatusCode === 412 || e?.name === "PreconditionFailed")
    return failure("Changed");
  if (
    e?.$metadata?.httpStatusCode === 403 ||
    e?.name === "AccessDenied" ||
    /authentication|auth failed/i.test(e?.message ?? "")
  )
    return failure("Auth");
  return failure("Unavailable");
}
function allowedKey(profile: FoodstoryProfile, key: string) {
  if (
    FOODSTORY_CATALOG_FILES.some(
      (name) => foodstoryCatalogKey(profile, name) === key
    )
  )
    return;
  const root = `${profile.prefix}/${profile.branchRef}/`,
    relative = key.startsWith(root) ? key.slice(root.length) : "";
  const parts = relative.split("/");
  if (
    parts.length !== 3 ||
    !/^\d{8}$/.test(parts[0]) ||
    !/^invoice\.v[12]$/.test(parts[1])
  )
    return failure("Scope");
  const postingDate = `${parts[0].slice(0, 4)}-${parts[0].slice(4, 6)}-${parts[0].slice(6, 8)}`;
  const match =
    /^(\d{8})_(FS[A-Za-z0-9]+)_(invoice|invoice-item|invoice-item-option|payment-method)\.csv$/.exec(
      parts[2]
    );
  if (!match || match[2] !== profile.branchRef) return failure("Scope");
  const reportDate = `${match[1].slice(0, 4)}-${match[1].slice(4, 6)}-${match[1].slice(6, 8)}`;
  try {
    if (
      foodstoryRevenueKey(
        {
          scope: profile,
          postingDate,
          reportDate,
          version: parts[1] === "invoice.v1" ? 1 : 2,
        },
        match[3] as (typeof FOODSTORY_REVENUE_FILES)[number]
      ) !== key
    )
      return failure("Scope");
  } catch {
    return failure("Scope");
  }
}
function checkedObject(profile: FoodstoryProfile, object: FoodstoryObject) {
  allowedKey(profile, object.key);
  if (
    !Number.isSafeInteger(object.size) ||
    object.size < 0 ||
    object.size > MAX_BYTES ||
    !object.version ||
    object.version.length > 512 ||
    /[\u0000-\u001f\u007f]/.test(object.version)
  )
    return failure("Size");
}
async function collect(body: unknown) {
  if (!body || !(Symbol.asyncIterator in Object(body)))
    return failure("Unavailable");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const part of body as AsyncIterable<Uint8Array>) {
    const buffer = Buffer.from(part);
    length += buffer.byteLength;
    if (length > MAX_BYTES) return failure("Size");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, length);
}
export type FoodstoryReadSource = {
  concurrency: 1 | 3;
  listRevenue(postingDate: string, version: 1 | 2): Promise<FoodstoryObject[]>;
  readObject(object: FoodstoryObject): Promise<FoodstoryFile>;
  readCatalog(
    name: (typeof FOODSTORY_CATALOG_FILES)[number]
  ): Promise<FoodstoryFile | null>;
};
type OpenSource = FoodstoryReadSource & { close(): Promise<void> };

async function openSource(
  profile: FoodstoryProfile,
  env: Record<string, string | undefined>
): Promise<OpenSource> {
  const credentials = resolveFoodstorySecrets(profile, env),
    transport = profile.transport;
  if (transport.kind === "S3" && credentials.kind === "S3") {
    const client = new S3Client({
      region: transport.region,
      endpoint: `https://s3.${transport.region}.amazonaws.com`,
      credentials: {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        ...(credentials.sessionToken
          ? { sessionToken: credentials.sessionToken }
          : {}),
      },
      maxAttempts: 2,
    });
    const get = async (key: string, expected?: FoodstoryObject) => {
      allowedKey(profile, key);
      if (expected) checkedObject(profile, expected);
      try {
        const response = await client.send(
          new GetObjectCommand({
            Bucket: transport.bucket,
            Key: key,
            ...(expected ? { IfMatch: expected.version } : {}),
          }),
          { abortSignal: AbortSignal.timeout(TIMEOUT_MS) }
        );
        if (
          response.ContentLength == null ||
          response.ContentLength < 0 ||
          response.ContentLength > MAX_BYTES
        )
          return failure("Size");
        if (
          expected &&
          (response.ETag !== expected.version ||
            response.ContentLength !== expected.size)
        )
          return failure("Changed");
        const bytes = await collect(response.Body);
        if (bytes.byteLength !== response.ContentLength)
          return failure("Changed");
        return { key, bytes };
      } catch (error) {
        return networkError(error);
      }
    };
    return {
      concurrency: 3,
      async listRevenue(postingDate, version) {
        discoverFoodstoryBundles(profile, postingDate, version, []);
        const prefix = `${profile.prefix}/${profile.branchRef}/${postingDate.replaceAll("-", "")}/invoice.v${version}/`,
          objects: FoodstoryObject[] = [];
        let continuation: string | undefined;
        const tokens = new Set<string>();
        try {
          do {
            const page = await client.send(
              new ListObjectsV2Command({
                Bucket: transport.bucket,
                Prefix: prefix,
                MaxKeys: 1000,
                ...(continuation ? { ContinuationToken: continuation } : {}),
              }),
              { abortSignal: AbortSignal.timeout(TIMEOUT_MS) }
            );
            for (const entry of page.Contents ?? []) {
              if (entry.Key === prefix) continue;
              if (
                !entry.Key ||
                !entry.Key.startsWith(prefix) ||
                !entry.ETag ||
                entry.Size == null
              )
                return failure("Scope");
              const object = {
                key: entry.Key,
                size: entry.Size,
                version: entry.ETag,
              };
              checkedObject(profile, object);
              objects.push(object);
              if (objects.length > 5000) return failure("Size");
            }
            continuation = page.IsTruncated
              ? page.NextContinuationToken
              : undefined;
            if (page.IsTruncated && (!continuation || tokens.has(continuation)))
              return failure("Unavailable");
            if (continuation) tokens.add(continuation);
          } while (continuation);
          discoverFoodstoryBundles(profile, postingDate, version, objects);
          return objects;
        } catch (error) {
          return networkError(error);
        }
      },
      readObject: (object) => get(object.key, object),
      async readCatalog(name) {
        try {
          return await get(foodstoryCatalogKey(profile, name));
        } catch (error) {
          if (
            error instanceof FoodstoryTransportError &&
            error.code === "foodstory.errTransportMissing"
          )
            return null;
          throw error;
        }
      },
      close: async () => {
        client.destroy();
      },
    };
  }
  if (transport.kind !== "SFTP" || credentials.kind !== "SFTP")
    return failure("Unavailable");
  const client = new SftpClient("foodstory-readonly");
  let keyMismatch = false,
    closing: Promise<void> | null = null;
  const close = () =>
    (closing ??= new Promise<void>((resolve) => {
      let complete = false;
      const done = () => {
        if (!complete) {
          complete = true;
          clearTimeout(timer);
          resolve();
        }
      };
      const timer = setTimeout(() => {
        client.client.destroy();
        done();
      }, 2000);
      try {
        void client.end().then(done, done);
      } catch {
        done();
      }
    }));
  async function timed<T>(operation: Promise<T>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            void close();
            reject(
              new FoodstoryTransportError("foodstory.errTransportTimeout")
            );
          }, TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  let canonicalRoot: string;
  try {
    await timed(
      client.connect({
        host: transport.host,
        port: transport.port,
        username: credentials.username,
        ...(credentials.password ? { password: credentials.password } : {}),
        ...(credentials.privateKey
          ? { privateKey: credentials.privateKey }
          : {}),
        ...(credentials.passphrase
          ? { passphrase: credentials.passphrase }
          : {}),
        readyTimeout: TIMEOUT_MS,
        keepaliveInterval: 2000,
        keepaliveCountMax: 2,
        hostVerifier: (key: Buffer | string) => {
          const actual = Buffer.isBuffer(key)
            ? `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`
            : "";
          const valid = actual === transport.hostKeySha256.replace(/=+$/, "");
          keyMismatch ||= !valid;
          return valid;
        },
      })
    );
    canonicalRoot = await timed(client.realPath(transport.root));
    if (
      !canonicalRoot.startsWith("/") ||
      posix.normalize(canonicalRoot) !== canonicalRoot
    )
      return failure("Scope");
  } catch (error) {
    await close();
    if (keyMismatch) return failure("HostKey");
    return networkError(error);
  }
  const remote = (key: string) => {
    allowedKey(profile, key);
    return posix.join(canonicalRoot, key);
  };
  const revision = (stat: { size: number; modifyTime: number }) =>
    `${stat.size}:${stat.modifyTime}`;
  const get = async (key: string, expected?: FoodstoryObject) => {
    const path = remote(key);
    if (expected) checkedObject(profile, expected);
    try {
      if ((await timed(client.realPath(path))) !== path)
        return failure("Scope");
      const before = await timed(client.lstat(path));
      if (!before.isFile || before.isSymbolicLink) return failure("Scope");
      if (
        !Number.isSafeInteger(before.size) ||
        before.size < 0 ||
        before.size > MAX_BYTES ||
        !Number.isFinite(before.modifyTime)
      )
        return failure("Size");
      if (expected && revision(before) !== expected.version)
        return failure("Changed");
      const chunks: Buffer[] = [];
      let length = 0;
      const sink = new Writable({
        write(chunk: Buffer, _encoding, callback) {
          length += chunk.byteLength;
          if (length > MAX_BYTES) {
            callback(new FoodstoryTransportError("foodstory.errTransportSize"));
            return;
          }
          chunks.push(Buffer.from(chunk));
          callback();
        },
      });
      await timed(client.get(path, sink));
      const after = await timed(client.lstat(path));
      if (
        !after.isFile ||
        after.isSymbolicLink ||
        revision(after) !== revision(before) ||
        length !== before.size
      )
        return failure("Changed");
      return { key, bytes: Buffer.concat(chunks, length) };
    } catch (error) {
      return networkError(error);
    }
  };
  return {
    concurrency: 1,
    async listRevenue(postingDate, version) {
      discoverFoodstoryBundles(profile, postingDate, version, []);
      const prefix = `${profile.prefix}/${profile.branchRef}/${postingDate.replaceAll("-", "")}/invoice.v${version}/`,
        directory = posix.join(canonicalRoot, prefix);
      try {
        if (
          (await timed(client.realPath(directory))) !==
          directory.replace(/\/$/, "")
        )
          return failure("Scope");
        const entries = await timed(client.list(directory));
        if (entries.length > 5000) return failure("Size");
        const objects: FoodstoryObject[] = [];
        for (const entry of entries) {
          if (entry.type === "d" || !entry.name.endsWith(".csv")) continue;
          if (
            entry.type !== "-" ||
            /[\/\\\u0000-\u001f]/.test(entry.name) ||
            !Number.isFinite(entry.modifyTime)
          )
            return failure("Scope");
          const object = {
            key: prefix + entry.name,
            size: entry.size,
            version: revision(entry),
          };
          checkedObject(profile, object);
          objects.push(object);
        }
        discoverFoodstoryBundles(profile, postingDate, version, objects);
        return objects;
      } catch (error) {
        try {
          return networkError(error);
        } catch (mapped) {
          if (
            mapped instanceof FoodstoryTransportError &&
            mapped.code === "foodstory.errTransportMissing"
          )
            return [];
          throw mapped;
        }
      }
    },
    readObject: (object) => get(object.key, object),
    async readCatalog(name) {
      try {
        return await get(foodstoryCatalogKey(profile, name));
      } catch (error) {
        if (
          error instanceof FoodstoryTransportError &&
          error.code === "foodstory.errTransportMissing"
        )
          return null;
        throw error;
      }
    },
    close,
  };
}
/** Caller must first authorize the selected business/connection. Probe mode is for an explicit owner read-only connection check. */
export async function withFoodstoryReadSource<T>(
  profile: FoodstoryProfile,
  env: Record<string, string | undefined>,
  operation: (source: FoodstoryReadSource) => Promise<T>,
  mode: "SYNC" | "PROBE" = "SYNC"
): Promise<T> {
  if (mode !== "SYNC" && mode !== "PROBE") return failure("Scope");
  if (mode !== "PROBE" && !foodstorySyncEnabled(env))
    return failure("Disabled");
  const parsed = foodstoryProfileSchema.safeParse(profile);
  if (!parsed.success) return failure("Scope");
  if (mode === "SYNC" && !parsed.data.activationApproved)
    return failure("Disabled");
  const source = await openSource(parsed.data, env);
  try {
    return await operation(source);
  } finally {
    await source.close();
  }
}
