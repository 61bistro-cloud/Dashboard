# แผนอัปเกรด LINE และศูนย์ภาษี

วันที่ตรวจ: 14 ธันวาคม 2569

สถานะ: พัฒนาและทดสอบ 1A บน branch แล้ว — เจ้าของอนุมัติและเพิ่ม schema ใหม่ 5 ตารางแล้ว ยังไม่เปิดฟีเจอร์ใน production

ฐานโค้ดที่ตรวจ: `a84266a8237153057e8ae7514e10fe69146c351e`

## ขอบเขตและหลักฐาน

อ่านไฟล์แนบ Pasted text ทั้งสองฉบับแล้ว ครบหัวข้อ 1–16 และ 17–31: LINE-First Accounting Assistant และ Tax Compliance & Financial Monitoring ข้อกำหนดให้ตรวจระบบเดิมและพัฒนาทีละระยะ พร้อม migration/rollback plan และ automated tests

การตรวจ baseline เดิมอ่าน source ผ่าน GitHub ระหว่าง Cloud ไม่พร้อมใช้งาน ขณะนี้ Cloud กลับมาใช้งานได้แล้ว จึงตรวจ workspace, ทดสอบระบบเดิม, พัฒนา 1A และเก็บ readonly snapshot ของ production เพิ่มเติม โดยไม่แก้การเชื่อมต่อ LINE ของลูกค้าและไม่ส่งข้อความ LINE จริง

ตารางถัดไปบันทึกผลตรวจ baseline ที่ commit ด้านบน ไม่ใช่สถานะหลังแก้ไข รายละเอียด implementation และหลักฐานทดสอบ 1A อยู่ใน [คู่มือกล่องเอกสาร](line-document-inbox.md) ยังไม่มี live LINE/Drive/scanner End-to-End และไม่มีฟีเจอร์ใน roadmap ที่ถือว่าพร้อมใช้งานเพราะปรากฏในแผนนี้

## สิ่งที่พบในระบบจริง

