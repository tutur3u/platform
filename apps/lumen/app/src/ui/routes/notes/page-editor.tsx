import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { Placeholder } from '@tiptap/extensions';
import { type Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Bold, Code, Italic, List, ListChecks, ListOrdered, Minus, Quote, Redo2, Strikethrough, Table, Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { AddBlockMenu, PartHandle, useInsertItems } from '../../components/entry/arrange-menu';
import { blockNodes } from '../../components/entry/block-node';
import '../../components/entry/entry.css';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/single-line-select';
import { WikilinkTextarea } from '../../components/wikilink-textarea';
import { useI18n } from '../../i18n';
import { currentPlace, movePart } from '../../lib/entry/arrange';
import { type OpenPage, openPage } from '../../lib/entry/page';
import { titlesQuery } from '../../queries';
import { extensions, leadsTo, openLink, openSlash } from './format';

const STYLES = ['text', 'title', 'heading', 'subheading'] as const;
type Style = (typeof STYLES)[number];

interface PageProps {
  value: string;
  label: string;
  onChange: (markdown: string) => void;
  /** Follows a link to a record. Without it, links are only text while the page is written. */
  onOpen?: (title: string) => void;
  focus?: boolean;
  /** The box that may have been given the focus before the page was there to take it. */
  wanted?: RefObject<HTMLElement | null>;
  tools?: ReactNode;
}

/** A text as it reads: formatted while it is written, saved as Markdown. What was not changed is saved exactly as it was. */
export default function PageEditor(props: PageProps) {
  return <OpenedPage {...props} />;
}

/** The same page inside a block. */
export function InnerPage(props: Pick<PageProps, 'value' | 'label' | 'onChange'>) {
  return <OpenedPage {...props} inner />;
}

function OpenedPage({ value, onChange, ...props }: PageProps & { inner?: boolean }) {
  const { t } = useI18n();
  /** Without a page, the text is written as Markdown: the page would have changed it. */
  const [shown, setShown] = useState<{ page: OpenPage | null; round: number }>();
  const written = useRef<string | null>(null);
  useEffect(() => {
    if (written.current === value) return;
    let live = true;
    const open = () => void openPage(value).catch(() => null).then((page) => {
      if (!live) return;
      written.current = value;
      setShown((before) => ({ page, round: (before?.round ?? 0) + 1 }));
    });
    // The text changed elsewhere. What is being typed right now arrives here a moment later and is not a change.
    const wait = written.current === null ? (open(), 0) : window.setTimeout(open, 60);
    return () => { live = false; window.clearTimeout(wait); };
  }, [value]);
  if (!shown) return <p className="min-h-12 flex-1 whitespace-pre-wrap break-words py-3 text-sm">{value}</p>;
  const change = (text: string) => {
    if (text === written.current) return;
    written.current = text;
    onChange(text);
  };
  if (!shown.page) return (
    <div className="space-y-2 py-2">
      <p className="text-muted-foreground text-sm">{t('notes.keepMarkdown')}</p>
      <WikilinkTextarea aria-label={props.label} rows={8} className="min-h-40 font-mono text-sm" value={value} onValueChange={change} />
    </div>
  );
  return <Page key={shown.round} {...props} page={shown.page} focus={props.focus && shown.round === 1} onChange={change} onUnfit={() => setShown({ page: null, round: shown.round + 1 })} />;
}

/** What can be picked while typing: a record after `[[`, or a block after `/`. */
type Asked = { what: 'link' | 'slash'; text: string; from: number; to: number; left: number; top: number };

function Page({ page, onUnfit, label, focus, wanted, inner, tools, onChange, onOpen }: Omit<PageProps, 'value'> & { page: OpenPage; onUnfit: () => void; inner?: boolean }) {
  const { t } = useI18n();
  const listId = useId();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const keys = useRef<(event: KeyboardEvent) => boolean>(() => false);

  const track = (editor: Editor) => {
    const link = editor.isFocused ? openLink(editor) : null;
    const slash = editor.isFocused && !link ? openSlash(editor) : null;
    const found = link ?? slash;
    const frame = box.current?.getBoundingClientRect();
    if (!found || !frame) return setAsked(null);
    const at = editor.view.coordsAtPos(found.from);
    setAsked({ ...found, what: link ? 'link' : 'slash', left: Math.max(0, Math.min(at.left - frame.left, frame.width - 260)), top: at.bottom - frame.top + 4 });
    setActive(0);
  };
  const editor = useEditor({
    extensions: [...extensions(), ...blockNodes(), Placeholder.configure({ placeholder: t(inner ? 'entry.text' : 'entry.pageHint') })],
    content: page.content,
    injectCSS: false,
    autofocus: focus ? 'end' : false,
    onUpdate: ({ editor: current }) => {
      let text: string;
      // What cannot be written is not kept in the page either: the last text goes on as Markdown.
      try { text = page.write(current.state.doc); } catch { return onUnfit(); }
      onChange(text);
      track(current);
    },
    onSelectionUpdate: ({ editor: current }) => track(current),
    onBlur: () => setAsked(null),
    editorProps: {
      attributes: { class: 'lumen-note', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, spellcheck: 'true' },
      handleKeyDown: (_, event) => keys.current(event),
      // A plain click places the caret. With Command or Control it follows the link.
      handleClick: (_, __, event) => {
        if (!event.metaKey && !event.ctrlKey) return false;
        const target = event.target as HTMLElement;
        const title = target.closest<HTMLElement>('.lumen-wikilink')?.dataset.title;
        const link = target.closest('a');
        const href = link && leadsTo(link);
        if (title) onOpen?.(title);
        else if (href) window.open(href, '_blank', 'noopener,noreferrer');
        return Boolean(title || link);
      },
    },
  });
  // Checked once more on the page the editor really made, before anything can be typed.
  const [fits] = useState(() => page.start(editor.state.doc));
  useEffect(() => { if (!fits) onUnfit(); }, [fits]);
  useEffect(() => { if (wanted?.current && document.activeElement === wanted.current) editor.commands.focus('end'); }, [editor, wanted]);
  const items = useSuggestions(editor, asked);
  const pick = (item: Suggestion) => { if (!asked) return; setAsked(null); item.run(asked); };
  useEffect(() => {
    keys.current = (event) => {
      if (event.isComposing) return false;
      const up = event.key === 'ArrowUp';
      if (event.altKey && event.shiftKey && (up || event.key === 'ArrowDown')) {
        const place = currentPlace(editor);
        if (place) movePart(editor, place, up ? -1 : 1);
        return true;
      }
      // This saves the entry. It must not also break the line.
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) return true;
      if (!items.length) return false;
      if (up || event.key === 'ArrowDown') setActive((index) => (index + (up ? items.length - 1 : 1)) % items.length);
      else if (event.key === 'Enter' || event.key === 'Tab') { const item = items[active]; if (item) pick(item); }
      else return false;
      return true;
    };
  });
  useEffect(() => {
    // The page exists only once the editor has mounted into the box.
    const element = box.current?.querySelector('.lumen-note');
    if (!element) return;
    for (const [name, on] of [['aria-controls', listId], ['aria-activedescendant', `${listId}-${active}`]] as const) {
      if (items.length) element.setAttribute(name, on);
      else element.removeAttribute(name);
    }
    if (items.length) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, items.length, listId]);
  const escape = (event: ReactKeyboardEvent) => { if (event.key === 'Escape' && asked) { event.stopPropagation(); setAsked(null); } };

  return (
    <div className={inner ? 'entry-inner flex flex-col rounded-md border bg-background px-2' : 'entry-page flex min-h-0 flex-1 flex-col'}>
      <Toolbar editor={editor} inner={inner}>{tools}</Toolbar>
      <div ref={box} data-own-escape={items.length ? '' : undefined} onKeyDown={escape} className={`relative flex flex-1 flex-col ${inner ? '' : 'min-h-40'}`}>
        <EditorContent editor={editor} className="flex flex-1 flex-col" />
        {!inner && <PartHandle editor={editor} box={box} />}
        {asked && items.length > 0 && <div id={listId} role="listbox" aria-label={t(asked.what === 'link' ? 'links.suggestions' : 'entry.blocks')} style={{ left: asked.left, top: asked.top }}
          className="absolute z-50 max-h-60 w-64 max-w-full overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
          {items.map((item, index) => <div key={item.id} id={`${listId}-${index}`} role="option" aria-selected={index === active}
            className={`flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm ${index === active ? 'bg-accent text-accent-foreground' : ''}`}
            onMouseDown={(event) => { event.preventDefault(); pick(item); }}>{item.icon && <item.icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}<span className="truncate">{item.label}</span></div>)}
        </div>}
      </div>
    </div>
  );
}

