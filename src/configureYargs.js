const os = require('os')
const path = require('path')
const yargs = require('yargs')
const fs = require('fs').promises
const { hideBin } = require('yargs/helpers')

const logger = require('./logger')
const { validateBaseUrl } = require('./endpointSecurity')

const CONFIG_FILE = path.join(os.homedir(), 'ai-renamer.json')

const loadConfig = async () => {
  try {
    const data = await fs.readFile(CONFIG_FILE, 'utf8')
    return JSON.parse(data)
  } catch (err) {
    return {}
  }
}

const saveConfig = async ({ config }) => {
  const temporaryFile = `${CONFIG_FILE}.${process.pid}.tmp`
  await fs.writeFile(temporaryFile, JSON.stringify(config, null, 2), { mode: 0o600 })
  try {
    await fs.chmod(temporaryFile, 0o600)
    await fs.rename(temporaryFile, CONFIG_FILE)
  } catch (err) {
    await fs.rm(temporaryFile, { force: true }).catch(() => {})
    throw err
  }
}

module.exports = async () => {
  const config = await loadConfig()

  const argv = yargs(hideBin(process.argv))
    .option('help', {
      alias: 'h',
      type: 'boolean',
      description: 'Show help'
    })
    .option('provider', {
      alias: 'p',
      type: 'string',
      description: 'Set the provider (e.g. ollama, openai, lm-studio)'
    })
    .option('api-key', {
      alias: 'a',
      type: 'string',
      description: 'Set the API key for this run if you\'re using openai as provider (not saved; prefer OPENAI_API_KEY)'
    })
    .option('clear-api-key', {
      type: 'boolean',
      description: 'Remove the saved API key from the local config'
    })
    .option('base-url', {
      alias: 'u',
      type: 'string',
      description: 'Set the API base URL (e.g. http://127.0.0.1:11434 for ollama)'
    })
    .option('model', {
      alias: 'm',
      type: 'string',
      description: 'Set the model to use (e.g. gemma2, llama3, gpt-4o)'
    })
    .option('text-model', {
      type: 'string',
      description: 'Set the model used for documents and other text files'
    })
    .option('vision-model', {
      type: 'string',
      description: 'Set the vision model used for images and videos'
    })
    .option('frames', {
      alias: 'f',
      type: 'number',
      description: 'Set the maximum number of frames to extract from videos (e.g. 3, 5, 10)'
    })
    .option('case', {
      alias: 'c',
      type: 'string',
      description: 'Set the case style (e.g. camelCase, pascalCase, snakeCase, kebabCase)'
    })
    .option('chars', {
      alias: 'x',
      type: 'number',
      description: 'Set the maximum number of characters in the new filename (e.g. 25)'
    })
    .option('language', {
      alias: 'l',
      type: 'string',
      description: 'Set the output language (e.g. English, Turkish)'
    })
    .option('include-subdirectories', {
      alias: 's',
      type: 'boolean',
      description: 'Include files in subdirectories when processing'
    })
    .option('custom-prompt', {
      alias: 'r',
      type: 'string',
      description: 'Add a custom prompt to the LLM (e.g. "Only describe the background")'
    })
    .option('min-confidence', {
      type: 'number',
      description: 'Skip recommendations below this confidence from 0 to 1'
    })
    .option('review', {
      type: 'boolean',
      description: 'Interactively accept, choose, edit, or skip recommendations'
    })
    .option('dry-run', {
      alias: 'd',
      type: 'boolean',
      description: 'Preview new names without renaming any files'
    })
    .option('log-file', {
      alias: 'g',
      type: 'string',
      description: 'Append structured logs to the given file path'
    })
    .option('force', {
      alias: 'F',
      type: 'boolean',
      description: 'Re-process files even if already in the manifest'
    })
    .option('manifest-file', {
      alias: 'M',
      type: 'string',
      description: 'Path to the processed-files manifest (default: ~/.ai-renamer-manifest.json)'
    })
    .option('save-defaults', {
      type: 'boolean',
      description: 'Persist the flags from this invocation as defaults in ~/ai-renamer.json'
    }).argv

  if (argv.help) {
    yargs.showHelp()
    process.exit(0)
  }

  // Flags apply to the current run only; they are persisted as defaults in
  // ~/ai-renamer.json only when --save-defaults is passed, so a one-off flag
  // (e.g. an experimental --custom-prompt) can't silently change every future
  // run. --clear-api-key is the exception: it's an explicit config mutation.
  let flagsProvided = false
  let configChanged = false

  // API keys are never written to disk: ~/ai-renamer.json is plaintext.
  // A key already stored by an older version keeps working (and is preserved
  // on save) until the user removes it with --clear-api-key.
  const storedApiKey = config.defaultApiKey
  if (storedApiKey && !argv['clear-api-key']) {
    logger.warn(`A plaintext API key is stored in ${CONFIG_FILE}; prefer OPENAI_API_KEY and run --clear-api-key to remove it`)
  }

  if (argv.provider) {
    config.defaultProvider = argv.provider
    flagsProvided = true
  }

  if (argv['api-key']) {
    logger.warn('API keys passed via --api-key apply to this run only and are not saved; prefer OPENAI_API_KEY')
    config.defaultApiKey = argv['api-key']
  }

  if (argv['clear-api-key']) {
    delete config.defaultApiKey
    configChanged = true
  }

  if (process.env.OPENAI_API_KEY && !argv['clear-api-key']) config.defaultApiKey = process.env.OPENAI_API_KEY

  if (argv['base-url']) {
    const provider = argv.provider || config.defaultProvider || 'lm-studio'
    config.defaultBaseURL = validateBaseUrl(argv['base-url'], { provider })
    flagsProvided = true
  }

  if (argv.model) {
    config.defaultModel = argv.model
    flagsProvided = true
  }

  if (argv['text-model']) {
    config.defaultTextModel = argv['text-model']
    flagsProvided = true
  }

  if (argv['vision-model']) {
    config.defaultVisionModel = argv['vision-model']
    flagsProvided = true
  }

  if (argv.frames) {
    config.defaultFrames = argv.frames
    flagsProvided = true
  }

  if (argv.case) {
    config.defaultCase = argv.case
    flagsProvided = true
  }

  if (argv.chars) {
    config.defaultChars = argv.chars
    flagsProvided = true
  }

  if (argv.language) {
    config.defaultLanguage = argv.language
    flagsProvided = true
  }

  if (argv['include-subdirectories'] !== undefined) {
    config.defaultIncludeSubdirectories = argv['include-subdirectories']
    flagsProvided = true
  }

  if (argv['custom-prompt']) {
    config.defaultCustomPrompt = argv['custom-prompt']
    flagsProvided = true
  }

  if (argv['min-confidence'] !== undefined) {
    config.defaultMinConfidence = argv['min-confidence']
    flagsProvided = true
  }

  if (argv['save-defaults'] || configChanged) {
    const safeConfig = { ...config }
    // Preserve a key an older version already stored (unless cleared), but
    // never persist one that arrived via --api-key or the environment.
    if (storedApiKey && !argv['clear-api-key']) safeConfig.defaultApiKey = storedApiKey
    else delete safeConfig.defaultApiKey
    await saveConfig({ config: safeConfig })
    if (argv['save-defaults']) logger.info(`Saved current flags as defaults in ${CONFIG_FILE}`)
  } else if (flagsProvided) {
    logger.info('Flags apply to this run only; add --save-defaults to persist them')
  }

  return { argv, config }
}
