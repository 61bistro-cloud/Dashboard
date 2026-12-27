import * as crypto from "node:crypto";
import * as path from "node:path";
import * as stream from "node:stream";
import { z } from "zod";
import { loadModules } from "./modules.mts";
import { foodstoryBatchFixture } from "./foodstory-batch.mts";
export async function foodstoryTransportFixture(kind: "S3" | "SFTP" = "S3") {
  const h = await foodstoryBatchFixture(),
    publicKey = Buffer.from("synthetic-server-public-key");
  const source = await loadModules("lib/foodstory-source.ts", {
    zod: { z },
    "node:crypto": crypto,
    "@/lib/foodstory-batch": h.core,
  });
  const state: any = {
    configs: [],
    calls: [],
    destroyed: 0,
    connects: [],
    ended: 0,
    forced: 0,
    reads: [],
    listCalls: [],
    stats: {},
    objects: [],
    bytes: Buffer.from("a,b\r\n1,2"),
    rawError: null,
    badHostKey: false,
    symlink: false,
    redirected: false,
    changed: false,
    oversized: false,
  };
  const profile: any = {
    id: "11111111-1111-4111-8111-111111111111",
    ...h.scope,
    activationApproved: true,
    transport:
      kind === "S3"
        ? {
            kind,
            bucket: "fixture-restaurant-a",
            region: "ap-southeast-1",
            accessKeyIdRef: "FOODSTORY_A_ACCESS_KEY",
            secretAccessKeyRef: "FOODSTORY_A_SECRET_KEY",
          }
        : {
            kind,
            host: "sftp.vendor.example",
            root: "/drop",
            usernameRef: "FOODSTORY_A_USER",
            passwordRef: "FOODSTORY_A_PASSWORD",
            hostKeySha256:
              "SHA256:" +
              crypto
                .createHash("sha256")
                .update(publicKey)
                .digest("base64")
                .replace(/=+$/, ""),
          },
  };
  const env = {
    FOODSTORY_SYNC_ENABLED: "1",
    FOODSTORY_A_ACCESS_KEY: "fixture-access-key",
    FOODSTORY_A_SECRET_KEY: "fixture-secret-key",
    FOODSTORY_A_USER: "fixture-user",
    FOODSTORY_A_PASSWORD: "fixture-password",
  };
  class ListObjectsV2Command {
    constructor(public input: any) {}
  }
  class GetObjectCommand {
    constructor(public input: any) {}
  }
  class S3Client {
    constructor(config: any) {
      state.configs.push(config);
    }
    async send(command: any, options: any) {
      state.calls.push({
        name: command.constructor.name,
        input: command.input,
        hasAbortSignal: Boolean(options.abortSignal),
      });
      if (state.rawError) throw state.rawError;
      if (command instanceof ListObjectsV2Command)
        return {
          Contents: state.objects.map((o: any) => ({
            Key: o.key,
            Size: o.size,
            ETag: o.version,
          })),
          IsTruncated: false,
        };
      const bytes = state.oversized
        ? Buffer.alloc(10 * 1024 * 1024 + 1)
        : state.bytes;
      return {
        ContentLength: state.changed
          ? state.bytes.length + 1
          : state.bytes.length,
        ETag: state.changed ? '"different"' : '"fixture-etag"',
        Body: stream.Readable.from([bytes]),
      };
    }
    destroy() {
      state.destroyed++;
    }
  }
  class SftpClient {
    client = {
      destroy: () => {
        state.forced++;
      },
    };
    constructor() {}
    async connect(options: any) {
      state.connects.push(options);
      if (
        !options.hostVerifier(
          state.badHostKey ? Buffer.from("other-server") : publicKey
        )
      )
        throw Error("SSH handshake refused");
      if (state.rawError) throw state.rawError;
      return {};
    }
    async end() {
      state.ended++;
      return true;
    }
    async realPath(remote: string) {
      return state.redirected && remote.endsWith(".csv")
        ? "/outside/private.csv"
        : path.posix.normalize(remote).replace(/\/$/, "") || "/";
    }
    async list(remote: string) {
      state.listCalls.push(remote);
      if (state.rawError) throw state.rawError;
      return state.objects.map((o: any) => ({
        type: state.symlink ? "l" : "-",
        name: path.posix.basename(o.key),
        size: o.size,
        modifyTime: 1000,
      }));
    }
    async lstat(remote: string) {
      state.stats[remote] = (state.stats[remote] ?? 0) + 1;
      return {
        size: state.bytes.length,
        modifyTime: state.changed && state.stats[remote] > 1 ? 1001 : 1000,
        isFile: true,
        isSymbolicLink: state.symlink,
      };
    }
    async get(remote: string, sink: stream.Writable) {
      state.reads.push(remote);
      if (state.rawError) throw state.rawError;
      const bytes = state.oversized
        ? Buffer.alloc(10 * 1024 * 1024 + 1)
        : state.bytes;
      await new Promise<void>((resolve, reject) => {
        sink.once("finish", resolve);
        sink.once("error", reject);
        sink.end(bytes);
      });
      return sink;
    }
  }
  const transport = await loadModules(
    "lib/foodstory-transport.ts",
    {
      "node:crypto": crypto,
      "node:path": path,
      "node:stream": stream,
      "@aws-sdk/client-s3": {
        S3Client,
        ListObjectsV2Command,
        GetObjectCommand,
      },
      "ssh2-sftp-client": { default: SftpClient },
      "@/lib/foodstory-batch": h.core,
      "@/lib/foodstory-source": source,
    },
    { AbortSignal, setTimeout, clearTimeout }
  );
  const objects = () =>
    h.core.FOODSTORY_REVENUE_FILES.map((name: any) => ({
      key: h.core.foodstoryRevenueKey(h.base, name),
      size: state.bytes.length,
      version: kind === "S3" ? '"fixture-etag"' : `${state.bytes.length}:1000`,
    }));
  state.objects = objects();
  const run = (fn: any, options: any = {}) =>
    transport.withFoodstoryReadSource(
      profile,
      { ...env, ...options.env },
      fn,
      options.mode ?? "SYNC"
    );
  return { ...h, source, state, profile, env, transport, objects, run };
}
