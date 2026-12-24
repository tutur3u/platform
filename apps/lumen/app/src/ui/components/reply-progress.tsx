import { Brain } from '@tuturuuu/icons/lucide';
import { useEffect, useRef, useState } from 'react';
import type { ChatActivity, ChatThinking } from '../../chat/types';
import { plainLines } from '../../domain/plain-text';
import { useI18n } from '../i18n';
import { finishedRows, headline, type LiveMessage, liveRows, searchRows } from '../lib/step-rows';
import { moves } from './chat-motion';
import { SearchRows } from './search-rows';
import { Fold, StepMark, StepRows, Tail, Ticking, useStepTime, useStepWords, type Who } from './step-rows';
import './chat-activity.css';

/** Whether the steps were open while the answer was written. The stored answer then shows them open as well. */
let leftOpen = false;

/** The least time between two things that a screen reader says about the steps. */
const SAY_MS = 2_500;

/** One line of what Lumen did for an answer, with the time it took. It opens to every step with its own. */
export function ReplySteps({ activity, who, fresh = false }: { activity: ChatActivity; who: Who; fresh?: boolean }) {
  const { t } = useI18n();
  const words = useStepWords(who);
  const time = useStepTime();
  const [open] = useState(() => { const was = fresh && leftOpen; if (fresh) leftOpen = false; return was; });
  const { parts, ms } = headline(activity);
  // Earlier answers stored only a summary, without its time.
  const thinking = activity.thinking ?? (activity.summary ? { text: activity.summary, kind: 'summary' as const } : undefined);
  const thoughts = thinking?.text.trim() ? <ThinkingText thinking={thinking} /> : undefined;
  const count = activity.steps.length;
  if (!count) return thoughts ? <Fold head={<><Brain aria-hidden="true" /><span className="truncate">{t('activity.thinking')}</span></>}>{thoughts}</Fold> : null;
  const line = parts.length ? parts.map(words).join(' · ') : t(count === 1 ? 'activity.step' : 'activity.steps', { n: count });
  return (
    <Fold initiallyOpen={open} head={<><StepMark icon="read" state="done" /><span className="truncate">{ms === undefined ? line : `${line} · ${time(ms)}`}</span></>}>
      <StepRows rows={finishedRows(activity)} who={who} thoughts={thoughts} />
      {activity.outline && <p><strong>{t('activity.checklist')}</strong>{activity.outline}</p>}
      {activity.mode === 'summary' && !thoughts && <p>{t('activity.unavailable')}</p>}
    </Fold>
  );
}

/** What is happening now, in one line that opens to every step. Until words arrive, what is searched for stands below it. */
export function LiveSteps({ message, writing }: { message: LiveMessage & Who; writing: boolean }) {
  const { thinking, progress } = message;
  useEffect(() => { leftOpen = false; }, []);
  const words = useStepWords(message);
  const rows = liveRows(message);
  const now = rows.find(({ state }) => state === 'running');
  if (!now) return null;
  return (
    <>
      <Fold className="chat-activity step-now" onOpen={(open) => { leftOpen = open; }}
        head={<><StepMark icon={now.icon} state="running" /><span className="step-now-words">{words(now)}</span>
          {progress && now.since !== undefined && <span className="step-now-time"> · <Ticking since={now.since} /></span>}
          {now.icon === 'think' && thinking?.text && moves() && <Tail text={thinking.text} />}</>}>
        <StepRows rows={rows} who={message} thoughts={thinking && <ThinkingText thinking={thinking} follow />} />
      </Fold>
      {!writing && <SearchRows rows={searchRows(message)} />}
    </>
  );
}

/** How far an answer came that was stopped or failed. */
export function EndedSteps({ message, failed }: { message: LiveMessage & Who; failed: boolean }) {
  const { t } = useI18n();
  const words = useStepWords(message);
  const time = useStepTime();
  const rows = liveRows(message, failed);
  const last = rows.findLast(({ state }) => state === 'failed' || state === 'stopped');
  if (!last) return null;
  return (
    <Fold head={<><StepMark icon={last.icon} state={last.state} /><span className="truncate">
      {[words(last), t(failed ? 'step.didNotWork' : 'step.stopped'), ...(last.ms === undefined ? [] : [time(last.ms)])].join(' · ')}</span></>}>
      <StepRows rows={rows} who={message} />
    </Fold>
  );
}

/** Says the step that began, and not each change of it: at most one every few seconds, and only the newest. */
export function SpokenStep({ message }: { message: LiveMessage & Who }) {
  const words = useStepWords(message);
  const now = liveRows(message).find(({ state }) => state === 'running');
  // The chat has said already that the question is on its way and records are read.
  const text = now && ['wait', 'think', 'plan', 'write'].includes(now.icon) ? words(now) : '';
  const [said, setSaid] = useState('');
  const last = useRef(-Infinity);
  useEffect(() => {
    if (!text) return;
    const timer = setTimeout(() => { last.current = performance.now(); setSaid(text); }, Math.max(0, last.current + SAY_MS - performance.now()));
    return () => clearTimeout(timer);
  }, [text]);
  return <p role="status" className="sr-only">{said}</p>;
}

/** The model's thinking as it returned it. `follow` keeps its end in view while it grows. */
function ThinkingText({ thinking, follow = false }: { thinking: Pick<ChatThinking, 'text' | 'kind'>; follow?: boolean }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight; }, [follow, thinking.text]);
  return (
    <div className="chat-activity">
      <p className="chat-thinking-kind">{t(thinking.kind === 'summary' ? 'activity.isSummary' : 'activity.isFull')}</p>
      {/* Plain words only: thinking never becomes links, images or HTML. */}
      <div ref={box} className="chat-thinking-text" tabIndex={0} role="group" aria-label={t('activity.thinking')}>{plainLines(thinking.text).join('\n')}</div>
    </div>
  );
}
