const path = require('path')
const fs = require('fs').promises
const { execFile } = require('child_process')

const getVideoDuration = ({ inputFile }) => {
  return new Promise((resolve, reject) => {
    execFile('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      inputFile
    ], (err, stdout) => {
      if (err) {
        reject(new Error(err))
        return
      }
      resolve(parseFloat(stdout))
    })
  })
}

const sampleTimestamps = ({ duration, frames }) => {
  const requestedFrames = Number.isFinite(Number(frames))
    ? Math.max(1, Math.floor(Number(frames)))
    : 3
  const numFrames = Math.min(requestedFrames, Math.max(1, Math.floor(duration)))
  if (numFrames === 1) return [duration / 2]

  const ending = Math.max(0, duration - Math.min(0.1, duration / 100))
  return Array.from({ length: numFrames }, (value, index) =>
    (ending * index) / (numFrames - 1)
  )
}

module.exports = async ({ frames, inputFile, framesOutputDir }) => {
  try {
    await fs.mkdir(framesOutputDir, { recursive: true })

    const duration = await getVideoDuration({ inputFile })
    if (!duration || !isFinite(duration) || duration <= 0) {
      throw new Error('Could not determine a valid video duration')
    }

    const timestamps = sampleTimestamps({ duration, frames })

    for (let index = 0; index < timestamps.length; index++) {
      const outputPath = path.join(
        framesOutputDir,
        `frame_${String(index + 1).padStart(3, '0')}.jpg`
      )
      await new Promise((resolve, reject) => {
        execFile('ffmpeg', [
          '-ss', timestamps[index].toFixed(3),
          '-i', inputFile,
          '-frames:v', '1',
          '-q:v', '2',
          '-y',
          outputPath,
          '-loglevel', 'error'
        ], (error) => {
          if (error) {
            reject(new Error(`Error extracting frame at ${timestamps[index].toFixed(1)}s: ${error.message}`))
            return
          }
          resolve()
        })
      })
    }

    const allFiles = await fs.readdir(framesOutputDir)
    const images = allFiles
      .filter(f => /^frame_\d+\.jpg$/.test(f))
      .sort()
      .map(f => path.resolve(framesOutputDir, f))

    if (images.length === 0) {
      throw new Error('No frames were extracted from the video')
    }

    const sampledTimes = images
      .map(imagePath => {
        const match = path.basename(imagePath).match(/frame_(\d+)\.jpg/)
        return timestamps[Number(match[1]) - 1]
      })
      .map(timestamp => `${timestamp.toFixed(1)}s`)
      .join(', ')
    const videoPrompt = `Analyze these ${images.length} frames from a ${duration.toFixed(1)}-second video. Frames were sampled at ${sampledTimes}, including the opening, middle, and ending portions when available.`

    return {
      images,
      videoPrompt
    }
  } catch (err) {
    throw new Error(err.message)
  }
}

module.exports.sampleTimestamps = sampleTimestamps
