import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as icons from "lucide-react";
import { createUi } from "../lib/i18n/core.ts";
import { inboxHarness } from "./helpers/inbox-db.mts";
async function pages(locale = "th") {
  const h = await inboxHarness(),
    rows: any[] = [],
    settings: any[] = [];
  Object.assign(h.deps, {
    "@/lib/i18n/server": {
      getUi: async () => ({ ui: createUi(locale), uiLocale: locale }),
    },
    "lucide-react": icons,
    zod: await import("zod"),
    "next/link": {
      default: ({ children, ...props }: any) =>
        createElement("a", props, children),
    },
    "next/navigation": {
      redirect: (path: string) => {
        throw Error("redirect:" + path);
      },
    },
    "@/components/inbox/upload": {
      InboxUpload: () => createElement("div", {}, "Upload"),
    },
    "@/components/inbox/rows": {
      InboxRows: (props: any) => {
        rows.push(props);
        return createElement("div", {}, "Rows");
      },
    },
    "@/components/inbox/settings": {
      InboxSettings: (props: any) => {
        settings.push(props);
        return createElement("div", {}, "Settings");
      },
    },
  });
  const context = await h.load("app/(app)/documents/_context.ts");
  h.deps["./_context"] = context;
  h.deps["../_context"] = context;
  const page = await h.load("app/(app)/documents/page.tsx"),
    config = await h.load("app/(app)/documents/settings/page.tsx");
  return {
    h,
    rows,
    settings,
    render: async (sp: any = {}) =>
      renderToStaticMarkup(
        await page.default({ searchParams: Promise.resolve(sp) })
      ),
    renderSettings: async () => renderToStaticMarkup(await config.default()),
  };
}
test("the server page only gives staff their own document status and never raw-file download permission", async () => {
  const p = await pages();
  await p.h.webUpload();
  p.h.actor("staff");
  await p.h.webUpload();
  await p.render();
  const props = p.rows[0];
  assert.equal(props.rows.length, 1);
  assert.equal(props.canManage, false);
  assert.equal(props.rows[0].canDownload, false);
  assert.equal(
    props.rows[0].id,
    p.h.state.documentInbox.find((j) => j.createdById === "staff").id
  );
});
test("a foreign document deep link cannot disclose another user's or shop's filename", async () => {
  const p = await pages();
  await p.h.webUpload(undefined, undefined, "private-owner-file.png");
  const id = p.h.state.documentInbox[0].id;
  p.h.actor("staff");
  const html = await p.render({ document: id });
  assert.equal(p.rows[0].rows.length, 0);
  assert.ok(!html.includes("private-owner-file"));
  const mismatch = await p.render({ business: "2", document: id });
  assert.match(mismatch, /กรุณาเลือกธุรกิจ/);
  assert.equal(p.rows.length, 1);
});
test("source settings use live OWNER access and pass no token, secret, nonce digest or source IDs to client props", async () => {
  const p = await pages();
  await p.h.connect();
  await p.h.link();
  await p.renderSettings();
  const serialized = JSON.stringify(p.settings[0]);
  for (const privateField of [
    "secretCipher",
    "tokenCipher",
    "secretDigest",
    "sourceId",
    "replyToken",
  ])
    assert.ok(!serialized.includes(privateField), privateField);
  p.h.actor("staff");
  await assert.rejects(p.renderSettings, /redirect:\//);
});
test("English inbox headings and guidance are localized, with financial import kept explicitly separate", async () => {
  const p = await pages("en"),
    html = await p.render();
  assert.ok(html.includes("Document inbox"));
  assert.ok(html.includes("When does a document affect accounting?"));
  assert.ok(html.includes("does not change sales"));
  assert.ok(!html.includes("กล่องเอกสาร"));
});
test("disabled inbox pages render without trying to access uninstalled inbox tables", async () => {
  const p = await pages();
  p.h.config.enabled = false;
  p.h.db.documentInbox.findMany = async () => {
    throw Error("must not query");
  };
  p.h.db.lineInboxConnection.findUnique = async () => {
    throw Error("must not query");
  };
  assert.match(await p.render(), /ยังไม่เปิดใช้งาน/);
  assert.equal(p.rows.length, 0);
});
