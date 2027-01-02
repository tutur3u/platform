import { webcrypto } from 'node:crypto';
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The fixtures register the mocks, so they load before the component.
import { mocks, renderWithClient, wsId } from './parent-portal-client.fixtures';
import { ParentPortalTabs } from './parent-portal-tabs';

vi.mock('@/lib/education-extras', () => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('./class-portal', () => ({
  ClassPortal: ({ onMessage }: { onMessage: (id: string) => void }) => (
    <button onClick={() => onMessage(math)} type="button">
      message Math
    </button>
  ),
}));
// message-body-editor.test.tsx covers the real one, which jsdom cannot type in.
vi.mock('./message-body-editor', () => ({
  MessageBodyEditor: ({
    body,
    labelledBy,
    onChange,
  }: {
    body: string;
    labelledBy: string;
    onChange: (words: object) => void;
  }) => (
    <textarea
      aria-labelledby={labelledBy}
      defaultValue={body}
      onChange={({ target }) =>
        onChange(
          target.value.startsWith('{')
            ? { body: 'Look', content: JSON.parse(target.value) }
            : { body: target.value, content: null }
        )
      }
    />
  ),
}));
vi.mock('@tuturuuu/internal-api/storage', () => ({
  uploadFileWithSignedUrl: vi.fn(),
}));
vi.mock('@tuturuuu/ui/tabs', async () => {
  const { createContext, useContext } = await import('react');
  const Tab = createContext({ value: '', set: (_: string) => {} });
  return {
    Tabs: ({
      children,
      onValueChange,
      value,
    }: {
      children: ReactNode;
      onValueChange: (value: string) => void;
      value: string;
    }) => (
      <Tab.Provider value={{ value, set: onValueChange }}>
        {children}
      </Tab.Provider>
    ),
    TabsList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    TabsTrigger: ({
      children,
      value,
    }: {
      children: ReactNode;
      value: string;
    }) => {
      const tab = useContext(Tab);
      return (
        <button onClick={() => tab.set(value)} type="button">
          {children}
        </button>
      );
    },
    TabsContent: ({
      children,
      value,
    }: {
      children: ReactNode;
      value: string;
    }) => (useContext(Tab).value === value ? <div>{children}</div> : null),
  };
});

const uuid = (n: number) =>
  `8d000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [math, art, ann, bob, eve] = [1, 2, 3, 4, 5].map(uuid) as [
  string,
  string,
  string,
  string,
  string,
];
const path = `/api/v1/workspaces/${wsId}/parent-portal/announcements`;
const draft = {
  id: uuid(10),
  title: 'Holiday',
  body: 'Closed on Friday.',
  everyone: false,
  classIds: [math],
  classNames: ['Math'],
  parentIds: [],
  revision: 3,
  savedAt: '2026-12-24T01:00:00Z',
  savedBy: 'Linh',
};
const sent = {
  id: uuid(20),
  title: 'Parking',
  body: 'Use the back gate.',
  sentAt: '2026-12-23T01:00:00Z',
  withdrawn: false,
  everyone: false,
  classNames: [],
  chosen: true,
  recipients: 1,
  read: 1,
};
const people = {
  actorId: 'staff-one',
  classes: [
    { id: art, name: 'Art' },
    { id: math, name: 'Math' },
  ],
  people: [
    {
      parentId: ann,
      parentName: 'Ann',
      childName: 'Sam',
      classIds: [math],
      ready: true,
    },
    {
      parentId: ann,
      parentName: 'Ann',
      childName: 'Mia',
      classIds: [art],
      ready: true,
    },
    {
      parentId: bob,
      parentName: 'Bob',
      childName: 'Lee',
      classIds: [math],
      ready: true,
    },
    {
      parentId: eve,
      parentName: 'Eve',
      childName: 'Lee',
      classIds: [math],
      ready: false,
    },
  ],
  received: [],
};

type Init = { method?: string; body?: string };
let answers: Record<string, () => unknown>;
const calls = () =>
  (mocks.json.mock.calls as [string, Init?][]).flatMap(([to, init]) =>
    init?.method
      ? [
          [
            `${init.method} ${to.slice(path.length).replace('?version=2', '')}`,
            init.body && JSON.parse(init.body),
          ],
        ]
      : []
  );
const refuse = (code?: string) => () => {
  throw Object.assign(new Error('synthetic'), { code, status: 409 });
};

const button = (name: string | RegExp) =>
  screen.getByRole('button', { name }) as HTMLButtonElement;
const press = (name: string | RegExp) => fireEvent.click(button(name));
const box = (name: string) =>
  screen.findByRole('checkbox', { name }) as Promise<HTMLInputElement>;
const parent = (name: string, child: string) =>
  `messages.parent_of:${JSON.stringify({ child, parent: name })}`;
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const goes = (count: number) => `messages.recipients:{"count":${count}}`;
const confirm = () => {
  press('messages.send');
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'messages.send',
    })
  );
};
async function start(open?: string) {
  renderWithClient(<ParentPortalTabs canManage wsId={wsId} />);
  press('messages.tab');
  if (open) fireEvent.click(await screen.findByRole('button', { name: open }));
}

describe('messages to parents', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    sessionStorage.clear();
    mocks.json.mockReset();
    mocks.toastError.mockReset();
    mocks.toastSuccess.mockReset();
    answers = {
      'GET ': () => ({ drafts: [draft], announcements: [sent] }),
      'GET /recipients': () => people,
      [`GET /recipients?announcementId=${sent.id}`]: () => ({
        ...people,
        received: [{ parentId: bob, read: true }],
      }),
    };
    mocks.json.mockImplementation(async (to: string, init?: Init) => {
      const key = `${init?.method ?? 'GET'} ${to.slice(path.length).replace('?version=2', '')}`;
      const answer =
        answers[key] ?? answers[key.replace(/\/drafts\/.*/u, '/drafts')];
      if (!answer) throw new Error(`unexpected ${key}`);
      return answer();
    });
  });

  it('lists drafts and sent messages, and finds one', async () => {
    await start();
    await screen.findByText('messages.read:{"read":1,"recipients":1}');
    expect(screen.getByText(/messages.saved_by.*Linh.* · Math/)).toBeTruthy();
    expect(
      screen.getByText(/messages.sent_at.* · messages.chosen_parents/)
    ).toBeTruthy();
    type('messages.search', 'park');
    expect(screen.queryByRole('button', { name: 'Holiday' })).toBeNull();
    expect(button('Parking')).toBeTruthy();
    type('messages.search', 'nothing');
    expect(screen.getByText('messages.no_match')).toBeTruthy();
  });

  it('saves an unfinished message, then sends the same draft', async () => {
    answers['PUT /drafts'] = () => ({ id: 'x', revision: 1, savedAt: '' });
    answers['POST '] = () => ({ id: uuid(30), recipients: 2 });
    await start('messages.new');
    expect(button('messages.save').disabled).toBe(true);
    type('messages.body', ' Closed.\n');
    press('messages.save');
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('messages.saved')
    );
    // Nothing goes out without a title and somebody to read it.
    expect(button('messages.send').disabled).toBe(true);
    type('messages.title', 'Holiday');
    fireEvent.click(await box('Math'));
    expect(screen.getByText(goes(2))).toBeTruthy();
    confirm();
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        'messages.sent:{"count":2}'
      )
    );
    const [[saved, words], [send, message]] = calls() as [
      [string, object],
      [string, { requestId: string }],
    ];
    expect(words).toEqual({
      revision: 0,
      title: '',
      body: ' Closed.\n',
      everyone: false,
      classIds: [],
      parentIds: [],
    });
    expect(send).toBe('POST ');
    expect(saved).toBe(`PUT /drafts/${message.requestId}`);
    expect(message).toEqual({
      requestId: expect.any(String),
      // The one just saved; the server refuses it once a colleague saves again.
      revision: 1,
      title: 'Holiday',
      body: 'Closed.',
      everyone: false,
      classIds: [math],
      parentIds: [],
    });
    await screen.findByRole('button', { name: 'messages.new' });
  });

  it('chooses everyone, a class or single parents, each once', async () => {
    await start('Holiday');
    expect((await box('Math')).checked).toBe(true);
    expect(screen.getByText(goes(2))).toBeTruthy();
    fireEvent.click(await box(parent('Bob', 'Lee')));
    expect(screen.getByText(goes(1))).toBeTruthy();
    expect((await box(parent('Eve', 'Lee'))).disabled).toBe(true);
    fireEvent.click(await box('messages.everyone'));
    expect(screen.getByText(goes(2))).toBeTruthy();
    fireEvent.click(await box('messages.everyone'));
    expect(screen.getByText('messages.nobody')).toBeTruthy();
    // A search for a person offers that person, not the whole class.
    type('messages.find_people', 'bob');
    expect(screen.queryByRole('checkbox', { name: 'Math' })).toBeNull();
    fireEvent.click(await box(parent('Bob', 'Lee')));
    expect(screen.getByText(goes(1))).toBeTruthy();
  });

  it('starts from a class, and asks before dropping what was written', async () => {
    renderWithClient(<ParentPortalTabs canManage wsId={wsId} />);
    press('message Math');
    expect((await box('Math')).checked).toBe(true);
    type('messages.title', 'Trip');
    // A look at the classes keeps the message.
    press('by_class.classes');
    press('messages.tab');
    expect(
      (screen.getByLabelText('messages.title') as HTMLInputElement).value
    ).toBe('Trip');
    press('messages.all');
    expect(screen.getByText('messages.leave_title')).toBeTruthy();
    press('messages.discard');
    await screen.findByRole('button', { name: 'messages.new' });
    expect(calls()).toEqual([]);
  });

  it('saves on the way out', async () => {
    answers['PUT /drafts'] = () => ({ id: 'x', revision: 4, savedAt: '' });
    await start('Holiday');
    type('messages.title', 'Trip');
    press('messages.all');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'messages.save',
      })
    );
    await screen.findByRole('button', { name: 'messages.new' });
    expect(calls()).toEqual([
      [
        `PUT /drafts/${draft.id}`,
        expect.objectContaining({ revision: 3, title: 'Trip' }),
      ],
    ]);
  });

  it('sends formatted text and files, and shows them before sending', async () => {
    const file = uuid(40);
    const content = {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Look' }],
        },
        {
          type: 'media',
          attrs: { mediaId: file, kind: 'image', width: 8, height: 6 },
        },
      ],
    };
    answers[`GET /media?ids=${file}`] = () => ({
      media: [{ id: file, url: 'https://files.example.test/a' }],
    });
    answers['POST '] = () => ({ id: uuid(30), recipients: 2 });
    await start('Holiday');
    await screen.findByText(goes(2));
    type('messages.body', JSON.stringify(content));
    // Not before the file is there.
    expect(button('messages.send').disabled).toBe(true);
    await waitFor(() => expect(button('messages.send').disabled).toBe(false));
    press('messages.send');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Look' })).toBeTruthy();
    expect(
      dialog.getByRole('img', { name: 'messages.media.image' })
    ).toHaveAttribute('src', 'https://files.example.test/a');
    fireEvent.click(dialog.getByRole('button', { name: 'messages.send' }));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled());
    expect(calls()[0]?.[1]).toMatchObject({ body: 'Look', content });
  });

  it('keeps a message that is too long from being saved', async () => {
    await start('messages.new');
    type('messages.body', 'a'.repeat(2001));
    expect(screen.getByRole('alert').textContent).toBe(
      'messages.too_long:{"count":2001,"limit":2000}'
    );
    expect(button('messages.save').disabled).toBe(true);
  });

  it('sends a sent message to more parents, and only to them', async () => {
    answers[`POST /${sent.id}/send`] = () => ({ id: sent.id, recipients: 1 });
    await start('Parking');
    const had = await box(parent('Bob', 'Lee')).catch(() => null);
    if (!had) press('messages.show_class:{"name":"Math"}');
    expect((await box(parent('Bob', 'Lee'))).disabled).toBe(true);
    expect(screen.queryByLabelText('messages.title')).toBeNull();
    fireEvent.click(await box('Math'));
    expect(screen.getByText(goes(1))).toBeTruthy();
    confirm();
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        'messages.sent:{"count":1}'
      )
    );
    expect(calls()).toEqual([
      [
        `POST /${sent.id}/send`,
        {
          everyone: false,
          classIds: [math],
          parentIds: [],
          requestId: expect.any(String),
        },
      ],
    ]);
  });

  it('withdraws a sent message and deletes a draft, after a question', async () => {
    answers[`POST /${sent.id}/withdraw`] = () => ({ withdrawn: true });
    answers['DELETE /drafts'] = () => ({ deleted: true });
    await start('Parking');
    press('withdraw');
    expect(calls()).toEqual([]);
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'withdraw',
      })
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Holiday' }));
    press('messages.delete');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'messages.delete',
      })
    );
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('messages.deleted')
    );
    expect(calls()[1]?.[1]).toEqual({ revision: draft.revision });
    expect(calls().map(([call]) => call)).toEqual([
      `POST /${sent.id}/withdraw`,
      `DELETE /drafts/${draft.id}`,
    ]);
  });

  it.each([
    ['message_changed', 'messages.changed'],
    ['no_recipients', 'messages.no_recipients'],
    [undefined, 'messages.send_failed'],
  ])('keeps the words when sending fails: %s', async (code, shown) => {
    answers['POST '] = refuse(code);
    await start('Holiday');
    await screen.findByText(goes(2));
    confirm();
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(shown));
    expect(
      (screen.getByLabelText('messages.title') as HTMLInputElement).value
    ).toBe('Holiday');
    // Trying again repeats the ID, so parents cannot get it twice.
    confirm();
    await waitFor(() => expect(calls()).toHaveLength(2));
    const [first, second] = calls().map(([, body]) => body.requestId);
    expect(second).toBe(first);
  });

  it('retains the request after reopening the editor following a lost response', async () => {
    answers[`POST /${sent.id}/send`] = refuse();
    for (const attempt of [1, 2]) {
      await start('Parking');
      fireEvent.click(await box('Math'));
      confirm();
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledTimes(attempt)
      );
      cleanup();
    }
    const [first, second] = calls().map(([, body]) => body.requestId);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it('keeps retry keys separate for two signed-in staff', async () => {
    answers[`POST /${sent.id}/send`] = refuse();
    for (const attempt of [1, 2]) {
      answers[`GET /recipients?announcementId=${sent.id}`] = () => ({
        ...people,
        actorId: 'staff-' + attempt,
        received: [{ parentId: bob, read: true }],
      });
      await start('Parking');
      fireEvent.click(await box('Math'));
      confirm();
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledTimes(attempt)
      );
      cleanup();
    }
    expect(calls()[1]?.[1].requestId).not.toBe(calls()[0]?.[1].requestId);
  });

  it('recovers from failed loads, and sends to nobody unseen', async () => {
    answers['GET '] = refuse();
    answers['GET /recipients'] = refuse();
    await start();
    await screen.findByText('unavailable');
    answers['GET '] = () => ({ drafts: [draft], announcements: [] });
    press('records.retry');
    fireEvent.click(await screen.findByRole('button', { name: 'Holiday' }));
    await screen.findByText('messages.people_failed');
    expect(button('messages.send').disabled).toBe(true);
    answers['GET /recipients'] = () => people;
    press('records.retry');
    await screen.findByText(goes(2));
  });
});
