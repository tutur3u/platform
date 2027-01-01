import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { en, vi, wordFor } from '../../app/texts/remembered';
import { SavedMarkdown } from '../../components/saved-markdown';
import { useI18n } from '../../i18n';
import {
  answerLearned,
  type Learned,
  learnedQuery,
  rememberedKeys,
  type Said,
  type Verb,
} from './calls';

type Answer = (verb: Verb, said?: Said) => void;

/** What became of it, in a word or two. */
export function useOutcome() {
  const { t } = useI18n();
  return (item: Learned): string => {
    if (item.status === 'skipped') return t('learning.skipped');
    if (item.status === 'undone')
      return item.kept
        ? `${t('learning.undone')} · ${t('learning.kept', { n: item.kept })}`
        : t('learning.undone');
    const done = item.existing
      ? t('learning.done.existing')
      : item.kind === 'clarify'
        ? t('learning.done.clarify', {
            name: item.choice || t('records.untitled'),
          })
        : t(`learning.done.${item.kind}`);
    return item.status === 'auto' ? `${done} · ${t('learning.auto')}` : done;
  };
}

/** Which one it is: what was saved, not what was offered, once there is a record. */
function useName() {
  const { t, language } = useI18n();
  const words = language === 'vi' ? vi : en;
  const untitled = t('records.untitled');
  return (item: Learned): string => {
    if (item.kind === 'link') {
      const ends = `${item.from || untitled} – ${item.to || untitled}`;
      return item.label ? `${ends} · ${item.label}` : ends;
    }
    const isKept = item.status === 'accepted' || item.status === 'auto';
    if (!isKept || item.made === undefined) return item.text;
    return item.made === null ? words.gone : item.made || untitled;
  };
}

/** One thing to remember, with the person's yes or no. */
export function Offer({
  item,
  isBusy,
  onAnswer,
}: {
  item: Learned;
  isBusy: boolean;
  onAnswer: Answer;
}) {
  const { t } = useI18n();
  const [label, setLabel] = useState(item.kind === 'link' ? item.label : '');
  const [text, setText] = useState<string>();
  const untitled = t('records.untitled');
  const button = (
    name: string,
    press: () => void,
    variant: 'default' | 'outline' | 'ghost' = 'default',
    isOff = false
  ): ReactNode => (
    <Button
      type="button"
      size="sm"
      variant={variant}
      disabled={isBusy || isOff}
      onClick={press}
    >
      {name}
    </Button>
  );
  const skip = (name = t('learning.skip')) =>
    button(name, () => onAnswer('skip'), 'ghost');
  if (item.stale)
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">{t('learning.stale')}</p>
        <div className="flex">{skip()}</div>
      </div>
    );
  switch (item.kind) {
    case 'link':
      return (
        <div className="space-y-2">
          <SavedMarkdown
            text={t('learning.link', {
              a: item.from || untitled,
              b: item.to || untitled,
            })}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={label}
              maxLength={60}
              autoComplete="off"
              aria-label={t('relationships.label')}
              placeholder={t('relationships.labelPlaceholder')}
              className="h-9 w-48"
              onChange={(event) => setLabel(event.target.value)}
            />
            {button(t('learning.saveLink'), () =>
              onAnswer('accept', { label: label.trim() })
            )}
            {skip()}
          </div>
        </div>
      );
    case 'clarify':
      return (
        <div className="space-y-2">
          <SavedMarkdown text={t('learning.clarify', { name: item.text })} />
          <div className="flex flex-wrap gap-2">
            {item.options.map(({ id, title }) => (
              <Button
                key={id}
                type="button"
                size="sm"
                variant="outline"
                className="max-w-64"
                disabled={isBusy}
                onClick={() => onAnswer('accept', { choice: id })}
              >
                <span className="truncate">{title || untitled}</span>
              </Button>
            ))}
            {skip(t('learning.clarifyNone'))}
          </div>
        </div>
      );
    case 'concept':
      return (
        <div className="space-y-2">
          <SavedMarkdown text={t('learning.concept', { title: item.text })} />
          <div className="flex flex-wrap gap-2">
            {button(t('learning.create'), () => onAnswer('accept'))}
            {skip()}
          </div>
        </div>
      );
    case 'fact':
      return (
        <div className="space-y-2">
          {text === undefined ? (
            <SavedMarkdown text={item.text} />
          ) : (
            <Textarea
              value={text}
              maxLength={1_000}
              aria-label={t('learning.factText')}
              placeholder={t('learning.factText')}
              onChange={(event) => setText(event.target.value)}
            />
          )}
          <div className="flex flex-wrap gap-2">
            {button(
              t('learning.save'),
              () =>
                onAnswer(
                  'accept',
                  text === undefined || text.trim() === item.text
                    ? {}
                    : { text: text.trim() }
                ),
              'default',
              text !== undefined && !text.trim()
            )}
            {text === undefined &&
              button(
                t('learning.edit'),
                () => setText(item.text),
                'outline'
              )}
            {skip()}
          </div>
        </div>
      );
  }
}

