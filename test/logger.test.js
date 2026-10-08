const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert/strict')
const fs = require('fs')
const logger = require('../src/logger')

test('logger: reset() zeroes counters', () => {
  logger.reset()
  logger.success('done')
  logger.preview('planned')
  logger.skip('skip')
  logger.error('error')
  logger.reset()
  assert.deepStrictEqual(logger.stats, { renamed: 0, wouldRename: 0, skipped: 0, errors: 0 })
})

test('logger: preview increments only wouldRename', () => {
  logger.reset()
  logger.preview('proposed')
  assert.strictEqual(logger.stats.wouldRename, 1)
  assert.strictEqual(logger.stats.renamed, 0)
})

test('logger: appends to a configured log file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logger-'))
  const file = path.join(dir, 'run.log')
  logger.setLogFile(file)
  logger.info('hello')
  assert.match(fs.readFileSync(file, 'utf8'), /hello/)
  logger.setLogFile(null)
  fs.rmSync(dir, { recursive: true, force: true })
})
