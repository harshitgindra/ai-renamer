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

test('configureYargs: flags apply to the run but are NOT persisted without --save-defaults', async () => {
  backupConfig()
  const originalArgv = process.argv
  process.argv = ['node', 'ai-renamer', '/some/path', '--provider=ollama', '--chars=25']
  delete require.cache[require.resolve('../src/configureYargs')]
  const configureYargs = require('../src/configureYargs')
  try {
    fs.rmSync(CONFIG_FILE, { force: true })
    const { config } = await configureYargs()
    assert.strictEqual(config.defaultProvider, 'ollama')
    assert.strictEqual(config.defaultChars, 25)
    assert.strictEqual(fs.existsSync(CONFIG_FILE), false, 'config must not be written without --save-defaults')
  } finally {
    process.argv = originalArgv
    restoreConfig()
  }
})

test('configureYargs: --save-defaults persists provided flags to config', async () => {
  backupConfig()
  const originalArgv = process.argv
  process.argv = ['node', 'ai-renamer', '/some/path', '--provider=ollama', '--chars=25', '--save-defaults']
  delete require.cache[require.resolve('../src/configureYargs')]
  const configureYargs = require('../src/configureYargs')
  try {
    const { config } = await configureYargs()
    assert.strictEqual(config.defaultProvider, 'ollama')
    assert.strictEqual(config.defaultChars, 25)
    const onDisk = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
    assert.strictEqual(onDisk.defaultProvider, 'ollama')
    assert.strictEqual(onDisk.defaultChars, 25)
  } finally {
    process.argv = originalArgv
    restoreConfig()
  }
})

test('configureYargs: --api-key is used for the run but never persisted', async () => {
  backupConfig()
  const originalArgv = process.argv
  // --save-defaults forces a config write; the key must be excluded even then
  process.argv = ['node', 'ai-renamer', '/p', '--api-key=sk-secret', '--provider=openai', '--save-defaults']
  delete require.cache[require.resolve('../src/configureYargs')]
  const configureYargs = require('../src/configureYargs')
  try {
    const { config } = await configureYargs()
    assert.strictEqual(config.defaultApiKey, 'sk-secret', 'key available in-memory for this run')
    const onDisk = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
    assert.strictEqual(onDisk.defaultApiKey, undefined, 'key must not be written to disk')
    assert.strictEqual(onDisk.defaultProvider, 'openai')
  } finally {
    process.argv = originalArgv
    restoreConfig()
  }
})

test('configureYargs: a previously stored key is preserved on save and removable with --clear-api-key', async () => {
  backupConfig()
  const originalArgv = process.argv
  delete require.cache[require.resolve('../src/configureYargs')]
  const configureYargs = require('../src/configureYargs')
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({ defaultApiKey: 'sk-old', defaultProvider: 'openai' }))

    // unrelated flag change -> stored key survives the rewrite
    process.argv = ['node', 'ai-renamer', '/p', '--chars=30', '--save-defaults']
    await configureYargs()
    assert.strictEqual(JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')).defaultApiKey, 'sk-old')

    // explicit clear -> removed
    process.argv = ['node', 'ai-renamer', '/p', '--clear-api-key']
    const { config } = await configureYargs()
    assert.strictEqual(config.defaultApiKey, undefined)
    assert.strictEqual(JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')).defaultApiKey, undefined)
  } finally {
    process.argv = originalArgv
    restoreConfig()
  }
})

test('configureYargs: --save-defaults persists every supported flag', async () => {
  backupConfig()
  const originalArgv = process.argv
  process.argv = ['node', 'ai-renamer', '/p',
    '--provider=ollama', '--base-url=http://127.0.0.1:9999', '--model=llava:13b',
    '--text-model=qwen2.5:14b', '--vision-model=llava:13b',
    '--frames=5', '--case=snakeCase', '--chars=30', '--language=Turkish',
    '--include-subdirectories', '--custom-prompt=focus on titles',
    '--min-confidence=0.7', '--review', '--save-defaults']
  delete require.cache[require.resolve('../src/configureYargs')]
  const configureYargs = require('../src/configureYargs')
  try {
    await configureYargs()
    const onDisk = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
    assert.strictEqual(onDisk.defaultProvider, 'ollama')
    assert.strictEqual(onDisk.defaultBaseURL, 'http://127.0.0.1:9999')
    assert.strictEqual(onDisk.defaultModel, 'llava:13b')
    assert.strictEqual(onDisk.defaultTextModel, 'qwen2.5:14b')
    assert.strictEqual(onDisk.defaultVisionModel, 'llava:13b')
    assert.strictEqual(onDisk.defaultFrames, 5)
    assert.strictEqual(onDisk.defaultCase, 'snakeCase')
    assert.strictEqual(onDisk.defaultChars, 30)
    assert.strictEqual(onDisk.defaultLanguage, 'Turkish')
    assert.strictEqual(onDisk.defaultIncludeSubdirectories, true)
    assert.strictEqual(onDisk.defaultCustomPrompt, 'focus on titles')
    assert.strictEqual(onDisk.defaultMinConfidence, 0.7)
    assert.strictEqual(onDisk.defaultReview, undefined)
  } finally {
    process.argv = originalArgv
    restoreConfig()
  }
})

test('configureYargs: config file is written with 0600 permissions', async () => {
  backupConfig()
  const originalArgv = process.argv
  process.argv = ['node', 'ai-renamer', '/some/path', '--provider=ollama', '--save-defaults']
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
