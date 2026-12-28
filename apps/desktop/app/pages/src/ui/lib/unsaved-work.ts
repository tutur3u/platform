import type { QueryClient } from '@tanstack/react-query';
import type { Held } from '../../workspaces/held';
import { api } from '../api';
import { projectId } from '../preferences';
import { requests } from '../request-activity';

declare global { interface Window { lumenHolding?: () => Promise<string>; lumenUnsaved?: () => boolean } }

/** What a restart would interrupt or lose, and where the person can finish it. */
export type Holdup = Held
  | { why: 'typing'; at: 'page' | 'bubble' | 'chat'; thread?: string }
  | { why: 'choosing' | 'working' };
export type Unsent = Extract<Holdup, { why: 'typing' }>;

type Field = HTMLInputElement | HTMLTextAreaElement;
const PLAIN = new Set(['checkbox', 'radio', 'range', 'search', 'file', 'button', 'submit', 'reset', 'color']);
const GROUP = 'form,[role=dialog],[role=alertdialog],section';
/** How soon after a press, Enter or leaving a field a save has to start to count as saving that form. */
const SOON = 400;

/** A field that saves by itself and warns before the page is left, as in Notes, answers for itself. */
const OWN = '[data-saves-itself]';

const field = (node: EventTarget | null): node is Field =>
  node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && !PLAIN.has(node.type));

/**
 * Fields holding text that has not been saved. A save clears only the form it came from, and only what it could have
 * included. When it is unclear, the text counts as unsaved: a restart that waits is better than text that is lost.
 */
export function trackEdits(now = Date.now) {
  const edited = new Set<Field>();
  const saves = new Map<number, Map<Field, string>>();
  let last: { at: number; fields: Field[] } = { at: 0, fields: [] };
  return {
    typed(node: EventTarget | null) { if (field(node) && !node.closest(OWN)) edited.add(node); },
    /** Leaving a field saves at most that field. A press or Enter saves at most the form around it. */
    acted(node: EventTarget | null, leaving = false) {
      if (!(node instanceof Element)) return;
      const group = node.closest(GROUP);
      last = { at: now(), fields: leaving ? (field(node) ? [node] : []) : group ? [...edited].filter((item) => item.closest(GROUP) === group) : [] };
    },
    started(id: number) {
      if (now() - last.at <= SOON && last.fields.length) saves.set(id, new Map(last.fields.map((item) => [item, item.value])));
    },
    ended(id: number, saved: boolean) {
      // Text changed while it was being saved is still unsaved.
      if (saved) for (const [item, value] of saves.get(id) ?? []) if (item.value === value) edited.delete(item);
      saves.delete(id);
    },
    unsaved() {
      for (const item of edited) if (!item.isConnected || !item.value.trim()) edited.delete(item);
      return edited.size > 0;
    },
  };
}

/** Whether the system's file chooser is open. It stays over Lumen while someone looks for the file in another app. */
export function trackChooser() {
  let chooser: HTMLInputElement | undefined;
  return {
    pressed(node: EventTarget | null) { if (node instanceof HTMLInputElement && node.type === 'file') chooser = node; },
    closed(node: EventTarget | null) { if (node === chooser) chooser = undefined; },
    open: () => Boolean(chooser?.isConnected),
  };
}

let ask: (() => Promise<Holdup | undefined>) | undefined;
/** What an update waits for now, apart from what is open on top of the page. */
export const holdup = async () => ask?.();

/** Lets the app shell ask what a restart would interrupt: something typed and not saved, or work still running. */
export function watchWork(client: QueryClient, unsent: () => Unsent | undefined) {
  const edits = trackEdits();
  const chooser = trackChooser();
  const input = (event: Event) => edits.typed(event.target);
  const press = (event: Event) => { edits.acted(event.target); if (event.type === 'click') chooser.pressed(event.target); };
  const leave = (event: Event) => { edits.acted(event.target, true); chooser.closed(event.target); };
  const enter = (event: KeyboardEvent) => { if (event.key === 'Enter') edits.acted(event.target); };
  document.addEventListener('input', input, true);
  document.addEventListener('change', leave, true);
  document.addEventListener('cancel', leave, true);
  document.addEventListener('click', press, true);
  document.addEventListener('submit', press, true);
  document.addEventListener('keydown', enter, true);
  const stop = client.getMutationCache().subscribe((event) => {
    if (event.type !== 'updated') return;
    const { mutationId } = event.mutation;
    if (event.action.type === 'pending') edits.started(mutationId);
    else if (event.action.type === 'success' || event.action.type === 'error') edits.ended(mutationId, event.action.type === 'success');
  });
  // An unsent message knows where it is. Its field also counts as edited, wherever it stands.
  const typing = (): Unsent | undefined => unsent() ?? (edits.unsaved() ? { why: 'typing', at: 'page' } : undefined);
  const here = (): Holdup | undefined => typing()
    ?? (chooser.open() ? { why: 'choosing' }
      // Some work, such as an import, sends its requests by itself. Every request that changes something counts here.
      : client.isMutating() || requests.running() ? { why: 'working' } : undefined);
  const look = ask = async () => {
    const now = here();
    if (now) return now;
    const held = await api<Held[]>('/api/held');
    // What this project waits for is easier to reach. The person may have started something while the server answered.
    return here() ?? held.find(({ project }) => project === (projectId ?? null)) ?? held[0];
  };
  window.lumenUnsaved = () => Boolean(typing());
  window.lumenHolding = async () => (await look())?.why ?? '';
  return () => {
    document.removeEventListener('input', input, true);
    document.removeEventListener('change', leave, true);
    document.removeEventListener('cancel', leave, true);
    document.removeEventListener('click', press, true);
    document.removeEventListener('submit', press, true);
    document.removeEventListener('keydown', enter, true);
    stop();
    if (ask === look) ask = undefined;
    delete window.lumenHolding;
    delete window.lumenUnsaved;
  };
}
