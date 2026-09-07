const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

const { createManifest } = require('../src/manifest')

const tmpManifest = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-')), 'm.json')

test('manifest: hasPath/getByHash and persistence across loads', async () => {
  const file = tmpManifest()
  const m1 = await createManifest({ manifestFile: file })
  assert.strictEqual(m1.hasPath('hash1', '/a/x.txt'), false)
  m1.add({ hash: 'hash1', absPath: '/a/x.txt', newName: 'report', originalName: 'o.txt' })
  assert.strictEqual(m1.hasPath('hash1', '/a/x.txt'), true)
  assert.strictEqual(m1.getByHash('hash1'), 'report')
  await m1.save()

  // reload from disk
  const m2 = await createManifest({ manifestFile: file })
  assert.strictEqual(m2.hasPath('hash1', '/a/x.txt'), true)
  assert.strictEqual(m2.getByHash('hash1'), 'report')
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: same content at a different path is NOT marked processed', async () => {
  const file = tmpManifest()
  const m = await createManifest({ manifestFile: file })
  m.add({ hash: 'dup', absPath: '/folderA/file.pdf', newName: 'invoice', originalName: 'file.pdf' })
  // same hash, different path -> hasPath false (so it will be processed)
  assert.strictEqual(m.hasPath('dup', '/folderB/file.pdf'), false)
  // but the name can be reused for the duplicate
  assert.strictEqual(m.getByHash('dup'), 'invoice')
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: written file is valid JSON (version 2) with entries', async () => {
  const file = tmpManifest()
  const m = await createManifest({ manifestFile: file })
  m.add({ hash: 'h', absPath: '/p/n.txt', newName: 'n', originalName: 'o' })
  await m.save()
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.ok(parsed.entries['h:/p/n.txt'])
  assert.strictEqual(parsed.version, 2)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: reads legacy v1 entries for name reuse', async () => {
  const file = tmpManifest()
  // simulate an old v1 manifest keyed purely by hash
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    entries: { legacyhash: { newName: 'oldname', originalName: 'x.pdf' } }
  }))
  const m = await createManifest({ manifestFile: file })
  assert.strictEqual(m.getByHash('legacyhash'), 'oldname')
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: corrupt file is tolerated (starts fresh)', async () => {
  const file = tmpManifest()
  fs.writeFileSync(file, 'not-json{{{')
  const m = await createManifest({ manifestFile: file })
  assert.strictEqual(m.hasPath('anything', '/a'), false)
  m.add({ hash: 'x', absPath: '/a/x', newName: 'n', originalName: 'o' })
  await m.save()
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.ok(parsed.entries['x:/a/x'])
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: concurrent saves merge instead of clobbering', async () => {
  const file = tmpManifest()
  const mA = await createManifest({ manifestFile: file })
  const mB = await createManifest({ manifestFile: file })

  mA.add({ hash: 'A', absPath: '/a', newName: 'a', originalName: 'oa' })
  await mA.save()

  mB.add({ hash: 'B', absPath: '/b', newName: 'b', originalName: 'ob' })
  await mB.save() // should merge A + B, not overwrite A

  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.ok(parsed.entries['A:/a'], 'entry A should survive concurrent save')
  assert.ok(parsed.entries['B:/b'], 'entry B should be written')
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: save() does not leave a lock file behind', async () => {
  const file = tmpManifest()
  const m = await createManifest({ manifestFile: file })
  m.add({ hash: 'z', absPath: '/z', newName: 'n', originalName: 'o' })
  await m.save()
  assert.strictEqual(fs.existsSync(`${file}.lock`), false)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})
