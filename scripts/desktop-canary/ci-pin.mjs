export const engine = {
  size: 99397346,
  sha256: '80c095549a49994d983415637631e6027617b71b4922b4f2b6e26eb4218c940c',
  lumenFormat: '23',
  target: 'darwin-arm64',
  commit: '93006dda93a9063004f21f9f7f0a939b734d1b1c',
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
  size: 99423596,
  sha256: 'b11541eaba6817e2cce1e58fb68eae26a9a70005ffa285a789ae45225bc82a89',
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
