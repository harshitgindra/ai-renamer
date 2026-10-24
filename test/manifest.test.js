const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

const {
  createManifest,
  settingsFingerprint,
  SAVE_BATCH_SIZE,
  NAMING_PIPELINE_VERSION,
  acquireLock,
  releaseLock
} = require('../src/manifest')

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

test('manifest: legacy v1 entries are treated as already processed (idempotent re-run)', async () => {
  const file = tmpManifest()
  // simulate an old v1 manifest keyed purely by hash (no path in the key)
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    entries: { legacyhash: { newName: 'oldname', originalName: 'x.pdf' } }
  }))
  const m = await createManifest({ manifestFile: file })
  // Hash-only records cannot prove this particular path was already processed.
  assert.strictEqual(m.hasPath('legacyhash', '/anywhere/x.pdf'), false)
  // unknown hashes are still not processed
  assert.strictEqual(m.hasPath('unknownhash', '/anywhere/y.pdf'), false)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: v2 entries still require the same path (duplicates get processed)', async () => {
  const file = tmpManifest()
  const m = await createManifest({ manifestFile: file })
  m.add({ hash: 'v2', absPath: '/folderA/file.pdf', newName: 'invoice', originalName: 'file.pdf' })
  assert.strictEqual(m.hasPath('v2', '/folderA/file.pdf'), true)
  assert.strictEqual(m.hasPath('v2', '/folderB/file.pdf'), false)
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

test('manifest: changing naming settings makes an existing entry eligible again', async () => {
  const file = tmpManifest()
  const original = await createManifest({ manifestFile: file, settings: { model: 'llama', _case: 'kebabCase' } })
  original.add({ hash: 'same', absPath: '/root/a.pdf', newName: 'a', originalName: 'a.pdf' })
  await original.save()
  const sameSettings = await createManifest({ manifestFile: file, settings: { model: 'llama', _case: 'kebabCase' } })
  const changedSettings = await createManifest({ manifestFile: file, settings: { model: 'llama', _case: 'snakeCase' } })
  assert.strictEqual(sameSettings.hasPath('same', '/root/a.pdf'), true)
  assert.strictEqual(changedSettings.hasPath('same', '/root/a.pdf'), false)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: legacy hash entries reuse names but do not claim every path is processed', async () => {
  const file = tmpManifest()
  fs.writeFileSync(file, JSON.stringify({ version: 1, entries: { legacy: { newName: 'oldname' } } }))
  const manifest = await createManifest({ manifestFile: file })
  assert.strictEqual(manifest.hasPath('legacy', '/another/path'), false)
  assert.strictEqual(manifest.getByHash('legacy'), 'oldname')
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: names derived under different settings are NOT reused for duplicates', async () => {
  const file = tmpManifest()
  const original = await createManifest({ manifestFile: file, settings: { model: 'llama', _case: 'kebabCase' } })
  original.add({ hash: 'dup', absPath: '/a/file.pdf', newName: 'old-kebab-name', originalName: 'file.pdf' })
  await original.save()

  const sameSettings = await createManifest({ manifestFile: file, settings: { model: 'llama', _case: 'kebabCase' } })
  assert.strictEqual(sameSettings.getByHash('dup'), 'old-kebab-name')

  const changedSettings = await createManifest({ manifestFile: file, settings: { model: 'llama', _case: 'snakeCase' } })
  assert.strictEqual(changedSettings.getByHash('dup'), undefined,
    'a name produced under old settings must not be reused after settings change')
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: names added during the current run are reusable immediately', async () => {
  const file = tmpManifest()
  const m = await createManifest({ manifestFile: file, settings: { model: 'llama', _case: 'kebabCase' } })
  m.add({ hash: 'live', absPath: '/a/x.pdf', newName: 'fresh-name', originalName: 'x.pdf' })
  assert.strictEqual(m.getByHash('live'), 'fresh-name')
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: pipeline and frame changes invalidate cached recommendations', async () => {
  const base = {
    textModel: 'qwen',
    visionModel: 'llava',
    frames: 3,
    pipelineVersion: NAMING_PIPELINE_VERSION
  }
  assert.notStrictEqual(
    settingsFingerprint(base),
    settingsFingerprint({ ...base, frames: 5 })
  )
  assert.notStrictEqual(
    settingsFingerprint(base),
    settingsFingerprint({ ...base, pipelineVersion: NAMING_PIPELINE_VERSION + 1 })
  )

  const file = tmpManifest()
  const oldPipeline = await createManifest({
    manifestFile: file,
    settings: { ...base, pipelineVersion: NAMING_PIPELINE_VERSION - 1 }
  })
  oldPipeline.add({
    hash: 'pipeline',
    absPath: '/a/file.pdf',
    newName: 'old-name',
    originalName: 'file.pdf'
  })
  await oldPipeline.save()

  const currentPipeline = await createManifest({ manifestFile: file, settings: base })
  assert.strictEqual(currentPipeline.hasPath('pipeline', '/a/file.pdf'), false)
  assert.strictEqual(currentPipeline.getByHash('pipeline'), undefined)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: saveIfDue batches writes until SAVE_BATCH_SIZE adds are pending', async () => {
  const file = tmpManifest()
  const m = await createManifest({ manifestFile: file })

  for (let i = 0; i < SAVE_BATCH_SIZE - 1; i++) {
    m.add({ hash: `h${i}`, absPath: `/a/${i}`, newName: `n${i}`, originalName: `o${i}` })
    await m.saveIfDue()
  }
  assert.strictEqual(fs.existsSync(file), false, 'no write before the batch threshold')

  m.add({ hash: 'last', absPath: '/a/last', newName: 'n', originalName: 'o' })
  await m.saveIfDue()
  assert.ok(fs.existsSync(file), 'write once the threshold is reached')
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.strictEqual(Object.keys(parsed.entries).length, SAVE_BATCH_SIZE)

  // counter reset: the next add alone must not trigger another write
  m.add({ hash: 'extra', absPath: '/a/extra', newName: 'n', originalName: 'o' })
  await m.saveIfDue()
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).entries['extra:/a/extra'], undefined)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: flush persists pending adds and is a no-op when clean', async () => {
  const file = tmpManifest()
  const m = await createManifest({ manifestFile: file })

  await m.flush()
  assert.strictEqual(fs.existsSync(file), false, 'flush with nothing pending writes nothing')

  m.add({ hash: 'p', absPath: '/a/p', newName: 'n', originalName: 'o' })
  await m.flush()
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).entries['p:/a/p'])

  const mtime = fs.statSync(file).mtimeMs
  await m.flush() // clean again -> no rewrite
  assert.strictEqual(fs.statSync(file).mtimeMs, mtime)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: fails if lock cannot be acquired instead of writing unlocked', async () => {
  const file = tmpManifest()
  // A lock held by a LIVE holder on this host must never be stolen. Write a
  // well-formed lock naming the current (alive) process so holderIsAlive keeps
  // it; small lockOptions keep the retry budget short so the test is fast.
  const manifest = await createManifest({
    manifestFile: file,
    lockOptions: { maxAttempts: 5, maxBackoffMs: 20, staleFallbackMs: 60000 }
  })
  fs.writeFileSync(`${file}.lock`, JSON.stringify({ pid: process.pid, host: require('os').hostname(), createdAt: Date.now() }))
  const start = Date.now()
  await assert.rejects(() => manifest.save(), /Could not acquire manifest lock/)
  // It must have retried (waited) rather than failing on the first attempt.
  assert.ok(Date.now() - start >= 40, 'should back off and retry before giving up')
  // The live holder's lock must be left intact, not stolen.
  assert.strictEqual(fs.existsSync(`${file}.lock`), true)
  fs.rmSync(`${file}.lock`, { force: true })
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: steals a lock whose holder PID is provably dead', async () => {
  const file = tmpManifest()
  const lockPath = `${file}.lock`
  // A dead local holder: pick a PID that doesn't exist. 2^31-1 is never a live
  // PID on these platforms; guard with a quick liveness probe in case it is.
  let deadPid = 2147483646
  try { process.kill(deadPid, 0); deadPid = 999999 } catch (e) { /* not alive, good */ }
  fs.writeFileSync(lockPath, JSON.stringify({ pid: deadPid, host: os.hostname(), createdAt: Date.now() }))

  // Should steal the stale lock quickly and succeed.
  const token = await acquireLock(lockPath, { maxAttempts: 5, maxBackoffMs: 20 })
  assert.ok(token, 'lock from a dead holder should be stealable')
  // The lock on disk is now ours.
  assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), token)
  await releaseLock(lockPath, token)
  assert.strictEqual(fs.existsSync(lockPath), false)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: releaseLock does not delete a lock stolen by another writer', async () => {
  const file = tmpManifest()
  const lockPath = `${file}.lock`
  const myToken = JSON.stringify({ pid: process.pid, host: os.hostname(), createdAt: Date.now() })
  // Simulate: we once held the lock, but it was stolen and another writer now
  // owns it (different token on disk). Our release must be a no-op.
  const otherToken = JSON.stringify({ pid: process.pid + 1, host: os.hostname(), createdAt: Date.now() })
  fs.writeFileSync(lockPath, otherToken)
  await releaseLock(lockPath, myToken)
  assert.strictEqual(fs.existsSync(lockPath), true, 'must not delete a lock we no longer own')
  assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), otherToken)
  fs.rmSync(lockPath, { force: true })
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})

