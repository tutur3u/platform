import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_CHANGES } from '../src/preference-key';
import { Preferences } from '../src/preferences';
import { samePage } from '../src/ui/lib/same-page';
import { mergePreferences, nextBatch } from '../src/ui/saved-preferences';
import { isKnownSetting } from '../src/workspaces/audit';

const homes: string[] = [];
const home = () => { const path = mkdtempSync(join(tmpdir(), 'lumen-preferences-')); homes.push(path); return path; };
afterEach(() => { for (const path of homes.splice(0)) rmSync(path, { recursive: true, force: true }); });
const project = 'project.0f8b3a52-6c1d-4e7f-9a2b-1c3d5e7f9a2b';

describe('preferences kept with the data', () => {
  test('every choice is there again after a restart', () => {
    const path = home();
    const chosen = { 'lumen.theme': 'dark', 'lumen.language': 'vi', 'lumen.experiments': 'notes,calendar', [`${project}.lumen.provider`]: 'lmstudio' };
    new Preferences(path).change(chosen);
    new Preferences(path).change({ 'lumen.theme': 'light' });
    expect(new Preferences(path).read()).toEqual({ ...chosen, 'lumen.theme': 'light' });
    expect(statSync(join(path, 'preferences.json')).mode & 0o777).toBe(0o600);
  });

  test('the session token and anything else are refused, and nothing of that change is kept', () => {
    const path = home();
    const preferences = new Preferences(path);
    for (const bad of [{ 'lumen.token': 'x' }, { [`${project}.lumen.token`]: 'x' }, { other: 'x' }, { 'lumen.theme': 1 }, { 'lumen.theme': 'x'.repeat(70_000) }]) {
      expect(() => preferences.change({ 'lumen.language': 'vi', ...bad })).toThrow();
    }
    expect(preferences.read()).toEqual({});
    expect(existsSync(join(path, 'preferences.json'))).toBe(false);
  });

  test('a damaged file is set aside, not deleted', () => {
    const path = home();
    writeFileSync(join(path, 'preferences.json'), '{"lumen.theme":');
    expect(new Preferences(path).read()).toEqual({});
    expect(readFileSync(join(path, 'preferences.json.damaged'), 'utf8')).toBe('{"lumen.theme":');
  });

  test('erasing a project forgets only its own choices', () => {
    const preferences = new Preferences(home());
    preferences.change({ 'lumen.theme': 'dark', [`${project}.lumen.provider`]: 'openai' });
    preferences.forgetProject(project.slice('project.'.length));
    expect(preferences.read()).toEqual({ 'lumen.theme': 'dark' });
  });
});

describe('what the page uses at the start', () => {
  test('the saved copy wins, and a choice only the browser knows is added once', () => {
    expect(mergePreferences({ 'lumen.theme': 'dark' }, { 'lumen.theme': 'system', 'lumen.language': 'vi' }, []))
      .toEqual({ use: { 'lumen.theme': 'dark', 'lumen.language': 'vi' }, send: { 'lumen.language': 'vi' } });
  });
  test('a choice that never reached Lumen is newer than the saved one', () => {
    expect(mergePreferences({ 'lumen.theme': 'dark' }, { 'lumen.theme': 'light' }, ['lumen.theme']).send).toEqual({ 'lumen.theme': 'light' });
  });
});

describe('many choices and new ones', () => {
  test('the page sends no more at once than Lumen takes, and every choice gets its turn', () => {
    const waiting: Record<string, string> = Object.fromEntries(Array.from({ length: MAX_CHANGES + 5 }, (_, n) => [`lumen.a${n}`, 'v']));
    const first = nextBatch(waiting);
    expect(Object.keys(first)).toHaveLength(MAX_CHANGES);
    for (const key of Object.keys(first)) delete waiting[key];
    expect(Object.keys(nextBatch(waiting))).toHaveLength(5);
  });
  test('the audit knows every setting that the pages use', () => {
    const ui = join(import.meta.dir, '../src/ui');
    const text = readdirSync(ui, { recursive: true }).map(String).filter((file) => /\.tsx?$/.test(file)).map((file) => readFileSync(join(ui, file), 'utf8')).join('\n');
    const names = [...text.matchAll(/['"`](lumen\.[\w.]+)(?:['"`]|\$\{\w+\}`)/g)].map(([, name]) => name!.endsWith('.') ? `${name}openai` : name!);
    expect(names).toContain('lumen.populate.models.openai');
    expect([...new Set(names)].filter((name) => !['lumen.token', 'lumen.unsaved'].includes(name) && !isKnownSetting(name))).toEqual([]);
  });
});

describe('the page after a switch to another project', () => {
  test('stays the same, without anything from this project', () => {
    expect(samePage('/graph', { focus: 'a-record' })).toBe('/graph');
    expect(samePage('/c/default-notes', { record: 'a-record' })).toBe('/c/default-notes');
    expect(samePage('/chat', { thread: 'a-chat' })).toBe('/chat');
    expect(samePage('/', {})).toBe('/home');
  });
  test('opens the datasets when the other project does not have this one, and keeps Settings open', () => {
    expect(samePage('/c/3f1c', {})).toBe('/explorer');
    expect(samePage('/explorer/sources/a-source', { state: 'failed' })).toBe('/explorer/sources');
    expect(samePage('/graph', { settingsTab: 'projects', settingsPart: 'x' })).toBe('/graph?settingsTab=projects');
  });
});
