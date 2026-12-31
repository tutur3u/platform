import { closedEngine } from './engine';
import { intelEngine } from './intel';

export const targets = {
  'lumen-darwin-x64': 'bun-darwin-x64-baseline',
  'lumen-darwin-arm64': 'bun-darwin-arm64',
  'lumen-linux-arm64': 'bun-linux-arm64',
  'lumen-linux-x64': 'bun-linux-x64-baseline',
  'lumen-windows-x64.exe': 'bun-windows-x64-baseline',
} as const;

export function runtimeFor(name: keyof typeof targets, platform: string, arch: string) {
  if (name !== 'lumen-darwin-x64' && name !== 'lumen-darwin-arm64') return null;
  const intel = name === 'lumen-darwin-x64';
  if (platform !== 'darwin' || arch !== (intel ? 'x64' : 'arm64')) {
    throw new Error('Use a native Mac for the selected target');
  }
  return intel ? intelEngine : closedEngine;
}
