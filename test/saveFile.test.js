const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert/strict')
const fs = require('fs')

const saveFile = require('../src/saveFile')
const { chooseTargetName } = saveFile

const mkdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'savefile-'))

test('saveFile: renames a file to a safe name without overwriting an existing path', async () => {
  const dir = mkdir()
  const src = path.join(dir, 'orig.txt')
  fs.writeFileSync(src, 'x')
  assert.strictEqual(await saveFile({ ext: '.txt', newName: 'report', filePath: src }), 'report.txt')
  assert.ok(fs.existsSync(path.join(dir, 'report.txt')))
  assert.ok(!fs.existsSync(src))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('saveFile: no-op when already correctly named', async () => {
  const dir = mkdir()
  const src = path.join(dir, 'report.txt')
  fs.writeFileSync(src, 'x')
  assert.strictEqual(await saveFile({ ext: '.txt', newName: 'report', filePath: src }), 'report.txt')
  assert.ok(!fs.existsSync(path.join(dir, 'report1.txt')))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('saveFile: appends counter on collision and leaves existing file intact', async () => {
  const dir = mkdir()
  fs.writeFileSync(path.join(dir, 'report.txt'), 'existing')
  const src = path.join(dir, 'orig.txt')
  fs.writeFileSync(src, 'new')
  assert.strictEqual(await saveFile({ ext: '.txt', newName: 'report', filePath: src }), 'report1.txt')
  assert.strictEqual(fs.readFileSync(path.join(dir, 'report.txt'), 'utf8'), 'existing')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('saveFile: sanitizes traversal and Windows reserved names', async () => {
  const dir = mkdir()
  const src = path.join(dir, 'orig.txt')
  fs.writeFileSync(src, 'x')
  const result = await saveFile({ ext: '.txt', newName: '../CON', filePath: src })
  assert.strictEqual(result, 'CON_file.txt')
  assert.ok(fs.existsSync(path.join(dir, result)))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('saveFile: preview target selection agrees with collision naming', async () => {
  const dir = mkdir()
  const src = path.join(dir, 'orig.txt')
  fs.writeFileSync(src, 'x')
  fs.writeFileSync(path.join(dir, 'report.txt'), 'existing')
  assert.strictEqual(await chooseTargetName({ ext: '.txt', newName: 'report', filePath: src }), 'report1.txt')
  fs.rmSync(dir, { recursive: true, force: true })
})

test('saveFile: refuses unsupported hardlinks rather than unsafe rename fallback', async () => {
  const dir = mkdir()
  const src = path.join(dir, 'orig.txt')
  fs.writeFileSync(src, 'x')
  const originalLink = fs.promises.link
  fs.promises.link = async () => { const err = new Error('unsupported'); err.code = 'EPERM'; throw err }
  try {
    assert.strictEqual(await saveFile({ ext: '.txt', newName: 'report', filePath: src }), null)
    assert.ok(fs.existsSync(src))
    assert.ok(!fs.existsSync(path.join(dir, 'report.txt')))
  } finally {
    fs.promises.link = originalLink
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('saveFile: returns null on missing source', async () => {
  assert.strictEqual(await saveFile({ ext: '.txt', newName: 'x', filePath: '/no/such/orig.txt' }), null)
})

test('saveFile: detects an alias to the same inode as already named', async () => {
  const dir = mkdir()
  const src = path.join(dir, 'Report.txt')
  const alias = path.join(dir, 'report-alias.txt')
  fs.writeFileSync(src, 'same file')
  try {
    fs.linkSync(src, alias)
    assert.strictEqual(await saveFile({ ext: '.txt', newName: 'Report', filePath: src }), 'Report.txt')
    assert.ok(fs.existsSync(alias))
    assert.ok(fs.existsSync(src))
  } catch (err) {
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(err.code)) throw err
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
