export const ID = 'com.tuturuuu.desktop.canary';
export const PRODUCT = 'Tuturuuu (Canary)';
export const NAME = PRODUCT + '.app';

export type Pin = {
  build: string;
  arch: 'arm64' | 'x64';
  cdHash: string;
  sha256: string;
};

export type Switches = {
  autoDownload: boolean;
  prompt: boolean;
  autoStage: boolean;
  autoInstall: boolean;
  onQuit?: true;
};
export const OFF: Switches = {
  autoDownload: false,
  prompt: false,
  autoStage: false,
  autoInstall: false,
};

export function switches(value: unknown): Switches {
  if (!value || typeof value !== 'object') return OFF;
  const { autoDownload, prompt, autoStage, autoInstall } =
    value as Partial<Switches>;
  if (
    typeof autoDownload !== 'boolean' ||
    typeof prompt !== 'boolean' ||
    typeof autoStage !== 'boolean' ||
    typeof autoInstall !== 'boolean'
  )
    return OFF;
  const prefs = { autoDownload, prompt, autoStage, autoInstall };
  const keys = Object.keys(value).sort().join(' ');
  if (keys === 'autoDownload autoInstall autoStage prompt') return prefs;
  if (
    keys === 'autoDownload autoInstall autoStage onQuit prompt' &&
    (value as Partial<Switches>).onQuit === true &&
    autoDownload &&
    autoStage &&
    !autoInstall &&
    !prompt
  )
    return { ...prefs, onQuit: true };
  return OFF;
}

export function build(value: unknown): string {
  if (typeof value !== 'string' || !/^[1-9]\d{0,8}$/.test(value))
    throw new Error('Invalid build');
  return value;
}

export function pin(value: unknown, arch: string): Pin {
  if (!value || typeof value !== 'object') throw new Error('Missing pin');
  const { build: number, arch: cpu, cdHash, sha256 } = value as Partial<Pin>;
  if (
    (cpu !== 'arm64' && cpu !== 'x64') ||
    cpu !== arch ||
    typeof cdHash !== 'string' ||
    !/^[a-f0-9]{40}$/.test(cdHash) ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256)
  )
    throw new Error('Invalid pin');
  return { build: build(number), arch: cpu, cdHash, sha256 };
}

export function requirement(id: string, hash?: string) {
  return (
    '=' +
    [
      'anchor apple generic',
      'identifier "' + id + '"',
      'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
      'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
      'certificate leaf[subject.OU] = "8H6TTBD6T8"',
      ...(hash ? ['cdhash H"' + hash + '"'] : []),
    ].join(' and ')
  );
}

export type Info = {
  CFBundleIdentifier?: unknown;
  CFBundleExecutable?: unknown;
  TuturuuuBuild?: unknown;
  TuturuuuStoreFormats?: unknown;
  LumenDataFormat?: unknown;
};

export function compatible(current: Info, next: Info, expected: Pin) {
  for (const app of [current, next]) {
    if (
      app.CFBundleIdentifier !== ID ||
      app.CFBundleExecutable !== PRODUCT ||
      typeof app.TuturuuuStoreFormats !== 'string' ||
      !app.TuturuuuStoreFormats ||
      typeof app.LumenDataFormat !== 'string' ||
      !app.LumenDataFormat
    )
      throw new Error('Unknown Canary format');
  }
  if (
    build(next.TuturuuuBuild) !== expected.build ||
    Number(expected.build) <= Number(build(current.TuturuuuBuild)) ||
    current.TuturuuuStoreFormats !== next.TuturuuuStoreFormats ||
    current.LumenDataFormat !== next.LumenDataFormat
  )
    throw new Error('Incompatible update');
}
