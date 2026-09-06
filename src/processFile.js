const path = require('path')
const { v4: uuidv4 } = require('uuid')

const logger = require('./logger')
const isImage = require('./isImage')
const isVideo = require('./isVideo')
const saveFile = require('./saveFile')
const getNewName = require('./getNewName')
const extractFrames = require('./extractFrames')
const readFileContent = require('./readFileContent')
const deleteDirectory = require('./deleteDirectory')
const isProcessableFile = require('./isProcessableFile')

module.exports = async options => {
  try {
    const { frames, filePath, inputPath, dryRun } = options

    const fileName = path.basename(filePath)
    const ext = path.extname(filePath).toLowerCase()
    const relativeFilePath = path.relative(inputPath, filePath)

    if (fileName === '.DS_Store') return

    if (!isProcessableFile({ filePath })) {
      logger.skip(`Unsupported file: ${relativeFilePath}`)
      return
    }

    let content
    let videoPrompt
    let images = []
    let framesOutputDir
    if (isImage({ ext })) {
      images.push(filePath)
    } else if (isVideo({ ext })) {
      logger.info(`Extracting frames from video: ${relativeFilePath}`)
      framesOutputDir = `/tmp/ai-renamer/${uuidv4()}`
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
      if (isVideo({ ext }) && framesOutputDir) {
        await deleteDirectory({ folderPath: framesOutputDir })
      }
      return
    }

    const newFileName = await saveFile({ ext, newName, filePath })
    const relativeNewFilePath = path.join(path.dirname(relativeFilePath), newFileName)
    logger.success(`Renamed: ${relativeFilePath} -> ${relativeNewFilePath}`)

    if (isVideo({ ext }) && framesOutputDir) {
      await deleteDirectory({ folderPath: framesOutputDir })
    }
  } catch (err) {
    logger.error(err.message)
  }
}
