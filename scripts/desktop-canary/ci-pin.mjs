export const engine = {
  size: 99413858,
  sha256: '3518b5e776f3db7b359824f15cf03f5cee5a31a00a712c4ed4fb13f94930f531',
  lumenFormat: '23',
  target: 'darwin-arm64',
  commit: '38c0cf224a1b303787b1b5ad70960aab55b05f1a',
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
  sha256: 'c91b10b3720e5e36040fdf8885fa763825c5318f764f1aa9179ca6e63333fb3f',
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
