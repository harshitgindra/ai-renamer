const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

const deleteDirectory = require('../src/deleteDirectory')

test('deleteDirectory: removes a nested directory tree', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deldir-'))
  fs.mkdirSync(path.join(root, 'sub'))
  fs.writeFileSync(path.join(root, 'a.txt'), 'a')
  fs.writeFileSync(path.join(root, 'sub', 'b.txt'), 'b')
  await deleteDirectory({ folderPath: root })
  assert.strictEqual(fs.existsSync(root), false)
})

test('deleteDirectory: no error when directory is absent', async () => {
  await assert.doesNotReject(() =>
    deleteDirectory({ folderPath: path.join(os.tmpdir(), 'does-not-exist-xyz') })
  )
})
