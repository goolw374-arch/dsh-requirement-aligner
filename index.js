/**
 * Compatibility entry point.
 *
 * The package actually lives in `src/` (see `package.json#exports`). This file
 * exists so hosts that resolved the plugin entry before the move to `src/`
 * still find a module at the old path.
 */
export * from './src/index.js'
