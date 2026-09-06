const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

const saveFile = require('../src/saveFile')

const mkdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'savefile-'))

test('saveFile: renames a file to the new name', async () => {
  const dir = mkdir()
  const src = path.join(dir, 'orig.txt')
  fs.writeFileSync(src, 'x')
  const result = await saveFile({ ext: '.txt', newName: 'report', filePath: src })
  assert.strictEqual(result, 'report.txt')
  assert.ok(fs.existsSync(path.join(dir, 'report.txt')))
  assert.ok(!fs.existsSync(src))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('saveFile: no-op when already correctly named (idempotent)', async () => {
  const dir = mkdir()
  const src = path.join(dir, 'report.txt')
  fs.writeFileSync(src, 'x')
  const result = await saveFile({ ext: '.txt', newName: 'report', filePath: src })
  assert.strictEqual(result, 'report.txt')
  assert.ok(fs.existsSync(src))
  // must NOT create report1.txt
  assert.ok(!fs.existsSync(path.join(dir, 'report1.txt')))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('saveFile: appends counter on genuine collision with another file', async () => {
  const dir = mkdir()
  fs.writeFileSync(path.join(dir, 'report.txt'), 'existing')
  const src = path.join(dir, 'orig.txt')
  fs.writeFileSync(src, 'new')
  const result = await saveFile({ ext: '.txt', newName: 'report', filePath: src })
  assert.strictEqual(result, 'report1.txt')
  assert.ok(fs.existsSync(path.join(dir, 'report1.txt')))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('saveFile: sanitises Windows reserved names', async () => {
  const dir = mkdir()
  const src = path.join(dir, 'orig.txt')
  fs.writeFileSync(src, 'x')
  const result = await saveFile({ ext: '.txt', newName: 'CON', filePath: src })
  assert.strictEqual(result, 'CON_file.txt')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('saveFile: returns null on error (nonexistent source)', async () => {
  const result = await saveFile({ ext: '.txt', newName: 'x', filePath: '/no/such/orig.txt' })
  assert.strictEqual(result, null)
})
