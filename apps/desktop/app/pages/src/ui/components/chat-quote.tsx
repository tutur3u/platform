import { TextQuote } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import './chat-quote.css';
import { quoteOf } from './conversation-text';

/** What is selected, when all of it stands in `box`. Pressing three times ends a selection at the start of whatever comes next. */
export function selectedIn(box: Element | null) {
  const selection = window.getSelection();
  if (!box || !selection || selection.isCollapsed || !selection.rangeCount) return '';
  const range = selection.getRangeAt(0);
  if (!box.contains(range.startContainer)) return '';
  if (!box.contains(range.endContainer)) {
    const rest = range.cloneRange();
    rest.setStartAfter(box);
    if (rest.toString().trim()) return '';
  }
  if (!box.querySelector('.lumen-cite, .lumen-cite-missing')) return selection.toString();
  // A source number stood before the full stop, and its place would stay as a gap.
  return selection.toString().replace(/\s+([.,;:!?])(?=\s|$)/g, '$1');
}

/** The message something stands in. All bubbles of one answer are one message. */
export const messageAround = (element: Element | null) => element?.closest('.chat-parts') ?? element?.closest('.chat-bubble') ??
  element?.closest('.chat-bubble-own, .chat-answer > .lumen-markdown') ?? null;

/** The scrolling thread, in Lumen's own page and in Chat. */
const THREAD = '[data-chat-viewport], [data-chat-scroll]';

/** Room the button takes beside and below the words it stands at. */
const HALF = 56;
const TALL = 40;

/** A small button at the words selected in one stored message. It stands in the box that also holds the scrolling thread. */
export function QuoteSelection({ onQuote }: { onQuote: (quote: string) => void }) {
  const { t } = useI18n();
  const mark = useRef<HTMLSpanElement>(null);
  const [found, setFound] = useState<{ text: string; left: number; top: number }>();
  useEffect(() => {
    const stage = mark.current?.parentElement;
    const view = stage?.querySelector(THREAD);
    if (!stage || !view) return;
    let pressed = false;
    let frame = 0;
    const measure = () => {
      frame = 0;
      setFound(pressed ? undefined : selectedMessage(stage, view));
    };
    const soon = () => { frame ||= requestAnimationFrame(measure); };
    // While it is dragged the selection changes with every move, and the button would run along.
    const down = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('.chat-quote-selected')) return;
      pressed = true;
      soon();
    };
    const up = () => { pressed = false; soon(); };
    const listening = new AbortController();
    const { signal } = listening;
    document.addEventListener('selectionchange', soon, { signal });
    stage.addEventListener('pointerdown', down, { signal });
    window.addEventListener('pointerup', up, { signal });
    window.addEventListener('pointercancel', up, { signal });
    window.addEventListener('resize', soon, { signal });
    view.addEventListener('scroll', soon, { passive: true, signal });
    // Words may have been selected while an answer was being written.
    soon();
    return () => { listening.abort(); cancelAnimationFrame(frame); };
  }, []);
  return (
    <>
      <span ref={mark} hidden />
      {found && (
        <Button type="button" size="sm" variant="outline" className="chat-quote-selected" style={{ left: found.left, top: found.top }}
          // Pressing it would otherwise clear the words it quotes.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const stage = mark.current?.parentElement;
            const view = stage?.querySelector(THREAD);
            const current = stage && view && selectedMessage(stage, view);
            // Only the words it was offered for.
            if (current && current.text === found.text) {
              // Before the field takes the focus, or its cursor would go with the selection.
              window.getSelection()?.removeAllRanges();
              onQuote(current.text);
            } else setFound(current || undefined);
          }}>
          <TextQuote aria-hidden="true" />{t('conversation.quote')}
        </Button>
      )}
    </>
  );
}

function selectedMessage(stage: Element, view: Element) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return undefined;
  const range = selection.getRangeAt(0);
  const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const bubble = messageAround(start);
  // A message without a stored turn has nothing a quote could lead back to.
  if (!bubble || !view.contains(bubble) || !bubble.closest('[data-chat-turn]')) return undefined;
  const text = quoteOf(selectedIn(bubble));
  // Pressing three times reaches into whatever comes next, and the button belongs at the words.
  const around = bubble.getBoundingClientRect();
  const lines = [...range.getClientRects()].filter(({ width, top, bottom }) => width && top < around.bottom && bottom > around.top);
  const [first, last] = [lines[0], lines.at(-1)];
  if (!text || !first || !last) return undefined;
  const box = stage.getBoundingClientRect();
  const below = last.bottom + TALL <= box.bottom;
  const top = below ? last.bottom + 6 : first.top - TALL + 2;
  // Scrolled out of sight, or taller than what is in sight.
  if (last.bottom < box.top || top < box.top || first.top > box.bottom) return undefined;
  const middle = below ? (last.left + last.right) / 2 : (first.left + first.right) / 2;
  return { text, top: top - box.top, left: Math.min(Math.max(middle - box.left, HALF), box.width - HALF) };
}
