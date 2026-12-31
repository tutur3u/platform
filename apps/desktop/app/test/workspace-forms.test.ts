import assert from 'node:assert/strict';
import test from 'node:test';
import { forms } from '../src/main/places/apps/forms.ts';
import { aPlace, BEN, type Site, TEAM } from './places-help.ts';
import { placeRules } from './places-rules.ts';

const id = '00000000-0000-4000-8000-000000000012';
const base = `/forms/api/v1/workspaces/${TEAM}/forms`;
const form = {
  id,
  wsId: TEAM,
  description: null,
  status: 'published',
  title: 'Fixture',
  shareCode: 'omit',
  sections: [
    {
      id,
      title: 'Section',
      questions: [
        {
          id,
          sectionId: id,
          title: 'Choose',
          required: true,
          options: [{ id, label: 'A', image: 'omit' }],
        },
      ],
    },
  ],
};
function site(): Site {
  return {
    another() {},
    answer({ path }) {
      if (path === base)
        return {
          value: {
            items: [
              { id, title: form.title, status: form.status, description: null },
            ],
          },
        };
      if (path === base + '/' + id) return { value: { form } };
      assert.equal(path, base + '/' + id + '/responses?page=2&pageSize=10');
      return {
        value: {
          total: 11,
          records: [
            {
              id,
              respondentEmail: 'omit',
              sessionId: 'omit',
              answers: { x: { label: 'Q', value: 'Synthetic' } },
            },
          ],
        },
      };
    },
  };
}

const given = { form: id, from: 10 };
placeRules({
  app: forms,
  site,
  kind: 'form',
  id,
  lists: [
    ['forms', {}],
    ['responses', given],
  ],
});

test('published forms expose questions and status without fetching answers', async () => {
  const { online, word, sent } = aPlace(forms, site());
  const result = await online.read('forms', await word(), 'form', id);
  assert.ok(result.is === 'here');
  assert.equal(result.value.fields.status, 'published');
  assert.equal(result.value.fields.lines, '["Section","Choose *","• A"]');
  assert.equal(JSON.stringify(result).includes('omit'), false);
  assert.deepEqual(
    sent.map((call) => call.path),
    [base + '/' + id]
  );
  assert.ok(
    Object.values(forms.routes).every((route) => route.method === 'GET')
  );
});

test('answers contain display text without respondent or session metadata', async () => {
  const { online, word } = aPlace(forms, site());
  const result = await online.list('forms', await word(), 'responses', given);
  assert.ok(result.is === 'here');
  assert.deepEqual(result.value.rows[0]?.fields, {
    answers: '[["Q","Synthetic"]]',
  });
  assert.equal(result.value.next, null);
});

test('permission denial and sign-in changes hide answers', async () => {
  for (const status of [403, 200]) {
    const fake = site();
    const place = aPlace(forms, {
      ...fake,
      answer(request) {
        if (status === 200) place.change(BEN);
        return { ...fake.answer(request), status };
      },
    });
    const answer = await place.online.list(
      'forms',
      await place.word(),
      'responses',
      given
    );
    assert.equal(answer.is, 'closed');
  }
});

test('malformed or mismatched replies are never shown as empty answers', async () => {
  for (const value of [
    { total: 11, records: [] },
    { total: 11, records: [{ id, answers: { a: { label: 'Question' } } }] },
    { total: 11, records: [{ id, wsId: BEN, answers: {} }] },
    { total: 10, records: [{ id, answers: {} }] },
  ]) {
    const { online, word } = aPlace(forms, {
      another() {},
      answer: () => ({ value }),
    });
    assert.equal(
      (await online.list('forms', await word(), 'responses', given)).is,
      'closed'
    );
  }
  for (const value of [
    {},
    { items: null },
    { items: [{ ...form, wsId: BEN }] },
  ]) {
    const { online, word } = aPlace(forms, {
      another() {},
      answer: () => ({ value }),
    });
    assert.equal(
      (await online.list('forms', await word(), 'forms', {})).is,
      'closed'
    );
  }
});

