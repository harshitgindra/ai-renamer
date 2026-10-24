const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')
const { zipSync, strToU8 } = require('fflate')

const readFileContent = require('../src/readFileContent')

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'readcontent-'))

test('readFileContent: reads plain text', async () => {
  const d = dir()
  const p = path.join(d, 'a.txt')
  fs.writeFileSync(p, 'hello world')
  assert.strictEqual(await readFileContent({ filePath: p }), 'hello world')
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: caps very large text at 20000 chars', async () => {
  const d = dir()
  const p = path.join(d, 'big.txt')
  fs.writeFileSync(p, 'x'.repeat(50000))
  const content = await readFileContent({ filePath: p })
  assert.ok(content.length <= 20000)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: reads up to MAX_CHARS *characters* of multi-byte text without corruption', async () => {
  const d = dir()
  const p = path.join(d, 'multibyte.txt')
  // Each U+2713 is 3 bytes in UTF-8. A byte-sized read would yield ~6666 chars
  // and split a code point at the boundary (U+FFFD). We expect a clean
  // 20000-character head with no replacement characters.
  fs.writeFileSync(p, '\u2713'.repeat(20001), 'utf8')
  const content = await readFileContent({ filePath: p })
  assert.strictEqual(content.length, 20000)
  assert.ok(!content.includes('\uFFFD'), 'must not contain the U+FFFD replacement char')
  assert.strictEqual(content, '\u2713'.repeat(20000))
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: never splits a code point at the read-chunk boundary', async () => {
  const d = dir()
  const p = path.join(d, 'emoji.txt')
  // 4-byte astral code points (U+1F600) crossing the 64KB internal chunk
  // boundary must still decode cleanly.
  fs.writeFileSync(p, '\u{1F600}'.repeat(30000), 'utf8')
  const content = await readFileContent({ filePath: p })
  assert.ok(!content.includes('\uFFFD'), 'must not contain the U+FFFD replacement char')
  assert.ok(Array.from(content).length <= 20000)
  fs.rmSync(d, { recursive: true, force: true })
})
const minimalPdf = (text) => `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${38 + text.length} >> stream
BT /F1 12 Tf 72 720 Td (${text}) Tj ET
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>`

test('readFileContent: extracts text from a PDF via pdfjs', async () => {
  const d = dir()
  const p = path.join(d, 'report.pdf')
  fs.writeFileSync(p, minimalPdf('Quarterly Revenue Report'))
  const content = await readFileContent({ filePath: p })
  assert.match(content, /Quarterly Revenue Report/)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: rejects a corrupt PDF with an error', async () => {
  const d = dir()
  const p = path.join(d, 'broken.pdf')
  fs.writeFileSync(p, '%PDF-1.4 garbage, not a real pdf')
  await assert.rejects(() => readFileContent({ filePath: p }), /Invalid PDF/i)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: rejects documents over the maximum input size before extraction', async () => {
  const d = dir()
  const p = path.join(d, 'oversized.pdf')
  const handle = fs.openSync(p, 'w')
  fs.ftruncateSync(handle, 50 * 1024 * 1024 + 1)
  fs.closeSync(handle)
  await assert.rejects(
    () => readFileContent({ filePath: p }),
    /exceeds maximum supported size/
  )
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: rejects oversized uncompressed Office archive entries', async () => {
  const d = dir()
  // Use .xlsx so extraction goes through extractOoxmlText (docx is handled by
  // mammoth and never reaches the uncompressed-size guard). Highly compressible
  // payload: the on-disk file stays well under the 50MB input-size cap, so
  // extraction runs and the per-entry uncompressed-size guard (100MB) is what
  // rejects it, not the file-size pre-check.
  const p = path.join(d, 'large.xlsx')
  const largeXml = '<sst>' + 'x'.repeat(100 * 1024 * 1024 + 1) + '</sst>'
  fs.writeFileSync(p, Buffer.from(zipSync({ 'xl/sharedStrings.xml': strToU8(largeXml) })))
  await assert.rejects(
    () => readFileContent({ filePath: p }),
    /Office document exceeds the maximum uncompressed size limit/
  )
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: rejects oversized entries even when zip headers lie about the size', async () => {
  const d = dir()
  const p = path.join(d, 'lying.xlsx')
  const payload = '<sst>' + 'x'.repeat(100 * 1024 * 1024 + 1) + '</sst>'
  const buf = Buffer.from(zipSync({ 'xl/sharedStrings.xml': strToU8(payload) }))
  // The size fields in zip headers are attacker-controlled: claim 10 bytes
  // while the entry really inflates past the 100MB limit. The guard must
  // count ACTUAL decompressed bytes, not trust the headers.
  // local file header: sig PK\x03\x04, uncompressed size at offset 22
  // central directory: sig PK\x01\x02, uncompressed size at offset 24
  const lh = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
  buf.writeUInt32LE(10, lh + 22)
  const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  buf.writeUInt32LE(10, cd + 24)
  fs.writeFileSync(p, buf)
  await assert.rejects(
    () => readFileContent({ filePath: p }),
    /Office document exceeds the maximum uncompressed size limit/
  )
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: ignores oversized archive entries that are not text targets', async () => {
  const d = dir()
  // A huge non-target entry (e.g. embedded media) must not trip the limit or
  // even be decompressed; only text-bearing entries are read.
  const p = path.join(d, 'media.xlsx')
  fs.writeFileSync(p, Buffer.from(zipSync({
    'xl/media/image1.png': strToU8('p'.repeat(100 * 1024 * 1024 + 1)),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>Payroll Summary</t></si></sst>')
  })))
  const content = await readFileContent({ filePath: p })
  assert.match(content, /Payroll Summary/)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: extracts text from a .docx', async () => {
  const d = dir()
  const p = path.join(d, 'a.docx')
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const docXml = `<?xml version="1.0"?><w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>Budget Report 2025</w:t></w:r></w:p></w:body></w:document>`
  const ct = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  fs.writeFileSync(p, Buffer.from(zipSync({
    '[Content_Types].xml': strToU8(ct),
    '_rels/.rels': strToU8(rels),
    'word/document.xml': strToU8(docXml)
  })))
  const content = await readFileContent({ filePath: p })
  assert.match(content, /Budget Report 2025/)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: extracts text from a .xlsx (sharedStrings)', async () => {
  const d = dir()
  const p = path.join(d, 'a.xlsx')
  fs.writeFileSync(p, Buffer.from(zipSync({
    'xl/sharedStrings.xml': strToU8('<?xml version="1.0"?><sst xmlns="x"><si><t>Revenue Sheet</t></si></sst>')
  })))
  const content = await readFileContent({ filePath: p })
  assert.match(content, /Revenue Sheet/)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: samples the beginning, middle, and end of long text', async () => {
  const d = dir()
  const p = path.join(d, 'sample.txt')
  fs.writeFileSync(p, [
    'HEAD_MARKER',
    'a'.repeat(70000),
    'MIDDLE_MARKER',
    'b'.repeat(70000),
    'TAIL_MARKER'
  ].join(''))
  const content = await readFileContent({ filePath: p })
  assert.match(content, /HEAD_MARKER/)
  assert.match(content, /MIDDLE_MARKER/)
  assert.match(content, /TAIL_MARKER/)
  assert.match(content, /middle sample/)
  assert.match(content, /ending sample/)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: samples long extracted text at meaningful boundaries', () => {
  const content = [
    'HEAD_MARKER',
    'a'.repeat(12000),
    'MIDDLE_MARKER',
    'b'.repeat(12000),
    'TAIL_MARKER'
  ].join('')
  const sampled = readFileContent.sampleTextContent(content)
  assert.match(sampled, /HEAD_MARKER/)
  assert.match(sampled, /MIDDLE_MARKER/)
  assert.match(sampled, /TAIL_MARKER/)
  assert.match(sampled, /middle sample/)
  assert.match(sampled, /ending sample/)
})

