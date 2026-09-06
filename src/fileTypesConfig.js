const path = require('path')
const fs = require('fs')

const logger = require('./logger')

const CONFIG_PATH = path.join(__dirname, '..', 'file-types.config.json')

const normalize = (ext) => {
  if (!ext) return null
  const e = String(ext).trim().toLowerCase()
  if (!e) return null
  return e.startsWith('.') ? e : `.${e}`
}

let cached = null

const loadFileTypesConfig = () => {
  if (cached) return cached

  let raw = {}
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
  } catch (err) {
    logger.warn(`Could not read file-types.config.json (${err.message}); using empty allow-list`)
    raw = {}
  }

  const allowed = new Set()
  const process = raw.process || {}
  for (const group of Object.keys(process)) {
    const list = Array.isArray(process[group]) ? process[group] : []
    for (const ext of list) {
      const n = normalize(ext)
      if (n) allowed.add(n)
    }
  }

  for (const ext of Array.isArray(raw.additionalExtensions) ? raw.additionalExtensions : []) {
    const n = normalize(ext)
    if (n) allowed.add(n)
  }

  const ignore = new Set()
  for (const ext of Array.isArray(raw.ignoreExtensions) ? raw.ignoreExtensions : []) {
    const n = normalize(ext)
    if (n) ignore.add(n)
  }

  // ignore list always wins
  for (const ext of ignore) allowed.delete(ext)

  cached = { allowed, ignore }
  return cached
}

module.exports = { loadFileTypesConfig, normalize, CONFIG_PATH }
