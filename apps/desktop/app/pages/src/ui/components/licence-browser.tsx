import { Disclosure, DisclosureTitle } from './disclosure';
import { ArrowLeft, Copy, FileText, Search } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import {
  type KeyboardEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import {
  type LicenceRow,
  licenceRows,
  matchingRows,
  noticeGroups,
} from './licence-index';
import './licence-browser.css';

const words = {
  en: {
    search: 'Search packages, versions or licences',
    placeholder: 'Search packages',
    list: 'Packages and notices',
    app: 'Tuturuuu',
    engine: 'Lumen engine',
    references: 'Included software',
    files: 'Electron and Chromium licence files',
    full: 'Full text',
    copy: 'Copy notice',
    copyAll: 'Copy full text',
    copied: 'Copied',
    back: 'Back',
    empty: 'No matching notices',
    clear: 'Clear search',
    covers: 'Covered by this notice',
    see: 'See notice',
  },
  vi: {
    search: 'Tìm gói, phiên bản hoặc giấy phép',
    placeholder: 'Tìm gói phần mềm',
    list: 'Gói và thông báo bản quyền',
    app: 'Tuturuuu',
    engine: 'Bộ máy Lumen',
    references: 'Phần mềm đi kèm',
    files: 'Tệp giấy phép Electron và Chromium',
    full: 'Toàn văn',
    copy: 'Sao chép thông báo',
    copyAll: 'Sao chép toàn văn',
    copied: 'Đã sao chép',
    back: 'Quay lại',
    empty: 'Không tìm thấy thông báo phù hợp',
    clear: 'Xóa tìm kiếm',
    covers: 'Phạm vi áp dụng',
    see: 'Xem thông báo',
  },
};

function NoticeReader({
  row,
  raw,
  back,
}: {
  row?: LicenceRow;
  raw: string;
  back?: () => void;
}) {
  const { t, language } = useI18n();
  const w = words[language];
  const title = useId();
  const group = row?.group;
  const licence = row?.licence === 'as stated below' ? w.see : row?.licence;
  const copy = async () => {
    if (await copyText(group?.raw ?? raw)) toast.success(w.copied);
    else toast.error(t('error.clipboard'));
  };
  return (
    <section className="licence-reader" aria-labelledby={title}>
      <div className="licence-toolbar flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        {back && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="licence-back"
            onClick={back}
          >
            <ArrowLeft aria-hidden="true" />
            {w.back}
          </Button>
        )}
        <div className="min-w-0 grow basis-36 wrap-anywhere">
          <h3 id={title} className="font-semibold text-base">
            {row ? row.name || w.references : w.full}
          </h3>
          {row && (
            <p className="select-text text-muted-foreground text-sm">
              {[row.version, licence, w[row.group.source]]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="licence-copy h-auto max-w-full whitespace-normal py-2"
          onClick={() => void copy()}
        >
          <Copy aria-hidden="true" />
          {group ? w.copy : w.copyAll}
        </Button>
      </div>
      <div
        className="licence-document"
        tabIndex={0}
        role="region"
        aria-labelledby={title}
      >
        {group && group.headers.length > 1 && (
          <Disclosure className="mb-4 rounded-lg border bg-muted/40 p-3 text-sm">
            <DisclosureTitle className="cursor-pointer font-medium">
              {w.covers} ({group.headers.length})
            </DisclosureTitle>
            <ul className="mt-2 space-y-1">
              {group.headers.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </Disclosure>
        )}
        {group && group.headers.length === 1 && (
          <p className="mb-4 text-muted-foreground text-sm">
            {group.headers[0]}
          </p>
        )}
        <pre>{group?.text ?? raw}</pre>
      </div>
    </section>
  );
}

export function LicenceBrowser({ raw }: { raw: string }) {
  const { language } = useI18n();
  const w = words[language];
  const [query, setQuery] = useState('');
  const [selected, select] = useState<number | 'full'>();
  const [reading, read] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const all = useMemo(() => licenceRows(noticeGroups(raw)), [raw]);
  const rows = useMemo(() => matchingRows(all, query), [all, query]);
  const full = selected === 'full' || !all.length;
  const row = full
    ? undefined
    : (rows.find((it) => it.id === selected) ?? rows[0]);
  const searchId = useId();

  useLayoutEffect(() => {
    const browser = root.current!;
    const reader = () =>
      browser.querySelector<HTMLElement>('.licence-document');
    const compact = window.matchMedia('(width < 48rem)');
    const resize = () => {
      // Back disappears when both panes fit. Move focus before removing it.
      if (
        !compact.matches &&
        browser.querySelector('.licence-back') === document.activeElement
      )
        reader()?.focus();
      setNarrow(compact.matches);
    };
    resize();
    compact.addEventListener('change', resize);
    (search.current ?? reader())?.focus();
    return () => compact.removeEventListener('change', resize);
  }, []);

  const change = (value: string) => {
    setQuery(value);
    select(undefined);
    read(false);
    if (list.current) list.current.scrollTop = 0;
  };
  const show = (id: number | 'full') => {
    flushSync(() => {
      select(id);
      read(true);
    });
    root.current?.querySelector<HTMLElement>('.licence-document')?.focus();
  };
  const back = () => {
    flushSync(() => read(false));
    root.current
      ?.querySelector<HTMLElement>(
        full ? '.licence-full' : '[aria-selected=true]'
      )
      ?.focus();
  };
  const move = (event: KeyboardEvent, index: number) => {
    const { altKey, metaKey, ctrlKey, nativeEvent, key } = event;
    if (altKey || metaKey || ctrlKey || nativeEvent.isComposing) return;
    const last = rows.length - 1;
    let to = -1;
    if (key === 'ArrowDown') to = Math.min(last, index + 1);
    if (key === 'ArrowUp') to = index === -1 ? last : Math.max(0, index - 1);
    if (index >= 0 && key === 'Home') to = 0;
    if (index >= 0 && key === 'End') to = last;
    const next = rows[to];
    if (!next) return;
    event.preventDefault();
    select(next.id);
    list.current
      ?.querySelector<HTMLElement>(`[data-row="${next.id}"]`)
      ?.focus();
  };

  return (
    <div
      ref={root}
      className="licence-browser"
      data-narrow={narrow ? '' : undefined}
      data-view={!all.length ? 'raw' : reading ? 'reader' : 'list'}
      onFocusCapture={(event) => {
        // Keep the focused pane in view when resizing or zooming.
        read(Boolean(event.target.closest('.licence-reader')));
      }}
      data-empty={!rows.length && !full ? '' : undefined}
    >
      {all.length > 0 && (
        <aside className="licence-sidebar bg-muted/30">
          <div className="relative m-3">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <label htmlFor={searchId} className="sr-only">
              {w.search}
            </label>
            <Input
              ref={search}
              id={searchId}
              type="search"
              className="bg-background pl-9"
              placeholder={w.placeholder}
              autoComplete="off"
              maxLength={160}
              spellCheck={false}
              value={query}
              onChange={(event) => change(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  !event.nativeEvent.isComposing &&
                  rows[0]
                ) {
                  event.preventDefault();
                  show(rows[0].id);
                } else move(event, -1);
              }}
            />
          </div>
          <div
            className="licence-results"
            ref={list}
            role="listbox"
            aria-label={w.list}
          >
            {rows.map((item, index) => (
              <div key={item.id} role="presentation">
                {item.group.source !== rows[index - 1]?.group.source && (
                  <div
                    className="px-3 pt-3 pb-1 font-semibold text-muted-foreground text-xs"
                    aria-hidden="true"
                  >
                    {w[item.group.source]}
                  </div>
                )}
                <button
                  type="button"
                  role="option"
                  data-row={item.id}
                  tabIndex={item === (row ?? rows[0]) ? 0 : -1}
                  aria-selected={item === row}
                  className="licence-option hover:bg-accent aria-selected:bg-accent aria-selected:text-accent-foreground"
                  onClick={() => show(item.id)}
                  onKeyDown={(event) => move(event, index)}
                >
                  <span className="sr-only">{w[item.group.source]} </span>
                  <span className="line-clamp-2 font-medium">
                    {item.name || w.references}
                  </span>
                  <span className="line-clamp-2 text-muted-foreground text-xs">
                    {[
                      item.version,
                      item.licence === 'as stated below' ? w.see : item.licence,
                    ]
                      .filter(Boolean)
                      .join(' · ') ||
                      (item.group.source === 'references' && item.name
                        ? w.files
                        : w.see)}
                  </span>
                </button>
              </div>
            ))}
          </div>
          {!rows.length && (
            <div className="px-4 py-3 text-sm">
              <p role="status">{w.empty}</p>
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => {
                  change('');
                  search.current?.focus();
                }}
              >
                {w.clear}
              </Button>
            </div>
          )}
          <div className="border-t p-2">
            <Button
              type="button"
              variant="ghost"
              className="licence-full w-full justify-start"
              aria-pressed={full}
              onClick={() => show('full')}
            >
              <FileText aria-hidden="true" />
              {w.full}
            </Button>
          </div>
        </aside>
      )}
      {(row || full) && (
        <NoticeReader
          key={row?.id ?? 'full'}
          row={row}
          raw={raw}
          back={all.length && narrow ? back : undefined}
        />
      )}
    </div>
  );
}
