/** What has passed on our own Mac before a receipt is written, in this order. */
export const CHECKS = ['types', 'tests', 'build', 'smoke', 'desktop'];
const FORM = {
  commit: (value) => /^[0-9a-f]{40}$/u.test(value),
  version: (value) => /^\d+\.\d+\.\d+$/u.test(value),
  // The digest of the whole SHA256SUMS, so of every program and installer.
  sums: (value) => /^[0-9a-f]{64}$/u.test(value),
  passed: (value) => Number.isSafeInteger(value) && value > 0,
  skipped: (value) => Number.isSafeInteger(value) && value >= 0,
  checks: (value) => JSON.stringify(value) === JSON.stringify(CHECKS),
  made: (value) => /^\d{4}-\d\d-\d\dT[\d:.]+Z$/u.test(value),
};

/** Reads the receipt of a build that was made and tested on our own Mac. */
export function parseReceipt(text) {
  let receipt;
  try {
    receipt = JSON.parse(text);
  } catch {
    receipt = null;
  }
  if (
    receipt === null ||
    typeof receipt !== 'object' ||
    Object.keys(receipt).join() !== Object.keys(FORM).join() ||
    !Object.entries(FORM).every(([name, fits]) => fits(receipt[name]))
  )
    throw new Error('Pass the receipt of our own build and tests');
  return receipt;
}
