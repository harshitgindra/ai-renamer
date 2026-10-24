const readline = require('readline/promises')

const logger = require('./logger')
const { generateSafeFilename } = require('./filename')

const defaultAsk = async (question) => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('--review requires an interactive terminal')
  }
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  })
  try {
    return await rl.question(question)
  } finally {
    rl.close()
  }
}

module.exports = async ({
  recommendation,
  relativeFilePath,
  _case,
  chars,
  ask = defaultAsk
}) => {
  recommendation.candidates.forEach((candidate, index) => {
    const confidence = Math.round(candidate.confidence * 100)
    logger.info(`  ${index + 1}. ${candidate.name} (${confidence}% confidence)`)
  })

  const answer = String(await ask(
    `Choose a name for ${relativeFilePath} [1-${recommendation.candidates.length}, e=edit, s=skip, default=1]: `
  )).trim().toLowerCase()

  if (answer === 's' || answer === 'skip') return { action: 'skip', name: null }

  if (answer === 'e' || answer === 'edit') {
    const edited = String(await ask('Enter filename stem: ')).trim()
    const name = await generateSafeFilename({ text: edited, _case, chars })
    return { action: 'edit', name }
  }

  const selectedIndex = answer === '' ? 0 : Number(answer) - 1
  if (!Number.isInteger(selectedIndex) ||
      selectedIndex < 0 ||
      selectedIndex >= recommendation.candidates.length) {
    throw new Error(`Invalid review choice: ${answer}`)
  }

  return {
    action: selectedIndex === 0 ? 'accept' : 'choice',
    name: recommendation.candidates[selectedIndex].name
  }
}

module.exports.defaultAsk = defaultAsk