test('manifest: parallel writers preserve every entry (no lost updates)', async () => {
  const file = tmpManifest()
  const WRITERS = 8
  const PER_WRITER = 10

  // Each writer is its own manifest instance (as separate processes/runs
  // would be), racing to save overlapping-in-time batches to one file.
  const runWriter = async (w) => {
    const m = await createManifest({
      manifestFile: file,
      lockOptions: { maxAttempts: 200, maxBackoffMs: 50, staleFallbackMs: 60000 }
    })
    for (let i = 0; i < PER_WRITER; i++) {
      m.add({ hash: `w${w}-h${i}`, absPath: `/w${w}/f${i}`, newName: `n${w}-${i}`, originalName: `o${w}-${i}` })
      await m.save() // force a write on every add to maximize contention
    }
  }

  await Promise.all(Array.from({ length: WRITERS }, (_, w) => runWriter(w)))

  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  const keys = Object.keys(parsed.entries)
  assert.strictEqual(keys.length, WRITERS * PER_WRITER, `expected ${WRITERS * PER_WRITER} entries, got ${keys.length}`)
  for (let w = 0; w < WRITERS; w++) {
    for (let i = 0; i < PER_WRITER; i++) {
      assert.ok(parsed.entries[`w${w}-h${i}:/w${w}/f${i}`], `entry w${w}-h${i} must survive`)
    }
  }
  // No lock file left behind after all writers finish.
  assert.strictEqual(fs.existsSync(`${file}.lock`), false)
  fs.rmSync(path.dirname(file), { recursive: true, force: true })
})
