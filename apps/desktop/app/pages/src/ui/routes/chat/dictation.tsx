import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Mic, RotateCcw, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { DictationState } from '../../../../../src/shared/dictation';
import { ApiError } from '../../api';
import { filesize } from '../../components/local-job-progress';
import { useI18n } from '../../i18n';
import { en } from '../../app/texts/dictation';
import type { MessageKey } from '../../i18n/en';
import { IconButton } from './copy-button';
import {
  askDictation,
  dictate,
  type Dictating,
  dictationState,
  MOST_SECONDS,
} from './dictate';
import './dictation.css';

const KEY = ['dictation'] as const;
/** Which model writes down speech on this Mac. No service on the internet hears of it. */
export const dictationQuery = queryOptions({
  queryKey: KEY,
  async queryFn() {
    const answer = await dictationState();
    if ('code' in answer) throw new ApiError(answer.code);
    return answer.value;
  },
  retry: false,
  staleTime: 30_000,
  refetchInterval: ({ state }) =>
    state.data?.download.state === 'working' ? 1_000 : false,
});

/** The words for a code, or undefined when the person said no themselves. */
export function dictationWords(code: string): MessageKey | undefined {
  if (code === 'cancelled') return undefined;
  const key = `dictation.${code}`;
  return Object.hasOwn(en, key) ? (key as MessageKey) : 'dictation.failed';
}

/** Gets, stops and deletes the model. The app asks before a download and before deleting. */
export function useSpeechModel(isOn = true) {
  const client = useQueryClient();
  const { data } = useQuery({ ...dictationQuery, enabled: isOn });
  const [problem, setProblem] = useState<MessageKey>();
  const change = async (name: string, values?: object) => {
    setProblem(undefined);
    const answer = await askDictation<DictationState>(name, values);
    if ('code' in answer) setProblem(dictationWords(answer.code));
    else client.setQueryData(KEY, answer.value);
    void client.invalidateQueries({ queryKey: KEY });
  };
  return {
    data,
    problem,
    download: (model: string) => void change('download', { model }),
    cancel: () => void change('cancel'),
    remove: (model: string) => void change('remove', { model }),
  };
}

/** What the microphone in the message box does. Missing where speech can't be written down on this Mac. */
export function useDictation(chat: string | undefined, isOff: boolean) {
  const model = useSpeechModel(!isOff);
  const now = useSyncExternalStore(dictate.subscribe, dictate.now, dictate.now);
  // Another chat or page: nobody would see there that the microphone is on.
  useEffect(() => () => dictate.stop(), [chat]);
  const { data } = model;
  const isLoading = data?.download.state === 'working';
  return {
    now,
    model,
    press:
      data?.isSupported && !isOff && !now && !isLoading
        ? () => {
            const first = data.models[0];
            if (data.model) void dictate.start(chat);
            else if (first) model.download(first.id);
          }
        : undefined,
  };
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function Time({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, (now - since) / 1_000);
  return (
    <span className="dictation-time" aria-hidden="true">
      {clock(seconds)}
      {seconds > MOST_SECONDS - 60 && ` / ${clock(MOST_SECONDS)}`}
    </span>
  );
}

/** Written to directly: it changes many times a second. */
function Level() {
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    dictate.level.show = (value) => {
      if (bar.current) bar.current.style.scale = `${value.toFixed(2)} 1`;
    };
    return () => {
      dictate.level.show = undefined;
    };
  }, []);
  return (
    <span className="dictation-level" aria-hidden="true">
      <span ref={bar} />
    </span>
  );
}

const SAYS = {
  opening: 'dictation.opening',
  recording: 'dictation.listening',
  writing: 'dictation.writing',
} as const;

/** Stands in the message box for as long as the microphone is on, and until the words are there. */
export function DictationBar({
  now,
  onDone,
}: {
  now: Dictating;
  /** The keyboard goes back to the words. */
  onDone: () => void;
}) {
  const { t } = useI18n();
  const { state } = now;
  const words = 'words' in now ? now.words : '';
  const failed =
    state === 'failed' ? (dictationWords(now.code) ?? 'dictation.failed') : null;
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (said.current) said.current.scrollTop = said.current.scrollHeight;
  }, [words]);
  return (
    <div role="group" aria-label={t('chat.app.dictate')} className="dictation">
      <div className="dictation-row">
        {state === 'recording' ? (
          <span className="dictation-on" aria-hidden="true" />
        ) : (
          <Mic aria-hidden="true" />
        )}
        <span
          role={failed ? 'alert' : 'status'}
          className="min-w-0 flex-1 wrap-anywhere"
        >
          {failed ? t(failed) : state !== 'failed' && t(SAYS[state])}
          {state === 'recording' && <Time since={now.since} />}
        </span>
        {state === 'recording' && <Level />}
        {state === 'failed' && now.canRetry && (
          <IconButton name={t('app.retry')} onClick={dictate.retry}>
            <RotateCcw aria-hidden="true" />
          </IconButton>
        )}
        <IconButton
          name={t(failed && !words ? 'dictation.close' : 'dictation.discard')}
          onClick={() => {
            dictate.discard();
            onDone();
          }}
        >
          <X aria-hidden="true" />
        </IconButton>
        {(state === 'recording' || (failed && words)) && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              if (failed) dictate.keep();
              else dictate.stop();
              onDone();
            }}
          >
            <Check aria-hidden="true" />
            {t(failed ? 'dictation.keep' : 'dictation.stop')}
          </Button>
        )}
      </div>
      {words && (
        <p ref={said} className="dictation-said">
          {words}
        </p>
      )}
      {state === 'recording' && !words && (
        <p className="dictation-hint">{t('dictation.here')}</p>
      )}
    </div>
  );
}

/** The model comes to this Mac, after a yes in the app's own question. */
export function SpeechDownload({
  model: { data, problem, cancel },
}: {
  model: ReturnType<typeof useSpeechModel>;
}) {
  const { t, language } = useI18n();
  const { state, completed = 0, total, code } = data?.download ?? {};
  /** One that failed before this page was open is no news. */
  const [wasHere, setHere] = useState(false);
  useEffect(() => {
    if (state === 'working') setHere(true);
  }, [state]);
  const words =
    problem ??
    (state === 'failed' && wasHere
      ? (dictationWords(code ?? '') ?? undefined)
      : undefined);
  if (state !== 'working' && !words) return null;
  return (
    <div className="dictation">
      <div className="dictation-row">
        <Download aria-hidden="true" />
        <span role={words ? 'alert' : 'status'} className="min-w-0 flex-1">
          {words ? t(words) : t('dictation.getting')}
        </span>
        {!words && total !== undefined && total > 0 && (
          <span className="dictation-time">
            {t('localModels.of', {
              done: filesize(completed, language),
              all: filesize(total, language),
            })}
          </span>
        )}
        {!words && (
          <IconButton name={t('dictation.stopGetting')} onClick={cancel}>
            <X aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {!words && (
        <Progress
          className="mx-2.5 mb-2 h-1 w-auto"
          value={total ? Math.min(100, (100 * completed) / total) : null}
          aria-label={t('dictation.getting')}
        />
      )}
    </div>
  );
}