test('readFileContent: resolves spreadsheet shared strings into named cells', async () => {
  const d = dir()
  const p = path.join(d, 'cells.xlsx')
  fs.writeFileSync(p, Buffer.from(zipSync({
    'xl/sharedStrings.xml': strToU8('<sst><si><t>Acme &amp; Co</t></si></sst>'),
    'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Revenue 2026" sheetId="1"/></sheets></workbook>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>')
  })))
  const content = await readFileContent({ filePath: p })
  assert.match(content, /\[Revenue 2026\]/)
  assert.match(content, /A1: Acme & Co/)
  assert.match(content, /B1: 42/)
  assert.doesNotMatch(content, /A1: 0/)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: selects leading and distributed PDF pages', () => {
  const pages = readFileContent.selectPageNumbers(100)
  assert.ok(pages.includes(1))
  assert.ok(pages.includes(100))
  assert.ok(pages.some(page => page >= 45 && page <= 55))
  assert.ok(pages.length <= 50)
  assert.deepStrictEqual(readFileContent.selectPageNumbers(3), [1, 2, 3])
})

test('readFileContent: extracts text from a .pptx (slide)', async () => {
  const d = dir()
  const p = path.join(d, 'a.pptx')
  fs.writeFileSync(p, Buffer.from(zipSync({
    'ppt/slides/slide1.xml': strToU8('<?xml version="1.0"?><p:sld xmlns:a="a"><a:t>Strategy Deck</a:t></p:sld>')
  })))
  const content = await readFileContent({ filePath: p })
  assert.match(content, /Strategy Deck/)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: rejects legacy binary .xls and .ppt', async () => {
  const d = dir()
  const xls = path.join(d, 'a.xls')
  const ppt = path.join(d, 'a.ppt')
  fs.writeFileSync(xls, 'garbage')
  fs.writeFileSync(ppt, 'garbage')
  await assert.rejects(() => readFileContent({ filePath: xls }), /not supported/)
  await assert.rejects(() => readFileContent({ filePath: ppt }), /not supported/)
  fs.rmSync(d, { recursive: true, force: true })
})

test('readFileContent: rejects .xlsb (binary sheets inside a zip, not XML)', async () => {
  const d = dir()
  const xlsb = path.join(d, 'a.xlsb')
  // A real-looking zip container: without the explicit rejection this would
  // reach the OOXML extractor and silently yield empty content.
  fs.writeFileSync(xlsb, Buffer.from(zipSync({
    'xl/worksheets/sheet1.bin': strToU8('binary sheet payload')
  })))
  await assert.rejects(() => readFileContent({ filePath: xlsb }), /not supported/)
  fs.rmSync(d, { recursive: true, force: true })
})
