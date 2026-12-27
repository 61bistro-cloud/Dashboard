import "server-only";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  FOODSTORY_CATALOG_FILES,
  FOODSTORY_REVENUE_FILES,
  foodstoryCatalogKey,
  type FoodstoryScope,
} from "@/lib/foodstory-batch";

const secretRef = z.string().regex(/^FOODSTORY_[A-Z0-9_]{3,120}$/);
const id = z
  .string()
  .min(1)
  .max(180)
  .regex(/^[A-Za-z0-9_.:@-]+$/);
const prefix = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (s) =>
      !/[\\\u0000-\u001f\u007f]/.test(s) &&
      s.split("/").every((p) => p && p !== "." && p !== "..")
  );
const s3 = z
  .object({
    kind: z.literal("S3"),
    bucket: z
      .string()
      .min(3)
      .max(63)
      .regex(/^[a-z0-9][a-z0-9.-]+[a-z0-9]$/),
    region: z.string().regex(/^[a-z]{2}-[a-z]+-\d$/),
    accessKeyIdRef: secretRef,
    secretAccessKeyRef: secretRef,
    sessionTokenRef: secretRef.optional(),
  })
  .strict();
const sftp = z
  .object({
    kind: z.literal("SFTP"),
    host: z
      .string()
      .min(1)
      .max(253)
      .regex(/^[A-Za-z0-9.-]+$/),
    port: z.number().int().min(1).max(65535).default(22),
    root: z
      .string()
      .min(1)
      .max(500)
      .refine(
        (s) =>
          s.startsWith("/") &&
          !/[\\\u0000-\u001f\u007f]/.test(s) &&
          (s === "/" ||
            s
              .split("/")
              .slice(1)
              .every((p) => p && p !== "." && p !== ".."))
      ),
    hostKeySha256: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}=?$/),
    usernameRef: secretRef,
    passwordRef: secretRef.optional(),
    privateKeyRef: secretRef.optional(),
    passphraseRef: secretRef.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.passwordRef) !== Boolean(v.privateKeyRef))
  .refine((v) => !v.passphraseRef || Boolean(v.privateKeyRef));
export const foodstoryProfileSchema = z
  .object({
    id: z.string().uuid(),
    businessId: z.number().int().positive(),
    sourceAccountId: id,
    branchRef: z.string().regex(/^FS[A-Za-z0-9]{1,80}$/),
    prefix,
    // Operator verification is per account/branch; one verified profile cannot enable another.
    activationApproved: z.boolean().default(false),
    transport: z.discriminatedUnion("kind", [s3, sftp]),
  })
  .strict();
export type FoodstoryProfile = z.output<typeof foodstoryProfileSchema>;
export const foodstorySyncEnabled = (env: Record<string, string | undefined>) =>
  env.FOODSTORY_SYNC_ENABLED === "1";
