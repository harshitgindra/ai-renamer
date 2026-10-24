const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const testDirectory = path.resolve(__dirname, '..', 'test')
const testFiles = fs.readdirSync(testDirectory)
  .filter(file => file.endsWith('.test.js'))
  .sort()
  .map(file => path.join(testDirectory, file))

const args = ['--experimental-test-coverage', '--test']
const nodeMajor = Number(process.versions.node.split('.')[0])
if (nodeMajor >= 22) args.push('--test-coverage-exclude=test/**')
args.push(...testFiles)

const result = spawnSync(process.execPath, args, { stdio: 'inherit' })
if (result.error) throw result.error
process.exit(result.status === null ? 1 : result.status)
