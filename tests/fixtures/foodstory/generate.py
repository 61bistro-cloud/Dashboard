"""Synthetic XLSX regressions, not customer exports. Run with Python 3 stdlib only."""
from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).parent
HEADERS = [
    "วันที่ชำระเงิน", "เวลาที่ชำระเงิน", "หมายเลขใบเสร็จ / ID", "POS ID", "INV. No",
    "ยอดก่อนลด", "ส่วนลดสินค้า", "ส่วนลดบิล", "ยอดรวม", "ค่าบริการ",
    "ยอดสินค้าไม่มีภาษี", "ยอดสินค้ามีภาษี", "ยอดก่อนภาษี", "ภาษี",
    "มูลค่า Voucher", "ส่วนลด Voucher", "ยอดปัดเศษ", "ค่าจัดส่ง",
    "รวมสุทธิ (ยอดก่อนภาษี + ภาษี + ยอดปัดเศษ) - ยอดขายสินค้าไม่มีภาษี",
    "ทิป", "คืนเงิน", "ประเภทการสั่ง", "ประเภทการชำระเงิน", "วิธีบันทึกรายการชำระ",
    "ช่องทาง", "โต๊ะ", "จำนวนลูกค้า", "ชื่อลูกค้า", "หมายเหตุ", "ประเภทโปรโมชั่น",
    "โปรโมชั่นโค้ด", "เปิดบิลโดย", "ปิดบิลโดย", "สาขา", "LINE MAN วันที่ปรับยอด",
    "LINE MAN ยอดปรับยอด",
]
ROWS = [
    ["01/10/2026", "12:35:10", "FS-0001", "POS-1", "INV-1", 1000, 10, 20, 970, 30,
     0, 1000, 1000, 70, 100, 5, -0.25, 40, 1069.75, 20, 0, "ทานที่ร้าน", "เงินสด",
     "POS", "หน้าร้าน", "A1", 2, "ลูกค้าทดสอบ", "  A & B <ทดสอบ>  ", "ส่วนลด", "TEST",
     "เปิดทดสอบ", "ปิดทดสอบ", "ร้านทดสอบ", "-", 0],
    ["02/10/2026", "03:59:00", "FS-0002", "POS-2", "INV-2", 300, 0, 0, 300, 0,
     0, 300, 300, 21, 0, 0, 0, 0, 321, 0, 10, "เดลิเวอรี", "โอน", "POS", "Grab",
     "-", 1, "-", "กาแฟ", "-", "-", "เปิดทดสอบ", "ปิดทดสอบ", "ร้านทดสอบ", "-", 0],
    ["02/10/2026", "04:00:00", "FS-0003", "POS-3", "INV-3", 200, 0, 0, 200, 0,
     0, 200, 200, 14, 0, 0, 0, 0, 214, 0, 0, "เดลิเวอรี", "โอน", "POS", "LINE MAN",
     "-", 1, "-", "ชา", "-", "-", "เปิดทดสอบ", "ปิดทดสอบ", "ร้านทดสอบ", "03/10/2026", -2],
]
NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG = "http://schemas.openxmlformats.org/package/2006/relationships"

def column(n):
    value = ""
    while n:
        n, r = divmod(n - 1, 26)
        value = chr(65 + r) + value
    return value

def build(mobile):
    strings = []
    def cell(value, address):
        if isinstance(value, (int, float)):
            return f'<c r="{address}"><v>{value}</v></c>'
        value = escape(value)
        if mobile:
            # Both are valid XML; the old SheetJS isregex rejects <is >.
            return f'<c  t="inlineStr" r="{address}"><is ><t xml:space="preserve">{value}</t></is></c>'
        index = len(strings)
        strings.append(value)
        return f'<c r="{address}" t="s"><v>{index}</v></c>'
    rows = [["รายงานสรุปยอดขายแยกตามบิล"], ["ร้านทดสอบ"], [], HEADERS] + ROWS
    xml_rows = [f'<row r="{r}">' + ''.join(cell(v, f'{column(c)}{r}') for c, v in enumerate(values, 1)) + '</row>'
                for r, values in enumerate(rows, 1)]
    dimension = '' if mobile else '<dimension ref="A1:AJ7"/>'
    files = {
        '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
        '_rels/.rels': f'<Relationships xmlns="{PKG}"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        'xl/workbook.xml': f'<workbook xmlns="{NS}" xmlns:r="{REL}"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels': f'<Relationships xmlns="{PKG}"><Relationship Id="rId1" Type="{REL}/worksheet" Target="worksheets/sheet1.xml"/>'
            f'<Relationship Id="rId2" Type="{REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
        'xl/worksheets/sheet1.xml': f'<worksheet xmlns="{NS}">{dimension}<sheetData>' + ''.join(xml_rows) + '</sheetData></worksheet>',
        'xl/sharedStrings.xml': f'<sst xmlns="{NS}" count="{len(strings)}" uniqueCount="{len(strings)}">' + ''.join(f'<si><t xml:space="preserve">{s}</t></si>' for s in strings) + '</sst>',
    }
    path = ROOT / ('mobile-inline-whitespace.xlsx' if mobile else 'desktop-shared.xlsx')
    with ZipFile(path, 'w') as z:
        for name, data in files.items():
            info = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            z.writestr(info, data.encode('utf-8'))

build(False)
build(True)
