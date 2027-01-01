import {
  ChevronDown,
  CircleAlert,
  Pencil,
  Reply,
  RotateCcw,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ApiError } from '../../api';
import { Markdown } from '../../components/markdown';
import { SavedMarkdown } from '../../components/saved-markdown';
import { useI18n } from '../../i18n';
import { LearnedProblem } from '../remembered/learned';
import { ActivityLine } from './activity-line';
import {
  askedAt,
  Dots,
  FromMira,
  type Sent,
  SentLine,
  sentOf,
  TimeOfDay,
  Waking,
} from './bubbles';
import { type Cited, citesOf, countSoFar, withoutMarks } from './cites';
import { CopyButton, IconButton } from './copy-button';
import { SentFiles } from './files';
import type { Source, Turn } from './types';
import type { Pending } from './use-answer';
import { useWhy } from './why';

const copyCode = (text: string) => (
  <CopyButton text={text} className="chat-code-copy" />
);

function Asked({
  text,
  files = [],
  onFile,
  onEdit,
  sent,
  at,
}: {
  text: string;
  /** Only the last message says where it is. */
  sent?: Sent;
  at?: number;
  files?: readonly { id?: string; title: string }[];
  onFile?: (id: string) => void;
  onEdit?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="chat-asked">
      <div className="chat-asked-more">
        {onEdit && (
          <IconButton name={t('chat.app.edit')} onClick={onEdit}>
            <Pencil aria-hidden="true" />
          </IconButton>
        )}
        <CopyButton text={text} />
      </div>
      <div className="chat-asked-words">
        <SentFiles files={files} onOpen={onFile} />
        <div className="chat-bubble-own">
          <SavedMarkdown text={text} />
        </div>
        {sent && <SentLine is={sent} at={at} />}
      </div>
    </div>
  );
}

/** What a source is called, and where it is: the library or a page of the web. */
function useSourceWords() {
  const { t } = useI18n();
  return useCallback(
    ({ number, source, page }: Cited) => {
      const name = (page?.title ?? source?.title) || t('records.untitled');
      const label = t(page ? 'chat.app.webSource' : 'chat.app.source', {
        n: number,
        name,
      });
      return { name, label, from: page ? page.site : t('chat.app.library') };
    },
    [t]
  );
}

