import "server-only";
import net from "node:net";
import tls from "node:tls";
import { MAX_LINE_DOCUMENT_BYTES } from "@/lib/inbox-domain";
export function inboxScannerReady(env: NodeJS.ProcessEnv = process.env) {
  const host = env.LINE_INBOX_CLAMAV_HOST;
  return (
    !!host &&
    (env.LINE_INBOX_CLAMAV_TLS === "1" ||
      ["localhost", "127.0.0.1", "::1"].includes(host))
  );
}
/** ClamAV INSTREAM. Remote services require TLS and normal certificate verification. */
export async function scanInboxFile(
  data: Buffer,
  env: NodeJS.ProcessEnv = process.env
): Promise<{
  state: "CLEAN" | "INFECTED" | "UNAVAILABLE";
  version: string | null;
}> {
  if (!inboxScannerReady(env) || data.length > MAX_LINE_DOCUMENT_BYTES)
    return { state: "UNAVAILABLE", version: null };
  const host = env.LINE_INBOX_CLAMAV_HOST!,
    port = Number(env.LINE_INBOX_CLAMAV_PORT || 3310);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    return { state: "UNAVAILABLE", version: null };
  return new Promise((resolve) => {
    let result = Buffer.alloc(0),
      done = false;
    const finish = (state: "CLEAN" | "INFECTED" | "UNAVAILABLE") => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({
        state,
        version: state === "UNAVAILABLE" ? null : "clamav-instream",
      });
    };
    const write = () => {
      socket.write(Buffer.from("zINSTREAM\0"));
      for (let p = 0; p < data.length; p += 65536) {
        const chunk = data.subarray(p, p + 65536),
          length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length);
        socket.write(length);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    };
    const socket =
      env.LINE_INBOX_CLAMAV_TLS === "1"
        ? tls.connect(
            { host, port, servername: host, rejectUnauthorized: true },
            write
          )
        : net.connect({ host, port }, write);
    socket.setTimeout(15000, () => finish("UNAVAILABLE"));
    socket.on("error", () => finish("UNAVAILABLE"));
    socket.on("end", () => finish("UNAVAILABLE"));
    socket.on("data", (chunk) => {
      result = Buffer.concat([
        result,
        Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk),
      ]);
      if (result.length > 4096) return finish("UNAVAILABLE");
      if (result.includes(0)) {
        const text = result.toString("utf8").replace(/\0.*$/, "");
        finish(
          text === "stream: OK"
            ? "CLEAN"
            : /^stream: .+ FOUND$/.test(text)
              ? "INFECTED"
              : "UNAVAILABLE"
        );
      }
    });
  });
}
