#!/usr/bin/env node

const path = require('path')

const logger = require('./logger')
const processPath = require('./processPath')
const configureYargs = require('./configureYargs')

const main = async () => {
  try {
    const { argv, config } = await configureYargs()
    const [inputPath] = argv._

    if (!inputPath) {
      logger.error('Please provide a file or folder path')
      process.exit(1)
    }

    if (argv['log-file']) {
      logger.setLogFile(path.resolve(argv['log-file']))
      logger.info(`Logging to file: ${logger.getLogFile()}`)
    }

    const dryRun = argv['dry-run'] === true || config.defaultDryRun === true
    if (dryRun) logger.info('DRY RUN mode: no files will be renamed')

    logger.info('ai-renamer started')
    await processPath({ ...config, inputPath, dryRun })
    logger.summary()
    logger.info('ai-renamer finished')
  } catch (err) {
    logger.error(err.message)
    process.exit(1)
  }
}

main()