/** Numbered like the marks in the text. Each opens its record, where the page can, or its page of the web. */
function Sources({
  id,
  cited,
  marked,
  onSource,
}: {
  id: string;
  cited: Cited[];
  /** The one whose number was pressed. */
  marked?: number;
  onSource?: (source: Source) => void;
}) {
  const wordsOf = useSourceWords();
  const { t } = useI18n();
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (marked) row.current?.scrollIntoView({ block: 'nearest' });
  }, [marked]);
  return (
    <ul id={id} aria-label={t('chat.app.sources')} className="chat-sources">
      {cited.map((item) => {
        const { number, source, page } = item;
        const { name, label, from } = wordsOf(item);
        const inside = (
          <>
            <span className="lumen-cite">{number}</span>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">
              {from}
            </span>
          </>
        );
        const isMarked = number === marked;
        return (
          <li
            key={number}
            ref={isMarked ? row : undefined}
            data-marked={isMarked || undefined}
          >
            {page?.address ? (
              <a
                aria-label={label}
                title={page.address}
                href={page.address}
                rel="noreferrer noopener"
                target="_blank"
              >
                {inside}
              </a>
            ) : source && onSource ? (
              <button
                type="button"
                aria-label={label}
                title={name}
                onClick={() => onSource(source)}
              >
                {inside}
              </button>
            ) : (
              <div title={name}>{inside}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export const Message = memo(function Message({
  turn,
  isLast,
  hasLearned,
  expanded,
  onReply,
  by,
  onSource,
  onAgain,
  onEdit,
}: {
  turn: Turn;
  isLast?: boolean;
  /** What was learned from it stands below. */
  hasLearned?: boolean;
  onReply?: (text: string) => void;
  expanded?: boolean;
  /** The model, when it isn't the one at the top. */
  by?: string;
  onSource?: (source: Source) => void;
  /** Only for the last one. */
  onAgain?: (turn: Turn) => void;
  onEdit?: (turn: Turn) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const wordsOf = useSourceWords();
  const { cited, numbers } = useMemo(() => citesOf(turn), [turn]);
  const pressable = useMemo(
    () => turn.web?.flatMap(({ address }) => address ?? []),
    [turn]
  );
  const [isOpen, setOpen] = useState(false);
  const [marked, setMarked] = useState<number>();
  const press = useCallback(
    (number: number) => {
      const source = cited[number - 1]?.source;
      if (source && onSource) return onSource(source);
      setOpen(true);
      setMarked(number);
    },
    [onSource, cited]
  );
  const citation = useCallback(
    (number: number) => {
      const item = cited[number - 1];
      if (!item) return undefined;
      const { name, label, from } = wordsOf(item);
      const place = item.page ? t('chat.app.web', { site: from }) : from;
      const preview = (
        <>
          <span className="block font-semibold">{name}</span>
          <span className="block opacity-80">{place}</span>
        </>
      );
      return { label, href: item.page?.address, preview };
    },
    [t, cited, wordsOf]
  );
  const under = (
    <>
      <div className="chat-under">
        {cited.length > 0 && (
          <button
            type="button"
            className="chat-sources-open"
            aria-expanded={isOpen}
            aria-controls={isOpen ? id : undefined}
            onClick={() => {
              setOpen(!isOpen);
              setMarked(undefined);
            }}
          >
            {t('chat.app.sources')}
            <b className="font-semibold">{cited.length}</b>
            <ChevronDown aria-hidden="true" />
          </button>
        )}
        <TimeOfDay
          at={turn.createdAt}
          className="px-1 text-xs tabular-nums"
        />
        {by && <span className="min-w-0 truncate px-1 text-sm">{by}</span>}
        <span className="chat-under-more">
          {onReply && (
            <IconButton
              name={t('chat.app.reply')}
              onClick={() => onReply(withoutMarks(turn.answer, numbers))}
            >
              <Reply aria-hidden="true" />
            </IconButton>
          )}
          <CopyButton text={withoutMarks(turn.answer, numbers)} />
          {onAgain && (
            <IconButton
              name={t('chat.app.again')}
              onClick={() => onAgain(turn)}
            >
              <RotateCcw aria-hidden="true" />
            </IconButton>
          )}
        </span>
      </div>
      {isOpen && (
        <Sources id={id} cited={cited} marked={marked} onSource={onSource} />
      )}
    </>
  );
  return (
    <article data-last={isLast || undefined}>
      <Asked
        text={turn.question}
        files={turn.files}
        onFile={
          onSource &&
          ((id) => {
            const file = turn.files?.find((one) => one.id === id);
            if (file) onSource({ ...file, collectionId: '' });
          })
        }
        onEdit={onEdit && (() => onEdit(turn))}
        sent={isLast ? 'read' : undefined}
        at={askedAt(turn)}
      />
      <FromMira
        above={
          !!turn.stages?.length && (
            <ActivityLine stages={turn.stages} expanded={expanded}>
              {hasLearned && (
                <LearnedProblem
                  turns={[
                    turn.id,
                    ...(turn.priorReceipts?.map(({ id }) => id) ?? []),
                  ]}
                />
              )}
            </ActivityLine>
          )
        }
        under={under}
      >
        <div className="chat-answer">
        <Markdown
          text={turn.answer}
          onCitation={press}
          citation={citation}
          numbers={numbers}
          pressable={pressable}
          codeActions={copyCode}
        />
        </div>
      </FromMira>
    </article>
  );
});

/** Nobody knows yet what led an answer that is still being written. */
const NONE: readonly string[] = [];

const Failed = ({ text, action }: { text: string; action?: ReactNode }) => (
  <div role="alert" className="chat-failed">
    <CircleAlert className="text-destructive" aria-hidden="true" />
    <span className="min-w-0 flex-1">{text}</span>
    {action}
  </div>
);

/** The question that was just asked, and its answer as far as it goes. */
export function Unfinished({
  pending,
  expanded,
  model,
  isHere,
  onAgain,
  onLook,
}: {
  pending: Pending;
  expanded?: boolean;
  /** The name of the model that answers. */
  model?: string;
  /** It runs on this Mac, so it may have to be loaded first. */
  isHere?: boolean;
  onAgain?: () => void;
  onLook: () => void;
}) {
  const { t } = useI18n();
  const why = useWhy();
  const { question, far, failed } = pending;
  const text = far?.text ?? '';
  const numbers = useMemo(() => countSoFar(text), [text]);
  const isWriting = failed === undefined;
  const isStopped = failed === 'cancelled';
  const sent = sentOf(pending);
  const isQueued = far?.state === 'waiting' && far.change > 0;
  /** Something was heard from it. Before that, a model of this Mac is loaded. */
  const hasBegun = Boolean(far?.stages?.length) || sent === 'read' || !isHere;
  const [isNew] = useState(
    () => pending.at !== undefined && Date.now() - pending.at < 500
  );
  const status = !isWriting
    ? ''
    : isQueued
      ? t('chat.app.waiting')
      : text
        ? t('chat.app.writing')
        : model
          ? t('chat.app.waitingFor', { model })
          : t('chat.app.reading');
  const again = onAgain && (
    <Button
      variant="secondary"
      size="sm"
      className="shrink-0"
      onClick={onAgain}
    >
      {t('chat.app.again')}
    </Button>
  );
  const words = text && (isWriting || isStopped);
  return (
    <article data-new={isNew || undefined}>
      {question && (
        <Asked
          text={question}
          files={pending.files?.map((title) => ({ title }))}
          // Whether an unclear one arrived isn't known.
          sent={failed === 'unknown' ? undefined : sent}
          at={pending.at}
        />
      )}
      <p role="status" className="sr-only">
        {status}
      </p>
      <FromMira
        above={
          isWriting &&
          !!far?.stages?.length && (
            <ActivityLine stages={far.stages} expanded={expanded} />
          )
        }
        under={
          <>
            {isWriting && isQueued && (
              <p className="chat-doing" aria-hidden="true">
                {status}
              </p>
            )}
            {isWriting &&
              !hasBegun &&
              !isQueued &&
              sent === 'delivered' &&
              model && <Waking model={model} />}
            {isStopped && (
              <div role="alert" className="chat-under">
                <span className="px-1 text-sm">{t('chat.app.stopped')}</span>
                <span className="chat-under-more">
                  {text && <CopyButton text={withoutMarks(text, numbers)} />}
                  {onAgain && (
                    <IconButton name={t('chat.app.again')} onClick={onAgain}>
                      <RotateCcw aria-hidden="true" />
                    </IconButton>
                  )}
                </span>
              </div>
            )}
            {failed === 'unknown' && (
              <Failed
                text={t('chat.app.unknown')}
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0"
                    onClick={onLook}
                  >
                    {t('chat.app.look')}
                  </Button>
                }
              />
            )}
            {!isWriting && !isStopped && failed !== 'unknown' && (
              <Failed
                text={t('chat.app.failed', { why: why(new ApiError(failed)) })}
                action={again}
              />
            )}
          </>
        }
      >
        {/* Once it failed, half an answer could be taken for a whole one. What the person stopped is marked as such. */}
        {words ? (
          <div className="chat-answer" data-writing={isWriting || undefined}>
            <Markdown
              text={text}
              streaming={isWriting}
              numbers={numbers}
              pressable={NONE}
            />
          </div>
        ) : isWriting && hasBegun && !isQueued && sent !== 'sending' ? (
          <Dots />
        ) : undefined}
      </FromMira>
    </article>
  );
}
