const fs = require('fs')

let logFilePath = process.env.AI_RENAMER_LOG || null

const stats = {
  renamed: 0,
  wouldRename: 0,
  skipped: 0,
  // Files we accepted by extension but could not read (corrupt, encrypted,
  // empty, or a format we can't extract text from). Not a tool failure, so
  // tracked separately from errors and never fails the run.
  unsupported: 0,
  errors: 0
}

// Collected error messages so we can print a consolidated summary at the end.
const errorEntries = []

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
  unsupported: (message) => { stats.unsupported++; write('UNSUPPORTED', message) },
  warn: (message) => write('WARN', message),
  error: (message) => { stats.errors++; errorEntries.push(message); write('ERROR', message) },
  progress: (current, total, message) => write('INFO', `[${current}/${total}] ${message}`),
  stats,
  reset: () => {
    stats.renamed = 0
    stats.wouldRename = 0
    stats.skipped = 0
    stats.unsupported = 0
    stats.errors = 0
    errorEntries.length = 0
  },
  errorEntries,
  summary: () => {
    write('SUMMARY', `renamed: ${stats.renamed} | would rename: ${stats.wouldRename} | skipped: ${stats.skipped} | unsupported: ${stats.unsupported} | errors: ${stats.errors}`)
  },
  // Print a consolidated list of the errors collected during the run, so the
  // operator can see what failed without scrolling back through the log.
  errorSummary: () => {
    if (errorEntries.length === 0) return
    write('SUMMARY', `${errorEntries.length} error(s) during this run:`)
    errorEntries.forEach((msg, i) => write('ERROR', `  ${i + 1}. ${msg}`))
  }
}
