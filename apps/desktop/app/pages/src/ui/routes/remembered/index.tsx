import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import {
  type UseQueryResult,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { plainWords } from '../../../domain/plain-text';
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
  en,
  type RememberedWord,
  vi,
} from '../../app/texts/remembered';
import { ChangeNotice } from '../../components/change-notice';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { Loading } from '../../components/loading';
import { Page, PageTitle } from '../../components/page';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { attribution } from '../../components/studio/attribution';
import { SavedMarkdown } from '../../components/saved-markdown';
import { type Panel, useModuleChoice, usePanel } from '../chat/module-panel';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { foldSearch } from '../../lib/settings-search';
import { type Notices, useNotices } from '../../lib/use-notices';
import { onChange, onClear } from '../../this-mac';
import { isGone, useWords as useTroubleWords, wordFor } from '../graph/words';
import {
  type LearningMode,
  learningQuery,
  rememberedKeys,
  type Said,
  type SavedNote,
  savedQuery,
  inChatsQuery,
  type Verb,
  type Waiting,
  waitingQuery,
} from './calls';
import { type Back, useMemoryChanges } from './changes';
import { MemoryForm } from './form';
import { Offer } from './learned';

/** Shorter lists are read faster than searched. */
const FEW = 4;

function useWords() {
  const { language } = useI18n();
  const words = language === 'vi' ? vi : en;
  return (word: RememberedWord) => words[word];
}

/** What Lumen remembers for the person. */
export function MemoryPage() {
  const client = useQueryClient();
  const [turn, setTurn] = useState(0);
  const [isWaiting, setIsWaiting] = useState(false);
  useLayoutEffect(() => {
    // A lock or another account: nothing of what was read stays, in the store or on the page.
    const clear = onClear(() => {
      client.removeQueries({ queryKey: rememberedKeys.all });
      setIsWaiting(true);
      setTurn((before) => before + 1);
    });
    const changed = onChange(() => setIsWaiting(false));
    return () => {
      clear();
      changed();
    };
  }, [client]);
  const notices = useNotices<Back>();
  const { last, drop } = notices;
  useEffect(() => {
    if (last?.until === undefined) return;
    // Undo is there only while it works.
    const timer = setTimeout(
      () => drop(last.undo),
      Math.max(0, last.until - Date.now())
    );
    return () => clearTimeout(timer);
  }, [last, drop]);
  // What was typed is kept in `draft.ts`, and it comes back with the page.
  return isWaiting ? null : <OpenMemory key={turn} notices={notices} />;
}

function OpenMemory({ notices }: { notices: Notices<Back> }) {
  const word = useWords();
  const changes = useMemoryChanges(notices);
  const { draft, isBusy, write, close, onSend } = changes;
  const { remove, undo, reply, learn } = changes;
  const { t } = useI18n();
  const saved = useQuery(savedQuery);
  const learning = useQuery(learningQuery);
  const use = useQuery(inChatsQuery);
  const isLearning = (learning.data?.mode ?? 'off') !== 'off';
  const waiting = useQuery({ ...waitingQuery, enabled: isLearning });
  // The project is gone, so nothing that was read from it may stay in sight.
  const gone = [saved, learning, use, waiting].find(({ error }) =>
    isGone(error)
  );
  const [group, select] = useModuleChoice('memory-section', 'all');
  const section = group === 'waiting' && !isLearning ? 'all' : group;
  const panel = useMemo<Panel | undefined>(() => {
    if (gone) return;
    const rows = [
      { id: 'all', text: t('settings.tab.memory'), icon: 'memory' as const },
      { id: 'saved', text: t('memory.saved'), icon: 'Bookmark' as const },
      ...(isLearning
        ? [
            {
              id: 'waiting',
              text: t('memory.waiting'),
              icon: 'Clock' as const,
            },
          ]
        : []),
      { id: 'usage', text: t('memory.chats'), icon: 'conversation' as const },
    ];
    return {
      part: 'memory',
      create: { id: 'add-memory', text: t('studio.memoryNew') },
      add: () => write(null),
      groups: [{ id: 'memory-sections', rows }],
      selected: section,
      open(id) {
        if (rows.some((row) => row.id === id)) select(id);
      },
    };
  }, [gone, isLearning, section, select, t, write]);
  usePanel(panel);
  return (
    <Page className="relative space-y-6">
      <div className="flex items-center justify-between gap-3">
        <PageTitle>{t('settings.tab.memory')}</PageTitle>
        {!gone && (
          <Button type="button" size="sm" onClick={() => write(null)}>
            <Plus aria-hidden="true" className="size-4" />
            {t('studio.memoryNew')}
          </Button>
        )}
      </div>
      {!gone && (
        <ChangeNotice
          notices={notices}
          label={word('undo')}
          isBusy={isBusy}
          onUndo={(last) => void undo(last)}
        />
      )}
      {draft && !gone && (
        <MemoryForm
          key={draft.of?.id ?? 'new'}
          first={draft}
          onSend={onSend}
          onClose={close}
        />
      )}
      {gone ? (
        <div className="rounded-xl border bg-card">
          <Trouble of={gone} />
        </div>
      ) : (
        <>
          {(section === 'all' || section === 'saved') && (
            <Saved
              notes={saved}
              recall={use.data?.recall}
              onEdit={write}
              onRemove={(note) => void remove(note)}
            />
          )}
          {isLearning && (section === 'all' || section === 'waiting') && (
            <WaitingList
              waiting={waiting}
              isBusy={isBusy}
              onAnswer={(item, verb, said) => void reply(item, verb, said)}
            />
          )}
          {(section === 'all' || section === 'usage') && (
            <InChats
              learning={learning}
              use={use}
              isBusy={isBusy}
              onMode={(mode) => void learn(mode)}
            />
          )}
        </>
      )}
    </Page>
  );
}

