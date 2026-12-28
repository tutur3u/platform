import { type NodeViewProps, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { Check, Pencil } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { type Block, readBlock, writeBlock } from '../../lib/entry/block';
import { BlockNode, WrittenNode } from '../../lib/entry/page';
import { Markdown } from '../markdown';
import { BlockForm } from './block-form';
import { BlockView } from './block-view';

/** A block that was just added opens ready to fill in. */
let added = '';
export const openWhenShown = (raw: string) => { added = raw; };

function useEditingNode(starts: boolean) {
  const [editing, setEditing] = useState(starts);
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(starts);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    // The page puts its own focus first when it draws a new part.
    const frame = requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(editing ? '[data-first]' : '[data-edit]')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [editing]);
  return { editing, box, change: (next: boolean) => { moved.current = true; setEditing(next); } };
}

function BlockNodeView({ node, updateAttributes }: NodeViewProps) {
  const { t } = useI18n();
  const raw = String(node.attrs.raw);
  const [starts] = useState(() => { const fresh = added !== '' && added === raw; if (fresh) added = ''; return fresh; });
  const { editing, box, change } = useEditingNode(starts);
  // While it is typed, a block is what was typed. Its text is only read again when it changed elsewhere, such as by undo.
  const [draft, setDraft] = useState<{ raw: string; block: Block | null }>(() => ({ raw, block: readBlock(raw) }));
  if (draft.raw !== raw) setDraft({ raw, block: readBlock(raw) });
  const { block } = draft;
  if (!block) return <WrittenView raw={raw} onChange={(next) => updateAttributes({ raw: next })} />;
  const name = block.title || t(`entry.block.${block.kind}`);
  const update = (next: Block) => { const text = writeBlock(next); setDraft({ raw: text, block: next }); updateAttributes({ raw: text }); };
  return (
    <NodeViewWrapper className="entry-node" contentEditable={false}>
      <div ref={box} className="group/block relative" data-own-escape={editing ? '' : undefined} onKeyDown={(event) => {
        // Menus opened from the form are drawn elsewhere and keep their own keys.
        if (!editing || !(event.target instanceof HTMLElement) || !box.current?.contains(event.target)) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); change(false); }
        // Enter in a one-line field must not send the form around the entry.
        else if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.metaKey && !event.ctrlKey) event.preventDefault();
      }}>
        {editing ? (
          <section aria-label={t('entry.change', { name })} className="entry-part space-y-3 rounded-lg border border-ring/50 bg-card p-3">
            <BlockForm block={block} onChange={update} />
            <div className="flex justify-end"><Button type="button" size="sm" variant="secondary" onClick={() => change(false)}><Check aria-hidden="true" />{t('entry.done')}</Button></div>
          </section>
        ) : <>
          <div onDoubleClick={() => change(true)}><BlockView block={block} path={`edit.${block.kind}`} /></div>
          <Button type="button" data-edit size="icon" variant="secondary" className="absolute top-1.5 right-1.5 size-7" aria-label={t('entry.change', { name })} title={t('entry.change', { name })} onClick={() => change(true)}><Pencil aria-hidden="true" className="size-3.5" /></Button>
        </>}
      </div>
    </NodeViewWrapper>
  );
}

function WrittenView({ raw, onChange }: { raw: string; onChange: (raw: string) => void }) {
  const { t } = useI18n();
  const { editing, box, change } = useEditingNode(false);
  return (
    <NodeViewWrapper className="entry-node" contentEditable={false}>
      <div ref={box} className="relative rounded-lg border border-dashed p-3 pr-11">
        {editing ? <Textarea data-first aria-label={t('entry.asWritten')} value={raw} className="entry-field font-mono text-sm" onChange={(event) => onChange(event.target.value)} /> : <Written raw={raw} />}
        <Button type="button" data-edit size="icon" variant="secondary" className="absolute top-1.5 right-1.5 size-7" aria-label={t(editing ? 'entry.done' : 'entry.change', { name: t('entry.asWritten') })} title={t(editing ? 'entry.done' : 'entry.change', { name: t('entry.asWritten') })} onClick={() => change(!editing)}>
          {editing ? <Check aria-hidden="true" className="size-3.5" /> : <Pencil aria-hidden="true" className="size-3.5" />}
        </Button>
      </div>
    </NodeViewWrapper>
  );
}

/** Notes, comments, link targets and what stands above a text from another app have no look of their own, so their words are shown. */
const Written = ({ raw }: { raw: string }) => /^ {0,3}(?:<|\[[^\]]+\]:)|^---\n|\[\^/.test(raw) ? <p className="whitespace-pre-wrap text-muted-foreground text-sm">{raw}</p> : <Markdown text={raw} record />;

/** Typing, clicks and drags inside a form belong to the form. Only the handle moves a block. */
const inForm = { stopEvent: ({ event }: { event: Event }) => !/^drag|^drop/.test(event.type) || (event.target as HTMLElement | null)?.closest?.('input, textarea') !== null, ignoreMutation: () => true };

export const blockNodes = () => [
  BlockNode.extend({ addNodeView: () => ReactNodeViewRenderer(BlockNodeView, inForm) }),
  WrittenNode.extend({ addNodeView: () => ReactNodeViewRenderer(function View({ node, updateAttributes }: NodeViewProps) { return <WrittenView raw={String(node.attrs.raw)} onChange={(raw) => updateAttributes({ raw })} />; }, inForm) }),
];
