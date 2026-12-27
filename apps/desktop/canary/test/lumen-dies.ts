// Starts the engine as the app does, says so, and waits to be killed.
import { startEngine } from '../src/main/lumen/engine.ts';

const [folder = '', program = ''] = process.argv.slice(2);
const engine = await startEngine({
  folder,
  program,
  keychain: false,
  offline: true,
});
await engine.ready;
console.log('ready');
setInterval(() => {}, 1_000);
