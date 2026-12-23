import type { Editor } from '@tiptap/react';
import { ArrowDown, ArrowUp, Copy, GripVertical, Heading2, Heading3, List, ListChecks, ListOrdered, Minus, Plus, Quote, Table, Trash2 } from '@tuturuuu/icons/lucide';
import { NodeSelection } from '@tiptap/pm/state';
import { fold } from '../../../domain/words';
import { Button } from '@tuturuuu/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import { type RefObject, useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import { canMove, copyPart, currentPlace, movePart, type Place, placeAt, removePart } from '../../lib/entry/arrange';
import { BLOCK_KINDS, type BlockKind, newBlock, writeBlock } from '../../lib/entry/block';
import { BLOCK_ICONS } from './block-kinds';
import { openWhenShown } from './block-node';

const today = (language: string) => new Intl.DateTimeFormat(language === 'vi' ? 'vi' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(Date.now());

/** Adds a new block after a part, or in place of an empty line, and opens it to be filled in. */
export function addBlock(editor: Editor, kind: BlockKind, language: string, place = currentPlace(editor)) {
  const raw = writeBlock(newBlock(kind, today(language)));
  openWhenShown(raw);
  const node = editor.schema.nodes.entryBlock!.create({ raw });
  const { state } = editor;
  const empty = place?.node.type.name === 'paragraph' && !place.node.content.size;
  const at = !place ? state.doc.content.size : empty ? place.pos : place.pos + place.node.nodeSize;
  const tr = empty ? state.tr.replaceWith(at, at + place!.node.nodeSize, node) : state.tr.insert(at, node);
  editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)).scrollIntoView());
}

/** What the "/" menu offers for the letters typed after it. The English names work in every language. */
export function useInsertItems(editor: Editor) {
  const { t, language } = useI18n();
  const run = () => editor.chain().focus();
  const items = [
    ...BLOCK_KINDS.map((kind) => ({ id: kind as string, label: t(`entry.block.${kind}`), icon: BLOCK_ICONS[kind], run: () => addBlock(editor, kind, language) })),
    { id: 'table', label: t('notes.f.table'), icon: Table, run: () => { run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); } },
    { id: 'checklist', label: t('notes.f.checks'), icon: ListChecks, run: () => { run().toggleTaskList().run(); } },
    { id: 'bullets', label: t('notes.f.bullets'), icon: List, run: () => { run().toggleBulletList().run(); } },
    { id: 'numbers', label: t('notes.f.numbers'), icon: ListOrdered, run: () => { run().toggleOrderedList().run(); } },
    { id: 'heading', label: t('notes.f.heading'), icon: Heading2, run: () => { run().setHeading({ level: 2 }).run(); } },
    { id: 'subheading', label: t('notes.f.subheading'), icon: Heading3, run: () => { run().setHeading({ level: 3 }).run(); } },
    { id: 'quote', label: t('notes.f.quote'), icon: Quote, run: () => { run().toggleBlockquote().run(); } },
    { id: 'divider', label: t('notes.f.rule'), icon: Minus, run: () => { run().setHorizontalRule().run(); } },
  ];
  return (typed: string) => {
    const wanted = fold(typed).join(' ');
    // A space and no match is a sentence that begins with a slash.
    return items.filter((item) => `${fold(item.label).join(' ')} ${item.id}`.includes(wanted));
  };
}

