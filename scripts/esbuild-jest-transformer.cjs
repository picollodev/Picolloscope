const { transformSync } = require('esbuild')

module.exports = {
  process(source) {
    return { code: transformSync(source, { format: 'cjs', target: 'es2018' }).code }
  },
}
