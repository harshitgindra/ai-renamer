const path = require('path')
const fs = require('fs').promises

const logger = require('./logger')
const processFile = require('./processFile')

const processDirectory = async ({ options, inputPath }) => {
  try {
    const files = await fs.readdir(inputPath)
    for (const file of files) {
      // Skip hidden files and folders (dotfiles like .git, .DS_Store, etc.)
      if (file.startsWith('.')) {
        logger.skip(`Skipping hidden: ${path.relative(options.inputPath || inputPath, path.join(inputPath, file))}`)
        continue
      }
      const filePath = path.join(inputPath, file)
      // lstat (not stat) so we don't follow symlinks into loops.
      const fileStats = await fs.lstat(filePath)
      if (fileStats.isSymbolicLink()) {
        logger.skip(`Skipping symlink: ${path.relative(options.inputPath || inputPath, filePath)}`)
        continue
      }
      if (fileStats.isFile()) {
        await processFile({ ...options, filePath })
      } else if (fileStats.isDirectory() && options.includeSubdirectories) {
        await processDirectory({ options, inputPath: filePath })
      }
    }
  } catch (err) {
    logger.error(err.message)
  }
}

module.exports = processDirectory
