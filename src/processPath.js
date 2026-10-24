const os = require('os')
const path = require('path')
const fs = require('fs').promises

const logger = require('./logger')
const processFile = require('./processFile')
const chooseModel = require('./chooseModel')
const { chooseModels } = chooseModel
const { createManifest } = require('./manifest')
const { collectFiles } = require('./processDirectory')
const { validateBaseUrl, isPrivateHost } = require('./endpointSecurity')

const toBool = (value) =>
  value === true || String(value).toLowerCase() === 'true'

const clamp = (value, min, max, fallback) => {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

module.exports = async ({
  inputPath,
  dryRun,
  force,
  review,
  manifestFile,
  onManifestReady,
  defaultCase,
  defaultModel,
  defaultTextModel,
  defaultVisionModel,
  defaultChars,
  defaultFrames,
  defaultApiKey,
  defaultBaseURL,
  defaultLanguage,
  defaultProvider,
  defaultCustomPrompt,
  defaultMinConfidence,
  defaultIncludeSubdirectories
}) => {
  try {
    const resolvedInput = path.resolve(inputPath)
    const home = os.homedir()
    const tmp = os.tmpdir()
    if (!resolvedInput.startsWith(home) && !resolvedInput.startsWith(tmp)) {
      logger.warn(`Processing outside home directory: ${resolvedInput}`)
    }

    const provider = defaultProvider || 'lm-studio'
    logger.info(`Provider: ${provider}`)

    const apiKey = process.env.OPENAI_API_KEY || defaultApiKey
    if (apiKey) {
      logger.info('API key: **********')
    }

    let baseURL = defaultBaseURL
    if (provider === 'ollama' && !baseURL) {
      baseURL = 'http://127.0.0.1:11434'
    } else if (provider === 'lm-studio' && !baseURL) {
      baseURL = 'http://127.0.0.1:1234'
    } else if (provider === 'openai' && !baseURL) {
      baseURL = 'https://api.openai.com'
    }
    const safeBaseUrl = new URL(validateBaseUrl(baseURL, { provider }))
    if (provider !== 'openai' && !isPrivateHost(safeBaseUrl.hostname)) {
      logger.warn(`Remote model endpoint: file contents and images will be sent to ${safeBaseUrl.origin}; prefer localhost to keep data on this device`)
    }
    if (provider === 'openai' && apiKey && safeBaseUrl.hostname !== 'api.openai.com') {
      logger.warn(`API key will be sent to ${safeBaseUrl.origin}, not api.openai.com; make sure you trust this endpoint`)
    }
    logger.info(`Base URL: ${safeBaseUrl.origin}`)
    baseURL = safeBaseUrl.toString().replace(/\/$/, '')

    let textModel = defaultTextModel || defaultModel
    let visionModel = defaultVisionModel || defaultModel
    if (!textModel || !visionModel) {
      const selectedModels = await chooseModels({ baseURL, provider })
      textModel = textModel || selectedModels.textModel
      visionModel = visionModel || selectedModels.visionModel
    }
    logger.info(`Text model: ${textModel}`)
    logger.info(`Vision model: ${visionModel}`)

    const frames = clamp(defaultFrames, 1, 30, 3)
    logger.info(`Frames: ${frames}`)

    const _case = defaultCase || 'kebabCase'
    logger.info(`Case: ${_case}`)

    const chars = clamp(defaultChars, 5, 100, 48)
    logger.info(`Chars: ${chars}`)

    const language = defaultLanguage || 'English'
    logger.info(`Language: ${language}`)

    const includeSubdirectories = toBool(defaultIncludeSubdirectories)
    logger.info(`Include subdirectories: ${includeSubdirectories}`)

    const customPrompt = defaultCustomPrompt || null
    if (customPrompt) {
      logger.info(`Custom Prompt: ${customPrompt}`)
    }

    const minConfidence = clamp(defaultMinConfidence, 0, 1, 0)
    logger.info(`Minimum confidence: ${minConfidence}`)
    if (review) logger.info('Review mode: interactive approval enabled')

    const manifest = await createManifest({
      manifestFile,
      settings: {
        textModel,
        visionModel,
        provider,
        _case,
        chars,
        frames,
        language,
        customPrompt
      }
    })
    // Hand the manifest to the caller before processing starts so an
    // interrupt (SIGINT) mid-run can still flush pending entries.
    if (onManifestReady) onManifestReady(manifest)
    logger.info(`Manifest: ${manifest.filePath}`)
    if (force) logger.info('Force: re-processing all files (ignoring manifest)')

    const stats = await fs.stat(inputPath)

    // Ensure we can write to the target before doing any heavy work.
    if (!dryRun) {
      const writeCheckPath = stats.isDirectory() ? inputPath : path.dirname(inputPath)
      try {
        await fs.access(writeCheckPath, fs.constants.W_OK)
      } catch (err) {
        throw new Error(`No write permission for: ${writeCheckPath}`)
      }
    }

    const options = {
      textModel,
      visionModel,
      _case,
      chars,
      frames,
      apiKey,
      dryRun,
      force,
      review,
      baseURL,
      language,
      provider,
      inputPath,
      manifest,
      includeSubdirectories,
      customPrompt,
      minConfidence,
      namingExamples: []
    }

    if (stats.isDirectory()) {
      const files = await collectFiles({ options, inputPath })
      const total = files.length
      logger.info(`Found ${total} candidate file(s) to process`)
      logger.info('--------------------------------------------------')

      let index = 0
      for (const filePath of files) {
        index++
        const remaining = total - index
        logger.progress(index, total, `Processing: ${path.relative(inputPath, filePath)} (remaining: ${remaining})`)
        await processFile({ ...options, filePath })
      }
    } else if (stats.isFile()) {
      logger.progress(1, 1, `Processing: ${path.basename(inputPath)} (remaining: 0)`)
      await processFile({ ...options, filePath: inputPath })
    }

    // Persist any adds still pending from batched saving.
    try {
      await manifest.flush()
    } catch (err) {
      logger.error(`Could not persist manifest at end of run: ${err.message}`)
    }

    return { manifest }
  } catch (err) {
    logger.error(err.message)
    return {}
  }
}
