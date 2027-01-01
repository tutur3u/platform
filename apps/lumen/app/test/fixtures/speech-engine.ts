/** Stands in for the speech engine. The model file's text says how it behaves. */
import { ASKS, OPEN, type SpeechRequest } from '../../src/voice/speech-worker';

const asks = process.argv.at(-1) === ASKS;
const model = process.argv.at(asks ? -2 : -1)!;
const mode = (await Bun.file(model).text()).trim();
const say = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);
if (mode === 'refuse') {
  say({ error: 'load' });
  process.exit(0);
}
let open = !asks;
say(open ? { ready: true } : { started: true });
let pending = Buffer.alloc(0);
let request: SpeechRequest | undefined;
for await (const chunk of Bun.stdin.stream()) {
  pending = Buffer.concat([pending, chunk]);
  if (!open) {
    const end = pending.indexOf(10);
    if (end < 0) continue;
    if (pending.toString('utf8', 0, end) !== OPEN) process.exit(1);
    pending = pending.subarray(end + 1);
    open = true;
    say({ ready: true });
  }
  if (!request) {
    const end = pending.indexOf(10);
    if (end < 0) continue;
    request = JSON.parse(pending.toString('utf8', 0, end)) as SpeechRequest;
    pending = pending.subarray(end + 1);
  }
  if (pending.length < request.bytes) continue;
  if (mode === 'crash') process.exit(1);
  if (mode === 'echo') say({ text: `${process.pid} ${request.bytes} ${request.language} ${request.style} ${Object.keys(process.env).sort().join(',')}` });
  if (mode === 'silent') say({ text: '' });
  pending = pending.subarray(request.bytes);
  request = undefined;
}
