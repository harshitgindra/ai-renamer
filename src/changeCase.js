const logger = require('./logger')

module.exports = async ({ text, _case }) => {
  const changeCase = await import('change-case')

  try {
    if (typeof changeCase[_case] !== 'function') {
      throw new Error(`Unknown case style: ${_case}`)
    }
    return changeCase[_case](text)
  } catch (err) {
    logger.warn(`Invalid case style '${_case}', using kebabCase`)
    return changeCase.kebabCase(text)
  }
}
