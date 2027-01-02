import { dlopen, FFIType as T, ptr } from 'bun:ffi';
import { join } from 'node:path';
import type { SpokenLanguage, TranscriptStyle } from './types';

/**
 * Runs in its own process, so a fault in the native engine cannot take Lumen with it and
 * ending the process returns all of its memory. Lumen starts it without direct network access.
 * It takes one JSON line and that many bytes of audio at a time, and answers with one
 * JSON line. Audio stays in memory and nothing is written to a file.
 *
 * With `ASKS` it first says that it runs, and loads nothing before a line tells it to. Until then
 * whoever started it can look at the process.
 */
export const ASKS = 'asks';
export const OPEN = 'open';
export interface SpeechRequest {
  bytes: number;
  language: SpokenLanguage;
  style: TranscriptStyle;
}
export type SpeechReply = { started: true } | { ready: true } | { text: string } | { error: 'load' | 'run' };

// struct transcribe_run_params in version 0.6.0. Its size is checked before use.
const RUN_PARAMS = { abi: 2, size: 112, language: 32, style: 104 };
const STYLES = { verbatim: 1, smart: 2 } as const;

const cstring = (value: string) => Buffer.from(`${value}\0`);

function openEngine(directory: string, library: string, model: string) {
  const { symbols } = dlopen(join(directory, library), {
    transcribe_abi_struct_size: { args: [T.i32], returns: T.u64_fast },
    transcribe_init_backends: { args: [T.ptr], returns: T.i32 },
    transcribe_open: { args: [T.ptr, T.ptr, T.ptr, T.ptr], returns: T.i32 },
    transcribe_run_params_init: { args: [T.ptr], returns: T.void },
    transcribe_run: { args: [T.ptr, T.ptr, T.i32, T.ptr], returns: T.i32 },
    transcribe_full_text: { args: [T.ptr], returns: T.cstring },
  });
  if (Number(symbols.transcribe_abi_struct_size(RUN_PARAMS.abi)) !== RUN_PARAMS.size) throw new Error('Unexpected engine');
  const folder = cstring(directory);
  const path = cstring(model);
  const opened = new BigUint64Array(1);
  if (symbols.transcribe_init_backends(ptr(folder)) !== 0 || symbols.transcribe_open(ptr(path), null, null, ptr(opened)) !== 0) {
    throw new Error('The model did not open');
  }
  const session = opened[0]!;
  return (audio: Buffer, { language, style }: SpeechRequest) => {
    const samples = new Float32Array(audio.length >> 1);
    for (let index = 0; index < samples.length; index += 1) samples[index] = audio.readInt16LE(index * 2) / 0x8000;
    const params = new Uint8Array(RUN_PARAMS.size);
    symbols.transcribe_run_params_init(ptr(params));
    const view = new DataView(params.buffer);
    const code = cstring(language);
    // Left out, the model finds the language itself.
    if (language !== 'auto') view.setBigUint64(RUN_PARAMS.language, BigInt(ptr(code)), true);
    view.setInt32(RUN_PARAMS.style, STYLES[style], true);
    if (symbols.transcribe_run(session, ptr(samples), samples.length, ptr(params)) !== 0) throw new Error('Not transcribed');
    return String(symbols.transcribe_full_text(session) ?? '').trim();
  };
}

export async function speechWorker([directory, library, model, mode]: string[]) {
  const reply = (value: SpeechReply) => process.stdout.write(`${JSON.stringify(value)}\n`);
  let run: ReturnType<typeof openEngine> | undefined;
  const open = () => {
    try {
      run = openEngine(directory!, library!, model!);
    } catch {
      reply({ error: 'load' });
      return false;
    }
    reply({ ready: true });
    return true;
  };
  if (mode === ASKS) reply({ started: true });
  else if (!open()) return;
  let pending = Buffer.alloc(0);
  let request: SpeechRequest | undefined;
  for await (const chunk of Bun.stdin.stream()) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
    for (;;) {
      if (!request) {
        const end = pending.indexOf(10);
        if (end < 0) break;
        if (!run) {
          if (pending.toString('utf8', 0, end) !== OPEN || !open()) return;
          pending = Buffer.from(pending.subarray(end + 1));
          continue;
        }
        request = JSON.parse(pending.toString('utf8', 0, end)) as SpeechRequest;
        pending = pending.subarray(end + 1);
      }
      if (pending.length < request.bytes) break;
      const audio = pending.subarray(0, request.bytes);
      try {
        reply({ text: run!(audio, request) });
      } catch {
        reply({ error: 'run' });
      }
      pending = Buffer.from(pending.subarray(request.bytes));
      request = undefined;
    }
  }
}

if (import.meta.main && process.argv[1]?.endsWith('speech-worker.ts')) await speechWorker(process.argv.slice(2));