| ส่วน              | สิ่งที่มีแล้ว                                                                                                    | ช่องว่างที่ต้องแก้                                                                                                                              | แหล่งอ้างอิง                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| รับ webhook       | ตรวจ HMAC จาก raw body, ค้นธุรกิจที่ตรง signature, ปฏิเสธ channel กำกวม, handshake ไม่โหลด Google SDK            | ยังตอบ HTTP ก่อนบันทึก event ลงคิวถาวร, ไม่มี event-level inbox ก่อน acknowledgement                                                            | [route](../app/api/line/webhook/route.ts), [tests](../tests/line-webhook.test.mts)                                |
| รับไฟล์ LINE      | ดาวน์โหลดรูปและไฟล์, เก็บ Drive ตามธุรกิจ, ตรวจ message/content hash ซ้ำ, คัดกรอง OCR                            | ไฟล์ทั้งหมดถูกเก็บเป็น SLIP, อ้างเดือนปัจจุบัน, ไม่ route Statement/POS ไป import engine และไม่ตรวจสิทธิ์ source group/user                     | [worker](../lib/line-webhook.ts)                                                                                  |
| Google Drive      | OAuth และที่เก็บเอกสารต่อธุรกิจ                                                                                  | ต้องเพิ่ม quarantine, ตรวจเนื้อหาไฟล์ และสิทธิ์ไฟล์จริงก่อนประมวลผลเอกสารทั่วไป                                                                 | [Google](../lib/google.ts), [OAuth tests](../tests/tenant-integrations.test.mts)                                  |
| OCR / AI          | คิว review ใน DriveFile.note, compare-and-swap claim, retry, ผลเสนอพร้อมหลักฐานข้อความ                           | คิวนี้เริ่มหลังบันทึกไฟล์ ไม่ใช่คิวรับ LINE event; ยังไม่มี taxonomy ครบ, draft payable/tax invoice หรือสถานะ import ทั่วไป                     | [processing](../lib/document-processing.ts), [review](../lib/document-review.ts)                                  |
| การกู้งาน OCR     | endpoint ที่ตรวจ CRON_SECRET และประมวลผลแบบจำกัดเวลา                                                             | vercel.json ยังไม่ได้ตั้ง cron; ต้องกำหนด worker/scheduler ที่รันจริงและทดสอบการกู้งาน                                                          | [endpoint](../app/api/evidence/process-queue/route.ts), [Vercel](../vercel.json)                                  |
| Statement         | parser PDF ของ KBANK, SCB, Krungsri, Krungthai และ Bangkok Bank; รหัส PDF; preview/dedup ตามบัญชี                | import action ผูกกับ session และเดือนที่เลือก; ยังไม่มี adapter Statement XLS/XLSX/CSV หรือ account-number mapping ที่พิสูจน์ได้                | [parser](../lib/kbank-parser.ts), [bank actions](<../app/(app)/bank/actions.ts>)                                  |
| ธุรกรรมธนาคาร     | มี dedup ตามเวลา/ยอด/รายละเอียด/ยอดคงเหลือ                                                                       | การอ่าน dedup และการเขียนรายการ/ยอดยกมาใน importStatementRows ยังแยกกัน ต้องหุ้ม transaction และป้องกัน concurrent import ก่อน reuse ใน worker  | [bank actions](<../app/(app)/bank/actions.ts>)                                                                    |
| POS               | FoodStory parser และ transaction import, composite business/bill key, source rule ป้องกัน import ทับเดือน manual | ต้องแยก service กลางจาก server action โดยคงสูตรและพฤติกรรม update เดิม, เพิ่ม document provenance และตรวจงวดปิดใน worker                        | [POS actions](<../app/(app)/pos-sales/actions.ts>), [parser](../lib/foodstory-parser.ts)                          |
| หลักฐานและรับชำระ | OCR matching/automation และ manual sale/receipt allocation มีอยู่                                                | ไม่ใช่ reconciliation ครบทุกชนิดเอกสาร ต้องเพิ่ม proposal/review ที่ไม่สร้างรายได้หรือค่าใช้จ่ายซ้ำ                                             | [matching](../lib/evidence-match.ts), [automation](../lib/evidence-auto.ts), [revenue](../docs/manual-revenue.md) |
| สิทธิ์เว็บ        | OWNER / ACCOUNTANT / STAFF, UserBusiness และ system-admin policy                                                 | ยังไม่มี LINE user linking, group allowlist หรือ Manager ต่อสาขา; ห้ามแปลงสมาชิกกลุ่มเป็นสิทธิ์เว็บอัตโนมัติ                                    | [schema](../prisma/schema.prisma), [RBAC](../lib/rbac.ts), [proxy](../proxy.ts)                                   |
| ตั้งค่า LINE      | เก็บ secret/token ต่อธุรกิจ, ป้องกันใช้ credentials ซ้ำข้ามธุรกิจ                                                | ยังไม่มี Test Connection, verified webhook timestamp, activity/error log, quota และ report recipient mapping; ตั้งค่าแล้วไม่เท่ากับเชื่อมสำเร็จ | [actions](<../app/(app)/admin/google/actions.ts>), [UI](<../app/(app)/admin/google/_components/line-config.tsx>)  |
| รายงาน            | คำนวณ P&L/รายได้/ต้นทุนจาก service เว็บเดิม                                                                      | ไม่มี LINE intent dispatcher, authorized report delivery, schedule/outbox/cooldown                                                              | [P&L](../lib/pl-calc.ts), [รายได้](../lib/revenue-data.ts)                                                        |
| ภาษี              | มี VAT จากยอดขายและ role ACCOUNTANT บางส่วน                                                                      | ยังไม่มี Taxpayer/Branch, rule registry, tax ledger, การยื่นแบบ หรือ monitoring ตามผู้ถือบัญชี                                                  | [schema](../prisma/schema.prisma), [closing](../lib/closing.ts)                                                   |

ข้อสรุปเกี่ยวกับ 401: source code แยก webhook จากหน้า login และตรวจ signature จริงอยู่แล้ว แต่ข้อมูลที่ตรวจไม่เพียงพอจะฟันธงว่า 401 ของลูกค้าเกิดจาก secret ผิด, token ยังไม่ครบ, channel mapping หรือการตั้งค่า deployment ต้องตรวจ request/status ของ channel นั้นโดยไม่พิมพ์ credentials ลง log ห้ามแก้ให้ webhook คืน 200 โดยข้าม signature เพื่อกลบอาการ

## สถาปัตยกรรมเป้าหมาย

