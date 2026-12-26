import { ChevronRight } from '@tuturuuu/icons/lucide';
import { type Lookup, type TalkStyle, talkModel } from '../../voice/types';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import type { TalkExchange } from '../lib/talk-turns';
import { AnswerBubbles } from './answer-bubbles';
import { ArtifactContext } from './artifact-frame';
import { ChatIdentity } from './chat-identity';
import { QuestionBubble, TypingDots, UNCHECKED } from './conversation-pending';
import { Markdown } from './markdown';
import { Lookups } from './voice-records';
import './chat-activity.css';

/** Numbers in it lead to sources once it is saved. */
const noCitation = () => undefined;
const WRITING = { live: true };

/** What is said right now, as messages of the chat. Each goes away when its saved message is there, with its sources and buttons. */
export function TalkTurns({ exchanges, style, first, onOpen }: { exchanges: TalkExchange[]; style: TalkStyle; /** Nothing stands in the chat yet. */ first: boolean; onOpen: (source: AskSource) => void }) {
  const { t } = useI18n();
  const working = exchanges.some(({ lookups }) => lookups.some(({ state }) => state === 'running'));
  return (
    <div role="log" aria-label={t('voice.transcript')} aria-busy={working} className="talk-log" data-talk-log>
      {!exchanges.length && first && <p className="talk-hint">{t('voice.talkHelp')}</p>}
      {exchanges.map((exchange) => <TalkTurn key={exchange.id} exchange={exchange} style={style} onOpen={onOpen} />)}
    </div>
  );
}

function TalkTurn({ exchange: { question, answer, lookups }, style, onOpen }: { exchange: TalkExchange; style: TalkStyle; onOpen: (source: AskSource) => void }) {
  return (
    <div className="chat-turn" data-talk-turn>
      {question && <div className="chat-mine"><QuestionBubble question={question} /></div>}
      {(answer || lookups.length > 0) && (
        <div className="chat-theirs">
          <ChatIdentity provider="google" model={talkModel(style)} />
          {lookups.length > 0 && <div className="chat-doing"><Given lookups={lookups} onOpen={onOpen} /></div>}
          <ArtifactContext value={WRITING}>
            <AnswerBubbles text={answer} writing typing={!answer} dots={answer ? undefined : <TypingDots />}>
              {(text) => text && <Markdown text={text} streaming citation={noCitation} web={UNCHECKED} />}
            </AnswerBubbles>
          </ArtifactContext>
        </div>
      )}
    </div>
  );
}

/** Which records Gemini was given: one line that says how many. Their titles come only when it is opened. */
function Given({ lookups, onOpen }: { lookups: Lookup[]; onOpen: (source: AskSource) => void }) {
  const { t } = useI18n();
  const found = lookups.filter(({ records }) => records.length > 0);
  const n = new Set(found.flatMap(({ records }) => records.map(({ id }) => id))).size;
  return (
    <>
      {n > 0 && (
        <details className="chat-activity" data-talk-given>
          <summary><ChevronRight aria-hidden="true" className="chat-activity-arrow" /><span>{t(n === 1 ? 'talk.givenOne' : 'talk.given', { n })}</span></summary>
          <Lookups items={found} onOpen={onOpen} />
        </details>
      )}
      <Lookups items={lookups.filter(({ records }) => !records.length)} onOpen={onOpen} />
    </>
  );
}