type Asked<Value> = UseQueryResult<Value>;

/** Why something could not be read, with a way to ask again. */
function Trouble({ of }: { of: Pick<Asked<unknown>, 'error' | 'refetch'> }) {
  const word = useTroubleWords();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm md:px-5"
    >
      {word(wordFor(of.error))}
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void of.refetch()}
      >
        {word('again')}
      </Button>
    </div>
  );
}

/** What was read, and above it why it could not be read again. */
function Answer<Value>({
  of,
  children,
}: {
  of: Asked<Value>;
  children: (value: Value) => ReactNode;
}) {
  return (
    <>
      {of.isError && <Trouble of={of} />}
      {of.data !== undefined
        ? children(of.data)
        : !of.isError && <Loading className="p-4 md:px-5" />}
    </>
  );
}

type Actions = {
  onEdit: (note: SavedNote) => void;
  onRemove: (note: SavedNote) => void;
};

function Saved({
  notes,
  recall,
  ...actions
}: Actions & {
  notes: Asked<SavedNote[]>;
  recall: boolean | undefined;
}) {
  const { t } = useI18n();
  const word = useWords();
  return (
    <SettingsSection
      id="remembered-saved"
      title={t('memory.saved')}
      description={
        recall === undefined ? undefined : word(recall ? 'usedOn' : 'usedOff')
      }
    >
      <Answer of={notes}>{(list) => <SavedNotes notes={list} {...actions} />}</Answer>
    </SettingsSection>
  );
}