```text
LINE / Web upload
  -> ตรวจสิทธิ์แหล่งที่มา + ขนาด request
  -> บันทึก durable event/job + idempotency key ใน transaction
  -> ตอบรับหลัง commit สำเร็จ
  -> Worker claim ด้วย lease
  -> ดาวน์โหลดอย่างจำกัดขนาด -> private quarantine -> scan
  -> ตรวจชนิดจริง -> content hash -> Document Inbox
  -> จัดประเภทจากเนื้อหา
  -> parser เดิม / OCR / draft extraction
  -> ตรวจบัญชี-ธุรกิจ-งวด-ยอด-ข้อมูลซ้ำ
  -> Review หรือ import service กลาง
  -> transaction + provenance + audit + notification outbox
  -> ส่งผล/รายงานเฉพาะผู้รับที่ได้รับอนุญาต
```

เว็บและ LINE เรียก accounting/import service เดียวกัน ห้าม worker เรียก server action โดยปลอม cookie, session หรือ user ID และห้ามสร้าง accounting engine ชุดใหม่สำหรับ LINE

### ขอบเขตข้อมูลและสิทธิ์

- เริ่มด้วยการตรวจ tenant, sender และ group ตั้งแต่รับเอกสารทุก phase ไม่เลื่อนไปทำความปลอดภัยใน phase สุดท้าย
- แยก LINE channel ออกจาก business mapping เพื่อรองรับหลายกิจการใน channel เดียวในอนาคต เฉพาะภายใต้สิทธิ์ที่พิสูจน์แล้ว ห้ามเลือก tenant จากชื่อไฟล์ ชื่อร้าน หรือ prompt ในเอกสาร
- บัญชีต้องผูกกับธุรกิจและ identity ของบัญชีที่ตรวจสอบได้ พร้อมตรวจ tenant composite foreign keys ชื่อธนาคารหรือเลขท้ายอย่างเดียวไม่เพียงพอเมื่อมีหลายบัญชีตรงกัน
- ตัวอย่าง mapping ที่เจ้าของเสนอเป็น configuration ที่ยังไม่ได้ยืนยัน ไม่ให้ migration หรือ seed สร้าง mapping เหล่านั้นโดยอัตโนมัติ ไม่มีเลขบัญชีจริงในเอกสารนี้
- LINE account linking ใช้ nonce อายุสั้น ใช้ได้ครั้งเดียว ผ่านผู้ใช้เว็บที่ล็อกอินและมี membership จริง การเปลี่ยนสิทธิ์ต้องมีผลกับงานที่ยังไม่ส่ง
- Profit, bank balance และ payroll ส่งได้เฉพาะผู้รับและช่วงข้อมูลที่ได้รับอนุญาต สมาชิกกลุ่มไม่ได้รับสิทธิ์เพราะอยู่ในกลุ่ม
- ครอบคลุม bank ownership, actor, document, sale, receipt, fiscal month และ result links ทุก query/transaction
- เอกสารและข้อความทั้งหมดเป็น untrusted input AI ช่วยแยก intent/เสนอประเภท ไม่เป็นผู้ตัดสินสิทธิ์ สูตรภาษี หรือคำสั่งเขียนบัญชี
- Credentials ใช้ envelope encryption พร้อม key/version และ rotation แยกจากฐานข้อมูล กำหนด secret ผ่าน Vercel ไม่ใช้ NEXT_PUBLIC และไม่ส่งกลับ client
- ส่ง log เฉพาะ error code, correlation ID และสถานะที่จำเป็น ห้าม raw document, bank number, token, PDF password หรือ API response ที่มีข้อมูลลับ

### คิวและการทำซ้ำ

