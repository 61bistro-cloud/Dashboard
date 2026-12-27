import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as path from "node:path";
import * as stream from "node:stream";
import { createRequire } from "node:module";
import { test } from "node:test";
import { z } from "zod";
import { foodstoryBatchFixture } from "./helpers/foodstory-batch.mts";
import { localFoodstorySftp } from "./helpers/foodstory-sftp-server.mts";
import { loadModules } from "./helpers/modules.mts";
const require = createRequire(import.meta.url);
test(
  "the actual SFTP client reads a pinned local source through the real protocol and never writes a remote file",
  { timeout: 20000 },
  async () => {
    const h = await foodstoryBatchFixture(),
      input = h.bundle(),
      server = await localFoodstorySftp(input.files);
    try {
      const source = await loadModules("lib/foodstory-source.ts", {
        zod: { z },
        "node:crypto": crypto,
        "@/lib/foodstory-batch": h.core,
      });
      const transport = await loadModules(
        "lib/foodstory-transport.ts",
        {
          "node:crypto": crypto,
          "node:path": path,
          "node:stream": stream,
          "@aws-sdk/client-s3": require("@aws-sdk/client-s3"),
          "ssh2-sftp-client": { default: require("ssh2-sftp-client") },
          "@/lib/foodstory-batch": h.core,
          "@/lib/foodstory-source": source,
        },
        { AbortSignal, setTimeout, clearTimeout }
      );
      const profile = {
        id: "11111111-1111-4111-8111-111111111111",
        ...h.scope,
        activationApproved: true,
        transport: {
          kind: "SFTP",
          host: "127.0.0.1",
          port: server.port,
          root: "/drop",
          hostKeySha256: server.hostKeySha256,
          usernameRef: "FOODSTORY_LOCAL_USER",
          passwordRef: "FOODSTORY_LOCAL_PASSWORD",
        },
      };
      const parsed = await transport.withFoodstoryReadSource(
        profile,
        {
          FOODSTORY_LOCAL_USER: "fixture-user",
          FOODSTORY_LOCAL_PASSWORD: "fixture-password",
        },
        async (client: any) => {
          const objects = await client.listRevenue("2027-01-02", 1),
            files = [];
          assert.equal(objects.length, 4);
          for (const object of objects)
            files.push(await client.readObject(object));
          files.push(await client.readCatalog("branch"));
          return h.core.parseFoodstoryBatch({ ...input, files });
        },
        "PROBE"
      );
      assert.equal(parsed.bills.length, 1);
      assert.equal(parsed.totalRevenueSatang, "10025");
      assert.equal(server.state.writes, 0);
      assert.ok(server.state.authentications >= 1);
      assert.ok(
        server.state.paths.every(
          (p) => p === "/drop" || p.startsWith("/drop/restaurant-A/")
        )
      );
    } finally {
      await server.close();
    }
  }
);
