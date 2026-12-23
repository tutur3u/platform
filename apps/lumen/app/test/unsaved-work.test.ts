import { afterAll, beforeAll, expect, test } from 'bun:test';
import { trackChooser, trackEdits } from '../src/ui/lib/unsaved-work';

/** Just enough of a page: fields that know which form they are in. */
class Node {
  isConnected = true;
  constructor(readonly group: object | null, readonly own = false) {}
  closest(query: string) { return query.startsWith('[data-') ? (this.own ? this : null) : this.group; }
}
class Input extends Node { type = 'text'; value = ''; }
class Area extends Node { value = ''; }
const names = { Element: Node, HTMLInputElement: Input, HTMLTextAreaElement: Area };
const before = Object.fromEntries(Object.keys(names).map((name) => [name, (globalThis as Record<string, unknown>)[name]]));
beforeAll(() => { Object.assign(globalThis, names); });
afterAll(() => { Object.assign(globalThis, before); });

const el = (node: Node) => node as unknown as EventTarget;
function setup() {
  let now = 1000;
  const edits = trackEdits(() => now);
  const write = (node: Input | Area, value: string) => { node.value = value; edits.typed(el(node)); };
  return { edits, write, later: (ms: number) => { now += ms; } };
}

test('saving one form leaves what was typed in another one unsaved', () => {
  const { edits, write } = setup();
  const [task, note] = [{}, {}];
  const title = new Input(task); const body = new Area(note);
  write(title, 'Task'); write(body, 'Half a thought');
  edits.acted(el(new Node(task))); edits.started(1); edits.ended(1, true);
  expect(edits.unsaved()).toBe(true);
  edits.acted(el(new Node(note))); edits.started(2); edits.ended(2, true);
  expect(edits.unsaved()).toBe(false);
});

test('a save in the background, a failed save and text typed during a save clear nothing', () => {
  const { edits, write, later } = setup();
  const form = {}; const title = new Input(form);
  write(title, 'Draft');
  later(5000); edits.started(1); edits.ended(1, true);
  expect(edits.unsaved()).toBe(true);
  edits.acted(el(new Node(form))); edits.started(2); edits.ended(2, false);
  expect(edits.unsaved()).toBe(true);
  edits.acted(el(new Node(form))); edits.started(3); write(title, 'Draft, longer'); edits.ended(3, true);
  expect(edits.unsaved()).toBe(true);
});

test('leaving a field saves only that field, and a press outside any form saves nothing', () => {
  const { edits, write } = setup();
  const form = {}; const [first, second] = [new Input(form), new Input(form)];
  write(first, 'a'); write(second, 'b');
  edits.acted(el(first), true); edits.started(1); edits.ended(1, true);
  expect(edits.unsaved()).toBe(true);
  edits.acted(el(new Node(null))); edits.started(2); edits.ended(2, true);
  expect(edits.unsaved()).toBe(true);
  edits.acted(el(second), true); edits.started(3); edits.ended(3, true);
  expect(edits.unsaved()).toBe(false);
});

test('search boxes, emptied fields and closed forms hold nothing', () => {
  const { edits, write } = setup();
  const search = new Input(null); search.type = 'search';
  write(search, 'budget');
  expect(edits.unsaved()).toBe(false);
  write(new Input({}, true), 'a note, which saves itself');
  expect(edits.unsaved()).toBe(false);
  const title = new Input({});
  write(title, 'x'); write(title, ' ');
  expect(edits.unsaved()).toBe(false);
  write(title, 'x'); title.isConnected = false;
  expect(edits.unsaved()).toBe(false);
});

test('the file chooser counts as open until a file is chosen, it is cancelled or its form is gone', () => {
  const chooser = trackChooser();
  const [file, name] = [new Input(null), new Input(null)]; file.type = 'file';
  chooser.pressed(el(name));
  expect(chooser.open()).toBe(false);
  chooser.pressed(el(file)); chooser.closed(el(name));
  expect(chooser.open()).toBe(true);
  chooser.closed(el(file));
  expect(chooser.open()).toBe(false);
  chooser.pressed(el(file)); file.isConnected = false;
  expect(chooser.open()).toBe(false);
});
