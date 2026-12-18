// Suppress ExperimentalWarning for node:sqlite
const originalEmitWarning = process.emitWarning as (warning: string | Error, ...rest: unknown[]) => void;
process.emitWarning = function (warning: string | Error, type?: unknown, ...args: unknown[]) {
  if (
    type === 'ExperimentalWarning' &&
    typeof warning === 'string' &&
    warning.includes('node:sqlite')
  ) {
    return;
  }
  return originalEmitWarning.call(process, warning, type, ...args);
} as typeof process.emitWarning;
