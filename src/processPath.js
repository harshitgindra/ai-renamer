const fs = require('fs').promises

const logger = require('./logger')
const processFile = require('./processFile')
const chooseModel = require('./chooseModel')
const processDirectory = require('./processDirectory')

module.exports = async ({
  inputPath,
  dryRun,
  defaultCase,
  defaultModel,
  defaultChars,
  defaultFrames,
  defaultApiKey,
  defaultBaseURL,
  defaultLanguage,
  defaultProvider,
  defaultCustomPrompt,
  defaultIncludeSubdirectories
}) => {
  try {
    const provider = defaultProvider || 'ollama'
    logger.info(`Provider: ${provider}`)

    const apiKey = defaultApiKey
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
    logger.info(`Base URL: ${baseURL}`)

    const model = defaultModel || await chooseModel({ baseURL, provider })
    logger.info(`Model: ${model}`)

    const frames = defaultFrames || 3
    logger.info(`Frames: ${frames}`)

    const _case = defaultCase || 'kebabCase'
    logger.info(`Case: ${_case}`)

    const chars = defaultChars || 20
    logger.info(`Chars: ${chars}`)

    const language = defaultLanguage || 'English'
    logger.info(`Language: ${language}`)

    const includeSubdirectories = defaultIncludeSubdirectories === 'true' || false
    logger.info(`Include subdirectories: ${includeSubdirectories}`)

    const customPrompt = defaultCustomPrompt || null
    if (customPrompt) {
      logger.info(`Custom Prompt: ${customPrompt}`)
    }

    logger.info('--------------------------------------------------')

    const stats = await fs.stat(inputPath)
    const options = {
      model,
      _case,
      chars,
      frames,
      apiKey,
      dryRun,
      baseURL,
      language,
      provider,
      inputPath,
      includeSubdirectories,
      customPrompt
    }

    if (stats.isDirectory()) {
      await processDirectory({ options, inputPath })
    } else if (stats.isFile()) {
      await processFile({ ...options, filePath: inputPath })
    }
  } catch (err) {
    logger.error(err.message)
  }
}