export function AddBlockMenu({ editor }: { editor: Editor }) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild><Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('entry.add')} title={t('entry.add')}><Plus aria-hidden="true" className="size-4" /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56" onCloseAutoFocus={(event) => event.preventDefault()}>
        {BLOCK_KINDS.map((kind) => { const Icon = BLOCK_ICONS[kind]; return <DropdownMenuItem key={kind} onSelect={() => { setOpen(false); addBlock(editor, kind, language); }}><Icon aria-hidden="true" />{t(`entry.block.${kind}`)}</DropdownMenuItem>; })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The handle beside the part under the pointer, or the one with the caret: drag it, or press it for the same by keyboard. */
export function PartHandle({ editor, box }: { editor: Editor; box: RefObject<HTMLDivElement | null> }) {
  const { t, language } = useI18n();
  const [place, setPlace] = useState<(Place & { top: number }) | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const frame = box.current;
    if (!frame || open) return;
    let waiting = 0;
    const show = (found: Place | null) => {
      const element = found && editor.view.nodeDOM(found.pos);
      if (!found || !(element instanceof HTMLElement)) return setPlace(null);
      setPlace({ ...found, top: element.getBoundingClientRect().top - frame.getBoundingClientRect().top });
    };
    const follow = () => { cancelAnimationFrame(waiting); waiting = requestAnimationFrame(() => { if (!editor.isDestroyed) show(currentPlace(editor)); }); };
    const point = (event: MouseEvent) => {
      cancelAnimationFrame(waiting);
      waiting = requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        let found: number | null = null;
        editor.state.doc.forEach((_, offset) => {
          if (found !== null) return;
          const element = editor.view.nodeDOM(offset);
          if (element instanceof HTMLElement && event.clientY <= element.getBoundingClientRect().bottom) found = offset;
        });
        if (found !== null) show(placeAt(editor, found));
      });
    };
    follow();
    frame.addEventListener('mousemove', point);
    editor.on('selectionUpdate', follow);
    editor.on('update', follow);
    return () => { cancelAnimationFrame(waiting); frame.removeEventListener('mousemove', point); editor.off('selectionUpdate', follow); editor.off('update', follow); };
  }, [box, editor, open]);
  if (!place) return null;
  const act = (run: () => void) => () => { setOpen(false); run(); };
  const items = [
    { label: t('entry.up'), icon: ArrowUp, keys: '⌥⇧↑', off: !canMove(editor, place, -1), run: () => { movePart(editor, place, -1); editor.view.focus(); } },
    { label: t('entry.down'), icon: ArrowDown, keys: '⌥⇧↓', off: !canMove(editor, place, 1), run: () => { movePart(editor, place, 1); editor.view.focus(); } },
    { label: t('entry.copy'), icon: Copy, off: false, run: () => { copyPart(editor, place); editor.view.focus(); } },
    { label: t('entry.remove'), icon: Trash2, off: false, run: () => { const undo = removePart(editor, place); editor.view.focus(); toast(t('entry.removed'), { action: { label: t('app.undo'), onClick: undo } }); } },
  ];
  return (
    <div className="entry-rail" style={{ top: place.top }}>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild><span aria-hidden="true" tabIndex={-1} className="pointer-events-none absolute inset-0" /></DropdownMenuTrigger>
          {/* Not a button: browsers do not drag buttons alike. The menu opens on a click, so that the same press can start a drag. */}
          <div role="button" tabIndex={0} draggable aria-haspopup="menu" aria-expanded={open} aria-label={t('entry.handle')} title={t('entry.handle')}
            className="grid h-7 w-6 cursor-grab place-items-center rounded-md text-muted-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => setOpen(true)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); } }}
            onDragStart={(event) => {
              const { view } = editor;
              const selection = NodeSelection.create(view.state.doc, place.pos);
              view.dispatch(view.state.tr.setSelection(selection));
              const slice = selection.content();
              const element = view.nodeDOM(place.pos);
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', place.node.textContent || ' ');
              if (element instanceof HTMLElement) event.dataTransfer.setDragImage(element, 0, 0);
              view.dragging = { slice, move: true };
            }}
            onDragEnd={() => { editor.view.dragging = null; }}><GripVertical aria-hidden="true" className="size-4" /></div>
        <DropdownMenuContent align="start" className="w-60" onCloseAutoFocus={(event) => event.preventDefault()}>
          {items.map(({ label, icon: Icon, keys, off, run }) => <DropdownMenuItem key={label} disabled={off} onSelect={act(run)}><Icon aria-hidden="true" />{label}{keys && <DropdownMenuShortcut>{keys}</DropdownMenuShortcut>}</DropdownMenuItem>)}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('entry.addBelow')}</DropdownMenuLabel>
          <div className="grid grid-cols-4 gap-0.5 p-1">
            {BLOCK_KINDS.map((kind) => { const Icon = BLOCK_ICONS[kind]; return <DropdownMenuItem key={kind} className="justify-center p-2" aria-label={t(`entry.block.${kind}`)} title={t(`entry.block.${kind}`)} onSelect={act(() => addBlock(editor, kind, language, place))}><Icon aria-hidden="true" /></DropdownMenuItem>; })}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
