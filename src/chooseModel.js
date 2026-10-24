const axios = require('axios')
const { validateBaseUrl } = require('./endpointSecurity')

const MODEL_LIST_TIMEOUT = 10000
const MAX_RESPONSE_BYTES = 256 * 1024
const logger = require('./logger')

const VISION_MODEL_HINTS = [
  'qwen3-vl',
  'qwen2.5-vl',
  'qwen2-vl',
  'qwen-vl',
  'gemma3',
  'llava',
  'bakllava',
  'minicpm-v',
  'moondream',
  'vision'
]

const TEXT_MODEL_PREFERENCES = [
  'qwen',
  'llama',
  'gemma',
  'mistral',
  'mixtral',
  'phi',
  'aya',
  'deepseek'
]

const ollamaApis = async ({ baseURL, provider }) => {
  try {
    baseURL = validateBaseUrl(baseURL, { provider: provider || 'ollama' })
    const apiResult = await axios({
      data: {},
      method: 'get',
      url: `${baseURL}/api/tags`,
      timeout: MODEL_LIST_TIMEOUT,
      maxContentLength: MAX_RESPONSE_BYTES,
      maxBodyLength: MAX_RESPONSE_BYTES
    })

    return apiResult.data.models
  } catch (err) {
    throw new Error(err?.response?.data?.error || err.message)
  }
}

const lmStudioApis = async ({ baseURL, provider }) => {
  try {
    baseURL = validateBaseUrl(baseURL, { provider: provider || 'lm-studio' })
    const apiResult = await axios({
      data: {},
      method: 'get',
      url: `${baseURL}/v1/models`,
      timeout: MODEL_LIST_TIMEOUT,
      maxContentLength: MAX_RESPONSE_BYTES,
      maxBodyLength: MAX_RESPONSE_BYTES
    })

    return apiResult.data.data
  } catch (err) {
    throw new Error(err?.response?.data?.error || err.message)
  }
}

const listModels = async options => {
  try {
    const { provider } = options

    if (provider === 'ollama') {
      return ollamaApis(options)
    } else if (provider === 'lm-studio') {
      return lmStudioApis(options)
    } else if (provider === 'openai') {
      return [
        { name: 'gpt-4o' },
        { name: 'gpt-4' },
        { name: 'gpt-3.5-turbo' }
      ]
    } else {
      throw new Error('🔴 No supported provider found')
    }
  } catch (err) {
    throw new Error(err.message)
  }
}

const filterModelNames = arr => {
  return arr.map((item) => {
    if (item.id !== undefined) {
      return { name: item.id }
    } else if (item.name !== undefined) {
      return { name: item.name }
    } else {
      throw new Error('Item does not contain id or name property')
    }
  })
}

const includesHint = (model, hints) => {
  const name = model.name.toLowerCase()
  return hints.some(hint => name.includes(hint))
}

const firstPreferred = (models, preferences) => {
  for (const preference of preferences) {
    const match = models.find(model => model.name.toLowerCase().includes(preference))
    if (match) return match.name
  }
  return models.length > 0 ? models[0].name : null
}

const selectModels = ({ models }) => {
  const visionModels = models.filter(model => includesHint(model, VISION_MODEL_HINTS))
  const textModels = models.filter(model => !includesHint(model, VISION_MODEL_HINTS))

  const visionModel = firstPreferred(visionModels, VISION_MODEL_HINTS)
  const textModel = firstPreferred(textModels, TEXT_MODEL_PREFERENCES) ||
    firstPreferred(models, TEXT_MODEL_PREFERENCES)

  return {
    textModel,
    visionModel: visionModel || textModel
  }
}

const availableModels = async options => {
  const rawModels = await listModels(options)
  const models = filterModelNames(rawModels)
  logger.info(`Available models: ${models.map(model => model.name).join(', ')}`)
  return models
}

const chooseModels = async options => {
  try {
    const models = await availableModels(options)
    const selected = selectModels({ models })
    if (!selected.textModel) throw new Error('🔴 No suitable model found')
    return selected
  } catch (err) {
    throw new Error(err.message)
  }
}

module.exports = async options => {
  try {
    const models = await availableModels(options)
    const selected = selectModels({ models })
    const model = options.purpose === 'vision' ? selected.visionModel : selected.textModel
    if (!model) {
      throw new Error('🔴 No suitable model found')
    }
    return model
  } catch (err) {
    throw new Error(err.message)
  }
}

module.exports.chooseModels = chooseModels
module.exports.selectModels = selectModels
module.exports.VISION_MODEL_HINTS = VISION_MODEL_HINTS
