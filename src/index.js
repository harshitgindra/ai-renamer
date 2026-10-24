#!/usr/bin/env node

const path = require('path')

const logger = require('./logger')
const preflight = require('./preflight')
const processPath = require('./processPath')
const configureYargs = require('./configureYargs')

let activeManifest = null

const main = async () => {
  try {
    const { argv, config } = await configureYargs()
    const [inputPath] = argv._

    if (!inputPath) {
      logger.error('Please provide a file or folder path')
      process.exit(1)
    }

    // Fail loud now if a required runtime dependency is missing, rather than
    // silently skipping every affected file (e.g. PDFs) during the run.
    preflight()

    if (argv['log-file']) {
      logger.setLogFile(path.resolve(argv['log-file']))
      logger.info(`Logging to file: ${logger.getLogFile()}`)
    }

    const dryRun = argv['dry-run'] === true || config.defaultDryRun === true
    if (dryRun) logger.info('DRY RUN mode: no files will be renamed')

    const force = argv.force === true
    const review = argv.review === true
    const manifestFile = argv['manifest-file'] || undefined

    logger.info('ai-renamer started')
    await processPath({
      ...config,
      inputPath,
      dryRun,
      force,
      review,
      manifestFile,
      onManifestReady: manifest => { activeManifest = manifest }
    })
    logger.summary()
    logger.errorSummary()
    logger.info('ai-renamer finished')

    // Non-zero exit if anything failed, so schedulers/CI can detect it.
    if (logger.stats.errors > 0) {
      process.exit(1)
    }
  } catch (err) {
    logger.error(err.message)
    process.exit(1)
  }
}

// Clean shutdown on Ctrl+C: persist the manifest so progress isn't lost.
process.on('SIGINT', async () => {
  logger.warn('Interrupted - cleaning up...')
  try {
    if (activeManifest) await activeManifest.flush()
  } catch (err) {
    // best effort
  }
  process.exit(130)
})

main()
