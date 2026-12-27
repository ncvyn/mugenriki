import { describe, expect, test } from 'vitest'
import { zipSync } from 'fflate'
import { readWorkbook } from '../../scripts/import-xlsx'

/**
 * Parser tests over a synthetic .xlsx built in memory with fflate. The
 * fixture uses invented names and mirrors the workbook's structural quirks
 * (numeric-looking shared strings, rich-text runs, preserved spaces), never
 * its shop data.
 */

const encode = (text: string) => new TextEncoder().encode(text)

function syntheticFiles(): Record<string, Uint8Array> {
  const sharedStrings =
    '<?xml version="1.0"?><sst count="10" uniqueCount="10">' +
    '<si><t>March</t></si>' +
    '<si><t>2027</t></si>' + // numeric-looking text: must stay the string "2027"
    '<si><t xml:space="preserve">gizmo </t></si>' +
    '<si><t>Widget 13pcs</t></si>' +
    '<si><t>Total</t></si>' +
    '<si><t>Total Daily Sales</t></si>' +
    '<si><r><t xml:space="preserve">Expense/s: </t></r><r><rPr><sz val="8"/></rPr><t>fuel</t></r></si>' +
    '<si><t>Expense/s</t></si>' +
    '<si><t>Net Sales for the day</t></si>' +
    '<si><t>Item/s</t></si>' +
    '</sst>'
  const workbook =
    '<?xml version="1.0"?><workbook><sheets>' +
    '<sheet name="monthly sales" sheetId="1" r:id="rId1"/>' +
    '<sheet name="sales per day" sheetId="2" r:id="rId2"/>' +
    '<sheet name="stock inventory" sheetId="3" r:id="rId3"/>' +
    '<sheet name="purchases" sheetId="4" r:id="rId4"/>' +
    '</sheets></workbook>'
  const rels =
    '<?xml version="1.0"?><Relationships>' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>' +
    '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/>' +
    '</Relationships>'
  const monthly =
    '<?xml version="1.0"?><worksheet><sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1" t="s"><v>0</v></c></row>' +
    '<row r="33"><c r="A33" t="s"><v>5</v></c><c r="B33"><v>200</v></c></row>' +
    '<row r="34"><c r="A34" t="s"><v>7</v></c><c r="B34"><v>30</v></c></row>' +
    '</sheetData></worksheet>'
  const spd =
    '<?xml version="1.0"?><worksheet><sheetData>' +
    '<row r="1"><c r="D1" t="s"><v>9</v></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2"><v>20</v></c><c r="C2"><v>1</v></c>' +
    '<c r="D2" t="s"><v>2</v></c><c r="E2"><v>100</v></c><c r="F2"><v>50</v></c></row>' +
    '<row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3"><v>20</v></c>' +
    '<c r="D3" t="s"><v>3</v></c><c r="E3"><v>1040</v></c></row>' +
    '<row r="4"><c r="A4" t="s"><v>0</v></c><c r="B4"><v>20</v></c><c r="D4" t="s"><v>4</v></c>' +
    '<c r="E4"><f>SUM(E2:E3)</f><v>1140</v></c></row>' +
    '<row r="5"><c r="A5" t="s"><v>0</v></c><c r="B5"><v>20</v></c><c r="D5" t="s"><v>6</v></c><c r="E5"><v>30</v></c></row>' +
    '<row r="6"><c r="A6" t="s"><v>0</v></c><c r="B6"><v>20</v></c><c r="D6" t="s"><v>8</v></c>' +
    '<c r="E6"><f>SUM(E4-E5)</f><v>1110</v></c></row>' +
    '</sheetData></worksheet>'
  return {
    'xl/workbook.xml': encode(workbook),
    'xl/_rels/workbook.xml.rels': encode(rels),
    'xl/sharedStrings.xml': encode(sharedStrings),
    'xl/worksheets/sheet1.xml': encode(monthly),
    'xl/worksheets/sheet2.xml': encode(spd),
    'xl/worksheets/sheet3.xml': encode('<?xml version="1.0"?><worksheet/>'),
    'xl/worksheets/sheet4.xml': encode('<?xml version="1.0"?><worksheet/>'),
  }
}

function syntheticWorkbook(): Uint8Array {
  return zipSync(syntheticFiles())
}

describe('readWorkbook', () => {
  test('reads the year, the monthly summary and the day log by sheet name', () => {
    const data = readWorkbook(syntheticWorkbook())
    expect(data.monthly.year).toBe(2027)
    expect(data.monthly.months).toEqual(['March'])
    expect(data.monthly.totalDailySales).toEqual([200])
    expect(data.monthly.expenses).toEqual([30])

    expect(data.spdRows).toHaveLength(6)
    const header = data.spdRows[0]
    expect(header?.text).toBe('Item/s')
    expect(header?.month).toBeNull()
    const first = data.spdRows[1]
    expect(first).toEqual({
      row: 2,
      month: 'March',
      day: '20',
      qty: '1',
      text: 'gizmo ',
      sales: '100',
      cost: '50',
    })
    const blankQty = data.spdRows[2]
    expect(blankQty?.qty).toBeNull()
    expect(blankQty?.text).toBe('Widget 13pcs')
    expect(blankQty?.cost).toBeNull()
  })

  test('rich-text shared strings are concatenated and formula cells use the cached value', () => {
    const data = readWorkbook(syntheticWorkbook())
    expect(data.spdRows[4]?.text).toBe('Expense/s: fuel')
    expect(data.spdRows[3]?.sales).toBe('1140')
    expect(data.spdRows[5]?.sales).toBe('1110')
  })

  test('rejects a workbook without the day log or with a non-year A1', () => {
    // A rels part with no worksheet relationships leaves the day log unresolvable.
    const stripped = zipSync({
      ...syntheticFiles(),
      'xl/_rels/workbook.xml.rels': encode('<?xml version="1.0"?><Relationships/>'),
    })
    expect(() => readWorkbook(stripped)).toThrow(/workbook has no '(monthly sales|sales per day)' sheet/)

    const badYear = zipSync({
      ...syntheticFiles(),
      'xl/worksheets/sheet1.xml': encode(
        new TextDecoder()
          .decode(syntheticFiles()['xl/worksheets/sheet1.xml']!)
          .replace('<c r="A1" t="s"><v>1</v></c>', '<c r="A1" t="s"><v>0</v></c>'),
      ),
    })
    expect(() => readWorkbook(badYear)).toThrow(/year/)
  })
})
