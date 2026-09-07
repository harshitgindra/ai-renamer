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

// Convert a simple glob (supports * and ?) into an anchored, case-insensitive
// regex. All other regex metacharacters are escaped.
const globToRegExp = (glob) => {
  const escaped = String(glob)
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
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

  // Exact filenames to ignore (case-insensitive).
  const ignoreNames = new Set()
  for (const name of Array.isArray(raw.ignoreNames) ? raw.ignoreNames : []) {
    if (name) ignoreNames.add(String(name).trim().toLowerCase())
  }

  // Glob patterns to ignore (case-insensitive).
  const ignorePatterns = []
  for (const pattern of Array.isArray(raw.ignorePatterns) ? raw.ignorePatterns : []) {
    if (pattern) {
      try {
        ignorePatterns.push(globToRegExp(pattern))
      } catch (err) {
        logger.warn(`Invalid ignore pattern '${pattern}' (${err.message})`)
      }
    }
  }

  cached = { allowed, ignore, ignoreNames, ignorePatterns }
  return cached
}

// True when a filename should be ignored by exact-name or glob-pattern match.
const isIgnoredName = (fileName) => {
  if (!fileName) return false
  const name = String(fileName).toLowerCase()
  const { ignoreNames, ignorePatterns } = loadFileTypesConfig()
  if (ignoreNames.has(name)) return true
  return ignorePatterns.some(re => re.test(name))
}

module.exports = { loadFileTypesConfig, normalize, globToRegExp, isIgnoredName, CONFIG_PATH }
