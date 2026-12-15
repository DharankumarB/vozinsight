function positiveIntegerEnv(name, defaultValue) {
  const value = process.env[name];
  if (value === undefined || value === '') return defaultValue;

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

export const MAX_CSV_FILE_SIZE_BYTES = positiveIntegerEnv(
  'MAX_CSV_FILE_SIZE_BYTES',
  10 * 1024 * 1024,
);
export const MAX_CSV_ROWS = positiveIntegerEnv('MAX_CSV_ROWS', 100_000);
export const MAX_CSV_COLUMNS = positiveIntegerEnv('MAX_CSV_COLUMNS', 200);
export const CSV_INSERT_BATCH_SIZE = 1_000;
