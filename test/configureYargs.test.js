const os = require('os')
const test = require('node:test')
const path = require('path')
const assert = require('node:assert')
const fs = require('fs')

const CONFIG_FILE = path.join(os.homedir(), 'ai-renamer.json')

// Back up any real user config, and always restore it after the tests.
let backup = null
const backupConfig = () => {
  try { backup = fs.readFileSync(CONFIG_FILE, 'utf8') } catch { backup = null }
}
const restoreConfig = () => {
  if (backup === null) {
    try { fs.rmSync(CONFIG_FILE, { force: true }) } catch {}
  } else {
    fs.writeFileSync(CONFIG_FILE, backup)
  }
}

const runYargs = async (args) => {
  backupConfig()
  const originalArgv = process.argv
  process.argv = ['node', 'ai-renamer', ...args]
  // fresh module each time so yargs re-parses
  delete require.cache[require.resolve('../src/configureYargs')]
  const configureYargs = require('../src/configureYargs')
  try {
    return await configureYargs()
  } finally {
    process.argv = originalArgv
    restoreConfig()
  }
}

test('configureYargs: parses --include-subdirectories as boolean true', async () => {
  const { argv } = await runYargs(['/some/path', '--include-subdirectories'])
  assert.strictEqual(argv['include-subdirectories'], true)
})

test('configureYargs: persists provided flags to config', async () => {
  const { config } = await runYargs(['/some/path', '--provider=ollama', '--chars=25'])
  assert.strictEqual(config.defaultProvider, 'ollama')
  assert.strictEqual(config.defaultChars, 25)
})

test('configureYargs: config file is written with 0600 permissions', async () => {
  backupConfig()
  const originalArgv = process.argv
  process.argv = ['node', 'ai-renamer', '/some/path', '--provider=ollama']
  delete require.cache[require.resolve('../src/configureYargs')]
  const configureYargs = require('../src/configureYargs')
  try {
    await configureYargs()
    const mode = fs.statSync(CONFIG_FILE).mode & 0o777
    assert.strictEqual(mode, 0o600)
  } finally {
    process.argv = originalArgv
    restoreConfig()
  }
})