- Unique key ระดับ channel + webhookEventId และ fallback ที่กำหนดชัดสำหรับ message ID; fingerprint ไฟล์ต้อง scope tenant
- ก่อนตอบ 200 ต้อง commit งานสำเร็จ ถ้าบันทึกไม่ได้ให้ LINE retry ตาม response ที่กำหนด ไม่ส่งคำยืนยันว่าเก็บแล้วทั้งที่ยังไม่ durable
- ข้อความยืนยันหลังรับงานและผลประมวลผลใช้ outbox ที่ผูกงาน ป้องกัน notification ซ้ำ; reply/push ตรวจ HTTP status และ quota จริง
- Worker ใช้ atomic claim, lease expiry, bounded retry, exponential backoff และ dead-letter; retry สร้าง import result ชุดใหม่ไม่ได้
- ตรวจขนาดก่อนและระหว่าง stream download, file signature, container contents, expanded ZIP size/entry limit และเอกสารเสียหาย; scan ที่ยังไม่สำเร็จต้องไม่เปิด auto-import
- ไฟล์จาก LINE อาจดาวน์โหลดได้จำกัดเวลา ต้องให้งาน download มี priority และมีสถานะ expired ที่แจ้งตามจริง
- เลือก scheduler/worker ตาม plan และข้อจำกัด Vercel จริง ไม่ตั้ง cron ที่อ้างว่ารันได้โดยยังไม่ตรวจสิทธิ์ plan
- PDF ที่ล็อกไว้เข้าสถานะรอปลดล็อกในหน้าที่ตรวจ authentication/tenant ห้ามขอหรือเก็บรหัสในกลุ่ม LINE/logs/deep-link

## Roadmap พร้อมเกณฑ์ผ่าน

| ระยะ                      | ผลลัพธ์ที่จะส่งมอบ                                                                                                                                                     | เงื่อนไขก่อนเปิด                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 0 — Audit                 | Gap analysis นี้, inventory ของ parser และจุดเขียนข้อมูล, ขอบเขต migration/flags/test                                                                                  | ไม่เปลี่ยนข้อมูลจริงและไม่อ้างผล runtime ที่ยังไม่ได้ตรวจ                                                           |
| 1A — Inbox ที่เชื่อถือได้ | channel/group/user linking, encrypted credential storage, durable event/download queue, quarantine, inbox/retry, connection diagnostics                                | ทดสอบ signature, handshake, tenant, redelivery, crash/retry, timeout, invalid file และ storage ก่อนเปิด             |
| 1B — Statement / POS      | shared import service, account mapping, multi-month validation, web และ LINE ใช้ dedup/transaction เดียวกัน, PDF unlock; เพิ่ม XLS/XLSX/CSV ทีละ adapter ที่มี fixture | desktop/mobile FoodStory ตรงกัน, import ซ้อน/พร้อมกันไม่ซ้ำ, เลขบัญชีไม่มั่นใจรอตรวจ, งวดปิดปฏิเสธ, rollback atomic |
| 1C — Receipt / Invoice    | OCR field extraction, supplier/item/VAT/due-date, draft expense/payable, confidence และ human review                                                                   | สลิป+ใบเสร็จ+Statement รายการเดียวไม่สร้างต้นทุนซ้ำ; ไม่ถือทุกสลิปเป็น tax invoice                                  |
| 2 — Reconcile             | one-to-one/one-to-many/many-to-one proposal, partial/missing/unmatched/duplicate review                                                                                | เทียบเงิน/วันที่/reference/บัญชี/ทิศทาง, internal transfer แยก, POS settlement ไม่เป็นรายได้ใหม่                    |
| 3 — LINE query            | intents ไทย/อังกฤษ, backend reports ที่ตรวจสิทธิ์, deep links ที่ล็อกอิน                                                                                               | คำตอบมี business/period/coverage/as-of; employee เข้าถึง owner report ไม่ได้; missing data ไม่กลายเป็นเลขสมมติ      |
| 4 — Schedule / Alerts     | daily/weekly/monthly reports, Bangkok timezone, business-date cutoff, outbox/quota/digest/cooldown                                                                     | ทดสอบ midnight/cutoff, เปลี่ยนสิทธิ์ก่อนส่ง, quota เต็ม, cooldown, retry และไม่ส่งซ้ำ                               |
| 5 — Tax foundation        | taxpayer/branch/account owner, versioned rule registry, transaction monitoring และ coverage                                                                            | verified legal identity, cross-business aggregation ตามสิทธิ์, ไม่เอา bank credits เท่ากับ taxable sales            |
| 6 — Tax phase A           | deterministic estimates/reserve, VAT/WHT review, form applicability, calendar, documents และ accountant workflow                                                       | official rule/effective date ผ่าน review, golden cases ของผู้เชี่ยวชาญ, ทุกผลมี breakdown และ incomplete state      |
| 7 — Tax phase B           | export/validation/RD Prep ตาม format ที่ทางการรองรับจริง                                                                                                               | schema/เวอร์ชัน export และ acceptance test ตามเอกสารทางการ                                                          |
| 8 — Tax phase C           | RD Open API เฉพาะบริการที่ได้รับสิทธิ์, consent, sandbox, status/receipt retrieval                                                                                     | approval จากผู้ให้บริการ, sandbox ผ่าน, explicit authorization ต่อการยื่น, reliable acceptance/payment evidence     |

