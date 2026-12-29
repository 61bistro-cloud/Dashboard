import assert from "node:assert/strict";
import { test } from "node:test";
import { revenueHarness } from "./helpers/revenue-db.mts";
import { loadModules } from "./helpers/modules.mts";
import { costEvidenceRows } from "../lib/cost-evidence.ts";

export async function evidenceHarness() {
  const h = await revenueHarness(),
    uploads: any[] = [];
  h.state.fixedCost.push(
    { id: 71, businessId: 1, categoryId: 11, fiscalMonthId: 10, amount: 3000 },
    { id: 72, businessId: 2, categoryId: 12, fiscalMonthId: 10, amount: 9000 }
  );
  h.state.supplierPurchase.push({
    id: 81,
    businessId: 1,
    supplierId: 21,
    fiscalMonthId: 10,
    amount: 1000,
  });
  h.state.driveFile.push(
    {
      id: 1,
      businessId: 1,
      fiscalMonthId: 10,
      kind: "BILL",
      refType: null,
      refId: null,
      driveFileId: "original-a",
      webViewLink: "https://example.com/original-a",
      name: "Fixture receipt A.pdf",
      note: "DOCUMENT_CONTENT_SHA256:fixture-a",
      createdAt: new Date("2027-01-02T08:00Z"),
    },
    {
      id: 2,
      businessId: 2,
      fiscalMonthId: 10,
      kind: "SLIP",
      refType: null,
      refId: null,
      driveFileId: "original-b",
      webViewLink: "https://example.com/original-b",
      name: "Private business B.pdf",
      createdAt: new Date("2027-01-02T08:00Z"),
    }
  );
  const originalCreate = h.db.driveFile.create;
  h.db.driveFile.create = ({ data }: any) =>
    originalCreate({
      data: {
        id: Math.max(0, ...h.state.driveFile.map((f: any) => f.id)) + 1,
        ...data,
      },
    });
  const control = { afterUpload: () => {} };
  const actions = await loadModules("app/(app)/attachments/actions.ts", {
    ...h.moduleDeps,
    "@/lib/google": {
      uploadEvidence: async (...args: any[]) => {
        uploads.push(args);
        control.afterUpload();
        return {
          driveFileId: "uploaded-a",
          webViewLink: "https://example.com/uploaded-a",
        };
      },
    },
  });
  const target = (extra: any = {}) => ({
    businessId: 1,
    refType: "FIXED_COST",
    refId: "71",
    fiscalMonthId: 10,
    sourceFileId: 1,
    ...extra,
  });
  const upload = (extra: any = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(target(extra)))
      if (key !== "sourceFileId") form.set(key, String(value));
    form.set("kind", "BILL");
    form.set(
      "file",
      new File(["synthetic proof"], "Fixture receipt.pdf", {
        type: "application/pdf",
      })
    );
    return actions.attachFile(form);
  };
  return { ...h, actions, uploads, control, target, upload };
}
const snapshot = (h: any) =>
  JSON.stringify({
    costs: h.state.fixedCost,
    purchases: h.state.supplierPurchase,
    pos: h.state.posBill,
    bank: h.state.bankTransaction,
  });
