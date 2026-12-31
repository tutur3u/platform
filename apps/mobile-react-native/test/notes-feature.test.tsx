import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Linking } from 'react-native';
import { NotesFeature } from '../src/connected/notes/NotesFeature';
import { goBack } from '../src/connected/shell/backSteps';
import { DraftsProvider } from '../src/connected/shell/DraftsContext';
import type { Locale } from '../src/l10n';
import { parseWorkspace } from '../src/logic/workspace';
import { UnsavedDrafts } from '../src/state/unsaved-drafts';
import { ThemeProvider } from '../src/ui';
import { json, workspaceJson } from './fakes';
import {
  doc,
  everyOffer,
  node,
  NotesServer,
  paragraph,
  text,
  WS,
} from './notes-server';

const workspace = parseWorkspace(workspaceJson(WS));

const page = (server: NotesServer, locale: Locale = 'en') => (
  <ThemeProvider mode="light" reducedMotion>
    <DraftsProvider value={new UnsavedDrafts()}>
      <NotesFeature
        workspace={workspace}
        api={server.access()}
        locale={locale}
        offers={everyOffer}
        clock={() => ({ now: server.now, timeZone: 'Asia/Ho_Chi_Minh' })}
      />
    </DraftsProvider>
  </ThemeProvider>
);

const press = (words: string) => fireEvent.press(screen.getByText(words));
const pull = (id: string) =>
  act(async () => {
    screen.getByTestId(id).props.refreshControl.props.onRefresh();
  });
const search = (words: string) =>
  fireEvent.changeText(screen.getByTestId('notes-search'), words);

test("groups notes by the person's own days", async () => {
  const server = new NotesServer();
  // 00:30 on 10 June in Vietnam, still 9 June for the server.
  server.note('new', { updated_at: '2026-06-09T17:30:00+00:00' });
  server.note('old', { updated_at: '2026-06-09T16:30:00+00:00' });
  await render(page(server));
  expect(await screen.findByText('Today')).toBeTruthy();
  expect(screen.getByText('Jun 10, 2026')).toBeTruthy();
  expect(screen.getByText('Yesterday')).toBeTruthy();
  expect(screen.getByText('Text of old')).toBeTruthy();
});

test('says the same in Vietnamese', async () => {
  const server = new NotesServer();
  server.note('a', { title: '' });
  await render(page(server, 'vi'));
  expect(await screen.findByText('Hôm nay')).toBeTruthy();
  expect(screen.getByText('10 thg 6, 2026')).toBeTruthy();
});

test('finds words anywhere in a note, with or without accents', async () => {
  const server = new NotesServer();
  server.note('a', {
    title: 'Shopping',
    content: doc(paragraph('milk '.repeat(100)), paragraph('Cà phê sữa đá')),
  });
  server.note('b');
  await render(page(server));
  await screen.findByText('Shopping');
  await search('ca phe');
  expect(screen.getByText('Shopping')).toBeTruthy();
  expect(screen.queryByText('Note b')).toBeNull();
  await search('nothing like this');
  expect(screen.queryByText('Shopping')).toBeNull();
  expect(screen.queryByText(/No notes yet/)).toBeNull();
});

test('keeps archived notes apart', async () => {
  const server = new NotesServer();
  server.note('a');
  server.note('b', { archived: true });
  await render(page(server));
  await screen.findByText('Note a');
  expect(screen.queryByText('Note b')).toBeNull();
  await fireEvent.press(screen.getByTestId('notes-tabs-archive'));
  expect(screen.getByText('Note b')).toBeTruthy();
  expect(screen.queryByText('Note a')).toBeNull();
});

test('opens a note, and Back leads to the same search', async () => {
  const server = new NotesServer();
  server.note('a', {
    content: doc(
      node('heading', [text('Plan')], { level: 1 }),
      node('bulletList', [node('listItem', [paragraph('First')])])
    ),
  });
  await render(page(server));
  await screen.findByText('Note a');
  await search('first');
  await press('Note a');
  expect(screen.getByText('Plan')).toBeTruthy();
  expect(screen.getByText('First')).toBeTruthy();
  await act(async () => {
    expect(goBack()).toBe(true);
  });
  expect(screen.getByTestId('notes-search').props.value).toBe('first');
});

