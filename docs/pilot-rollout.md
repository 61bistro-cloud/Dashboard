# ทดลองใช้ 7 วัน และลำดับเปิดฟีเจอร์ถัดไป

ตรวจจาก main `3c1ceda001c417b5d4815b13ad7f59488e70cedd` วันที่ 30 ธ.ค. 2569
ชุดแก้ #15 อยู่บนเว็บแล้ว ไม่ต้อง deploy หรือ promote ชุดเดิมซ้ำ

## เจ้าของร้านทำวันละรอบ

เปิด **ภาพรวม → ทดลองปิดวัน 7 วัน** ตรวจชื่อร้านและเดือน แล้วทำตามลำดับเดียวกัน:

1. **ยอดขาย:** ร้านที่ใช้ FoodStory นำเข้า XLSX และเทียบยอดตามวันที่ขาย
   ร้านที่ไม่ใช้ POS ใช้แหล่งยอดขายกรอกเองตามวันที่ขาย รับเงินภายหลังให้จับคู่กับยอดเดิม
2. **Statement:** เลือกบัญชีและเดือนให้ตรง ตรวจยอดยกมา เงินเข้า/ออก และยอดปิด
   เงินเติมทุนหรือโอนระหว่างบัญชีไม่ใช่ยอดขาย
3. **หลักฐาน:** ส่งรูปในแชต LINE ที่เชื่อมไว้ หรืออัปโหลดหลายไฟล์ในหน้าเชื่อมต่อ
   เลือกเดือนให้ตรง แล้วตรวจยอด วันที่ ผู้รับ และ Remark ก่อนยืนยันคู่
4. **ต้นทุน:** อัปเดตยอดต้นทุนขาย/ค่าใช้จ่ายรวมของเดือนตามจริง แล้วแนบหลักฐานกับรายการที่บันทึกไว้
   ไม่บวกยอดเดิมซ้ำ การจับคู่หรือแนบรูปไม่สร้างรายจ่ายเอง
5. **เงินพร้อมถอน:** เจ้าของตรวจเงินสด หนี้ ภาษี และเงินสำรองก่อนยืนยัน
   ข้อมูลยังไม่ครบให้เก็บเป็นรอตรวจ กำไรไม่ใช่เงินพร้อมถอน
6. **รายงาน:** เทียบยอดขาย/ต้นทุนกับแหล่งข้อมูลก่อนใช้กำไรตัดสินใจ
   รายวันเฉลี่ยต้นทุนรายเดือน วันที่ไม่มีข้อมูลไม่ใช่ศูนย์ และไฟล์เดียวไม่รับรองว่าครบเดือน

จบแต่ละวันให้จด: วันที่/ธุรกิจ/เดือน, ยอดขายจากแหล่งต้นทาง, ต้นทุนสะสมเดือน,
รายการรอตรวจ, สถานะเงินพร้อมถอน และปัญหาที่พบ ห้ามสร้างรายการเงินจริงเพื่อทดสอบ
ทำครบ **7 วันปิดร้านจริง** แล้วเจ้าของจึงยืนยันความพร้อม การทดสอบจำลองไม่แทนขั้นนี้

| วัน | จุดเน้นเพิ่มเติมจากรอบปกติ                                     |
| --- | -------------------------------------------------------------- |
| 1   | ชื่อร้าน เดือน แหล่งยอดขาย และวันที่ล่าสุดตรงกับไฟล์           |
| 2   | คู่หลักฐานตรงยอด/วันที่/ผู้รับ และต้นทุนไม่บวกซ้ำ              |
| 3   | ถ้ามีรับเงินช้า ใช้ยอดขายเดิม ไม่ย้ายวันที่ขายหรือเพิ่มยอดใหม่ |
| 4   | ตรวจรายการทุน โอน ถอนส่วนตัว และรายการที่ยังไม่ชัด             |
| 5   | ตรวจหลักฐานขาด/อ่านไม่ชัด เติม Remark และหมวดตามจริง           |
| 6   | เจ้าของทบทวนหนี้ ภาษี เงินสำรอง และเงินพร้อมถอน                |
| 7   | เทียบรายงานกับแหล่งต้นทาง รวบรวมจุดติดและรายการที่ยังไม่ครบ    |

