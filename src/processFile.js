const os = require('os')
const path = require('path')
const fs = require('fs').promises
const { v4: uuidv4 } = require('uuid')

const logger = require('./logger')
const isImage = require('./isImage')
const isVideo = require('./isVideo')
const saveFile = require('./saveFile')
const { chooseTargetName } = saveFile
const hashFile = require('./hashFile')
const getNewName = require('./getNewName')
const extractFrames = require('./extractFrames')
const readFileContent = require('./readFileContent')
const deleteDirectory = require('./deleteDirectory')
const reviewRecommendation = require('./reviewRecommendation')
const isProcessableFile = require('./isProcessableFile')
const { isIgnoredName } = require('./fileTypesConfig')

module.exports = async options => {
  let framesOutputDir
  let ext
  try {
    const {
      frames,
      filePath,
      inputPath,
      dryRun,
      force,
      manifest,
      minConfidence = 0,
      namingExamples = []
    } = options

    const fileName = path.basename(filePath)
    ext = path.extname(filePath).toLowerCase()
    const relativeFilePath = path.relative(inputPath, filePath)
    const visualFile = isImage({ ext }) || isVideo({ ext })
    const model = visualFile
      ? (options.visionModel || options.model || options.textModel)
      : (options.textModel || options.model || options.visionModel)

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
    let fileStats
    try {
      fileStats = await fs.stat(filePath)
      if (fileStats.size === 0) {
        logger.skip(`Empty file: ${relativeFilePath}`)
        return
      }
    } catch (err) {
      logger.warn(`Could not stat ${relativeFilePath}: ${err.message}`)
    }

    // Idempotency + duplicate handling.
    // - Same content at the SAME path (already processed) -> skip.
    // - Same content at a DIFFERENT path -> still rename, but reuse the
    //   previously derived name instead of calling the model again.
    let fileHash
    let reusedName
    if (manifest) {
      try {
        fileHash = await hashFile({ filePath })
        const absPath = path.resolve(filePath)
        if (!force && manifest.hasPath(fileHash, absPath)) {
          logger.skip(`Already processed: ${relativeFilePath}`)
          return
        }
        if (!force) {
          reusedName = manifest.getByHash(fileHash)
        }
      } catch (err) {
        logger.warn(`Could not hash ${relativeFilePath}: ${err.message}`)
      }
    }

    let newName
    if (reusedName) {
      logger.info(`Duplicate content: reusing name "${reusedName}" for ${relativeFilePath}`)
      newName = reusedName
    } else {
      let content
      let videoPrompt
      let images = []
      if (isImage({ ext })) {
        images.push(filePath)
      } else if (isVideo({ ext })) {
        logger.info(`Extracting frames from video: ${relativeFilePath}`)
        framesOutputDir = path.join(os.tmpdir(), 'ai-renamer', uuidv4())
        try {
          const _extractedFrames = await extractFrames({
            frames,
            framesOutputDir,
            inputFile: filePath
          })
          images = _extractedFrames.images
          videoPrompt = _extractedFrames.videoPrompt
        } catch (err) {
          // A video we can't decode is unprocessable, not a tool failure.
          logger.unsupported(`Could not read video content: ${relativeFilePath} (${err.message})`)
          return
        }
      } else {
        try {
          content = await readFileContent({ filePath })
        } catch (err) {
          // Corrupt, encrypted, oversized, or an unextractable format: the file
          // is effectively unsupported, so don't count it as an error.
          logger.unsupported(`Could not extract content: ${relativeFilePath} (${err.message})`)
          return
        }
        if (!content) {
          logger.unsupported(`No readable content: ${relativeFilePath}`)
          return
        }
      }

      logger.info(`Analyzing: ${relativeFilePath}`)
      const mediaType = isImage({ ext }) ? 'image' : isVideo({ ext }) ? 'video' : 'document'
      const relativeDirectory = path.dirname(relativeFilePath)
      const recommendation = await getNewName.getRecommendation({
        ...options,
        model,
        images,
        content,
        videoPrompt,
        relativeFilePath,
        preferenceExamples: namingExamples.filter(example =>
          example.mediaType === mediaType &&
          example.relativeDirectory === relativeDirectory
        ),
        fileContext: {
          originalName: fileName,
          extension: ext,
          relativeDirectory: relativeDirectory === '.' ? '.' : relativeDirectory,
          mediaType,
          sizeBytes: fileStats?.size,
          modifiedAt: fileStats?.mtime?.toISOString()
        }
      })
      if (!recommendation) return
      if (recommendation.confidence < minConfidence) {
        logger.skip(
          `Low confidence (${recommendation.confidence.toFixed(2)} < ${minConfidence.toFixed(2)}): ${relativeFilePath}`
        )
        return
      }
      newName = recommendation.name
      if (recommendation.candidates.length > 1) {
        const alternatives = recommendation.candidates
          .slice(1)
          .map(candidate => candidate.name)
          .join(', ')
        logger.info(`Alternatives for ${relativeFilePath}: ${alternatives}`)
      }

      if (options.review) {
        const reviewer = options.reviewRecommendation || reviewRecommendation
        const reviewed = await reviewer({
          recommendation,
          relativeFilePath,
          _case: options._case,
          chars: options.chars
        })
        if (!reviewed || reviewed.action === 'skip' || !reviewed.name) {
          logger.skip(`Review skipped: ${relativeFilePath}`)
          return
        }
        newName = reviewed.name
        if (newName !== recommendation.name) {
          namingExamples.push({
            mediaType,
            relativeDirectory,
            suggestedName: recommendation.name,
            chosenName: newName
          })
        }
      }
    }

    if (dryRun) {
      const proposedName = await chooseTargetName({ ext, newName, filePath })
      logger.preview(`Would rename: ${relativeFilePath} -> ${path.join(path.dirname(relativeFilePath), proposedName)}`)
      return
    }

    const newFileName = await saveFile({ ext, newName, filePath })
    if (!newFileName) {
      logger.error(`Failed to save file: ${relativeFilePath}`)
      return
    }

    const relativeNewFilePath = path.join(path.dirname(relativeFilePath), newFileName)
    logger.success(`Renamed: ${relativeFilePath} -> ${relativeNewFilePath}`)

    // Record in the manifest so future runs skip this exact file. Note we store
    // the pre-collision base name (newName) so duplicates reuse a stable name.
    // Saves are batched (every SAVE_BATCH_SIZE adds); processPath flushes the
    // remainder at the end of the run and the SIGINT handler on interrupt.
    if (manifest && fileHash) {
      manifest.add({ hash: fileHash, absPath: path.resolve(path.dirname(filePath), newFileName), newName, originalName: fileName })
      try {
        await manifest.saveIfDue()
      } catch (err) {
        logger.error(`Rename succeeded but manifest persistence failed for ${relativeNewFilePath}: ${err.message}`)
      }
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
