const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

// fileTypesConfig caches on first load and reads a fixed config file, so we
// test it against a temp config by pointing the module's CONFIG_PATH via a
// fresh require after writing a temp file. Since CONFIG_PATH is fixed, we
// instead test the loader logic through isProcessableFile with the real
// config, plus normalize() directly.
const { normalize } = require('../src/fileTypesConfig')

test('normalize: adds leading dot and lowercases', () => {
  assert.strictEqual(normalize('PDF'), '.pdf')
  assert.strictEqual(normalize('.PNG'), '.png')
  assert.strictEqual(normalize(' .DocX '), '.docx')
})

test('normalize: returns null for empty input', () => {
  assert.strictEqual(normalize(''), null)
  assert.strictEqual(normalize(null), null)
  assert.strictEqual(normalize(undefined), null)
})

test('isProcessableFile: allows configured types, rejects others', () => {
  const isProcessableFile = require('../src/isProcessableFile')
  assert.strictEqual(isProcessableFile({ filePath: 'a.pdf' }), true)
  assert.strictEqual(isProcessableFile({ filePath: 'a.docx' }), true)
  assert.strictEqual(isProcessableFile({ filePath: 'a.png' }), true)
  assert.strictEqual(isProcessableFile({ filePath: 'a.mp4' }), true)
  assert.strictEqual(isProcessableFile({ filePath: 'a.txt' }), false)
  assert.strictEqual(isProcessableFile({ filePath: 'a.js' }), false)
  assert.strictEqual(isProcessableFile({ filePath: 'a.zip' }), false)
  assert.strictEqual(isProcessableFile({ filePath: 'noext' }), false)
})

test('isProcessableFile: legacy binary Office formats are NOT processable', () => {
  const isProcessableFile = require('../src/isProcessableFile')
  for (const f of ['a.xls', 'a.xlt', 'a.ppt', 'a.pps', 'a.pot']) {
    assert.strictEqual(isProcessableFile({ filePath: f }), false, `${f} should be skipped`)
  }
  // but modern OOXML and legacy Word are still processable
  for (const f of ['a.xlsx', 'a.pptx', 'a.doc', 'a.dot']) {
    assert.strictEqual(isProcessableFile({ filePath: f }), true, `${f} should be processable`)
  }
})

test('isProcessableFile: is case-insensitive', () => {
  const isProcessableFile = require('../src/isProcessableFile')
  assert.strictEqual(isProcessableFile({ filePath: 'REPORT.PDF' }), true)
})

// Verify the shipped config actually contains the promised groups.
test('file-types.config.json includes videos, microsoft, pdf, images', () => {
  const cfg = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'file-types.config.json'), 'utf8')
  )
  assert.ok(cfg.process.videos.includes('.mp4'))
  assert.ok(cfg.process.microsoft.includes('.docx'))
  assert.ok(cfg.process.pdf.includes('.pdf'))
  assert.ok(cfg.process.images.includes('.png'))
})

test('temp dir helper sanity (os.tmpdir is absolute)', () => {
  assert.ok(path.isAbsolute(os.tmpdir()))
})

test('globToRegExp: matches * and ? wildcards, escapes dots', () => {
  const { globToRegExp } = require('../src/fileTypesConfig')
  assert.ok(globToRegExp('readme.*').test('readme.md'))
  assert.ok(globToRegExp('readme.*').test('README.TXT')) // case-insensitive
  assert.ok(globToRegExp('index.*').test('index.html'))
  assert.ok(!globToRegExp('index.*').test('myindex.html')) // anchored
  assert.ok(globToRegExp('file?.png').test('file1.png'))
  assert.ok(!globToRegExp('file?.png').test('file10.png'))
  // dot is literal, not "any char"
  assert.ok(!globToRegExp('a.b').test('axb'))
})

test('isIgnoredName: exact names (case-insensitive) are ignored', () => {
  const { isIgnoredName } = require('../src/fileTypesConfig')
  assert.strictEqual(isIgnoredName('package.json'), true)
  assert.strictEqual(isIgnoredName('PACKAGE.JSON'), true)
  assert.strictEqual(isIgnoredName('Thumbs.db'), true)
  assert.strictEqual(isIgnoredName('Dockerfile'), true)
})

test('isIgnoredName: glob patterns are ignored', () => {
  const { isIgnoredName } = require('../src/fileTypesConfig')
  assert.strictEqual(isIgnoredName('readme.md'), true)
  assert.strictEqual(isIgnoredName('LICENSE.txt'), true)
  assert.strictEqual(isIgnoredName('index.html'), true)
  assert.strictEqual(isIgnoredName('favicon.ico'), true)
})

test('isIgnoredName: normal document names are NOT ignored', () => {
  const { isIgnoredName } = require('../src/fileTypesConfig')
  assert.strictEqual(isIgnoredName('quarterly-report.pdf'), false)
  assert.strictEqual(isIgnoredName('vacation.png'), false)
  assert.strictEqual(isIgnoredName(''), false)
})