export function SavedNotes({
  notes,
  ...actions
}: Actions & { notes: SavedNote[] }) {
  const { t } = useI18n();
  const word = useWords();
  const [query, setQuery] = useModuleChoice('memory-search', '');
  if (!notes.length)
    return (
      <div className="p-6 text-center text-sm">
        <p className="font-medium">{word('empty')}</p>
        <a className="my-2 inline-block text-info underline" href="#/chat">
          {t('chat.app.new')}
        </a>
        <p className="text-muted-foreground">{word('emptyHint')}</p>
      </div>
    );
  const isLong = notes.length > FEW;
  const needle = isLong ? foldSearch(query) : '';
  const shown = notes.filter(({ title, body }) =>
    foldSearch(`${title} ${body}`).includes(needle)
  );
  return (
    <>
      {isLong && (
        <div className="p-3">
          <Input
            type="search"
            value={query}
            placeholder={t('app.find')}
            aria-label={t('studio.memorySearch')}
            autoComplete="off"
            className="h-9"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}
      {shown.length ? (
        <ul className="divide-y">
          {shown.map((note) => (
            <Note key={note.id} note={note} {...actions} />
          ))}
        </ul>
      ) : (
        <p
          role="status"
          className="p-6 text-center text-muted-foreground text-sm"
        >
          {t('studio.noMatch')}
        </p>
      )}
    </>
  );
}

/** One line, which opens the whole text. Parse the body only while expanded. */
function Note({
  note,
  onEdit,
  onRemove,
}: Actions & { note: SavedNote }) {
  const { t, language } = useI18n();
  const word = useWords();
  const [expanded, setExpanded] = useState(false);
  const first = note.body.trim().split('\n', 1)[0] ?? '';
  const line = first.includes('<') ? first : plainWords(first);
  const byline = attribution({ ...note, kind: 'memory' })
    .map(({ key, at }) => t(key, { date: showDate(at, language) }))
    .join(' · ');
  return (
    <li>
      <Disclosure
        className="group"
        onToggle={(event) => setExpanded(event.currentTarget.open)}
      >
        <DisclosureTitle className="flex cursor-pointer list-none items-start gap-2 p-4 text-sm md:px-5 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            <span className="wrap-anywhere block font-medium">
              {note.title}
            </span>
            {line !== note.title && (
              <span className="block truncate text-muted-foreground group-open:hidden">
                {line}
              </span>
            )}
          </span>
        </DisclosureTitle>
        <div className="wrap-anywhere space-y-2 pr-4 pb-4 pl-10 text-sm md:pr-5 md:pl-11">
          {expanded && <SavedMarkdown text={note.body} />}
          <p className="text-muted-foreground text-xs">{byline}</p>
          {expanded && (
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={t('studio.edit', { name: note.title })}
                onClick={() => onEdit(note)}
              >
                {word('edit')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={t('studio.delete', { name: note.title })}
                onClick={() => onRemove(note)}
              >
                {word('remove')}
              </Button>
            </div>
          )}
        </div>
      </Disclosure>
    </li>
  );
}

type Answering = {
  isBusy: boolean;
  onAnswer: (item: Waiting, verb: Verb, said?: Said) => void;
};

function WaitingList({
  waiting,
  ...answering
}: Answering & { waiting: Asked<Waiting[]> }) {
  const { t } = useI18n();
  return (
    <SettingsSection
      id="remembered-waiting"
      title={
        waiting.data
          ? t('learning.settings.review', {
              // Lumen gives a hundred at most.
              n: waiting.data.length < 100 ? waiting.data.length : '100+',
            })
          : t('memory.waiting')
      }
      description={t('memory.waitingHint')}
    >
      <Answer of={waiting}>
        {(items) => <WaitingItems items={items} {...answering} />}
      </Answer>
    </SettingsSection>
  );
}

function WaitingItems({
  items,
  isBusy,
  onAnswer,
}: Answering & { items: Waiting[] }) {
  const { t } = useI18n();
  if (!items.length)
    return (
      <p className="p-4 text-muted-foreground text-sm md:px-5">
        {t('learning.settings.reviewEmpty')}
      </p>
    );
  return (
    <ul className="divide-y">
      {items.map((item) => (
        <li
          key={item.id}
          className="wrap-anywhere space-y-1 p-4 text-sm md:px-5"
        >
          <p className="line-clamp-1 text-muted-foreground text-xs">
            {t(`memory.kind.${item.kind}`)} · {item.chat}
          </p>
          <Offer
            item={item}
            isBusy={isBusy}
            onAnswer={(verb, said) => onAnswer(item, verb, said)}
          />
        </li>
      ))}
    </ul>
  );
}

const MODES = ['off', 'review', 'auto'] as const;

/** How chats use what is remembered, and add to it. */
function InChats({
  learning,
  use,
  isBusy,
  onMode,
}: {
  learning: Asked<{ mode: LearningMode }>;
  use: Asked<{ recall: boolean }>;
  isBusy: boolean;
  onMode: (mode: LearningMode) => void;
}) {
  const { t } = useI18n();
  const word = useWords();
  return (
    <SettingsSection
      id="remembered-chats"
      title={t('memory.chats')}
      description={t('learning.settings.description')}
    >
      <Answer of={use}>
        {({ recall }) => (
          <SettingsRow label={t('memory.use')} hint={t('memory.useHint')}>
            <span className="text-sm">{word(recall ? 'on' : 'off')}</span>
          </SettingsRow>
        )}
      </Answer>
      <Answer of={learning}>
        {({ mode }) => (
          <SettingsRow
            label={t('learning.settings.mode')}
            hint={t('learning.settings.modeHint')}
          >
            <Select
              value={mode}
              disabled={isBusy}
              onValueChange={(next) => {
                const chosen = MODES.find((one) => one === next);
                if (chosen && chosen !== mode) onMode(chosen);
              }}
            >
              <SelectTrigger aria-label={t('learning.settings.mode')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODES.map((one) => (
                  <SelectItem key={one} value={one}>
                    {t(`learning.settings.mode.${one}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
        )}
      </Answer>
    </SettingsSection>
  );
}
