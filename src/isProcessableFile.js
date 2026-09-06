const path = require('path')

const { loadFileTypesConfig, normalize } = require('./fileTypesConfig')

module.exports = ({ filePath }) => {
  const ext = normalize(path.extname(filePath))
  if (!ext) return false

  const { allowed, ignore } = loadFileTypesConfig()

  // ignore list always takes precedence
  if (ignore.has(ext)) return false

  return allowed.has(ext)
}