function invalid(): never {
  throw Error("foodstory.errConfiguration");
}
function refs(profile: FoodstoryProfile) {
  const t = profile.transport;
  return t.kind === "S3"
    ? [t.accessKeyIdRef, t.secretAccessKeyRef, t.sessionTokenRef].filter(
        (s): s is string => Boolean(s)
      )
    : [t.usernameRef, t.passwordRef, t.privateKeyRef, t.passphraseRef].filter(
        (s): s is string => Boolean(s)
      );
}
function location(profile: FoodstoryProfile) {
  const t = profile.transport;
  return JSON.stringify(
    t.kind === "S3"
      ? [t.kind, t.bucket, profile.prefix]
      : [t.kind, t.host.toLowerCase(), t.port, t.root, profile.prefix]
  );
}
/** Metadata registry only. Reading this does not read credential values or activate sync. */
export function readFoodstoryProfiles(
  env: Record<string, string | undefined> = process.env
) {
  const text = env.FOODSTORY_CONNECTIONS_JSON;
  if (!text) return [] as FoodstoryProfile[];
  if (text.length > 128 * 1024) return invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return invalid();
  }
  const result = z.array(foodstoryProfileSchema).max(100).safeParse(parsed);
  if (!result.success) return invalid();
  const profiles = result.data,
    ids = new Set<string>(),
    mappings = new Set<string>(),
    credentials = new Set<string>();
  const locations = new Map<string, string>();
  for (const p of profiles) {
    const binding = JSON.stringify([p.sourceAccountId, p.branchRef]);
    if (ids.has(p.id) || mappings.has(binding)) return invalid();
    ids.add(p.id);
    mappings.add(binding);
    const where = location(p),
      owner = locations.get(where);
    if (owner && owner !== p.sourceAccountId) return invalid();
    locations.set(where, p.sourceAccountId);
    const keys = refs(p);
    if (
      new Set(keys).size !== keys.length ||
      keys.some((key) => credentials.has(key))
    )
      return invalid();
    keys.forEach((key) => credentials.add(key));
  }
  return profiles;
}
/** The selected tenant is derived by the guarded caller, never taken from an uploaded file. */
export function foodstoryProfileForBusiness(
  profiles: FoodstoryProfile[],
  businessId: number,
  profileId: string
) {
  if (!Number.isSafeInteger(businessId) || businessId <= 0) return invalid();
  return (
    profiles.find((p) => p.businessId === businessId && p.id === profileId) ??
    null
  );
}
export function foodstoryProfileFingerprint(profile: FoodstoryProfile) {
  const parsed = foodstoryProfileSchema.safeParse(profile);
  if (!parsed.success) return invalid();
  const { activationApproved: _approval, ...binding } = parsed.data;
  return createHash("sha256").update(JSON.stringify(binding)).digest("hex");
}
/** Server transport setup only. Call after enabled/active-connection and fresh permission checks. Never serialize this result. */
export function resolveFoodstorySecrets(
  profile: FoodstoryProfile,
  env: Record<string, string | undefined>
) {
  const parsed = foodstoryProfileSchema.safeParse(profile);
  if (!parsed.success) return invalid();
  profile = parsed.data;
  const values = Object.fromEntries(
    refs(profile).map((key) => {
      const value = env[key];
      if (!value || value.length > 32768) return invalid();
      return [key, value];
    })
  );
  const t = profile.transport;
  return t.kind === "S3"
    ? {
        kind: "S3" as const,
        accessKeyId: values[t.accessKeyIdRef],
        secretAccessKey: values[t.secretAccessKeyRef],
        ...(t.sessionTokenRef
          ? { sessionToken: values[t.sessionTokenRef] }
          : {}),
      }
    : {
        kind: "SFTP" as const,
        username: values[t.usernameRef],
        ...(t.passwordRef ? { password: values[t.passwordRef] } : {}),
        ...(t.privateKeyRef ? { privateKey: values[t.privateKeyRef] } : {}),
        ...(t.passphraseRef ? { passphrase: values[t.passphraseRef] } : {}),
      };
}
export type FoodstoryObject = { key: string; size: number; version: string };
const validDate = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  s >= "1900-01-01" &&
  s <= "9999-12-31" &&
  Number.isFinite(new Date(`${s}T00:00:00Z`).getTime()) &&
  new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
/** Group complete official revenue bundles. An absent/missing day is never zero sales. */
export function discoverFoodstoryBundles(
  scope: FoodstoryScope,
  postingDate: string,
  version: 1 | 2,
  objects: FoodstoryObject[]
) {
  foodstoryCatalogKey(scope, "branch");
  if (
    !validDate(postingDate) ||
    ![1, 2].includes(version) ||
    objects.length > 5000
  )
    return invalid();
  const root = `${scope.prefix}/${scope.branchRef}/${postingDate.replaceAll("-", "")}/invoice.v${version}/`,
    seen = new Set<string>();
  const groups = new Map<string, Map<string, FoodstoryObject>>();
  for (const object of objects) {
    if (
      !object.key.startsWith(root) ||
      seen.has(object.key) ||
      !Number.isSafeInteger(object.size) ||
      object.size < 0 ||
      object.size > 10 * 1024 * 1024 ||
      !object.version ||
      object.version.length > 512
    )
      return invalid();
    seen.add(object.key);
    const suffix = object.key.slice(root.length),
      match =
        /^(\d{8})_(FS[A-Za-z0-9]+)_(invoice|invoice-item|invoice-item-option|payment-method)\.csv$/.exec(
          suffix
        );
    if (!match || match[2] !== scope.branchRef) return invalid();
    const reportDate = `${match[1].slice(0, 4)}-${match[1].slice(4, 6)}-${match[1].slice(6, 8)}`;
    if (!validDate(reportDate) || reportDate > postingDate) return invalid();
    const group = groups.get(reportDate) ?? new Map<string, FoodstoryObject>();
    group.set(match[3], object);
    groups.set(reportDate, group);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([reportDate, group]) => ({
      reportDate,
      postingDate,
      version,
      complete: FOODSTORY_REVENUE_FILES.every((name) => group.has(name)),
      missing: FOODSTORY_REVENUE_FILES.filter((name) => !group.has(name)),
      files: FOODSTORY_REVENUE_FILES.flatMap((name) =>
        group.has(name) ? [group.get(name)!] : []
      ),
    }));
}
export function foodstoryCatalogPaths(scope: FoodstoryScope) {
  return FOODSTORY_CATALOG_FILES.map((name) =>
    foodstoryCatalogKey(scope, name)
  );
}
