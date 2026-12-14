import { randomUUID } from "node:crypto";
import * as crypto from "node:crypto";
import * as zlib from "node:zlib";
import { z } from "zod";
import * as domain from "../../lib/inbox-domain.ts";
import { verifyLineSignature } from "../../lib/line.ts";
import { loadModules } from "./modules.mts";
export const lineUser = "U" + "1".repeat(32),
  botUser = "U" + "2".repeat(32),
  groupId = "C" + "3".repeat(32);
export const channelSecret = "a".repeat(32),
  channelToken = "isolated-test-token";
export const png = Buffer.from(
  "89504e470d0a1a0a0000000049454e44ae426082",
  "hex"
);
export async function inboxHarness() {
  const state: Record<string, any[]> = {
    business: [
      {
        id: 1,
        active: true,
        lineChannelSecret: channelSecret,
        lineChannelToken: channelToken,
      },
      {
        id: 2,
        active: true,
        lineChannelSecret: "b".repeat(32),
        lineChannelToken: "other-token",
      },
    ],
    user: [
      { id: "owner", email: "owner@example.com", role: "OWNER" },
      { id: "staff", email: "staff@example.com", role: "STAFF" },
      { id: "foreign", email: "other@example.com", role: "OWNER" },
    ],
    userBusiness: [
      { userId: "owner", businessId: 1 },
      { userId: "staff", businessId: 1 },
      { userId: "foreign", businessId: 2 },
    ],
    lineInboxConnection: [],
    lineInboxGrant: [],
    lineInboxChallenge: [],
    documentInbox: [],
    lineInboxAudit: [],
    bankTransaction: [{ id: 10, businessId: 1, deposit: 1234.56 }],
    posBill: [{ id: "original", businessId: 1, netAmount: 4567.89 }],
    fixedCost: [{ id: 1, businessId: 1, amount: 900 }],
  };
  const config: any = {
    enabled: true,
    scanner: true,
    scanResult: "CLEAN",
    reply: "sent",
    quota: true,
    failDownload: false,
    crashAfterStorage: false,
    failCommit: false,
  };
  let actorId = "owner",
    selected = 1,
    loggedIn = true;
  const jobs: Array<() => Promise<void>> = [],
    network: any[] = [],
    writes: any[] = [],
    invalidated: string[] = [];
  const files = new Map<
    string,
    { businessId: number; id: string; bytes: Buffer }
  >();
  function relation(row: any, field: string) {
    if (field === "connection")
      return state.lineInboxConnection.find(
        (c) => c.businessId === row.businessId
      );
    if (field === "business")
      return state.business.find((c) => c.id === row.businessId);
    if (field === "user" || field === "webUser")
      return state.user.find((c) => c.id === (row.webUserId || row.userId));
    return row[field];
  }
  function match(row: any, where: any = {}): boolean {
    if (!row) return false;
    return Object.entries(where).every(([key, value]: any) => {
      if (value === undefined) return true;
      if (key === "OR") return value.some((w: any) => match(row, w));
      if (key === "AND")
        return (Array.isArray(value) ? value : [value]).every((w: any) =>
          match(row, w)
        );
      if (key === "users")
        return state.userBusiness.some(
          (l) => l.businessId === row.id && match(l, value.some)
        );
      if (key.includes("_") && !(key in row)) return match(row, value);
      if (["connection", "business", "user", "webUser"].includes(key))
        return match(relation(row, key), value);
      if (value === null) return row[key] == null;
      if (value && typeof value === "object" && !(value instanceof Date))
        return Object.entries(value).every(([op, v]: any) => {
          if (op === "in") return v.includes(row[key]);
          if (op === "notIn") return !v.includes(row[key]);
          if (op === "not") return row[key] !== v;
          if (op === "lt") return row[key] < v;
          if (op === "lte") return row[key] <= v;
          if (op === "gt") return row[key] > v;
          if (op === "gte") return row[key] >= v;
          if (op === "contains") return String(row[key] || "").includes(v);
          throw Error("Unexpected filter " + op);
        });
      return row[key] === value;
    });
  }
  function project(row: any, q: any) {
    if (!row) return null;
    const data: any = { ...row };
    for (const [key, value] of Object.entries(q.include || {}))
      if (value) data[key] = project(relation(row, key), value);
    if (!q.select) return data;
    return Object.fromEntries(
      Object.entries(q.select)
        .filter(([, value]) => value)
        .map(([key, value]) => [
          key,
          value === true ? data[key] : project(relation(row, key), value),
        ])
    );
  }
  const db: any = {};
  for (const name of Object.keys(state)) {
    const mutation = () => {
      if (["bankTransaction", "posBill", "fixedCost"].includes(name))
        throw Error("Unexpected accounting mutation");
      writes.push({ name });
    };
    db[name] = {
      findMany: async (q: any = {}) => {
        let rows = state[name].filter((row) => match(row, q.where));
        if (q.orderBy)
          rows = [...rows].sort((a, b) => {
            for (const order of Array.isArray(q.orderBy)
              ? q.orderBy
              : [q.orderBy])
              for (const [key, dir] of Object.entries(order)) {
                if (a[key] < b[key]) return dir === "desc" ? 1 : -1;
                if (a[key] > b[key]) return dir === "desc" ? -1 : 1;
              }
            return 0;
          });
        return rows
          .slice(
            q.skip || 0,
            q.take == null ? undefined : (q.skip || 0) + q.take
          )
          .map((row) => project(row, q));
      },
      findFirst: async (q: any = {}) => (await db[name].findMany(q))[0] || null,
      findUnique: async (q: any) => (await db[name].findMany(q))[0] || null,
      count: async (q: any = {}) => (await db[name].findMany(q)).length,
      create: async ({ data }: any) => {
        mutation();
        if (
          name === "documentInbox" &&
          state[name].some(
            (r) =>
              r.businessId === data.businessId && r.eventKey === data.eventKey
          )
        )
          throw Object.assign(Error("duplicate"), { code: "P2002" });
        const row = {
          id: randomUUID(),
          revision: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
          label: null,
          approved: false,
          notifications: false,
          revokedAt: null,
          webUserId: null,
          tokenCipher: null,
          secretCipher: null,
          secretDigest: null,
          botUserId: null,
          botName: null,
          botBasicId: null,
          tokenCheckedAt: null,
          verifiedWebhookAt: null,
          lastReceivedAt: null,
          lastStoredAt: null,
          lastErrorCode: null,
          enabled: false,
          webEnabled: true,
          lastSeenAt: new Date(),
          kind: "UNKNOWN",
          status: "QUEUED",
          scanState: "PENDING",
          scanVersion: null,
          scannedAt: null,
          errorCode: null,
          attempts: 0,
          downloadAttempts: 0,
          scanAttempts: 0,
          notificationAttempts: 0,
          ackAttempts: 0,
          resultAttempts: 0,
          ackFirstAttemptAt: null,
          resultFirstAttemptAt: null,
          notificationError: null,
          nextAttemptAt: new Date(),
          leaseToken: null,
          leaseUntil: null,
          sourceGrantId: null,
          userGrantId: null,
          createdById: null,
          replyTokenCipher: null,
          replyExpiresAt: null,
          ackState: "NONE",
          resultState: "NONE",
          resultRetryKey: randomUUID(),
          contentHash: null,
          canonicalHash: null,
          mimeType: null,
          contentBytes: null,
          quarantineFileId: null,
          reservedFileId: null,
          duplicateOfId: null,
          completedAt: null,
          consumedAt: null,
          ...data,
        };
        state[name].push(row);
        return { ...row };
      },
      update: async ({ where, data }: any) => {
        mutation();
        const row = state[name].find((r) => match(r, where));
        if (!row) throw Error("missing " + name);
        for (const [key, value] of Object.entries(data))
          row[key] =
            value && typeof value === "object" && "increment" in value
              ? (row[key] || 0) + (value as any).increment
              : value;
        row.updatedAt = new Date();
        return { ...row };
      },
      updateMany: async ({ where, data }: any) => {
        const rows = state[name].filter((r) => match(r, where));
        for (const r of rows)
          await db[name].update({
            where: {
              ...(r.businessId ? { businessId: r.businessId } : {}),
              ...(name === "lineInboxChallenge"
                ? { digest: r.digest }
                : name === "lineInboxConnection"
                  ? {}
                  : { id: r.id }),
            },
            data,
          });
        return { count: rows.length };
      },
      upsert: async ({ where, create, update }: any) =>
        state[name].some((r) => match(r, where))
          ? db[name].update({ where, data: update })
          : db[name].create({ data: create }),
    };
  }
  db.$queryRaw = async (_strings: any, id: number) => {
    if (!state.business.some((b) => b.id === id)) throw Error("Unknown lock");
    return [{ id }];
  };
  let tail = Promise.resolve();
  db.$transaction = (operation: any, options: any) => {
    const task = tail.then(async () => {
      if (options?.isolationLevel !== "Serializable")
        throw Error("Expected serializable");
      const snapshot = structuredClone(state);
      try {
        const value = await operation(db);
        if (config.failCommit) throw Error("commit failed");
        return value;
      } catch (error) {
        for (const key of Object.keys(state)) state[key] = snapshot[key];
        throw error;
      }
    });
    tail = task.then(
      () => {},
      () => {}
    );
    return task;
  };
  const storage = {
    storeInboxOriginal: async (
      businessId: number,
      id: string,
      file: any,
      leaseToken: string
    ) => {
      const row = state.documentInbox.find(
        (r) =>
          r.businessId === businessId &&
          r.id === id &&
          r.leaseToken === leaseToken
      );
      if (!row) throw Error("inbox.errLease");
      row.reservedFileId ||= "private-" + randomUUID();
      if (!files.has(row.reservedFileId))
        files.set(row.reservedFileId, {
          businessId,
          id,
          bytes: Buffer.from(file.buffer),
        });
      network.push({ kind: "store", businessId, id });
      if (config.crashAfterStorage) throw Error("storage response lost");
      return row.reservedFileId;
    },
    readInboxOriginal: async (
      businessId: number,
      id: string,
      fileId: string
    ) => {
      const file = files.get(fileId);
      if (!file) throw Object.assign(Error("missing"), { code: 404 });
      if (file.businessId !== businessId || file.id !== id)
        throw Error("inbox.errPrivateStorage");
      return Buffer.from(file.bytes);
    },
  };
  const env = {
    LINE_DOCUMENT_INBOX_ENABLED: "1",
    LINE_INBOX_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    DATABASE_URL: "postgresql://localhost/inbox_test",
  };
  const globals = { process: { env }, AbortSignal, setTimeout, clearTimeout };
  const deps: any = {
    "node:crypto": crypto,
    "node:zlib": zlib,
    zod: { z },
    "@/lib/inbox-domain": { ...domain, inboxEnabled: () => config.enabled },
    "@/lib/prisma": { prisma: db },
    "@/lib/line": { verifyLineSignature },
    "@/auth": {
      auth: async () =>
        loggedIn
          ? { user: { id: actorId, role: "OWNER", isSystemAdmin: true } }
          : null,
    },
    "@/lib/business": { requireBusiness: async () => ({ id: selected }) },
    "@/lib/system-admin-policy": { isSystemAdmin: () => false },
    "next/server": { after: (fn: any) => jobs.push(fn) },
    "next/cache": { revalidatePath: (path: string) => invalidated.push(path) },
    "@/lib/google": storage,
    "@/lib/inbox-line-client": {
      getInboxBot: async () => ({
        userId: botUser,
        basicId: "@inbox-test",
        name: "Fixture bot",
      }),
      getInboxGroupName: async () => "Fixture group",
      getInboxLineFile: async (id: string) => {
        network.push({ kind: "download", id });
        config.beforeDownload?.();
        if (config.failDownload) throw Error("inbox.errLineUnavailable");
        return Buffer.from(png);
      },
      inboxReply: async (_token: string, _reply: string, text: string) => {
        network.push({ kind: "reply", text });
        return config.reply;
      },
      inboxPush: async (
        _token: string,
        recipient: string,
        text: string,
        retryKey: string
      ) => {
        network.push({ kind: "push", recipient, text, retryKey });
        if (!config.quota) throw Error("inbox.errLineQuota");
      },
    },
    "@/lib/inbox-scanner": {
      inboxScannerReady: () => config.scanner,
      scanInboxFile: async () => {
        network.push({ kind: "scan" });
        return {
          state: config.scanner ? config.scanResult : "UNAVAILABLE",
          version: config.scanner ? "fixture-scan" : null,
        };
      },
    },
  };
  const load = (file: string) => loadModules(file, deps, globals);
  const cryptoModule = await load("lib/inbox-crypto.ts");
  deps["@/lib/inbox-crypto"] = cryptoModule;
  const access = await load("lib/inbox-access.ts");
  deps["@/lib/inbox-access"] = access;
  const filesModule = await load("lib/inbox-files.ts");
  deps["@/lib/inbox-files"] = {
    ...filesModule,
    classifyInboxFile: async () => {
      network.push({ kind: "classify" });
      return { kind: "RECEIPT", code: null };
    },
  };
  const webhook = await load("lib/inbox-webhook.ts");
  deps["@/lib/inbox-webhook"] = webhook;
  const worker = await load("lib/inbox-worker.ts");
  deps["@/lib/inbox-worker"] = worker;
  const actions = await load("app/(app)/documents/actions.ts");
  const api = await load("app/api/line/inbox/[businessId]/route.ts");
  return {
    state,
    db,
    config,
    actions,
    api,
    webhook,
    worker,
    access,
    crypto: cryptoModule,
    filesModule,
    storage,
    files,
    network,
    jobs,
    writes,
    invalidated,
    env,
    deps,
    globals,
    actor: (id: string) => {
      actorId = id;
    },
    select: (id: number) => {
      selected = id;
    },
    logout: () => {
      loggedIn = false;
    },
    async connect() {
      const r = await actions.saveInboxConnection({
        businessId: 1,
        revision: state.lineInboxConnection[0]?.revision || 0,
        enabled: true,
        secret: channelSecret,
        token: channelToken,
      });
      if (!r.ok) throw Error(r.message);
      return state.lineInboxConnection[0];
    },
    message(extra: any = {}) {
      return {
        type: "message",
        webhookEventId: randomUUID(),
        replyToken: "fixture-reply",
        source: { type: "user", userId: lineUser },
        message: { type: "image", id: randomUUID() },
        ...extra,
      };
    },
    async send(events: any[], businessId = 1) {
      const body = JSON.stringify({ destination: botUser, events });
      const signature = crypto
        .createHmac("sha256", channelSecret)
        .update(body)
        .digest("base64");
      return api.POST(
        new Request(`https://example.test/api/line/inbox/${businessId}`, {
          method: "POST",
          headers: { "x-line-signature": signature },
          body,
        }),
        { params: Promise.resolve({ businessId: String(businessId) }) }
      );
    },
    async link() {
      const r = await actions.createInboxLink({ businessId: 1 });
      if (!r.ok) throw Error(r.message);
      const response = await this.send([
        this.message({
          message: {
            type: "text",
            id: randomUUID(),
            text: "link " + r.value.code,
          },
        }),
      ]);
      if (response.status !== 200) throw Error("link failed");
      return state.lineInboxGrant.find((g) => g.type === "USER");
    },
    async webUpload(
      bytes = png,
      uploadId = randomUUID(),
      fileName = "receipt.png"
    ) {
      const form = new FormData();
      form.set("businessId", String(selected));
      form.set("uploadId", uploadId);
      form.set("file", new File([new Uint8Array(bytes)], fileName));
      return actions.uploadInboxDocument(form);
    },
    load,
  };
}
