const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')
const fsp = require('fs').promises

const hashFile = require('../src/hashFile')

const tmpFile = (name, contents) => {
  const p = path.join(os.tmpdir(), `hash-${Date.now()}-${name}`)
  fs.writeFileSync(p, contents)
  return p
}

test('hashFile: identical content yields identical hash', async () => {
  const a = tmpFile('a.txt', 'same content')
  const b = tmpFile('b.txt', 'same content')
  const [ha, hb] = await Promise.all([
    hashFile({ filePath: a }),
    hashFile({ filePath: b })
  ])
  assert.strictEqual(ha, hb)
  assert.match(ha, /^[a-f0-9]{64}$/)
  fs.rmSync(a); fs.rmSync(b)
})

test('hashFile: different content yields different hash', async () => {
  const a = tmpFile('a.txt', 'content one')
  const b = tmpFile('b.txt', 'content two')
  const ha = await hashFile({ filePath: a })
  const hb = await hashFile({ filePath: b })
  assert.notStrictEqual(ha, hb)
  fs.rmSync(a); fs.rmSync(b)
})

test('hashFile: hash is stable after a rename (content-based)', async () => {
  const a = tmpFile('a.txt', 'stable content')
  const h1 = await hashFile({ filePath: a })
  const renamed = a + '.renamed'
  await fsp.rename(a, renamed)
  const h2 = await hashFile({ filePath: renamed })
  assert.strictEqual(h1, h2)
  fs.rmSync(renamed)
})

test('hashFile: rejects for a missing file', async () => {
  await assert.rejects(() => hashFile({ filePath: '/no/such/file.xyz' }))
})
