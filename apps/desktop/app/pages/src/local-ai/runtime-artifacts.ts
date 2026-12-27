import type { Artifact } from './download';

export type RuntimeId = 'ollama' | 'lmstudio';
type InstallKind = 'dmg' | 'tar.zst' | 'AppImage' | 'exe';
export type RuntimeArtifact = Artifact & { kind: InstallKind; version: string };

export const RUNTIME_SITES = {
  ollama: 'https://ollama.com/download',
  lmstudio: 'https://lmstudio.ai/download',
};

const PLATFORM = `${process.platform}-${process.arch}`;
const OLLAMA_VERSION = '0.40.22';
const LM_VERSION = '0.4.31-1';

// Ollama GitHub release digests. LM Studio publishes SHA-512 for Linux.
// The macOS and Windows digests match the Homebrew cask and winget manifests.
const OLLAMA: Record<string, RuntimeArtifact> = {
  'darwin-arm64': ollama('Ollama.dmg', 'dmg', 237_473_923, 'd44b79008f1053e670463486f080ab894cba0198fa7346d0f3b1f47aebd48715'),
  'darwin-x64': ollama('Ollama.dmg', 'dmg', 237_473_923, 'd44b79008f1053e670463486f080ab894cba0198fa7346d0f3b1f47aebd48715'),
  'linux-x64': ollama('ollama-linux-amd64.tar.zst', 'tar.zst', 1_681_162_041, '6145ff43ff5238ad5ff4ddec271f45ab87e6f068dd6be8c288b95417e78c4bc2'),
  'linux-arm64': ollama('ollama-linux-arm64.tar.zst', 'tar.zst', 1_739_627_593, '4bb660af9bfc4314f88ee6645860b95c261be56a1c8eaf1614cc97330dbaad1a'),
  'win32-x64': ollama('OllamaSetup.exe', 'exe', 2_044_830_112, '540e14f8a23d49aa0af3fdcd558e920834482b0c8dfcb8d61ae6356a923dd988'),
  'win32-arm64': ollama('OllamaSetup.exe', 'exe', 2_044_830_112, '540e14f8a23d49aa0af3fdcd558e920834482b0c8dfcb8d61ae6356a923dd988'),
};

const LM_STUDIO: Record<string, RuntimeArtifact> = {
  'darwin-arm64': lmstudio('darwin', 'arm64', 'dmg', 696_446_580, '605a45463eec13c1229b2ec044f4a09f8a9f0b0d4fd250693207ceb9a7c2c3cd'),
  'linux-x64': lmstudio('linux', 'x64', 'AppImage', 1_108_364_928, 'ada7a9f34d4e1af3130f9c16146fd89efd783353f0c378a6cc5aaadee0f3b9be3772abeb7266d7416caf2b45dd439dda31180e40570ed9b69e8f73edb50a23d7'),
  'linux-arm64': lmstudio('linux', 'arm64', 'AppImage', 1_356_814_366, '93711ec6d2a8b8ef4a002c48f32d5c42910de7155eb0e606beeece9cd03ffc6ae83038c17ad99a7384bde36f5d49c9f79b028f85e1c11f959d8c47cdf7a2ce2c'),
  'win32-x64': lmstudio('win32', 'x64', 'exe', 659_471_560, 'efecb2fdda3caf1d54176af498181b4b84331c2e1e7a01201d2d3712cab4191c', '0.4.30-2'),
  'win32-arm64': lmstudio('win32', 'arm64', 'exe', 501_434_832, 'db8121741e014285c6c7265a8a5266533ecd7053678f46b83972dacbfddbfda0', '0.4.30-2'),
};

function ollama(file: string, kind: InstallKind, bytes: number, digest: string): RuntimeArtifact {
  const url = `https://github.com/ollama/ollama/releases/download/v${OLLAMA_VERSION}/${file}`;
  return { url, version: OLLAMA_VERSION, kind, bytes, digest };
}

function lmstudio(os: string, arch: string, kind: InstallKind, bytes: number, digest: string, version = LM_VERSION): RuntimeArtifact {
  const url = `https://installers.lmstudio.ai/${os}/${arch}/${version}/LM-Studio-${version}-${arch}.${kind}`;
  return { url, version, kind, bytes, digest, algorithm: digest.length === 128 ? 'sha512' : 'sha256' };
}

export const runtimeArtifact = (id: RuntimeId) => (id === 'ollama' ? OLLAMA : LM_STUDIO)[PLATFORM];
