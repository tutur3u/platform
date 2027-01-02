import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The fixtures register the mocks, so they load before the component.
import { mocks, renderWithClient, wsId } from './parent-portal-client.fixtures';
import { ClassPortal } from './class-portal';

vi.mock('@/lib/education-extras', () => ({ CONTACTS_EDUCATION_EXTRAS: true }));
vi.mock('./invoice-details', () => ({ Details: () => <p>Updated invoice</p> }));
vi.mock('nuqs', async () => {
  const { useState } = await import('react');
  return {
    parseAsString: { withOptions: () => null },
    useQueryState: () => useState<string | null>(null),
  };
});

const onMessage = vi.fn();
const uuid = (n: number) =>
  `8c000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const portal = `/api/v1/workspaces/${wsId}/parent-portal`;
const [math, art] = [uuid(1), uuid(2)];
const digest = 'a'.repeat(64);

const item = (n: number, over: Record<string, unknown> = {}) => ({
  kind: 'metric',
  source_id: uuid(n),
  title: `Mark ${n}`,
  grade: '8',
  amount: null,
  paid_amount: null,
  currency: null,
  digest,
  release_id: null,
  release_state: 'unpublished',
  published_at: null,
  invoice_created_at: null,
  feedback: null,
  shared_comment: null,
  shared_details: null,
  month: '2026-12',
  day: null,
  older: false,
  homework: false,
  seen: false,
  ...over,
});
const family = (
  n: number,
  childName: string,
  items: object[],
  over: Record<string, unknown> = {}
) => ({
  contactId: uuid(n),
  childName,
  linkId: uuid(n + 1),
  parentId: uuid(n + 2),
  parentName: `Parent of ${childName}`,
  verificationId: uuid(n + 3),
  revoked: false,
  eligible: true,
  learningUsed: 0,
  invoicesUsed: 0,
  items,
  pending: [],
  ...over,
});

type Family = ReturnType<typeof family>;
let classes: Record<string, Family[]>;
let canViewPosts: boolean;
let publish: (body: {
  families: { verificationId: string; items: { id: string }[] }[];
}) => unknown;

const posts = (path: string) =>
  mocks.json.mock.calls
    .filter(([called, init]) => called === path && init?.method === 'POST')
    .map(([, init]) => JSON.parse(init.body));
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));
const count = (key: string, values: object) =>
  `by_class.${key}:${JSON.stringify(values)}`;
// These components read the nested wording, which the mock names without it.
const nested = (key: string, values: object) =>
  count(key, values).replace('by_class.', '');

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  mocks.toastError.mockReset();
  mocks.toastSuccess.mockReset();
  canViewPosts = true;
  classes = {
    [math]: [
      family(10, 'Sam', [
        item(50, { title: 'BTVN 1', homework: true }),
        item(51, { title: 'Midterm' }),
      ]),
      family(20, 'Mia', [item(52, { title: 'Midterm' })]),
      family(30, 'Kim', [], { verificationId: null }),
    ],
    [art]: [family(40, 'Lee', [item(53)])],
  };
  // Publishes like the server: each sent item gets a release.
  publish = ({ families }) => ({
    results: families.map(({ items, verificationId }) => {
      const added: { releaseId: string; version: string }[] = [];
      for (const found of Object.values(classes).flat()) {
        if (found.verificationId !== verificationId) continue;
        found.items = found.items.map((one) => {
          const { source_id, release_state } = one as {
            source_id: string;
            release_state: string;
          };
          if (
            items.some(({ id }) => id === source_id) &&
            release_state !== 'published'
          ) {
            added.push({
              releaseId: source_id.replace('8c', '8d'),
              version: uuid(99),
            });
          }
          return items.some(({ id }) => id === source_id)
            ? {
                ...one,
                release_id: source_id.replace('8c', '8d'),
                release_state: 'published',
              }
            : one;
        });
      }
      return { verificationId, published: items.length, added };
    }),
  });
  mocks.json.mockReset().mockImplementation(async (path, init) => {
    if (path === `${portal}/classes`) {
      return {
        classes: [
          { id: math, name: 'Math', published: true, students: 3, linked: 2 },
          { id: art, name: 'Art', published: false, students: 1, linked: 1 },
        ],
        unclassed: 0,
      };
    }
    if (path === `${portal}/publish`) return publish(JSON.parse(init.body));
    if (path === `${portal}/withdraw`) return { failed: 0 };
    if (path === `${portal}/families`) return { verificationId: uuid(99) };
    const id = path.split('/').at(-1);
    return {
      families: structuredClone(classes[id] ?? []),
      listLimit: 50,
      canViewDaily: true,
      canViewInvoices: true,
      canViewReports: true,
      canViewScores: true,
      canViewPosts,
      canViewAttendance: true,
      canComment: true,
    };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openMath() {
  renderWithClient(<ClassPortal canManage onMessage={onMessage} wsId={wsId} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Math' }));
  await screen.findByText('Sam');
}

describe('the parent portal by class', () => {
  it('keeps the receipt when withdrawal cannot be confirmed', async () => {
    const answer = mocks.json.getMockImplementation();
    mocks.json.mockImplementation(async (path, init) => {
      if (path === `${portal}/withdraw`) return { failed: 1 };
      return answer?.(path, init);
    });
    renderWithClient(
      <ClassPortal canManage onMessage={onMessage} wsId={wsId} />
    );
    await screen.findByText(count('ready_to_send', { count: 4, parents: 3 }));
    press('by_class.send_all');
    await screen.findByText(/"name":"Kim"/u);
    press(nested('send_items', { count: 4 }));
    await screen.findByText(count('result', { count: 4, parents: 3 }));
    press('by_class.undo');
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
    expect(screen.getByText('by_class.undo')).toBeTruthy();
    expect(mocks.toastSuccess).not.toHaveBeenCalledWith('by_class.undone');
  });

  it('sends everything waiting in every class at once, then takes it back', async () => {
    renderWithClient(
      <ClassPortal canManage onMessage={onMessage} wsId={wsId} />
    );
    await screen.findByText(count('ready_to_send', { count: 4, parents: 3 }));
    expect(screen.getByText('by_class.course_hidden')).toBeTruthy();
    press('by_class.send_all');
    // Kim's parent is named before anything is sent.
    expect(await screen.findByText(/"name":"Kim"/u)).toBeTruthy();
    expect(posts(`${portal}/publish`)).toEqual([]);
    press(nested('send_items', { count: 4 }));
    await screen.findByText(count('result', { count: 4, parents: 3 }));
    const [body] = posts(`${portal}/publish`);
    expect(body.details).toBe(true);
    expect(body.families[0]).toEqual({
      verificationId: uuid(13),
      items: [50, 51].map((n) => ({
        kind: 'metric',
        id: uuid(n),
        digest,
        expectedVersion: null,
      })),
    });
    await screen.findByText('by_class.nothing_to_send');

    press('by_class.undo');
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('by_class.undone')
    );
    const [{ releases }] = posts(`${portal}/withdraw`);
    expect(releases).toHaveLength(4);
    expect(releases[0]).toEqual({
      verificationId: uuid(13),
      releaseId: uuid(50).replace('8c', '8d'),
      version: uuid(99),
    });
  });

  it('sends a report with its class records unless staff leave them out', async () => {
    const report = item(50, {
      kind: 'report',
      title: 'October',
      result: 'Finished unit 5.',
      feedback: 'Read every day.',
      attachment: { attendance: null, lessons: [], marks: null },
      attachmentDigest: digest,
    });
    classes = { [math]: [family(10, 'Sam', [report])], [art]: [] };
    canViewPosts = false;
    renderWithClient(
      <ClassPortal canManage onMessage={onMessage} wsId={wsId} />
    );
    await screen.findByText(count('ready_to_send', { count: 1, parents: 1 }));
    press('by_class.send_all');
    const include = () =>
      within(screen.getByRole('dialog')).getByRole<HTMLInputElement>(
        'checkbox'
      );
    expect(screen.getByText('Finished unit 5.')).toBeTruthy();
    expect(screen.getByText('Read every day.')).toBeTruthy();
    expect(screen.getByText(/records.posts_hidden/)).toBeTruthy();
    expect(include().checked).toBe(true);
    fireEvent.click(include());
    press('cancel');
    press('by_class.send_all');
    // Leaving them out holds for one send only.
    expect(include().checked).toBe(true);
    press(nested('send_items', { count: 1 }));
    await screen.findByText(count('result', { count: 1, parents: 1 }));
    expect(
      posts(`${portal}/publish`)[0].families[0].items[0].attachmentDigest
    ).toBe(digest);
  });

  it('takes back only what the send newly shared', async () => {
    classes = {
      [math]: [
        family(10, 'Sam', [
          item(50),
          // The family reads this invoice; its details were edited since.
          item(51, {
            kind: 'invoice',
            release_id: uuid(90),
            release_state: 'published',
            shared_details: 'edited',
            attachment: { lines: [] },
            attachmentDigest: digest,
          }),
        ]),
        family(20, 'Mia', [item(52), item(53)]),
      ],
      [art]: [],
    };
    const answer = publish;
    // A colleague shared one of Mia's marks first, so the server skips it.
    publish = (body) => {
      const { results } = answer(body) as {
        results: { verificationId: string; published: number }[];
      };
      return {
        results: results.map((result) =>
          result.verificationId === uuid(23)
            ? { ...result, published: 1, added: [] }
            : result
        ),
      };
    };
    renderWithClient(
      <ClassPortal canManage onMessage={onMessage} wsId={wsId} />
    );
    await screen.findByText(count('ready_to_send', { count: 4, parents: 2 }));
    press('by_class.send_all');
    const confirm = screen.getByRole('button', {
      name: nested('send_items', { count: 4 }),
    });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('checkbox'));
    fireEvent.click(confirm);
    await screen.findByText(count('result', { count: 3, parents: 2 }));
    expect(
      posts(`${portal}/publish`)[0].families[0].items[1].attachmentDigest
    ).toBe(digest);
    press('by_class.undo');
    await waitFor(() =>
      expect(posts(`${portal}/withdraw`)).toEqual([
        {
          releases: [
            {
              verificationId: uuid(13),
              releaseId: uuid(50).replace('8c', '8d'),
              version: uuid(99),
            },
          ],
        },
      ])
    );
  });

  it('says why a report cannot be sent and leaves it out', async () => {
    classes[math] = [
      family(
        10,
        'Sam',
        [
          item(60, {
            kind: 'daily',
            title: null,
            grade: null,
            day: '2026-12-29',
          }),
        ],
        {
          pending: [
            {
              kind: 'report',
              id: uuid(61),
              title: 'December report',
              month: '2026-12',
              day: null,
              reason: 'pending',
            },
            {
              kind: 'daily',
              id: uuid(62),
              title: null,
              month: '2026-12',
              day: '2026-12-28',
              reason: 'not_ticked',
            },
          ],
        }
      ),
    ];
    await openMath();
    press(/open_cell.*group\.report/u);
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByText('December report')).toBeTruthy();
    expect(within(panel).getByText('blocked.pending.hint')).toBeTruthy();
    expect(within(panel).queryByRole('checkbox')).toBeNull();
    fireEvent.keyDown(panel, { key: 'Escape' });

    press(count('send_class', { parents: 1 }));
    // Both blocked reports are named with their own reason, not sent.
    const asked = await screen.findByRole('dialog');
    expect(within(asked).getByText(/reason\.pending/u)).toBeTruthy();
    expect(within(asked).getByText(/reason\.not_ticked/u)).toBeTruthy();
    press(nested('send_items', { count: 1 }));
    await screen.findByText(count('result', { count: 1, parents: 1 }));
    expect(posts(`${portal}/publish`)[0].families).toEqual([
      {
        verificationId: uuid(13),
        items: [{ kind: 'daily', id: uuid(60), digest, expectedVersion: null }],
      },
    ]);
  });

  it('leaves verifying, messages and stopping to managers', async () => {
    renderWithClient(
      <ClassPortal canManage={false} onMessage={onMessage} wsId={wsId} />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Math' }));
    await screen.findByText('Kim');
    expect(screen.queryByText('verify')).toBeNull();
    expect(screen.queryByText('by_class.message_class')).toBeNull();
    expect(
      screen.getByRole('button', { name: count('send_class', { parents: 2 }) })
    ).toBeTruthy();
  });

  it('sends only the chosen classes', async () => {
    renderWithClient(
      <ClassPortal canManage onMessage={onMessage} wsId={wsId} />
    );
    await screen.findByText(count('ready_to_send', { count: 4, parents: 3 }));
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: count('choose_class', { name: 'Art' }),
      })
    );
    press(count('send_chosen', { count: 1 }));
    press(nested('send_items', { count: 1 }));
    await screen.findByText(count('result', { count: 1, parents: 1 }));
    expect(posts(`${portal}/publish`)[0].families).toHaveLength(1);
  });

  it('names homework and exams in the side panel and offers no filter for them', async () => {
    await openMath();
    press(/open_cell.*"group":"by_class\.group\.mark","name":"Sam"/u);
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByText(/by_class.marks.homework/u)).toBeTruthy();
    expect(within(panel).getByText(/by_class.marks.exam/u)).toBeTruthy();
    expect(within(panel).queryByRole('radio')).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(
      screen.queryByRole('combobox', { name: /by_class.marks|^marks/u })
    ).toBeNull();
    // Sending under any other filter still says so.
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'Sam' },
    });
    press(count('send_class', { parents: 1 }));
    expect(await screen.findByText('filtered')).toBeTruthy();
  });

  it('leaves one test out for the whole class from the column title', async () => {
    await openMath();
    press(count('open_column', { group: 'by_class.group.mark' }));
    const panel = await screen.findByRole('dialog');
    const midterm = within(panel).getAllByRole('checkbox', {
      name: 'select_item:{"item":"Midterm"}',
    });
    for (const box of midterm) fireEvent.click(box);
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(
      screen.getByText(count('ready_to_send', { count: 1, parents: 1 }))
    ).toBeTruthy();
  });

  it('keeps what went out when one family is refused', async () => {
    const accept = publish;
    publish = (body) => {
      const [first, ...rest] = body.families;
      return {
        results: [
          { verificationId: first?.verificationId, error: 'preview_stale' },
          ...(accept({ families: rest }) as { results: object[] }).results,
        ],
      };
    };
    await openMath();
    press(count('send_class', { parents: 2 }));
    press(nested('send_items', { count: 3 }));
    await screen.findByText(count('result', { count: 1, parents: 1 }));
    expect(screen.getByText(/refusal\.preview_stale/u)).toBeTruthy();
  });

  it('verifies a parent only after staff confirm who they are', async () => {
    await openMath();
    press('verify');
    expect(
      await screen.findByText(
        count('verify_title', { child: 'Kim', parent: 'Parent of Kim' })
      )
    ).toBeTruthy();
    expect(posts(`${portal}/families`)).toEqual([]);
    press('by_class.verify_yes');
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('verified')
    );
    expect(posts(`${portal}/families`)).toEqual([{ linkId: uuid(31) }]);
  });

  it('says a class failed instead of still counting it, and retries', async () => {
    const answer = mocks.json.getMockImplementation();
    mocks.json.mockImplementation(async (path, init) => {
      if (path.endsWith(math)) {
        throw Object.assign(new Error('x'), { status: 404 });
      }
      return answer?.(path, init);
    });
    renderWithClient(
      <ClassPortal canManage onMessage={onMessage} wsId={wsId} />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Math' }));
    await screen.findByText('by_class.class_failed');
    expect(screen.queryByText('by_class.counting')).toBeNull();
    expect(screen.queryByText('by_class.nothing_to_send')).toBeNull();
    mocks.json.mockImplementation(answer ?? (() => undefined));
    press('records.retry');
    await screen.findByText('Sam');
  });

  it('waits for every class before it offers to send', async () => {
    let release = () => {};
    const answer = mocks.json.getMockImplementation();
    mocks.json.mockImplementation(async (path, init) => {
      if (path.endsWith(art)) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return answer?.(path, init);
    });
    renderWithClient(
      <ClassPortal canManage onMessage={onMessage} wsId={wsId} />
    );
    await screen.findByText('by_class.counting');
    const button = screen.getByRole('button', { name: 'by_class.send_all' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => release());
    release();
    await screen.findByText(count('ready_to_send', { count: 4, parents: 3 }));
  });
});
