const fs = require('fs')

let logFilePath = process.env.AI_RENAMER_LOG || null

const stats = {
  renamed: 0,
  wouldRename: 0,
  skipped: 0,
  errors: 0
}

const timestamp = () => new Date().toISOString()

const write = (level, message) => {
  const line = `[${timestamp()}] [${level}] ${message}`
  console.log(line)
  if (logFilePath) {
    try {
      fs.appendFileSync(logFilePath, line + '\n')
    } catch (err) {
      // never let logging crash the run
    }
  }
}

module.exports = {
  setLogFile: (filePath) => { logFilePath = filePath },
  getLogFile: () => logFilePath,
  info: (message) => write('INFO', message),
  success: (message) => { stats.renamed++; write('OK', message) },
  preview: (message) => { stats.wouldRename++; write('PREVIEW', message) },
  skip: (message) => { stats.skipped++; write('SKIP', message) },
  warn: (message) => write('WARN', message),
  error: (message) => { stats.errors++; write('ERROR', message) },
  progress: (current, total, message) => write('INFO', `[${current}/${total}] ${message}`),
  stats,
  reset: () => {
    stats.renamed = 0
    stats.wouldRename = 0
    stats.skipped = 0
    stats.errors = 0
  },
  summary: () => {
    write('SUMMARY', `renamed: ${stats.renamed} | would rename: ${stats.wouldRename} | skipped: ${stats.skipped} | errors: ${stats.errors}`)
  }
}
