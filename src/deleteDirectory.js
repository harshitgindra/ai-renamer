const fs = require('fs').promises

const deleteDirectory = async ({ folderPath }) => {
  await fs.rm(folderPath, { recursive: true, force: true })
}

module.exports = deleteDirectory