Inventory, Cost, Delivery reports และ Unknown documents รับเข้าที่เก็บและรอตรวจได้ตามสิทธิ์ แต่จะไม่อ้างว่า auto-import format ใดได้จนกว่ามี adapter และ fixture ทดสอบ การรองรับ XLS/XLSX สำหรับ POS ไม่ได้แปลว่ารองรับ Statement ของทุกธนาคารรูปแบบเดียวกัน

## ขอบเขตศูนย์ภาษี

1. Taxpayer profile ระบุ Individual/Sole proprietor/Partnership/Corporate, VAT/exemption, tax year และ fiscal year แยกจากชื่อร้าน รองรับหลายสาขาภายใต้ identity เดียวโดยไม่เปิดข้อมูลข้าม tenant จาก tax ID ที่ตรงกันอย่างเดียว
2. แสดงเฉพาะแบบที่เกี่ยวข้องจาก PND 90/91/94/50/51/1/3/53 และ PP 30/36 โดยพิจารณาประเภทเงินได้/ผู้รับเงิน/สถานะ VAT และการยืนยันของผู้มีสิทธิ์
3. Rule registry เก็บ official source, effective-from/to, tax-year, version, review/approval, brackets/rates/thresholds/rounding/exemption/deadline; ไม่เปิดกฎที่ไม่มีเอกสารอ้างอิงและช่วงใช้ชัดเจน
4. แยก accounting profit, taxable income/profit, estimates, confirmed liability, paid และ remaining payable ทุก calculation บันทึก input snapshot + rule version + breakdown โดยกำหนดหน่วยเงิน/rounding ชัดเจน
5. ภาษีบุคคลและ SME ใช้ข้อมูล eligibility/allowance/deduction/credit ที่ยืนยันแล้ว ข้อมูลไม่ครบแสดง incomplete/estimate และรายการที่ต้องตรวจ ไม่แสดง 0 เหมือนตรวจครบ
6. Tax reserve ใช้ forecast assumptions/scenarios ที่ผู้ใช้เลือก หัก paid/credits ตามกฎและงวดที่ตรวจแล้ว ไม่เรียก estimate ว่าหนี้ภาษีที่ยืนยัน
7. Bank monitor แยก raw activity, accounting income, taxable income และ reporting-related statistics นับ incoming/outgoing และยอดตาม bank account/legal owner/institution/calendar year พร้อม statement coverage ล่าสุดและช่วงขาด ไม่เรียกข้อมูล Statement ว่า real-time bank balance
8. จัดกลุ่ม capital/loan/internal transfer/refund/sales/unclassified ตามหลักฐาน ห้ามเปลี่ยน classification เพื่อให้สถิติผ่านเกณฑ์รายงาน
9. Regulatory rules อ้างอิงกฎหมายและ version; aggregate ตาม legal account owner + reporting institution เมื่อข้อมูลเพียงพอเท่านั้น แสดงว่าเป็นค่าประเมินจากข้อมูลนำเข้า ไม่ยืนยันว่าธนาคารรายงานหรือไม่ และไม่แนะนำกระจายบัญชี/ยอดเพื่อหลบรายงาน
10. VAT turnover ดูรายได้ทุกช่องทางตาม taxpayer และกฎช่วงเวลาที่เกี่ยวข้อง ไม่เอา POS + bank settlement มารวมซ้ำ ต้องพิจารณาข้อยกเว้นและวันที่เกินเกณฑ์ตามกฎที่ตรวจแล้ว
11. VAT รองรับ output/input, eligible/noncreditable VAT, tax invoice, debit/credit note, tax point และ adjustment โดยไม่ใช้วันที่ P&L แทน tax point อัตโนมัติ ให้ accountant ตรวจเอกสารก่อนเครดิตภาษีซื้อ
12. WHT ใช้ประเภทการจ่าย/ผู้รับเงิน/ช่วงกฎที่ยืนยัน ไม่เลือกอัตราจากข้อความ OCR อย่างเดียว ป้องกัน duplicate และจัดทำรายงาน/ใบรับรองเมื่อ format และข้อกำหนดทางกฎหมายผ่านการตรวจแล้ว
13. Filing status แยก Draft → Calculated → Pending Review → Approved → Ready to File; Submitted/Accepted/Rejected/Paid ต้องเกิดจากหลักฐานที่เชื่อถือได้ ไม่ใช่ OCR หรือปุ่มที่เปลี่ยนข้อความสถานะโดยไม่มีหลักฐาน
14. Tax query และ notification ใช้บริการ backend, period, coverage, assumptions, review status และสิทธิ์ผู้รับเดียวกับหน้าเว็บ
15. การยื่นจริงต้องมี taxpayer consent และการอนุมัติชัดเจน ไม่เก็บรหัสกรมสรรพากร/OTP ใน LINE และไม่ส่งแบบด้วยวิธี bypass authentication

