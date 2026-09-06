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

module.exports = async ({ frames, inputFile, framesOutputDir }) => {
  try {
    await fs.mkdir(framesOutputDir, { recursive: true })

    const duration = await getVideoDuration({ inputFile })
    if (!duration || !isFinite(duration) || duration <= 0) {
      throw new Error('Could not determine a valid video duration')
    }

    const numFrames = Math.max(1, Math.min(frames, Math.floor(duration)))
    const frameRate = numFrames / duration
    const frameInterval = duration / numFrames

    await new Promise((resolve, reject) => {
      execFile('ffmpeg', [
        '-i', inputFile,
        '-vf', `fps=${frameRate}`,
        '-frames:v', String(numFrames),
        '-q:v', '2',
        path.join(framesOutputDir, 'frame_%03d.jpg'),
        '-loglevel', 'error'
      ], (error) => {
        if (error) {
          reject(new Error(`Error extracting frames: ${error.message}`))
          return
        }
        resolve()
      })
    })

    const allFiles = await fs.readdir(framesOutputDir)
    const images = allFiles
      .filter(f => /^frame_\d+\.jpg$/.test(f))
      .sort()
      .map(f => path.resolve(framesOutputDir, f))

    if (images.length === 0) {
      throw new Error('No frames were extracted from the video')
    }

    const videoPrompt = `Analyze these ${images.length} frames from a ${duration.toFixed(1)}-second video. One frame every ${frameInterval.toFixed(1)} seconds.`

    return {
      images,
      videoPrompt
    }
  } catch (err) {
    throw new Error(err.message)
  }
}
