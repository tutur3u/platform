import assert from 'node:assert/strict';
import test from 'node:test';
import { mayAsk, mayAskPlace } from '../src/main/pages/apart.ts';
import { PLACE_APPS } from '../src/main/places/apps/list.ts';
import type { Named } from '../src/shared/apps/apart.ts';
import { APP_IDS } from '../src/shared/apps/list.ts';
import { PLACE_ASKS, placeCall } from '../src/shared/places/contract.ts';

test('entries of a workspace are for the page of that app alone', () => {
  const modes = { tasks: 'read', notes: 'save', tools: 'read' } as const;
  type App = 'tasks' | 'notes' | 'tools' | 'chat';
  const may = (app: App, open: App, name: string) =>
    mayAskPlace(app, open, name, modes);
  assert.equal(may('tasks', 'tasks', 'at.tasks.list'), true);
  assert.equal(may('tasks', 'tasks', 'at.notes.list'), false);
  assert.equal(may('tasks', 'tasks', 'at.tasks.other'), false);
  assert.equal(may('tasks', 'tasks', 'at.tasks'), false);
  // Notes has a document of its own, which no other page may borrow.
  assert.equal(may('notes', 'notes', 'at.notes.read'), true);
  assert.equal(may('tools', 'notes', 'at.notes.read'), false);
  assert.equal(may('notes', 'tools', 'at.notes.read'), false);
  // In a shared document, only the page whose address is open may ask.
  assert.equal(may('chat', 'tools', 'at.tools.read'), true);
  assert.equal(may('tools', 'chat', 'at.tools.read'), false);
  assert.equal(mayAskPlace('tasks', 'tasks', 'at.tasks.list', {}), false);
});

test('while an app is off, no page asks for a workspace', () => {
  const pages: Named[] = ['', 'apps', 'home', 'notifications', ...APP_IDS];
  for (const { app } of PLACE_APPS)
    for (const ask of PLACE_ASKS) {
      const name = placeCall(app, ask);
      for (const page of pages)
        for (const one of [name, name.toUpperCase()])
          assert.equal(mayAsk('apps', page, one, {}), false, `${page} ${one}`);
      for (const view of ['settings', 'search'] as const)
        assert.equal(mayAsk(view, view, name, {}), false, `${view} ${name}`);
    }
});
