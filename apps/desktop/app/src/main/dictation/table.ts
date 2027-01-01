import type { DictationState } from '../../shared/dictation.ts';
import { type LumenHost, openLumen } from '../ai-models/open-lumen.ts';
import { Failed, send, shaped } from '../engine/calls.ts';
import type { Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import {
  FROM_PAGE,
  type Given,
  known,
  type Name,
  stateOf,
  written,
} from './values.ts';
import type { SpeechQuestion } from './words.ts';

export type DictationHost = LumenHost & {
  /** The questions come from the app itself, so no page can answer them. */
  askDownload(question: SpeechQuestion): Promise<boolean>;
  askRemove(question: SpeechQuestion): Promise<boolean>;
  /** Whether macOS lets this app listen. It asks the person the first time. */
  mayListen(): Promise<boolean>;
  /** The page may open the microphone once, now. */
  allow(page: Page): void;
};

const NAMES = Object.keys(FROM_PAGE) as Name[];
/** Neither changes anything. Sound that was recorded is written down later. */
const NO_CLICK: readonly Name[] = ['dictation.state', 'dictation.write'];
const ASKS: readonly Name[] = [
  ...(['dictation.download', 'dictation.remove', 'dictation.open'] as const),
];
/**
 * A model that has to be read into memory first may take 90 seconds, and one
 * piece of sound 80. The engine itself ends both.
 */
const WRITE_MS = 175_000;
const KB = 1_024;

/**
 * Speech into text, by a model on this Mac. Each name stands for one route of
 * the engine. None of them can reach a service on the internet with the sound.
 */
export function dictationTable(host: DictationHost): OwnTable {
  const projects = new WeakMap<Page, string>();

  const run = async (
    name: Name,
    { model, sound }: Given,
    isCurrent: () => boolean,
    page: Page
  ): Promise<unknown> => {
    const lumen = await openLumen(host, projects, page, isCurrent);
    const { engine, project, still, get, change } = lumen;
    const read = async (): Promise<DictationState> => {
      const answer = await get('/api/voice/local');
      return shaped(() => stateOf(answer));
    };
    const supported = async () => {
      const now = await read();
      if (!now.isSupported) throw new Failed('voice_local_unsupported');
      return now;
    };
    /** Only one that the engine names, with the size that it says. */
    const find = async () => {
      const it = (await supported()).models.find(({ id }) => id === model);
      if (!it) throw new Failed('voice_local_missing');
      return it;
    };
    const told = (answer: unknown) => stateOf(answer);

    switch (name) {
      case 'dictation.state':
        return read();
      case 'dictation.download': {
        const it = await find();
        if (!(await host.askDownload(it))) throw new Failed('cancelled');
        still();
        const body = { consent: true, model };
        return change({ method: 'POST', path: '/api/voice/local', body }, told);
      }
      case 'dictation.cancel':
        return change(
          { method: 'DELETE', path: '/api/voice/local/download' },
          told
        );
      case 'dictation.remove': {
        const it = await find();
        if (!(await host.askRemove(it))) throw new Failed('cancelled');
        still();
        const path = `/api/voice/local/models/${it.id}`;
        return change({ method: 'DELETE', path }, told);
      }
      case 'dictation.open': {
        // Without a model nothing could be done with the sound.
        if (!(await supported()).model) throw new Failed('voice_local_missing');
        if (!(await host.mayListen())) throw new Failed('microphone_off');
        still();
        host.allow(page);
        return null;
      }
      case 'dictation.write': {
        const { model: writer } = await supported();
        if (!writer) throw new Failed('voice_local_missing');
        if (!(await host.maySend())) throw new Failed('failed');
        still();
        const body = {
          ...{ model: writer, style: 'smart', language: 'auto' },
          audio: Buffer.from(sound).toString('base64'),
        };
        try {
          const answer = await send(
            engine,
            { method: 'POST', path: '/api/voice/local/transcribe', body },
            project,
            { sends: 1_400 * KB, takes: 64 * KB },
            AbortSignal.timeout(WRITE_MS)
          );
          still();
          return shaped(() => written(answer)).text;
        } catch (error) {
          still();
          if (!(error instanceof Failed)) throw new Failed('offline');
          // A pause is no fault.
          if (error.message === 'voice_no_speech') return '';
          throw error;
        }
      }
    }
  };

  return {
    names: NAMES,
    afterClick: NAMES.filter((name) => !NO_CLICK.includes(name)),
    asks: ASKS,
    // A press in Chat counts only while the person is still there.
    inPlace: ['dictation.open'],
    async run(name, value, isCurrent, page) {
      const one = NAMES.find((known) => known === name);
      if (!one) return { ok: false, why: 'failed' };
      let given: Given;
      try {
        given = FROM_PAGE[one](value) as unknown as Given;
      } catch {
        return { ok: true, value: { code: 'invalid_request' } };
      }
      try {
        const answer = await run(one, given, isCurrent, page);
        return { ok: true, value: { value: answer ?? null } };
      } catch (error) {
        const code = error instanceof Failed ? known(error.message) : 'failed';
        if (code === 'cancelled' && !isCurrent())
          return { ok: false, why: 'failed' };
        return { ok: true, value: { code } };
      }
    },
  };
}