interface Suggestion { id: string; label: string; icon?: typeof Bold; run: (asked: Asked) => void }

function useSuggestions(editor: Editor, asked: Asked | null): Suggestion[] {
  const [search] = useDebouncedValue(asked?.what === 'link' ? asked.text : '', { wait: 120 });
  const titles = useQuery({ ...titlesQuery(search, undefined, 8), enabled: asked?.what === 'link' });
  const inserts = useInsertItems(editor);
  if (!asked) return [];
  if (asked.what === 'slash') return inserts(asked.text).map((item) => ({
    ...item, run: ({ from, to }) => { editor.chain().focus().deleteRange({ from, to }).run(); item.run(); },
  }));
  return (titles.data ?? []).filter((item) => item.title).map(({ id, title }) => ({
    id, label: title, run: ({ from, to }) => {
      const after = editor.state.doc.textBetween(to, Math.min(to + 2, editor.state.doc.content.size), ' ', ' ');
      editor.chain().focus().insertContentAt({ from, to: to + (after === ']]' ? 2 : 0) }, { type: 'text', text: `[[${title}]]` }).run();
    },
  }));
}

function Toolbar({ editor, inner, children }: { editor: Editor; inner?: boolean; children?: ReactNode }) {
  const { t } = useI18n();
  const now = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      style: (current.isActive('heading', { level: 1 }) ? 'title' : current.isActive('heading', { level: 2 }) ? 'heading' : current.isActive('heading') ? 'subheading' : 'text') as Style,
      bold: current.isActive('bold'), italic: current.isActive('italic'), strike: current.isActive('strike'), code: current.isActive('code'),
      bullets: current.isActive('bulletList'), numbers: current.isActive('orderedList'), checks: current.isActive('taskList'),
      quote: current.isActive('blockquote'), table: current.isActive('table'), undo: current.can().undo(), redo: current.can().redo(),
    }),
  });
  const run = () => editor.chain().focus();
  const style = (value: Style) => value === 'text' ? run().setParagraph().run() : run().setHeading({ level: value === 'title' ? 1 : value === 'heading' ? 2 : 3 }).run();
  const tool = (key: 'bold' | 'italic' | 'strike' | 'code' | 'bullets' | 'numbers' | 'checks' | 'quote' | 'table' | 'rule', Icon: typeof Bold, act: () => void) => (
    <Button key={key} type="button" size="icon" variant={key !== 'rule' && now[key] ? 'secondary' : 'ghost'} className="size-8" aria-pressed={key === 'rule' ? undefined : now[key]}
      aria-label={t(`notes.f.${key}`)} title={t(`notes.f.${key}`)} onMouseDown={(event) => event.preventDefault()} onClick={act}><Icon aria-hidden="true" className="size-4" /></Button>
  );
  return (
    <div role="toolbar" aria-label={t('notes.f.style')} className={`flex flex-wrap items-center gap-0.5 border-b py-1.5 ${inner ? '' : 'sticky top-0 z-20 bg-background/95'}`}>
      <AddBlockMenu editor={editor} />
      <Select value={now.style} onValueChange={(value) => style(value as Style)}>
        <SelectTrigger aria-label={t('notes.f.style')} className="h-8 w-32 border-0 shadow-none"><SelectValue /></SelectTrigger>
        <SelectContent>{STYLES.map((item) => <SelectItem key={item} value={item}>{t(`notes.f.${item}`)}</SelectItem>)}</SelectContent>
      </Select>
      {tool('bold', Bold, () => run().toggleBold().run())}
      {tool('italic', Italic, () => run().toggleItalic().run())}
      {!inner && tool('strike', Strikethrough, () => run().toggleStrike().run())}
      {!inner && tool('code', Code, () => run().toggleCode().run())}
      {tool('checks', ListChecks, () => run().toggleTaskList().run())}
      {tool('bullets', List, () => run().toggleBulletList().run())}
      {tool('numbers', ListOrdered, () => run().toggleOrderedList().run())}
      {!inner && tool('quote', Quote, () => run().toggleBlockquote().run())}
      {tool('table', Table, () => now.table ? run().deleteTable().run() : run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
      {!inner && tool('rule', Minus, () => run().setHorizontalRule().run())}
      {!inner && <><Button type="button" size="icon" variant="ghost" className="size-8" disabled={!now.undo} aria-label={t('notes.f.undo')} title={t('notes.f.undo')} onClick={() => run().undo().run()}><Undo2 aria-hidden="true" className="size-4" /></Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" disabled={!now.redo} aria-label={t('notes.f.redo')} title={t('notes.f.redo')} onClick={() => run().redo().run()}><Redo2 aria-hidden="true" className="size-4" /></Button></>}
      {children && <div className="ml-auto flex items-center gap-1">{children}</div>}
    </div>
  );
}
