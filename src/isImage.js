const { loadFileTypesConfig, normalize } = require('./fileTypesConfig')

// Routing to the vision pipeline follows the process.images group in
// file-types.config.json, so adding an image extension there is enough.
module.exports = ({ ext }) => {
  const n = normalize(ext)
  if (!n) return false
  return loadFileTypesConfig().imageExts.has(n)
}
