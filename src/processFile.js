const os = require('os')
const path = require('path')
const fs = require('fs').promises
const { v4: uuidv4 } = require('uuid')

const logger = require('./logger')
const isImage = require('./isImage')
const isVideo = require('./isVideo')
const saveFile = require('./saveFile')
const hashFile = require('./hashFile')
const getNewName = require('./getNewName')
const extractFrames = require('./extractFrames')
const readFileContent = require('./readFileContent')
const deleteDirectory = require('./deleteDirectory')
const isProcessableFile = require('./isProcessableFile')
const { isIgnoredName } = require('./fileTypesConfig')

module.exports = async options => {
  let framesOutputDir
  let ext
  try {
    const { frames, filePath, inputPath, dryRun, force, manifest } = options

    const fileName = path.basename(filePath)
    ext = path.extname(filePath).toLowerCase()
    const relativeFilePath = path.relative(inputPath, filePath)

    if (fileName.startsWith('.')) {
      logger.skip(`Skipping hidden: ${relativeFilePath}`)
      return
    }

    if (isIgnoredName(fileName)) {
      logger.skip(`Ignored by name/pattern: ${relativeFilePath}`)
      return
    }

    if (!isProcessableFile({ filePath })) {
      logger.skip(`Unsupported file: ${relativeFilePath}`)
      return
    }

    // Skip empty files: nothing to analyze, and they'd only yield junk names.
    try {
      const { size } = await fs.stat(filePath)
      if (size === 0) {
        logger.skip(`Empty file: ${relativeFilePath}`)
        return
      }
    } catch (err) {
      logger.warn(`Could not stat ${relativeFilePath}: ${err.message}`)
    }

    // Idempotency: if we've already processed this exact content, skip it so
    // re-runs don't keep re-describing (and mangling) the same file.
    let fileHash
    if (manifest) {
      try {
        fileHash = await hashFile({ filePath })
        if (!force && manifest.has(fileHash)) {
          logger.skip(`Already processed: ${relativeFilePath}`)
          return
        }
      } catch (err) {
        logger.warn(`Could not hash ${relativeFilePath}: ${err.message}`)
      }
    }

    let content
    let videoPrompt
    let images = []
    if (isImage({ ext })) {
      images.push(filePath)
    } else if (isVideo({ ext })) {
      logger.info(`Extracting frames from video: ${relativeFilePath}`)
      framesOutputDir = path.join(os.tmpdir(), 'ai-renamer', uuidv4())
      const _extractedFrames = await extractFrames({
        frames,
        framesOutputDir,
        inputFile: filePath
      })
      images = _extractedFrames.images
      videoPrompt = _extractedFrames.videoPrompt
    } else {
      content = await readFileContent({ filePath })
      if (!content) {
        logger.warn(`No text content: ${relativeFilePath}`)
        return
      }
    }

    logger.info(`Analyzing: ${relativeFilePath}`)
    const newName = await getNewName({ ...options, images, content, videoPrompt, relativeFilePath })
    if (!newName) return

    if (dryRun) {
      logger.success(`[dry-run] Would rename: ${relativeFilePath} -> ${path.join(path.dirname(relativeFilePath), newName + ext)}`)
      return
    }

    const newFileName = await saveFile({ ext, newName, filePath })
    if (!newFileName) {
      logger.error(`Failed to save file: ${relativeFilePath}`)
      return
    }

    const relativeNewFilePath = path.join(path.dirname(relativeFilePath), newFileName)
    logger.success(`Renamed: ${relativeFilePath} -> ${relativeNewFilePath}`)

    // Record in the manifest so future runs skip this content.
    if (manifest && fileHash) {
      manifest.add({ hash: fileHash, newName: newFileName, originalName: fileName })
      await manifest.save()
    }
  } catch (err) {
    logger.error(err.message)
  } finally {
    // Always clean up extracted frames, even on failure.
    if (framesOutputDir) {
      try {
        await deleteDirectory({ folderPath: framesOutputDir })
      } catch (err) {
        logger.warn(`Could not clean up temp frames: ${err.message}`)
      }
    }
  }
}