test('another page is offered whenever more responses are available', async () => {
  const records = Array.from({ length: 10 }, (_, index) => ({
    id: id.slice(0, -1) + index,
    answers: {},
  }));
  const { online, word } = aPlace(forms, {
    another() {},
    answer: () => ({ value: { records, total: 11 } }),
  });
  const result = await online.list('forms', await word(), 'responses', {
    form: id,
    from: 0,
  });
  assert.ok(result.is === 'here');
  assert.equal(result.value.next, '10');
});

test('wrong workspace, unknown state and list permissions are distinct from empty forms', async () => {
  for (const change of [{ wsId: BEN }, { status: 'unknown' }]) {
    const { online, word } = aPlace(forms, {
      another() {},
      answer: () => ({ value: { form: { ...form, ...change } } }),
    });
    assert.equal(
      (await online.read('forms', await word(), 'form', id)).is,
      'closed'
    );
  }
  const { online, word } = aPlace(forms, {
    another() {},
    answer: () => ({ status: 403, value: {} }),
  });
  assert.deepEqual(await online.list('forms', await word(), 'forms', {}), {
    is: 'closed',
    why: 'no-access',
  });
});

test('workspace forms refuse writes even if a page asks for one', async () => {
  const { online, word, writes } = aPlace(forms, site());
  const place = await word();
  const save = await online.save(
    'forms',
    place,
    { do: 'add', kind: 'form', fields: {} },
    () => true
  );
  assert.equal(save.is, 'not-saved');
  assert.equal(writes().length, 0);
});

test('two pages retain only the answer text and the website’s question labels', async () => {
  const expected = [
    ['Name', 'Fixture Person'],
    ['Email', 'answer@example.invalid'],
    ['Details', 'Synthetic line\n'.repeat(400)],
    ['Choices', 'Square, Circle'],
    ['Optional', '—'],
    ['Previous (deleted or unmatched question, not aligned)', 'Synthetic'],
  ];
  const answers = Object.fromEntries(
    expected.map(([label, value], index) => [
      index === 5 ? 'removed:short_text:Previous' : id.slice(0, -1) + index,
      { label, value, unresolvedValues: [] },
    ])
  );
  const records = Array.from({ length: 11 }, (_, index) => ({
    id: '00000000-0000-4000-8000-' + String(index + 100).padStart(12, '0'),
    respondentEmail: 'sender@example.invalid',
    respondentUserId: BEN,
    sessionId: '00000000-0000-4000-8000-000000000042',
    createdAt: '2026-01-01T00:00:00Z',
    submittedAt: '2026-01-01T00:01:00Z',
    answers,
  }));
  const { online, word, sent } = aPlace(forms, {
    another() {},
    answer({ path }) {
      const from = path.endsWith('?page=1&pageSize=10') ? 0 : 10;
      return {
        value: {
          total: records.length,
          records: records.slice(from, from + 10),
          columns: Object.entries(answers).map(([key, answer]) => ({
            key,
            label: answer.label,
          })),
          summary: {
            totalSubmissions: 11,
            totalResponders: 1,
            authenticatedResponders: 1,
            anonymousSubmissions: 0,
            duplicateAuthenticatedResponders: 1,
            duplicateAuthenticatedSubmissions: 11,
            hasMultipleSubmissionsByUser: true,
          },
          questionAnalytics: [],
        },
      };
    },
  });
  const place = await word();
  for (const from of [0, 10]) {
    const page = await online.list('forms', place, 'responses', {
      form: id,
      from,
    });
    assert.ok(page.is === 'here');
    assert.equal(page.value.rows.length, from ? 1 : 10);
    assert.equal(page.value.next, from ? null : '10');
    for (const [i, row] of page.value.rows.entries()) {
      const { id: key, answers: ignored, ...metadata } = records[from + i]!;
      assert.equal(Object.keys(ignored).length, 6);
      assert.equal(row.id, key);
      assert.deepEqual(row.fields, { answers: JSON.stringify(expected) });
      const serialized = JSON.stringify(page);
      for (const value of Object.values(metadata))
        assert.ok(!serialized.includes(value));
    }
  }
  assert.deepEqual(
    sent.map(({ path }) => path),
    [1, 2].map(
      (page) => base + '/' + id + '/responses?page=' + page + '&pageSize=10'
    )
  );
});
