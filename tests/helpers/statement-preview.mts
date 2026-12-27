import * as crypto from "node:crypto";
import { z } from "zod";
import * as revenue from "../../lib/revenue.ts";
import * as financial from "../../lib/financial-health.ts";
import { loadModules } from "./modules.mts";

const core = loadModules("lib/statement-provenance.ts", {
  "node:crypto": crypto,
  zod: { z },
  "@/lib/revenue": revenue,
  "@/lib/financial-health": financial,
});
/** Preview-only fixtures isolate bank dispatch/calendar rules. Save security uses the real statement action harness. */
export async function statementPreviewDependencies() {
  return {
    "@/lib/statement-provenance": await core,
    "@/lib/revenue-action-server": {
      revenueAction: async (
        schema: any,
        input: any,
        _roles: any,
        operation: any
      ) => {
        const parsed = schema.safeParse(input);
        if (!parsed.success) throw Error("Invalid preview fixture");
        return {
          ok: true,
          value: await operation(null, parsed.data, "preview-owner"),
        };
      },
    },
    "@/lib/statement-import-service": {
      prepareStatementImport: async () => ({ batchId: crypto.randomUUID() }),
      commitStatementImport: async () => {
        throw Error("Use the real guarded action fixture for save tests");
      },
    },
  };
}
