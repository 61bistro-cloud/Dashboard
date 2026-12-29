import { loadModules } from "./modules.mts";
import { foodstoryLedgerHarness } from "./foodstory-ledger-db.mts";
export async function foodstoryActionsHarness() {
  const h = await foodstoryLedgerHarness(),
    context = {
      role: "OWNER",
      actor: "alice",
      businessId: 1,
      loggedIn: true,
      rows: [] as any[],
    };
  const network: any[] = [],
    invalidated: string[] = [];
  let fetchHook: (() => void | Promise<void>) | null = null;
  const env = {
    ...h.env,
    FOODSTORY_CONNECTIONS_JSON: JSON.stringify(h.profiles),
    DELETE_PASSWORD: "fixture-delete-password",
  };
  const deps: any = {
    ...h.moduleDeps,
    "@/lib/foodstory-service": h.service,
    "@/lib/prisma": { prisma: h.db },
    "@/auth": {
      auth: async () =>
        context.loggedIn
          ? { user: { id: context.actor, role: context.role } }
          : null,
    },
    "@/lib/business": {
      requireBusiness: async () => ({ id: context.businessId }),
    },
    "next/cache": { revalidatePath: (path: string) => invalidated.push(path) },
    "@/lib/foodstory-fetch": {
      fetchFoodstoryJob: async (job: any, profile: any) => {
        network.push({ job, profile });
        if (fetchHook) await fetchHook();
        return {
          kind: "FOUND",
          payload: await h.f.parse(),
          otherReportDates: [],
        };
      },
    },
    "@/lib/foodstory-parser": {
      parseFoodstoryBuffer: async () => ({
        rows: context.rows,
        errors: [],
        totalDataRows: context.rows.length,
      }),
    },
  };
  class FixedDate extends Date {
    constructor(value?: any) {
      super(value ?? h.now);
    }
  }
  const globals = { Date: FixedDate, process: { env } };
  const actions = await loadModules(
      "app/(app)/pos-sales/foodstory/actions.ts",
      deps,
      globals
    ),
    pos = await loadModules("app/(app)/pos-sales/actions.ts", deps, globals);
  const form = (businessId = context.businessId) => {
    const fd = new FormData();
    fd.set("businessId", String(businessId));
    fd.set("file", new File(["synthetic"], "sales.xlsx"));
    return fd;
  };
  return {
    ...h,
    context,
    network,
    invalidated,
    actions,
    pos,
    form,
    actionEnv: env,
    onFetch: (hook: () => void | Promise<void>) => {
      fetchHook = hook;
    },
  };
}
