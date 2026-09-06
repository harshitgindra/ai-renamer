const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

const logger = require('../src/logger')

test('logger: reset() zeroes the stats', () => {
  logger.success('one')
  logger.skip('two')
  logger.error('three')
  assert.ok(logger.stats.renamed >= 1)
  logger.reset()
  assert.deepStrictEqual(
    { r: logger.stats.renamed, s: logger.stats.skipped, e: logger.stats.errors },
    { r: 0, s: 0, e: 0 }
  )
})

test('logger: counters increment for each level', () => {
  logger.reset()
  logger.success('a')
  logger.success('b')
  logger.skip('c')
  logger.error('d')
  assert.strictEqual(logger.stats.renamed, 2)
  assert.strictEqual(logger.stats.skipped, 1)
  assert.strictEqual(logger.stats.errors, 1)
})

test('logger: writes to a log file when set', () => {
  const tmp = path.join(os.tmpdir(), `logger-test-${Date.now()}.log`)
  logger.setLogFile(tmp)
  logger.info('hello file')
  const contents = fs.readFileSync(tmp, 'utf8')
  assert.match(contents, /\[INFO\] hello file/)
  assert.match(contents, /\d{4}-\d{2}-\d{2}T/) // ISO timestamp
  logger.setLogFile(null)
  fs.rmSync(tmp, { force: true })
})

test('logger: never throws when log file path is invalid', () => {
  logger.setLogFile('/nonexistent-dir-xyz/none.log')
  assert.doesNotThrow(() => logger.info('should not crash'))
  logger.setLogFile(null)
})
