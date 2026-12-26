import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CloudCog,
  CheckCircle2,
  Circle,
  FileSpreadsheet,
  FolderTree,
  ExternalLink,
  ArrowRight,
  Sparkles,
  ChevronDown,
  CircleHelp,
} from "lucide-react";
import { createUi, displayMonth, dateLocale } from "../lib/i18n/core.ts";
import { loadModules } from "./helpers/modules.mts";

async function render(
  options: {
    operator?: boolean;
    connected?: boolean;
    ready?: boolean;
    enabled?: boolean;
    available?: boolean;
    locale?: "th" | "en";
    role?: string;
  } = {}
) {
  const {
    operator = false,
    connected = true,
    ready = true,
    enabled = false,
    available = true,
    locale = "th",
    role = "OWNER",
  } = options;
  const calls: any[] = [];
  const panels: any[] = [];
  const aiTests: any[] = [];
  const mod = await loadModules("app/(app)/admin/google/page.tsx", {
    "./_components/document-ai-test": {
      DocumentAiTest: (props: any) => {
        aiTests.push(props);
        return createElement("button", {}, "AI test");
      },
    },
    "./_components/google-panel": {
      GooglePanel: (props: any) => {
        panels.push(props);
        return createElement("div", { "data-google-controls": true });
      },
    },
    "./_components/line-config": {
      LineConfig: () => createElement("div", { "data-line-controls": true }),
    },
    "@/lib/openrouter-documents": {
      documentAiConfig: () => ({
        key: "PRIVATE_AI_KEY",
        model: "openrouter/free",
        enabled,
      }),
    },
    "@/lib/i18n/core": { displayMonth, dateLocale },
    "@/lib/i18n/server": {
      getUi: async () => ({ ui: createUi(locale), uiLocale: locale }),
    },
    "next/link": {
      default: ({ children, ...props }: any) =>
        createElement("a", props, children),
    },
    "next/navigation": {
      redirect: (path: string) => {
        throw Error("redirect:" + path);
      },
    },
    "lucide-react": {
      CloudCog,
      CheckCircle2,
      Circle,
      FileSpreadsheet,
      FolderTree,
      ExternalLink,
      ArrowRight,
      Sparkles,
      ChevronDown,
      CircleHelp,
    },
    "@/auth": {
      auth: async () =>
        role === "NONE"
          ? null
          : { user: { id: "owner", role, isSystemAdmin: operator } },
    },
    "@/lib/business": {
      getCurrentBusiness: async () => ({
        id: 7,
        name: "Private shop",
        slug: "private-shop",
      }),
    },
    "@/lib/prisma": {
      prisma: {
        business: {
          findUnique: async (q: any) => {
            calls.push(q);
            return {
              googleRefreshToken: connected ? "PRIVATE_GOOGLE_TOKEN" : null,
              googleEmail: connected ? "shop@example.com" : null,
              driveRootFolderId: ready ? "folder" : null,
              masterSheetId: ready ? "sheet" : null,
              lineChannelSecret: "PRIVATE_LINE_SECRET",
              googleSyncedAt: null,
            };
          },
        },
        fiscalMonth: {
          findMany: async () => [
            {
              id: 7,
              label: "ต.ค.",
              calendarYear: 2026,
              calendarMonth: 10,
              year: { yearBE: 2569 },
            },
            {
              id: 10,
              label: "ม.ค.",
              calendarYear: 2027,
              calendarMonth: 1,
              year: { yearBE: 2569 },
            },
          ],
        },
        driveFile: {
          findMany: async (q: any) => {
            calls.push(q);
            return [
              {
                id: 1,
                kind: "SLIP",
                name: "receipt.pdf",
                webViewLink: "https://drive.google.com/file/d/example",
                fiscalMonthId: 7,
                createdAt: new Date("2026-10-01"),
                uploadedByName: "Owner",
              },
            ];
          },
        },
      },
    },
    "@/lib/google": {
      folderUrl: (id: string) => "https://drive.google.com/drive/folders/" + id,
      sheetUrl: (id: string) => "https://docs.google.com/spreadsheets/d/" + id,
      googleConfigured: () => available,
    },
    "@/components/page-header": {
      PageHeader: ({ title, description }: any) =>
        createElement(
          "header",
          {},
          createElement("h1", {}, title),
          createElement("p", {}, description)
        ),
    },
  });
  const tree = await mod.default();
  return { html: renderToStaticMarkup(tree), calls, panels, aiTests };
}

test("customer setup shows contextual closed help and never renders operator configuration or credentials", async () => {
  const r = await render({ available: false });
  for (const text of [
    "OPENROUTER_API_KEY",
    "OPENROUTER_BUSINESS_IDS",
    "NEXT_PUBLIC_",
    "Google Cloud",
    "openrouter/free",
    "PRIVATE_AI_KEY",
    "PRIVATE_GOOGLE_TOKEN",
    "PRIVATE_LINE_SECRET",
  ])
    assert.ok(!r.html.includes(text), text);
  assert.ok(r.html.includes("วิธีเชื่อมต่อและเก็บเอกสาร"));
  assert.ok(r.html.includes("ข้อมูลที่ใช้วิเคราะห์"));
  assert.ok(!r.html.includes("<details open"));
  assert.equal(r.aiTests.length, 0);
  assert.equal(r.panels[0].available, false);
  assert.equal(r.panels[0].months[1].label, "ม.ค. 2570");
  assert.deepEqual(
    r.calls.map((c) => c.where.id ?? c.where.businessId),
    [7, 7]
  );
  assert.equal(r.calls[1].take, 20);
});

test("technical setup is available only to a system operator, with no secret values in the HTML", async () => {
  const r = await render({ operator: true });
  assert.ok(r.html.includes("OPENROUTER_API_KEY"));
  assert.ok(r.html.includes("ตั้งค่าสำหรับผู้ดูแลระบบ"));
  assert.ok(!r.html.includes("PRIVATE_AI_KEY"));
  assert.ok(!r.html.includes("PRIVATE_GOOGLE_TOKEN"));
  assert.ok(!r.html.includes("<details open"));
});

test("AI-enabled customers receive the data-transfer disclosure and sample test without model configuration", async () => {
  const r = await render({ enabled: true });
  assert.equal(r.aiTests.length, 1);
  assert.equal(r.aiTests[0].businessId, 7);
  assert.equal(r.aiTests[0].enabled, true);
  assert.ok(r.html.includes("OpenRouter"));
  assert.ok(r.html.includes("ไม่ส่งรูปต้นฉบับ"));
  assert.ok(!r.html.includes("OPENROUTER_API_KEY"));
});

test("English guidance and month labels stay localized for an unconnected customer", async () => {
  const r = await render({ connected: false, ready: false, locale: "en" });
  assert.ok(r.html.includes("How to connect and store documents"));
  assert.ok(r.html.includes("Document assistant"));
  assert.equal(r.panels[0].connected, false);
  assert.equal(r.panels[0].structureReady, false);
  assert.match(r.panels[0].months[0].label, /2026/);
  assert.equal(r.panels[0].months[1].label, "Jan 2027");
  assert.ok(!r.html.includes("ตั้งค่าสำหรับผู้ดูแลระบบ"));
});

test("unauthenticated users and non-owners are redirected before business data is loaded", async () => {
  for (const role of ["NONE", "STAFF", "ACCOUNTANT"])
    await assert.rejects(render({ role }), /redirect:/);
});