แหล่งทางการเริ่มต้น: [กรมสรรพากร](https://www.rd.go.th/) และ [e-Filing Open API](https://efiling.rd.go.th/rd-cms/openapi) ตามข้อกำหนดของผู้ใช้ ยังไม่ได้ตรวจเอกสารกฎ/format/สิทธิ์สมัครรุ่นล่าสุด จึงไม่มีตัวเลขอัตรา เกณฑ์ หรือกำหนดเวลาที่ประกาศว่าตรวจรับแล้วในเอกสารนี้

## แบบข้อมูลที่เสนอ — ยังไม่มี migration ที่นำไปใช้จริง

ชื่อและจำนวนตารางด้านล่างเป็นแบบร่าง ต้องปรับกับ implementation และทดสอบก่อนออก SQL:

- Integration: LineChannel, LineSourceGrant, LineUserLink, LineBusinessMapping, EncryptedCredential metadata
- Documents: DocumentInbox, DocumentJob, DocumentImportResult, DocumentAccountMapping, DocumentRelation/Allocation
- Reporting: NotificationSchedule, NotificationOutbox, NotificationDelivery, IntegrationAudit
- Tax: Taxpayer, TaxpayerBusiness/BranchGrant, BankOwnerMapping, TaxRuleVersion, TaxCalculation, TaxDocumentReview, TaxFilingPreparation, TaxPaymentEvidence

ทุกกลุ่มต้องมี tenant ownership และ unique/composite constraints ตามความสัมพันธ์ ไม่ใช้ nullable global ownership เป็นทางลัด ไม่แก้ destructive legacy migrations และไม่เพิ่ม mapping หรือ journal entries จาก seed

BankAccount ปัจจุบันมี code/name/type แต่ไม่มี verified account-number/owner identity จึงต้องออกแบบการเก็บ encrypted identity และ HMAC lookup ก่อนเปิด automatic account mapping ไม่เติมข้อมูลเจ้าของบัญชีจากชื่อร้านเอง

## แผนทดสอบและหลักฐานที่ต้องเก็บ

- Regression: PDF ทุกธนาคารที่รองรับ, FoodStory desktop/mobile inline/shared strings, import ซ้ำ, สูตรรายได้/ต้นทุน, manual receivable ข้ามเดือน, closing และ tenant isolation เดิม
- Documents: signature/size/ZIP expansion/unsupported/corrupt/password, duplicate content/event, unauthorized source, ambiguous bank mapping, many months, closed period และ atomic rollback
- Queue: crash ก่อน/หลัง commit, redelivery สอง worker, lease หมดอายุ, Drive/LINE/AI unavailable, retry/dead-letter, outbox replay และ quota exhausted
- Authorization: linked/unlinked staff/manager/owner/accountant, stale role, business switch, revoked recipient, cross-tenant IDs และ deep-link ที่ยังไม่ได้ล็อกอิน
- Reports: timezone/cutoff, no-data/partial-data, thresholds, digest/cooldown, ตัวเลขตรงกับ backend และไม่มี AI-generated amounts
- Tax: individual/corporate/SME, VAT/non-VAT/exempt, branches, effective-date boundary, deductions/credits, fee/refund/tax point, reserve scenarios, invoice review และ filed/paid evidence
- E2E: isolated database/storage/LINE test channel เท่านั้น ใช้ fixture สังเคราะห์หรือไฟล์ที่ได้รับสิทธิ์ แยกจาก production โดยตรวจ environment ก่อนเริ่ม

ผลรอบ 1A: รันทดสอบ inbox, schema PostgreSQL ใน PGlite, compatibility ของระบบเดิม และ browser workflow บน fixture แยกแล้ว รายการและข้อจำกัดอยู่ใน [คู่มือกล่องเอกสาร](line-document-inbox.md#validation) การทดสอบจำลองบริการภายนอกไม่แทน live LINE/Drive/scanner End-to-End และไม่ใช้ผลจากการ deploy วันที่ 9 ธันวาคมแทนงานนี้

## การนำขึ้นใช้และการรักษาข้อมูล

1. เตรียมโค้ดแต่ละ phase บน branch แยกพร้อม test และ feature flags ที่ปิดไว้เป็นค่าเริ่มต้น
2. สร้าง migration เฉพาะตาราง/ดัชนี/constraints ที่จำเป็น ตรวจ exact SQL และ hash บนฐานทดสอบจริง ห้ามรัน seed, db push หรือ migrations เก่าทั้งชุดกับ production
3. ตรวจ readonly snapshot ก่อน/หลัง rollout ของข้อมูลยอดขาย ต้นทุน ธนาคาร หลักฐาน และ manual ledger รวมธุรกิจเดิมทุกแห่ง ไม่ restore ทับการแก้ไขของลูกค้าอัตโนมัติ
4. ข้อห้ามแก้ข้อมูลจริงและ migration authorization เดิมยังมีขอบเขตตามงานที่ได้รับอนุมัติ ไม่มีการถือว่า approval ของ manual revenue อนุมัติ schema ใหม่ทั้งหมดนี้แล้ว จัดทำ schema ที่ตรวจได้ก่อนขออนุมัติส่วนที่จำเป็น
5. Deploy staging ที่ใช้ฐาน/credentials แยก ทดสอบ E2E และดู worker/scheduler/LINE quota จริงก่อนเปิด flag ทีละธุรกิจ
6. Rollback ต้องหยุด worker/flag ที่มีปัญหาและรักษาข้อมูลใหม่ให้อ่านได้ ห้าม drop table, reset ตัวเลข หรือลบเอกสารเพื่อล้างอาการ
7. การเก็บสำหรับวิเคราะห์ 15 เดือนต้องแยกจากนโยบายสำรองข้อมูล การทดสอบ restore และระยะเก็บเอกสารบัญชีตามกฎหมาย ยังไม่ได้เปิดบริการ backup/PITR จากเอกสารนี้
8. Phase ที่ส่งข้อความเปิดได้เฉพาะผู้รับที่ยืนยันสิทธิ์และตั้งค่าแล้ว; การยื่นแบบภาษีเป็น approval ต่างหาก

## ตัวแปรและบริการที่จะต้องยืนยันก่อนใช้งาน

มีอยู่แล้วใน source: database, Google OAuth, LINE channel credentials ต่อธุรกิจ, OCR/OpenRouter configuration และ CRON_SECRET สำหรับ endpoint คิวเดิม

1A เพิ่ม encryption key/version, worker authentication, private quarantine, scanner adapter และ rate limits แล้ว ตาม [ตัวแปรและบริการ](line-document-inbox.md#configuration) ยังต้องตั้งค่าบริการจริงและ scheduler แยก ไม่สร้างค่า secret สมมติใน Vercel ไม่เปลี่ยน channel ลูกค้าเอง และไม่อ้างว่าการเพิ่มชื่อ env var เท่ากับเชื่อมต่อบริการสำเร็จ

ขั้นตอนถัดไป: เจ้าของอนุมัติ SQL ใหม่ 5 ตารางและนำไปใช้แล้ว โดย snapshot ข้อมูลเดิม 25 ตารางตรงกันก่อน/หลัง ขณะนี้ต้องตรวจ Vercel build เตรียม staging แยกและบริการจริง แล้วทดสอบการรับ/ดาวน์โหลด/สแกน/ตอบกลับครบก่อนเปิดทีละธุรกิจ หลังผ่าน 1A จึงพัฒนา shared import service และ account mapping ใน 1B ตามเกณฑ์ข้างต้น