test("evidence targets the saved monthly cost row, never the reusable master ID", () => {
  const result = costEvidenceRows(
    [
      {
        id: 11,
        source: "category",
        name: "Rent",
        group: "occupancy",
        amount: 3000,
      },
      {
        id: 21,
        source: "supplier",
        name: "Materials",
        group: "raw",
        amount: 1000,
      },
      { source: "category", name: "Unsaved", group: "admin", amount: 100 },
    ],
    [{ id: 81, supplierId: 21 }],
    [{ id: 71, categoryId: 11 }],
    [
      {
        id: 1,
        name: "A",
        webViewLink: "https://example.com/a",
        refType: "FIXED_COST",
        refId: "71",
      },
      {
        id: 2,
        name: "Unrelated master",
        webViewLink: "https://example.com/b",
        refType: "FIXED_COST",
        refId: "11",
      },
    ]
  );
  assert.equal(result["category:11"].refId, "71");
  assert.equal(result["supplier:21"].refId, "81");
  assert.deepEqual(
    result["category:11"].files.map((f) => f.id),
    [1]
  );
  assert.equal(Object.keys(result).length, 2);
});
test("one original supports both cost and bank evidence idempotently without adding expense or moving the original", async () => {
  const h = await evidenceHarness();
  h.bank(3, 1000, { fiscalMonthId: 10 });
  const before = snapshot(h),
    original = structuredClone(h.state.driveFile[0]);
  const first = await h.actions.attachExistingEvidence(h.target());
  assert.equal(first.ok, true, first.message);
  const repeated = await h.actions.attachExistingEvidence(h.target());
  assert.equal(repeated.ok, true);
  assert.equal(first.value.id, repeated.value.id);
  const bank = await h.actions.attachExistingEvidence(
    h.target({ refType: "BANK_TX", refId: "3" })
  );
  assert.equal(bank.ok, true, bank.message);
  assert.equal(h.state.driveFile.length, 4);
  assert.deepEqual(h.state.driveFile[0], original);
  assert.equal(h.uploads.length, 0);
  assert.equal(snapshot(h), before);
  assert.equal((await h.actions.removeAttachment(first.value.id)).ok, true);
  assert.equal(h.state.driveFile.length, 3);
  assert.deepEqual(h.state.driveFile[0], original);
  assert.equal(snapshot(h), before);
});
test("foreign businesses, foreign original files and wrong monthly targets fail before Google upload or metadata changes", async () => {
  const h = await evidenceHarness(),
    before = structuredClone(h.state);
  for (const extra of [
    { businessId: 2 },
    { sourceFileId: 2 },
    { refId: "72" },
    { refId: "11" },
    { fiscalMonthId: 9 },
    { refType: "FIXED_COST", refId: "71x" },
  ])
    assert.equal(
      (await h.actions.attachExistingEvidence(h.target(extra))).ok,
      false
    );
  for (const extra of [
    { businessId: 2 },
    { refId: "72" },
    { fiscalMonthId: 9 },
    { fiscalMonthId: 999 },
    { refType: "UNSUPPORTED" },
  ])
    assert.equal((await h.upload(extra)).ok, false);
  assert.deepEqual(h.state, before);
  assert.equal(h.uploads.length, 0);
});
test("candidate search and metadata removal remain tenant-scoped and do not expose notes, Drive IDs or another shop", async () => {
  const h = await evidenceHarness();
  let result = await h.actions.listAttachmentCandidates({
    businessId: 1,
    fiscalMonthId: 10,
    query: "receipt",
  });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.value.files.length, 1);
  assert.deepEqual(Object.keys(result.value.files[0]).sort(), [
    "id",
    "kind",
    "name",
    "webViewLink",
  ]);
  assert.equal(
    (await h.actions.listAttachmentCandidates({ businessId: 2 })).ok,
    false
  );
  assert.equal((await h.actions.removeAttachment(2)).ok, true);
  assert.equal(
    h.state.driveFile.some((f: any) => f.id === 2),
    true
  );
  h.actor("bob");
  h.select(2);
  result = await h.actions.listAttachmentCandidates({ businessId: 2 });
  assert.equal(result.value.files.length, 1);
  assert.equal(result.value.files[0].id, 2);
});
test("staff, signed-out users, revoked roles and removed memberships cannot attach or list business evidence", async () => {
  const h = await evidenceHarness(),
    before = structuredClone(h.state);
  h.actor("staff", "STAFF");
  assert.equal((await h.upload()).ok, false);
  assert.equal((await h.actions.attachExistingEvidence(h.target())).ok, false);
  assert.equal(
    (await h.actions.listAttachmentCandidates({ businessId: 1 })).ok,
    false
  );
  h.actor("alice");
  h.state.user[0].role = "STAFF";
  assert.equal((await h.upload()).ok, false);
  h.state.user[0].role = "OWNER";
  h.state.links = h.state.links.filter((l: any) => l.userId !== "alice");
  assert.equal((await h.actions.attachExistingEvidence(h.target())).ok, false);
  h.state.links = before.links;
  h.logout();
  assert.equal((await h.upload()).ok, false);
  assert.equal(h.uploads.length, 0);
  assert.equal(h.state.driveFile.length, 2);
});
test("the upload links only after fresh authorization and target validation following provider I/O", async () => {
  for (const change of ["role", "membership", "target"]) {
    const h = await evidenceHarness(),
      before = snapshot(h);
    h.control.afterUpload = () => {
      if (change === "role") h.state.user[0].role = "STAFF";
      else if (change === "membership")
        h.state.links = h.state.links.filter((l: any) => l.userId !== "alice");
      else
        h.state.fixedCost = h.state.fixedCost.filter((r: any) => r.id !== 71);
    };
    const result = await h.upload();
    assert.equal(result.ok, false);
    assert.equal(h.uploads.length, 1);
    assert.equal(h.state.driveFile.length, 2);
    if (change !== "target") assert.equal(snapshot(h), before);
  }
});
test("successful image/PDF upload stores a scoped original reference and hash without writing amounts", async () => {
  const h = await evidenceHarness(),
    before = snapshot(h);
  const result = await h.upload();
  assert.equal(result.ok, true, result.message);
  assert.equal(h.uploads[0][0], 1);
  assert.equal(h.uploads[0][2], "2027-01");
  const row = h.state.driveFile.at(-1);
  assert.equal(row.refId, "71");
  assert.equal(row.refType, "FIXED_COST");
  assert.match(row.note, /^DOCUMENT_CONTENT_SHA256:[a-f0-9]{64}$/);
  assert.equal(snapshot(h), before);
});
