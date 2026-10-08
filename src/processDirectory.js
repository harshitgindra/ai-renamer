const path = require('path')
const fs = require('fs').promises

const logger = require('./logger')

// Phase 1: walk the tree and collect the candidate file paths, applying the
// hidden-file, symlink, and subdirectory rules. Returns an array of absolute
// file paths so callers can know the total up front (for progress logging).
const collectFiles = async ({ options, inputPath }) => {
  const collected = []

  const walk = async (dir) => {
    let entries
    try {
      entries = await fs.readdir(dir)
    } catch (err) {
      logger.error(err.message)
      return
    }

    for (const entry of entries) {
      // Skip hidden files and folders (dotfiles like .git, .DS_Store, etc.)
      if (entry.startsWith('.')) {
        logger.skip(`Skipping hidden: ${path.relative(inputPath, path.join(dir, entry))}`)
        continue
      }

      const entryPath = path.join(dir, entry)
      let stats
      try {
        // lstat (not stat) so we don't follow symlinks into loops.
        stats = await fs.lstat(entryPath)
      } catch (err) {
        logger.warn(`Could not stat ${path.relative(inputPath, entryPath)}: ${err.message}`)
        continue
      }

      if (stats.isSymbolicLink()) {
        logger.skip(`Skipping symlink: ${path.relative(inputPath, entryPath)}`)
        continue
      }

      if (stats.isFile()) {
        collected.push(entryPath)
      } else if (stats.isDirectory() && options.includeSubdirectories) {
        await walk(entryPath)
      }
    }
  }

  await walk(inputPath)
  collected.sort((a, b) => a.localeCompare(b, 'en'))
  return collected
}

module.exports = { collectFiles }