ไฟล์ Statement ใช้นำเข้าทางบัญชีและกระทบยอด แยกจากคิวสลิป/ใบเสร็จ
เก็บ PDF ต้นฉบับไว้ในพื้นที่ส่วนตัวของธุรกิจ ปัจจุบันการนำเข้าไม่ได้สร้างคลัง PDF
หรือพิสูจน์ไฟล์ต้นฉบับย้อนหลังให้รายการเก่า อย่าอัปโหลด Statement เข้าคิวใบเสร็จเพื่อแทนประวัติ
ต้องทดสอบ Drive/LINE จริงโดยเจ้าของของแต่ละธุรกิจตรวจโฟลเดอร์และเปิดต้นฉบับของตนเอง
การล็อกอิน Google หรือชื่อโฟลเดอร์เหมือนกันไม่พิสูจน์สิทธิ์ข้ามร้าน

## งานร่างกับ main ล่าสุด

ทั้งสามร่างยังเป็น draft และ merge ตรง ๆ ไม่ได้ การตรวจ `merge-tree` ไม่แก้ branch/worktree เดิม

| ร่าง                                                       | ส่วนที่มีในระบบแล้ว                                                                              | ส่วนใหม่ที่ยังต้องทำ/ตรวจ                                                                                                                       | SQL เพิ่ม                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [#11](https://github.com/61bistro-cloud/Dashboard/pull/11) | #15 มี atomic import, กันซ้ำ, stale opening, role/tenant/closed-period guards และฟอร์มมือถือแล้ว | เอาเฉพาะ provenance/history/manifest-bound edits มาปรับบน main, รวม opening guard ให้เป็นสัญญาเดียว; ขัดแย้ง 5 ไฟล์                             | 2 ตาราง                                                        |
| [#12](https://github.com/61bistro-cloud/Dashboard/pull/12) | XLSX รายงาน FoodStory, ledger/P&L, อนุมัติอีเมลและแยกร้านใช้งานอยู่แล้ว                          | ปรับ Home/รายงาน/fixture adapters ให้เข้ารุ่นใหม่; ขัดแย้ง 6 ไฟล์; ยังไม่มี vendor activation/บัญชี-สาขาที่พิสูจน์แล้ว/ตัวอย่างจริงครบชุด       | 4 ตาราง                                                        |
| [#13](https://github.com/61bistro-cloud/Dashboard/pull/13) | #14/#15 มีจับคู่หลักฐาน, Remark, ต้นทุนกรอกเองและ reuse ต้นฉบับโดยไม่เพิ่ม P&L                   | มี service/actions แต่ **ยังไม่มีหน้า review สำหรับเจ้าของ**, helper เสนอหลายเอกสารยังไม่ได้ใช้/ทดสอบ; ต้องแยก dependency และแก้ขัดแย้ง 11 ไฟล์ | ตัว receipt 8 ตาราง; ทั้ง branch รวม #11/#12 เป็น **14 ตาราง** |

ผลรันทดสอบซ้ำที่ SHA ของร่างเดิม: #11 **43/43**, #12 **93/93**, #13 **40/40**
รวม 176 กรณี ไม่มีฐานข้อมูลจริงหรือ provider จริงในการทดสอบการเงิน
ครอบคลุม tenant/role หลัง I/O, transaction rollback, idempotency, allocation budgets,
receipt กับ slip ไม่สร้างรายจ่ายซ้ำ, source/delete guards และ DDL บน PGlite
ชุด #12 มี loopback SFTP protocol test กับ client จริง แต่ไม่ใช่ vendor endpoint จริง
ผลนี้ **ไม่รับรองว่าร่างเข้ากับ main ใหม่แล้ว** ต้องรันทดสอบและ build ใหม่หลังแก้ conflict
ร่าง #13 และ worktree เดิมคงอยู่ที่ `1c38aea` โดยไม่แก้ไข

ตัว receipt core ใช้ `accounting-wire` เป็น utility ร่วม แต่ไม่ได้เรียกตาราง FoodStory
จึงควรแยก utility กับ receipt changes มาปรับบน main แทนการนำทั้ง #12 เข้ามา
ส่วนนี้ต้องทดสอบ attachment removal, bank deletion, revenue guards และ cash fingerprint
ร่วมกับ #14/#15 ใหม่ก่อนยืนยันว่าแยกเสร็จแล้ว

## SQL ที่เสนอ: ยังไม่ได้รับอนุมัติหรือใช้ production

ตรวจ schema ด้วย transaction แบบ read-only วันที่ 30 ธ.ค. พบ 3 ตาราง PR10 อยู่ครบ
และไม่พบตารางร่างทั้ง 14 หรือ ownership indexes ที่เสนอด้านล่าง
SQL แต่ละไฟล์เพิ่มตาราง/index/FK/check เท่านั้น ไม่มี INSERT/UPDATE/DELETE/backfill/seed
การสร้าง index บนตารางเดิมยังต้อง scan/lock จึงต้องกำหนดเวลาบำรุงและขีดจำกัดรอ lock
ownership index ทั้งสองรองรับ composite tenant FK ของชุดนั้น แม้ ID เดิมจะไม่ซ้ำทั้งระบบอยู่แล้ว

| ชุด       | ตารางใหม่                                                                                                                                                                            | Index ชัดแจ้ง / FK / CHECK | ตารางเดิมที่แตะ                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ----------------------------------------------- |
| Statement | `StatementImportBatch`, `StatementImportRow`                                                                                                                                         | 6 / 5 / 2                  | เพิ่ม unique index `BankAccount(businessId,id)` |
| FoodStory | `FoodstoryConnection`, `FoodstorySyncRun`, `FoodstoryInvoiceLink`, `FoodstoryAudit`                                                                                                  | 15 / 12 / 4                | ไม่เพิ่ม column หรือ index ของตารางเดิม         |
| Receipt   | `BankMovementReview`, `ReceiptDraft`, `EvidenceMatchGroup`, `EvidenceBankAllocation`, `EvidenceDocumentAllocation`, `CostTargetState`, `ExpenseRecognition`, `AccountingReviewAudit` | 13 / 15 / 8                | เพิ่ม unique index `DriveFile(businessId,id)`   |

ไฟล์ SQL ที่ต้อง review ตาม SHA ปัจจุบัน (หลังแก้แบบ/schema ต้องออกรายการและ checksum ใหม่):

- [Statement SQL](https://github.com/61bistro-cloud/Dashboard/blob/c27e2476885ad006aee6faefa6fd1bdba18bc55f/prisma/migrations/20261227090000_statement_provenance/migration.sql) — SHA-256 `4f16b843809d43c8c031dbebc2cefc5d61304a40e1cf9766049554ebadc2e2fe`
- [FoodStory SQL](https://github.com/61bistro-cloud/Dashboard/blob/e55921eff2caa13eab7453a67c563b4be39dca4c/prisma/migrations/20261227120000_foodstory_connector/migration.sql) — SHA-256 `8fcbb02a52283f1e39b54797cd37eb0d0dfbdae354d06e1635d4fd49108745f3`
- [Receipt SQL](https://github.com/61bistro-cloud/Dashboard/blob/1c38aeabadbc9ab3bcf7076227e0bb4b3fb365da/prisma/migrations/20261228080000_receipt_evidence_review/migration.sql) — SHA-256 `f6ff0736f675d27cee9f53e8125b3a4a58882a58d3ee8de41123991d3cddf818`

## ลำดับ rollout ที่แนะนำ

1. **ตอนนี้:** ทดลอง 7 วันด้วย XLSX/manual sales → Statement → หลักฐาน → ต้นทุน → cash review → รายงาน
   คู่มือบน Home ไม่เขียนข้อมูล ไม่เพิ่มตาราง ไม่เปิด provider หรือสิทธิ์ใหม่
2. **แยก Statement จริง:** สร้าง integration branch จาก main ใหม่ คง #15 guards/OCR CAS
   เพิ่มเฉพาะ 2-table provenance หลัง review/อนุมัติรายการ SQL เฉพาะชุด
   ตรวจไฟล์จริงที่ได้รับอนุญาต, password retry, จำนวนรายการ/ยอดปิด, ไฟล์ซ้ำและรายการที่แก้ไข
   ไม่สร้างประวัติไฟล์เดิมจากการเดา และไม่อ้างว่ามีคลัง PDF ถ้ายังไม่มี
3. **แยก receipt/Drive:** สร้าง branch จาก main แยกจาก FoodStory; ลด dependencies ที่ไม่เกี่ยว
   ทำ UI review/partial-many-to-many/ค่าใช้จ่ายเพิ่มใหม่หรือผูกยอดเดิม/ยกเลิก ให้ครบก่อนขออนุมัติ
   ทดสอบต้นฉบับ Drive จริงสองธุรกิจแบบอ่านอย่างเดียว และงาน posting ใน staging เท่านั้น
   รายการ 8 ตารางข้างบนเป็นข้อเสนอปัจจุบัน ไม่ใช่ข้อสรุปว่าทั้ง 8 จำเป็นหลังแยกงานแล้ว
4. **FoodStory ทีละ tenant:** เริ่มจาก verify account → Kamlai business → `branch_ref` อย่างอิสระ
   ต้องตัดสินใจ package/ค่าใช้จ่ายกับ vendor, สิทธิ์อ่านแยกแต่ละร้าน, 4 revenue CSV + branch catalog
   เทียบกับ XLSX วันเดียวกัน รวม 04:00 cutoff, refund/void/empty/backfill และวันคาบเดือน
   owner ตรวจ sample และยืนยันก่อนเปิดเฉพาะ profile; global flag ไม่อนุมัติร้านอื่น
   เริ่ม read-only probe แล้ว import staging ก่อน ตั้ง cron หลัง pilot ผ่านเท่านั้น
   late void หลัง export ต้องให้ vendor ส่ง backfill ไม่อ้างว่าระบบดึงแก้ครบอัตโนมัติ

ทุกชุดต้องแสดงจำนวนตาราง/SQL/ผลกระทบสุดท้าย ขออนุมัติเฉพาะรายการนั้น
ก่อนอนุมัติห้ามรัน migration เพิ่มจาก PR10 และห้ามสั่ง pending legacy migrations ทั้งชุด

## Staging และ rollback ก่อนเปิดฟีเจอร์ใหม่

- ใช้ database/credentials แยก production และ 2 tenant จำลอง ห้ามแค่ตั้งชื่อ production ว่า preview
- หลังปรับ main รัน native guard/rollback/concurrency/source-replay/legacy Excel/cost/evidence/cash tests
  รวม unit/schema tests เดิม, ขาด/partial schema, UI มือถือ TH/EN ทั้งธีม, build และ CI ของ SHA สุดท้าย
- ซ้อม SQL เฉพาะไฟล์ใน transaction บน staging มีข้อมูลรูปแบบเดิม ตรวจ counts/hashes ก่อน–หลัง
  และจำลองขัดจังหวะให้ตาราง/index ใหม่ rollback ทั้งหมด ก่อน deployment ใช้ snapshot read-only จริง
- ไม่ enable vendor/AI/cron หรือซื้อ package ในขั้นทดสอบ ไม่มีการส่งข้อมูลลูกค้าให้ provider ใหม่
- หากต้องถอย ให้หยุด write path ใหม่และเก็บ journal/ข้อมูลจริงไว้ ไม่ DROP หรือ restore snapshot เก่าทับ
  Statement ใช้ manual importer ที่ผ่านแล้วได้โดยคง metadata; FoodStory ต้อง pause และคง Excel/delete guards
  เพื่อไม่สร้างบิลซ้ำ/คืนบิลที่ลบ; Receipt ต้องคง detachment/expense-revision compatibility handlers
  เพราะ FK อาจป้องกันการลบหลักฐาน และต้นทุนที่อนุมัติยังอยู่ในตารางเดิม

**จุดตัดสินใจถัดไป:** เจ้าของทำ trial จริงและยืนยันผล; เลือก provenance หรือ receipt review เป็นชุดแรก;
สำหรับ FoodStory ต้องยืนยัน mapping/package/read access ก่อน ยังไม่มีข้อใดในนี้เปิด provider หรืออนุมัติ SQL
