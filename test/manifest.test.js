const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

const { createManifest } = require('../src/manifest')

const tmpManifest = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-')), 'm.json')

test('manifest: add/has/get and persistence across loads', async () => {
  const file = tmpManifest()
  const m1 = await createManifest({ manifestFile: file })
  assert.strictEqual(m1.has('hash1'), false)
  m1.add({ hash: 'hash1', newName: 'a.txt', originalName: 'o.txt' })
  assert.strictEqual(m1.has('hash1'), true)
  assert.strictEqual(m1.get('hash1').newName, 'a.txt')
  await m1.save()

  // reload from disk
  const m2 = await createManifest({ manifestFile: file })
  assert.strictEqual(m2.has('hash1'), true)
  assert.strictEqual(m2.get('hash1').originalName, 'o.txt')
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: written file is valid JSON with entries', async () => {
  const file = tmpManifest()
  const m = await createManifest({ manifestFile: file })
  m.add({ hash: 'h', newName: 'n', originalName: 'o' })
  await m.save()
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.ok(parsed.entries.h)
  assert.strictEqual(parsed.version, 1)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: corrupt file is tolerated (starts fresh)', async () => {
  const file = tmpManifest()
  fs.writeFileSync(file, 'not-json{{{')
  const m = await createManifest({ manifestFile: file })
  assert.strictEqual(m.has('anything'), false)
  m.add({ hash: 'x', newName: 'n', originalName: 'o' })
  await m.save()
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.ok(parsed.entries.x)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: concurrent saves merge instead of clobbering', async () => {
  const file = tmpManifest()
  const mA = await createManifest({ manifestFile: file })
  const mB = await createManifest({ manifestFile: file })

  mA.add({ hash: 'A', newName: 'a', originalName: 'oa' })
  await mA.save()

  mB.add({ hash: 'B', newName: 'b', originalName: 'ob' })
  await mB.save() // should merge A + B, not overwrite A

  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.ok(parsed.entries.A, 'entry A should survive concurrent save')
  assert.ok(parsed.entries.B, 'entry B should be written')
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: save() does not leave a lock file behind', async () => {
  const file = tmpManifest()
  const m = await createManifest({ manifestFile: file })
  m.add({ hash: 'z', newName: 'n', originalName: 'o' })
  await m.save()
  assert.strictEqual(fs.existsSync(`${file}.lock`), false)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})
