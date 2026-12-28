import { type Editor, useEditorState } from '@tiptap/react';
import {
  Bold,
  Code,
  Ellipsis,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Quote,
  Redo2,
  Strikethrough,
  Table,
  Underline,
  Undo2,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Input } from '@tuturuuu/ui/input';
import {
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../single-line-select';
import { isWhole, mayLink, opens } from './clean';

const STYLES = ['text', 'title', 'heading', 'subheading'] as const;
type Style = (typeof STYLES)[number];
const MARKS = {
  bold: Bold,
  italic: Italic,
  underline: Underline,
  strike: Strikethrough,
  code: Code,
} as const;
const LISTS = {
  checks: ListChecks,
  bullets: List,
  numbers: ListOrdered,
  quote: Quote,
} as const;
type Mark = keyof typeof MARKS;
type Block = keyof typeof LISTS;

/** "example.com" is meant as a website, and "name@example.com" as an email address. */
export function whole(typed: string) {
  const address = typed.trim();
  if (!mayLink(address)) return null;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(address)
    ? address
    : /^[^\s/@]+@[^\s/@]+$/.test(address)
      ? `mailto:${address}`
      : `https://${address}`;
  return isWhole(full) ? full : null;
}

export function TextTools({ editor }: { editor: Editor }) {
  const { t } = useI18n();
  const [linking, setLinking] = useState(false);
  const [menu, setMenu] = useState(false);
  /** Chosen in the menu. It is done once the menu is gone, because it changes what stands in the menu. */
  const chosen = useRef<() => boolean>(undefined);
  const now = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      style: (current.isActive('heading', { level: 1 })
        ? 'title'
        : current.isActive('heading', { level: 2 })
          ? 'heading'
          : current.isActive('heading')
            ? 'subheading'
            : 'text') as Style,
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      underline: current.isActive('underline'),
      strike: current.isActive('strike'),
      code: current.isActive('code'),
      checks: current.isActive('taskList'),
      bullets: current.isActive('bulletList'),
      numbers: current.isActive('orderedList'),
      quote: current.isActive('blockquote'),
      table: current.isActive('table'),
      link: current.isActive('link'),
      codeBlock: current.isActive('codeBlock'),
      toggle: current.isActive('details'),
      undo: current.can().undo(),
      redo: current.can().redo(),
    }),
  });
  const run = () => editor.chain().focus();
  const set = (style: Style) =>
    (style === 'text'
      ? run().setParagraph()
      : run().setHeading({
          level: style === 'title' ? 1 : style === 'heading' ? 2 : 3,
        })
    ).run();
  const marks: Record<Mark, () => boolean> = {
    bold: () => run().toggleBold().run(),
    italic: () => run().toggleItalic().run(),
    underline: () => run().toggleUnderline().run(),
    strike: () => run().toggleStrike().run(),
    code: () => run().toggleCode().run(),
  };
  const blocks: Record<Block, () => boolean> = {
    checks: () => run().toggleTaskList().run(),
    bullets: () => run().toggleBulletList().run(),
    numbers: () => run().toggleOrderedList().run(),
    quote: () => run().toggleBlockquote().run(),
  };
  const tool = (
    name: Mark | Block | 'link',
    Icon: typeof Bold,
    act: () => void
  ) => (
    <Button
      key={name}
      type="button"
      size="icon"
      variant={now[name] ? 'secondary' : 'ghost'}
      className="size-8"
      aria-pressed={now[name]}
      aria-label={t(`text.${name}`)}
      title={t(`text.${name}`)}
      onMouseDown={(event) => event.preventDefault()}
      onClick={act}
    >
      <Icon aria-hidden="true" className="size-4" />
    </Button>
  );
  const item = (name: MessageKey, act: () => boolean) => (
    <DropdownMenuItem
      onSelect={() => {
        chosen.current = act;
        // The menu of the design system stays open after a choice.
        setMenu(false);
      }}
    >
      {t(name)}
    </DropdownMenuItem>
  );
  const step = (name: 'undo' | 'redo', Icon: typeof Bold) => (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className="size-8"
      disabled={!now[name]}
      aria-label={t(`text.${name}`)}
      title={t(`text.${name}`)}
      onClick={() => run()[name]().run()}
    >
      <Icon aria-hidden="true" className="size-4" />
    </Button>
  );
  /** ⇧⌘K, because ⌘K searches the whole app. */
  useEffect(() => {
    const open = (event: globalThis.KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== 'k' ||
        !event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        !editor.isFocused
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      setLinking(true);
    };
    addEventListener('keydown', open, true);
    return () => removeEventListener('keydown', open, true);
  }, [editor]);
  return (
    <div className="sticky top-0 z-20 border-b bg-background/95 py-1.5">
      <div
        role="toolbar"
        aria-label={t('text.tools')}
        className="flex flex-wrap items-center gap-0.5"
      >
        <Select
          value={now.style}
          onValueChange={(style) => set(style as Style)}
        >
          <SelectTrigger
            aria-label={t('text.style')}
            className="h-8 w-32 border-0 shadow-none"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              editor.view.focus();
            }}
          >
            {STYLES.map((style) => (
              <SelectItem key={style} value={style}>
                {t(`text.${style}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(Object.keys(MARKS) as Mark[]).map((name) =>
          tool(name, MARKS[name], marks[name])
        )}
        {tool('link', Link2, () => setLinking(!linking))}
        {(Object.keys(LISTS) as Block[]).map((name) =>
          tool(name, LISTS[name], blocks[name])
        )}
        {/* Not modal: the page behind stays usable, and no style is added to it. */}
        <DropdownMenu modal={false} open={menu} onOpenChange={setMenu}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8"
              aria-label={t(now.table ? 'text.table' : 'text.more')}
              title={t(now.table ? 'text.table' : 'text.more')}
            >
              {now.table ? (
                <Table aria-hidden="true" className="size-4" />
              ) : (
                <Ellipsis aria-hidden="true" className="size-4" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              editor.view.focus();
              chosen.current?.();
              chosen.current = undefined;
            }}
          >
            {now.table ? (
              <>
                {item('text.rowAfter', () => run().addRowAfter().run())}
                {item('text.columnAfter', () => run().addColumnAfter().run())}
                <DropdownMenuSeparator />
                {item('text.rowGone', () => run().deleteRow().run())}
                {item('text.columnGone', () => run().deleteColumn().run())}
                {item('text.tableGone', () => run().deleteTable().run())}
              </>
            ) : (
              <>
                {item('text.table', () =>
                  run()
                    .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                    .run()
                )}
                {item('text.toggle', () =>
                  (now.toggle ? run().unsetDetails() : run().setDetails()).run()
                )}
                {item('text.codeBlock', () => run().toggleCodeBlock().run())}
                {item('text.rule', () => run().setHorizontalRule().run())}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {step('undo', Undo2)}
        {step('redo', Redo2)}
      </div>
      {linking && (
        <LinkField editor={editor} onDone={() => setLinking(false)} />
      )}
    </div>
  );
}

function LinkField({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const { t } = useI18n();
  const [before] = useState(() =>
    String(editor.getAttributes('link').href ?? '')
  );
  const [typed, setTyped] = useState(before);
  const [wrong, setWrong] = useState(false);
  const back = () => {
    onDone();
    editor.commands.focus();
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    const href = whole(typed);
    if (!href) return setWrong(true);
    const chain = editor.chain().focus().extendMarkRange('link');
    // Without a chosen text, the address itself is written.
    if (editor.state.selection.empty && !before)
      chain
        .insertContent({
          type: 'text',
          text: typed.trim(),
          marks: [{ type: 'link', attrs: { href } }],
        })
        .run();
    else chain.setLink({ href }).run();
    onDone();
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    back();
  };
  return (
    <form
      onSubmit={save}
      onKeyDown={escape}
      data-own-escape=""
      className="flex flex-wrap items-center gap-2 pt-2"
    >
      <Input
        autoFocus
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        maxLength={2_000}
        className="h-8 min-w-48 flex-1"
        aria-label={t('text.linkAddress')}
        aria-invalid={wrong || undefined}
        placeholder="https://"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
          setWrong(false);
        }}
      />
      <Button type="submit" size="sm">
        {t('text.linkSet')}
      </Button>
      {before && opens(before) && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => window.open(before, '_blank', 'noopener,noreferrer')}
        >
          {t('text.linkOpen')}
        </Button>
      )}
      {before && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            editor.chain().focus().extendMarkRange('link').unsetLink().run();
            onDone();
          }}
        >
          {t('text.linkGone')}
        </Button>
      )}
      {before && !opens(before) && (
        <p className="w-full text-muted-foreground text-sm">
          {t('text.linkStays')}
        </p>
      )}
      {wrong && (
        <p role="alert" className="w-full text-destructive text-sm">
          {t('text.linkWrong')}
        </p>
      )}
    </form>
  );
}