/** What was learned from these questions couldn't be read. Stands with the steps of the answer. */
export function LearnedProblem({ turns }: { turns: readonly string[] }) {
  const { language } = useI18n();
  const words = language === 'vi' ? vi : en;
  const failed = useQueries({
    queries: turns.map((turn) => learnedQuery(turn)),
  }).filter(({ data, isError }) => !data && isError);
  if (!failed.length) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2">
      <span>{words.notShown}</span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={failed.some(({ isFetching }) => isFetching)}
        onClick={() => {
          for (const { refetch } of failed) void refetch();
        }}
      >
        {words.tryAgain}
      </Button>
    </div>
  );
}

/** Under an answer in Chat: what its question offered, and what became of it. */
export function LearnedUnder({
  turn,
  isEarlier = false,
}: {
  turn: string;
  /** Its question was edited since. Lumen can only undo what it kept of it. */
  isEarlier?: boolean;
}) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const outcome = useOutcome();
  const nameOf = useName();
  const { data } = useQuery(learnedQuery(turn));
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  /** Undone a moment ago, so that the page says what became of it. */
  const [undone, setUndone] = useState<ReadonlyMap<string, string>>(new Map());
  const words = language === 'vi' ? vi : en;
  // While learning is off, only what was kept before shows, with its Undo.
  const items = data?.items.filter(
    ({ id, status }) =>
      (data.mode !== 'off' && !isEarlier) ||
      status === 'accepted' ||
      status === 'auto' ||
      (isEarlier && status === 'undone' && undone.has(id))
  );
  if (!items?.length) return null;
  const title = isEarlier ? words.earlier : t('learning.cards');
  const answer = async (item: Learned, verb: Verb, said?: Said) => {
    if (busy) return;
    setBusy(item.id);
    setProblem(undefined);
    const { code } = await answerLearned(item, verb, said);
    setBusy(undefined);
    if (code === 'cancelled') return;
    if (code) setProblem(words[wordFor(code)]);
    else if (verb === 'undo')
      setUndone((before) => new Map(before).set(item.id, nameOf(item)));
    void client.invalidateQueries({ queryKey: rememberedKeys.all });
  };
  return (
    <section aria-label={title} className="mt-3 space-y-2 text-sm">
      <h4 className="font-medium text-muted-foreground text-xs">
        {title}
      </h4>
      <ul className="space-y-2">
        {items.map((item) => {
          const isDone = item.status === 'accepted' || item.status === 'auto';
          // Once it is undone its record is gone, and its name with it.
          const name =
            (item.status === 'undone' && undone.get(item.id)) || nameOf(item);
          const does = t(isDone ? 'learning.undo' : 'learning.showAgain');
          return (
            <li
              key={item.id}
              className="wrap-anywhere rounded-lg border bg-card p-3"
            >
              {item.status === 'proposed' ? (
                <Offer
                  item={item}
                  isBusy={busy !== undefined}
                  onAnswer={(verb, said) => void answer(item, verb, said)}
                />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p>{name}</p>
                    <p className="text-muted-foreground">{outcome(item)}</p>
                  </div>
                  {(isDone || !isEarlier) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`${does}: ${name}`}
                      disabled={busy !== undefined}
                      onClick={() =>
                        void answer(item, isDone ? 'undo' : 'again')
                      }
                    >
                      {does}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
    </section>
  );
}
