import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { pinnedFetch, type Fetch } from '../net/pinned-fetch';
import { redactStoredText } from '../secrets/redact';
import type { SecretStore } from '../secrets/store';
import type { UsageStore } from '../usage/service';
import { RAW_MAX_TEXT } from './raw-types';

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

async function localMedia(path: string, mime: string, signal: AbortSignal, locale: string) {
  if (mime.startsWith('image/')) {
    const tesseract = Bun.which('tesseract');
    if (!tesseract) return undefined;
    const preferred = locale === 'vi' ? 'vie+eng' : 'eng';
    return capture([tesseract, 'stdin', 'stdout', '-l', preferred], signal, path);
  }
  const ffmpeg = Bun.which('ffmpeg');
  const whisper = Bun.which('whisper-cli');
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
  constructor(private readonly secrets: SecretStore, private readonly usage: UsageStore, private readonly fetcher?: Fetch) {}

  async process(path: string, mime: string, title: string, options: { locale: string; provider?: string; consent?: boolean }, cancellation?: AbortSignal) {
    const stop = AbortSignal.timeout(OCI_TIMEOUT);
    const signal = cancellation ? AbortSignal.any([stop, cancellation]) : stop;
    if (!options.provider) {
      const local = await localMedia(path, mime, signal, options.locale);
      if (local) return local;
      throw new LumenError('data_media_needs_setup', 409);
    }
    if (!options.consent) throw new LumenError('local_consent_required', 409);
    if (options.provider === 'openai' && !mime.startsWith('image/')) {
      return this.openai(path, mime, title, signal);
    }
    if (options.provider === 'google') return this.google(path, mime, options.locale, signal);
    throw new LumenError('unknown_provider');
  }

  private async google(path: string, mime: string, locale: string, signal: AbortSignal) {
    const key = await this.secrets.get('google');
    if (!key) throw new LumenError('key_missing');
    const model = 'gemini-3.8-flash';
    const host = 'generativelanguage.googleapis.com';
    const send = pinnedFetch((value) => value === host, this.fetcher);
    const prompt = mime.startsWith('image/')
      ? 'Transcribe all legible text, then add a factual image caption.'
      : 'Transcribe audible speech. Add speaker labels only when distinguishable.';
    const data = Buffer.from(await Bun.file(path).arrayBuffer()).toString('base64');
    const response = await send(`https://${host}/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal, headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${prompt} Use ${locale === 'vi' ? 'Vietnamese' : 'English'} for any caption.` }, { inlineData: { mimeType: mime, data } }] }],
        generationConfig: { maxOutputTokens: 8000 },
      }),
    });
    if (!response.ok) throw new LumenError('data_media_extract_failed', 502);
    const result = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } };
    this.usage.record('ingest', 'google', model, {
      inputTokens: result.usageMetadata?.promptTokenCount, outputTokens: result.usageMetadata?.candidatesTokenCount,
    });
    return this.checked(result.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('\n'));
  }

  private async openai(path: string, mime: string, title: string, signal: AbortSignal) {
    const key = await this.secrets.get('openai');
    if (!key) throw new LumenError('key_missing');
    const host = 'api.openai.com';
    const model = 'gpt-4o-mini-transcribe';
    const send = pinnedFetch((url) => url === host, this.fetcher);
    const body = new FormData();
    body.append('file', Bun.file(path, { type: mime }), title.replace(/[^a-zA-Z0-9._-]/g, '_'));
    body.append('model', model);
    const response = await send(`https://${host}/v1/audio/transcriptions`, {
      method: 'POST', signal, headers: { authorization: `Bearer ${key}` }, body,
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
