// Electron keeps a few on/off switches as single characters behind a fixed marker in its framework.
// https://www.electronjs.org/docs/latest/tutorial/fuses
import { readFileSync, writeFileSync } from 'node:fs';

const MARKER = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const ON = 0x31;
const OFF = 0x30;
/**
 * Each of these lets another program run its own code inside Lumen's window process, which is
 * the one that may use the microphone: ELECTRON_RUN_AS_NODE, NODE_OPTIONS and --inspect.
 */
export const DEVELOPER_SWITCHES = { runAsNode: 0, nodeOptions: 2, nodeCliInspect: 3 };

function wire(bytes) {
  const at = bytes.indexOf(MARKER);
  if (at < 0 || bytes.indexOf(MARKER, at + 1) >= 0) throw new Error('Unexpected Electron switches');
  const start = at + MARKER.length;
  if (bytes[start] !== 1 || bytes[start + 1] <= DEVELOPER_SWITCHES.nodeCliInspect) throw new Error('Unexpected Electron switches');
  return start + 2;
}

/** Turns the developer switches off in an Electron framework that is not signed yet. */
export function turnOffDeveloperSwitches(framework) {
  const bytes = readFileSync(framework);
  const first = wire(bytes);
  for (const index of Object.values(DEVELOPER_SWITCHES)) {
    if (bytes[first + index] !== ON && bytes[first + index] !== OFF) throw new Error('Unexpected Electron switches');
    bytes[first + index] = OFF;
  }
  writeFileSync(framework, bytes);
}
