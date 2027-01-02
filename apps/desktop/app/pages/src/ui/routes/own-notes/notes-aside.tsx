import { Plus, Search } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import type { RefObject } from 'react';
import { Loading } from '../../components/loading';
import { PAGE_X } from '../../components/page';
import { useI18n } from '../../i18n';
import { NoteList } from './note-list';
import type { Shown, Tab } from './rows';

/** The list beside the note, where the window has no shared sidebar. */
export function NotesAside({
  rows,
  tab,
  typed,
  isFinding,
  isOpen,
  current,
  hint,
  heard,
  fault,
  searchField,
  onTab,
  onType,
  onAgain,
  onOpen,
  onRemove,
  canAdd = true,
}: {
  rows?: Shown[];
  tab: Tab;
  typed: string;
  isFinding: boolean;
  /** A note is open. On a narrow window the list and the note take turns. */
  isOpen: boolean;
  current?: string;
  hint?: string;
  heard: string;
  /** Why the notes could not be read. */
  fault?: string;
  searchField: RefObject<HTMLInputElement | null>;
  onTab: (tab: Tab) => void;
  onType: (typed: string) => void;
  onAgain: () => void;
  onOpen: (id?: string) => void;
  onRemove?: ((id: string) => void) | undefined;
  canAdd?: boolean;
}) {
  const { t } = useI18n();
  return (
    <aside
      aria-label={t('ownNotes.title')}
      className={`${isOpen ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col md:w-72 md:border-r`}
    >
      <header
        data-page=""
        className={`flex items-center gap-2 pt-4 pb-2 md:pt-6 ${PAGE_X}`}
      >
        <h1 className="mr-auto font-semibold text-lg">{t('ownNotes.title')}</h1>
        {canAdd && (<Button
          size="icon"
          variant="ghost"
          aria-label={t('ownNotes.new')}
          title={t('ownNotes.new')}
          onClick={() => onOpen()}
        >
          <Plus aria-hidden="true" />
        </Button>)}
      </header>
      <div className={`relative pb-2 ${PAGE_X}`}>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-2.5 left-7 size-4 text-muted-foreground md:left-9"
        />
        <Input
          ref={searchField}
          type="search"
          className="pl-9"
          maxLength={200}
          aria-label={t('ownNotes.search')}
          placeholder={t('ownNotes.search')}
          value={typed}
          onChange={(event) => onType(event.target.value)}
        />
      </div>
      <p role="status" className="sr-only">
        {heard}
      </p>
      {!isFinding && (
        <div
          role="group"
          aria-label={t('ownNotes.title')}
          className={`flex gap-1 pb-2 ${PAGE_X}`}
        >
          {(['inbox', 'archive'] as const).map((name) => (
            <Button
              key={name}
              size="sm"
              variant={tab === name ? 'secondary' : 'ghost'}
              aria-pressed={tab === name}
              className="flex-1"
              onClick={() => onTab(name)}
            >
              {t(`ownNotes.${name}`)}
            </Button>
          ))}
        </div>
      )}
      {fault ? (
        <div role="alert" className="space-y-2 p-4 text-sm">
          <p>{fault}</p>
          <Button size="sm" variant="outline" onClick={onAgain}>
            {t('app.retry')}
          </Button>
        </div>
      ) : !rows ? (
        <Loading className="p-4" />
      ) : rows.length ? (
        <NoteList
          key={isFinding ? 'found' : tab}
          rows={rows}
          current={current}
          hint={hint}
          onOpen={onOpen}
          onRemove={onRemove}
        />
      ) : (
        <p
          role={isFinding ? undefined : 'status'}
          className="p-4 text-muted-foreground text-sm"
        >
          {t(
            isFinding
              ? 'ownNotes.noMatch'
              : tab === 'archive'
                ? 'ownNotes.emptyArchive'
                : canAdd ? 'ownNotes.empty' : 'ownNotes.emptyInbox'
          )}
        </p>
      )}
    </aside>
  );
}