test('opens a link, and says when that fails', async () => {
  const server = new NotesServer();
  const link = (href: string) => ({ type: 'link', attrs: { href } });
  server.note('a', {
    content: doc(
      node('paragraph', [
        text('Page', link('https://example.test/a')),
        text('Trap', link('javascript:alert(1)')),
      ])
    ),
  });
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  await press('Trap');
  expect(openURL).not.toHaveBeenCalled();
  await press('Page');
  expect(openURL).toHaveBeenCalledWith('https://example.test/a');
  openURL.mockRejectedValue(new Error('no browser'));
  await press('Page');
  expect(await screen.findByText("This link couldn't be opened.")).toBeTruthy();
  expect(screen.queryByText('Retry')).toBeNull();
  // Neither hides the other.
  server.rule = () => json({}, 503);
  await pull('note-read-blocks');
  expect(await screen.findByText('Retry')).toBeTruthy();
  expect(screen.getByText("This link couldn't be opened.")).toBeTruthy();
  openURL.mockRestore();
});

test('a locked note shows neither its title nor its text', async () => {
  const server = new NotesServer();
  server.note('a', {
    title: 'Secret title',
    content: {
      ...doc(paragraph('Secret text')),
      attrs: { tuturuuuLock: { version: 1, ciphertext: 'c2VjcmV0' } },
    },
  });
  await render(page(server));
  const locked = await screen.findByText('Locked note');
  await search('secret');
  expect(screen.queryByText('Locked note')).toBeNull();
  await search('');
  expect(locked).toBeTruthy();
  await press('Locked note');
  expect(screen.getByText(/can't unlock notes yet/)).toBeTruthy();
  expect(screen.queryByText(/Secret|c2Vj/)).toBeNull();
});

test('a note in an unknown form is still listed and says so', async () => {
  const server = new NotesServer();
  server.note('a', { content: 'words' });
  server.note('b', { content: null });
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  expect(screen.getByText(/can't be shown here/)).toBeTruthy();
  await act(async () => {
    goBack();
  });
  await press('Note b');
  expect(screen.getByText('This note is empty.')).toBeTruthy();
});

test('a note that was deleted elsewhere says so', async () => {
  const server = new NotesServer();
  server.note('a');
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  server.rows = [];
  await pull('note-read-blocks');
  expect(await screen.findByText('This note was deleted.')).toBeTruthy();
  expect(screen.queryByText('Text of a')).toBeNull();
  expect(screen.queryByText(/Could not load/)).toBeNull();
});

test('reads all notes again only when that is worth it', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
  const { calls } = jest.mocked(AppState.addEventListener).mock;
  const earlier = calls.length;
  const server = new NotesServer();
  server.note('a');
  await render(page(server));
  await screen.findByText('Note a');
  // The inbox and the archive.
  expect(server.requests).toHaveLength(2);
  const comeBack = () =>
    act(async () =>
      calls.slice(earlier).forEach(([, listener]) => {
        listener('background');
        listener('active');
      })
    );
  await comeBack();
  expect(server.requests).toHaveLength(2);
  now.mockReturnValue(1_060_000);
  await comeBack();
  expect(server.requests).toHaveLength(4);
  now.mockRestore();
});

test('a failed load offers to try again and is not an empty list', async () => {
  const server = new NotesServer();
  server.note('a');
  server.rule = () => json({}, 503);
  await render(page(server));
  expect(
    await screen.findByText(
      'Tuturuuu is not available right now. Try again soon.'
    )
  ).toBeTruthy();
  expect(screen.queryByText(/No notes yet/)).toBeNull();
  server.rule = null;
  await press('Retry');
  expect(await screen.findByText('Note a')).toBeTruthy();
});

test('a failed load over an empty list does not say that it is empty', async () => {
  const server = new NotesServer();
  await render(page(server));
  await screen.findByText(/^No notes yet/);
  server.rule = () => json({}, 503);
  await pull('notes-list');
  expect(await screen.findByText(/not available right now/)).toBeTruthy();
  expect(screen.queryByText(/^No notes yet/)).toBeNull();
  server.rule = null;
  await press('Retry');
  expect(await screen.findByText(/^No notes yet/)).toBeTruthy();
});

test('offline, an empty archive does not say that it is empty', async () => {
  const server = new NotesServer();
  server.note('a');
  await render(page(server));
  await screen.findByText('Note a');
  server.rule = () => {
    throw new Error('no network');
  };
  await pull('notes-list');
  expect(await screen.findByText('You are offline')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('notes-tabs-archive'));
  expect(screen.queryByText('Note a')).toBeNull();
  expect(screen.queryByText(/^Archived notes/)).toBeNull();
});

test("never shows or finds another note's title", async () => {
  const server = new NotesServer();
  const mention = node('mention', [], {
    displayName: 'Its title',
    entityType: 'note',
  });
  server.note('a', {
    content: doc(node('paragraph', [text('See '), mention])),
  });
  await render(page(server));
  expect(await screen.findByText('See Linked note')).toBeTruthy();
  await search('its title');
  expect(screen.queryByText('Note a')).toBeNull();
});

test('tells notes without a title apart', async () => {
  const server = new NotesServer();
  server.note('a', { title: '' });
  await render(page(server));
  expect(
    await screen.findByLabelText('Untitled note, Jun 10, 2026')
  ).toBeTruthy();
});

test('each other state has its own words', async () => {
  await render(page(new NotesServer()));
  expect(await screen.findByText(/^No notes yet/)).toBeTruthy();

  const offline = new NotesServer();
  offline.rule = () => {
    throw new Error('no network');
  };
  await render(page(offline));
  expect(await screen.findByText('You are offline')).toBeTruthy();

  const denied = new NotesServer();
  denied.rule = () => json({ error: 'Forbidden' }, 403);
  await render(page(denied));
  expect(await screen.findByText('No permission')).toBeTruthy();
});

const write = (id: 'title' | 'body', words: string) =>
  fireEvent.changeText(screen.getByTestId(`note-${id}-input`), words);
const tap = (id: string) => fireEvent.press(screen.getByTestId(id));

test('writes a note, and keeps the text while it is not saved', async () => {
  const server = new NotesServer();
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('notes-create'));
  await tap('note-save');
  expect(server.writes).toHaveLength(0);
  await write('title', 'Plan');
  await write('body', 'Milk');
  server.rule = ({ method }, next) =>
    method === 'GET' ? next() : json({}, 429);
  await tap('note-save');
  expect(
    await screen.findByText(/^Not saved\. Too many requests/)
  ).toBeTruthy();
  expect(screen.getByTestId('note-body-input').props.value).toBe('Milk');
  server.rule = null;
  await tap('note-save');
  // It opens for reading, and Back leads to the list.
  expect(await screen.findByTestId('note-read-blocks')).toBeTruthy();
  expect(screen.getByText('Milk')).toBeTruthy();
  await act(async () => {
    goBack();
  });
  expect(screen.getByTestId('notes-tabs')).toBeTruthy();
  expect(screen.getByText('Plan')).toBeTruthy();
});

test('Back asks before it drops text, and waits while a save is on its way', async () => {
  const server = new NotesServer();
  server.note('a');
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  await tap('note-edit');
  await write('body', 'Mine');
  await act(async () => {
    expect(goBack()).toBe(true);
  });
  expect(screen.getByTestId('note-discard-dialog')).toBeTruthy();
  await act(async () => {
    goBack();
  });
  expect(screen.getByTestId('note-body-input').props.value).toBe('Mine');

  let answer = () => {};
  server.rule = ({ method }, next) =>
    method === 'GET'
      ? next()
      : new Promise((resolve) => {
          answer = () => resolve(next());
        });
  await tap('note-save');
  await act(async () => new Promise(setImmediate));
  await act(async () => {
    expect(goBack()).toBe(true);
  });
  expect(screen.queryByTestId('note-discard-dialog')).toBeNull();
  expect(screen.getByTestId('note-body-input')).toBeTruthy();
  await act(async () => answer());
  expect(await screen.findByText('Mine')).toBeTruthy();
});

test('offers to keep both when the text changed elsewhere', async () => {
  const server = new NotesServer();
  const row = server.note('a');
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  await tap('note-edit');
  await write('body', 'Mine');
  row.content = doc(paragraph('Theirs'));
  await tap('note-save');
  expect(await screen.findByText(/Both are kept/)).toBeTruthy();
  await tap('note-form-save-as-new');
  expect(await screen.findByText('Mine')).toBeTruthy();
  expect(server.rows).toHaveLength(2);
});

test('only the title of a note with formatting can be changed', async () => {
  const server = new NotesServer();
  server.note('a', { content: doc(node('heading', [text('Big')])) });
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  await tap('note-edit');
  expect(screen.getByText(/can't change yet/)).toBeTruthy();
  expect(screen.queryByTestId('note-body-input')).toBeNull();
  await write('title', 'Mine');
  await tap('note-save');
  expect(await screen.findByText('Big')).toBeTruthy();
  expect(screen.getByText('Mine')).toBeTruthy();
});

test('archives and deletes, and says when that did not work', async () => {
  const server = new NotesServer();
  server.note('a');
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  await tap('note-toggle-archive');
  expect(await screen.findByLabelText('Restore note')).toBeTruthy();

  server.rule = ({ method }, next) =>
    method === 'GET' ? next() : json({}, 429);
  await tap('note-delete');
  await tap('note-delete-confirm');
  expect(await screen.findByText(/^Not deleted\. Too many/)).toBeTruthy();
  server.rule = null;
  await tap('note-delete');
  await tap('note-delete-confirm');
  expect(await screen.findByTestId('notes-tabs')).toBeTruthy();
  expect(server.rows).toHaveLength(0);
});

test('deletes only the version that was there when asked', async () => {
  const server = new NotesServer();
  const row = server.note('a');
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  await tap('note-delete');
  row.content = doc(paragraph('More'));
  await pull('note-read-blocks');
  expect(await screen.findByText('More')).toBeTruthy();
  await tap('note-delete-confirm');
  expect(await screen.findByText(/^Not deleted\. .*changed/)).toBeTruthy();
  expect(server.writes).toHaveLength(0);
  expect(server.rows).toHaveLength(1);
});

test('no question stays open while its answer is carried out', async () => {
  const server = new NotesServer();
  const row = server.note('a');
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  const hold = () => {
    server.rule = ({ method }, next) =>
      method === 'GET' ? next() : new Promise(() => {});
  };
  await tap('note-edit');
  await write('body', 'Mine');
  row.content = doc(paragraph('Theirs'));
  await tap('note-save');
  await screen.findByTestId('note-form-clash');
  hold();
  await tap('note-form-save-as-new');
  await act(async () => new Promise(setImmediate));
  expect(server.writes).toHaveLength(1);
  expect(screen.queryByTestId('note-form-clash')).toBeNull();
  expect(screen.getByTestId('note-body-input').props.value).toBe('Mine');
  await screen.unmount();

  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  await tap('note-delete');
  await tap('note-delete-confirm');
  await act(async () => new Promise(setImmediate));
  expect(server.writes).toHaveLength(2);
  expect(screen.queryByTestId('note-delete-dialog')).toBeNull();
});

test('a change that failed after Back is named in the list, not in another note', async () => {
  const server = new NotesServer();
  server.note('a');
  server.note('b');
  await render(page(server));
  await fireEvent.press(await screen.findByText('Note a'));
  let refuse = () => {};
  server.rule = () =>
    new Promise((resolve) => {
      refuse = () => resolve(json({}, 429));
    });
  await tap('note-toggle-archive');
  await act(async () => {
    goBack();
  });
  await press('Note b');
  await act(async () => refuse());
  expect(screen.queryByText(/^Not saved/)).toBeNull();
  await act(async () => {
    goBack();
  });
  expect(await screen.findByText(/^Not saved\. Too many/)).toBeTruthy();
  server.rule = null;
  await press('Retry');
  expect(screen.queryByText(/^Not saved/)).toBeNull();
});

test('a locked note can be neither changed nor deleted here', async () => {
  const server = new NotesServer();
  server.note('a', { content: { ...doc(), attrs: { tuturuuuLock: {} } } });
  await render(page(server));
  await fireEvent.press(await screen.findByText('Locked note'));
  expect(screen.queryByTestId('note-edit')).toBeNull();
  expect(screen.queryByTestId('note-delete')).toBeNull();
  expect(screen.getByTestId('note-toggle-archive')).toBeTruthy();
});
