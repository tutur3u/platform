import { workerEnvironment } from '../desktop/verified';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { installedProgram } from '../system-programs';
import { askedKey } from '../generate/asked-key';
import { pinnedFetch, type Fetch } from '../net/pinned-fetch';
import { redactPieces, redactStoredText } from '../secrets/redact';
import { keyChanged } from '../secrets/store-errors';
import type { KeySource } from '../shared/keys';
import type { UsageStore } from '../usage/service';
import { pictureWords } from './picture-words';
import { RAW_MAX_TEXT } from './raw-types';
import { inTurn } from './text-extract';

export { pictureReader } from './picture-words';

const OCI_TIMEOUT = 120_000;

async function capture(command: string[], signal: AbortSignal, file?: string) {
  signal.throwIfAborted();
  const child = Bun.spawn(command, {
    stdin: file ? Bun.file(file) : 'ignore', stdout: 'pipe', stderr: 'ignore',
  });
  const cancel = () => { if (child.exitCode === null) child.kill(); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const text = new Response(child.stdout).text();
    const code = await child.exited;
    const value = await text;
    signal.throwIfAborted();
    if (code !== 0) throw new LumenError('data_media_extract_failed', 502);
    return value.trim().slice(0, RAW_MAX_TEXT);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function whisperModel() {
  const configured = process.env.LUMEN_WHISPER_MODEL;
  return [configured, join(homedir(), '.cache', 'whisper', 'ggml-base.bin')]
    .find((path) => path && existsSync(path));
}

/** Whether speech can become words with what is on this computer. */
export const canHear = () => !workerEnvironment() && Boolean(installedProgram('ffmpeg') && installedProgram('whisper-cli') && whisperModel());

async function localMedia(path: string, mime: string, signal: AbortSignal, locale: string) {
  if (workerEnvironment()) return undefined;
  if (mime.startsWith('image/')) {
    return inTurn(async () => pictureWords(await Bun.file(path).bytes(), locale, signal), signal);
  }
  const ffmpeg = installedProgram('ffmpeg');
  const whisper = installedProgram('whisper-cli');
  const model = whisperModel();
  if (!ffmpeg || !whisper || !model) return undefined;
  const scratch = await mkdtemp(join(tmpdir(), 'lumen-transcribe-'));
  try {
    const wav = join(scratch, 'speech.wav');
    await capture([ffmpeg, '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe',
      '-i', 'pipe:0', '-t', '900', '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], signal, path);
    return await capture([whisper, '-m', model, '-f', wav, '-l', locale === 'vi' ? 'vi' : 'auto', '-nt', '-np'], signal);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export class MediaExtraction {
  constructor(private readonly secrets: KeySource, private readonly usage: UsageStore, private readonly fetcher?: Fetch,
    /** Called with the provider of every request that leaves. */
    private readonly left?: (provider: string) => void) {}

  async process(path: string, mime: string, title: string, options: { locale: string; provider?: string; consent?: boolean }, cancellation?: AbortSignal) {
    const limited = () => {
      const stop = AbortSignal.timeout(OCI_TIMEOUT);
      return cancellation ? AbortSignal.any([stop, cancellation]) : stop;
    };
    if (!options.provider) {
      const local = await localMedia(path, mime, limited(), options.locale);
      if (local) return local;
      if (local === '') throw new LumenError('data_no_words');
      throw new LumenError('data_media_needs_setup', 409);
    }
    if (!options.consent) throw new LumenError('local_consent_required', 409);
    if (options.provider === 'openai' && !mime.startsWith('image/')) {
      // The time limit starts once the key is there: the system may ask the person for it first.
      const key = await askedKey(this.secrets, 'openai', cancellation);
      return this.openai(key, path, mime, title, limited());
    }
    if (options.provider === 'google') {
      const key = await askedKey(this.secrets, 'google', cancellation);
      return this.google(key, path, mime, options.locale, limited());
    }
    throw new LumenError('unknown_provider');
  }

  /** The last step before a request leaves. A key replaced or removed while the file was read is not sent. */
  private current(provider: string, key: string) {
    if (!this.secrets.isCurrent(provider, key)) throw keyChanged();
    this.left?.(provider);
    return key;
  }

  private async google(key: string, path: string, mime: string, locale: string, signal: AbortSignal) {
    const model = 'gemini-3.8-flash';
    const host = 'generativelanguage.googleapis.com';
    const send = pinnedFetch((value) => value === host, this.fetcher);
    const prompt = mime.startsWith('image/')
      ? 'Transcribe all legible text, then add a factual image caption.'
      : 'Transcribe audible speech. Add speaker labels only when distinguishable.';
    const data = Buffer.from(await Bun.file(path).arrayBuffer()).toString('base64');
    const response = await send(`https://${host}/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal, headers: { 'x-goog-api-key': this.current('google', key), 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${prompt} Use ${locale === 'vi' ? 'Vietnamese' : 'English'} for any caption.` }, { inlineData: { mimeType: mime, data } }] }],
        generationConfig: { maxOutputTokens: 8000 },
        // Otherwise a newer project at Google saves the file and the reply for up to 55 days.
        store: false,
      }),
    });
    if (!response.ok) throw new LumenError('data_media_extract_failed', 502);
    const result = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } };
    this.usage.record('ingest', 'google', model, {
      inputTokens: result.usageMetadata?.promptTokenCount, outputTokens: result.usageMetadata?.candidatesTokenCount,
    });
    return this.checked(result.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('\n'));
  }

  private async openai(key: string, path: string, mime: string, title: string, signal: AbortSignal) {
    const host = 'api.openai.com';
    const model = 'gpt-4o-mini-transcribe';
    const send = pinnedFetch((url) => url === host, this.fetcher);
    const body = new FormData();
    body.append('file', Bun.file(path, { type: mime }), redactPieces(title).replace(/[^a-zA-Z0-9._-]/g, '_'));
    body.append('model', model);
    const response = await send(`https://${host}/v1/audio/transcriptions`, {
      method: 'POST', signal, headers: { authorization: `Bearer ${this.current('openai', key)}` }, body,
    });
    if (!response.ok) throw new LumenError('data_media_extract_failed', 502);
    const result = await response.json() as { text?: string; usage?: { input_tokens?: number; output_tokens?: number } };
    this.usage.record('ingest', 'openai', model, { inputTokens: result.usage?.input_tokens, outputTokens: result.usage?.output_tokens });
    return this.checked(result.text);
  }

  private checked(text?: string) {
    if (!text?.trim()) throw new LumenError('data_empty_text', 502);
    return redactStoredText(text.trim().slice(0, RAW_MAX_TEXT));
  }
}
