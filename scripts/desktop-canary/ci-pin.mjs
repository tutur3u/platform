export const engine = {
  size: 99413858,
  sha256: 'b44d42da65de590f9a5959cd870bb6dcaf2e4685068e2705295555dcf63a9a10',
  lumenFormat: '23',
  target: 'darwin-arm64',
  commit: '347208d2692fcfb74b4d090ca9a9dcbd47674db7',
};

/** The formats of its own data that the app opens: `FORMATS` in formats.ts. */
export const storeFormats = '1 2 3 4 5 6 7 8 9 10';

export function buildNumber(value = process.env.GITHUB_RUN_NUMBER) {
  if (!/^[1-9][0-9]{0,8}$/u.test(value ?? ''))
    throw new Error('Expected a GitHub run number');
  const number = 21 + Number(value);
  if (number > 999999999) throw new Error('GitHub run number overflow');
  return String(number);
}

export const encryptedEngine = {
  size: 99440108,
  sha256: '951dfeeb49e8fd0380cc9d8f19a0ddc25b5a2607c6e08ccb6eae7d961504e892',
};

export function manifest(size, sha256) {
  return JSON.stringify({
    source: process.env.CANARY_SOURCE ?? process.env.GITHUB_SHA,
    build: buildNumber(),
    archive: { size, sha256 },
    engine,
    encryptedEngine,
  });
}
