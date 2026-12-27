import { createRequire } from "node:module";
import { generateKeyPairSync, createHash } from "node:crypto";
import { posix } from "node:path";
const require = createRequire(import.meta.url);
// Exercise the actual SFTP client's SSH2 protocol dependency, not an external service.
const ssh = createRequire(require.resolve("ssh2-sftp-client"))("ssh2");
export async function localFoodstorySftp(
  files: { key: string; bytes: Uint8Array }[]
) {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const key = ssh.utils.parseKey(privateKey);
  if (key instanceof Error || Array.isArray(key))
    throw Error("Synthetic host key initialization failed");
  const hostKeySha256 =
    "SHA256:" +
    createHash("sha256")
      .update(key.getPublicSSH())
      .digest("base64")
      .replace(/=+$/, "");
  const contents = new Map(
      files.map((f) => ["/drop/" + f.key, Buffer.from(f.bytes)])
    ),
    directories = new Set<string>(["/", "/drop"]);
  for (const name of contents.keys()) {
    let parent = posix.dirname(name);
    while (parent !== "/") {
      directories.add(parent);
      parent = posix.dirname(parent);
    }
  }
  const state = { authentications: 0, writes: 0, paths: [] as string[] },
    clients = new Set<any>();
  const attributes = (name: string) => ({
    mode: directories.has(name) ? 0o40755 : 0o100644,
    uid: 1000,
    gid: 1000,
    size: contents.get(name)?.byteLength ?? 0,
    atime: 1700000000,
    mtime: 1700000000,
  });
  let next = 1;
  const server = new ssh.Server({ hostKeys: [privateKey] }, (client: any) => {
    clients.add(client);
    client.on("error", () => {});
    client.on("close", () => clients.delete(client));
    client.on("authentication", (context: any) => {
      state.authentications++;
      if (
        context.method === "password" &&
        context.username === "fixture-user" &&
        context.password === "fixture-password"
      )
        context.accept();
      else context.reject(["password"]);
    });
    client.on("ready", () =>
      client.on("session", (accept: any) => {
        const session = accept();
        session.on("sftp", (acceptSftp: any) => {
          const sftp = acceptSftp(),
            handles = new Map<string, { name: string; read: boolean }>();
          const canonical = (name: string) => posix.resolve("/", name);
          const handle = (name: string) => {
            const h = Buffer.alloc(4);
            h.writeUInt32BE(next++);
            handles.set(h.toString("hex"), { name, read: false });
            return h;
          };
          const names = (path: string) =>
            [...contents.keys()]
              .filter((name) => posix.dirname(name) === path)
              .map((name) => ({
                filename: posix.basename(name),
                longname: `-rw-r--r-- 1 fixture fixture ${contents.get(name)!.length} Jan 1 00:00 ${posix.basename(name)}`,
                attrs: attributes(name),
              }));
          sftp.on("REALPATH", (id: number, path: string) => {
            const name = canonical(path);
            state.paths.push(name);
            if (!contents.has(name) && !directories.has(name)) {
              sftp.status(id, 2);
              return;
            }
            sftp.name(id, [
              { filename: name, longname: name, attrs: attributes(name) },
            ]);
          });
          const stat = (id: number, path: string) => {
            const name = canonical(path);
            state.paths.push(name);
            if (contents.has(name) || directories.has(name))
              sftp.attrs(id, attributes(name));
            else sftp.status(id, 2);
          };
          sftp.on("STAT", stat);
          sftp.on("LSTAT", stat);
          sftp.on("FSTAT", (id: number, token: Buffer) => {
            const h = handles.get(token.toString("hex"));
            if (h) sftp.attrs(id, attributes(h.name));
            else sftp.status(id, 4);
          });
          sftp.on("OPENDIR", (id: number, path: string) => {
            const name = canonical(path);
            state.paths.push(name);
            if (directories.has(name)) sftp.handle(id, handle(name));
            else sftp.status(id, 2);
          });
          sftp.on("READDIR", (id: number, token: Buffer) => {
            const h = handles.get(token.toString("hex"));
            if (!h) sftp.status(id, 4);
            else if (h.read) sftp.status(id, 1);
            else {
              h.read = true;
              const children = names(h.name);
              if (children.length) sftp.name(id, children);
              else sftp.status(id, 1);
            }
          });
          sftp.on("OPEN", (id: number, path: string, flags: number) => {
            const name = canonical(path);
            state.paths.push(name);
            if (flags !== 1) {
              state.writes++;
              sftp.status(id, 3);
              return;
            }
            if (contents.has(name)) sftp.handle(id, handle(name));
            else sftp.status(id, 2);
          });
          sftp.on(
            "READ",
            (id: number, token: Buffer, offset: number, length: number) => {
              const h = handles.get(token.toString("hex")),
                bytes = h ? contents.get(h.name) : null;
              if (!bytes) sftp.status(id, 4);
              else if (offset >= bytes.length) sftp.status(id, 1);
              else sftp.data(id, bytes.subarray(offset, offset + length));
            }
          );
          sftp.on("CLOSE", (id: number, token: Buffer) => {
            handles.delete(token.toString("hex"));
            sftp.status(id, 0);
          });
          for (const action of [
            "WRITE",
            "REMOVE",
            "RENAME",
            "MKDIR",
            "RMDIR",
            "SETSTAT",
            "FSETSTAT",
          ])
            sftp.on(action, (id: number) => {
              state.writes++;
              sftp.status(id, 3);
            });
        });
      })
    );
  });
  let port = 0;
  for (const candidate of [3131, 3132, 3133, 3134, 3135]) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(candidate, "127.0.0.1", () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      port = candidate;
      break;
    } catch (e: any) {
      if (e.code !== "EADDRINUSE") throw e;
    }
  }
  if (!port) throw Error("No unreserved local protocol test port available");
  return {
    port,
    hostKeySha256,
    state,
    close: async () => {
      for (const client of clients) client.end();
      await new Promise<void>((resolve) => server.close(resolve));
    },
  };
}
