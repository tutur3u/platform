import { expect, test } from 'bun:test';
import { holds } from './eval/judge';
import { judgeOrganizations, ORGANIZATION_CASES } from './eval/organizations';
import { evaluateOrganizations } from './eval/organizations-run';
import { fakeStudio, MODEL } from './fake-lm-studio';

test('the expected answers are judged right, and a fact of the other organization has to be read', () => {
  for (const item of ORGANIZATION_CASES) {
    const outcome = judgeOrganizations(item, item.expected);
    expect([item.id, outcome]).toEqual([item.id, item.id === 'vi-4' ? 'read' : 'correct']);
    if (item.kind === 'named' && item.reject.length) expect(judgeOrganizations(item, item.reject.map((value) => 'number' in value ? `${value.number}` : 'text' in value ? value.text : value.date).join(' '))).toBe('wrong');
  }
  expect(new Set(ORGANIZATION_CASES.map(({ id }) => id)).size).toBe(15);
});

for (const method of ['classic', 'hybrid']) test(`${method}: the facts of every question reach the model, and one organization's question comes without the other's`, async () => {
  const answers = await evaluateOrganizations({ model: MODEL, method, localFetch: fakeStudio({ loaded: 8_192 }).fetcher });
  expect(answers.filter(({ id, sent, outcome }) => !sent || outcome === 'failed').map(({ id }) => id)).toEqual([]);
  for (const { id, prompt, kind } of answers) {
    const { reject } = ORGANIZATION_CASES.find((item) => item.id === id)!;
    if (kind === 'named' || kind === 'missing') expect([id, reject.filter((value) => 'text' in value && holds(prompt, value))]).toEqual([id, []]);
  }
  const prompt = (id: string) => answers.find((item) => item.id === id)!.prompt;
  // The model hears nothing about what was left out, not even whose it is. The question has the only name.
  for (const id of ['en-2', 'en-5']) expect([id, prompt(id).includes('Fernlight Studio')]).toEqual([id, false]);
  expect(prompt('en-5').split('\nQuestion: ')[0]).not.toMatch(/Museum exhibition|80000000|Marlo Quist|paper lamps/);
  expect(prompt('vi-4')).not.toMatch(/Quỹ Cánh Diều|Kite Trust|Volunteers|35 tình nguyện viên/);
  // Only a record that does not say itself whose it is gets a mark. With hybrid that can also be an excerpt that leaves the name out.
  const marked = answers.filter(({ prompt }) => prompt.includes('(about "'));
  if (method === 'classic') expect(marked.map(({ id }) => id)).toEqual(['en-7', 'en-8', 'vi-7']);
  expect(answers.filter(({ prompt }) => prompt.includes('A record marked "about"'))).toEqual(marked);
  for (const line of marked.flatMap(({ prompt }) => prompt.split('\n')).filter((text) => /^\[\d+\].*\(about "Quỹ Cánh Diều"\)/.test(text))) expect(line.split('(about "Quỹ Cánh Diều")')[1]).not.toMatch(/Quỹ Cánh Diều|Kite Trust/);
  for (const [name, text] of [['Fernlight Studio', 'behind the workshop door'], ['Quỹ Cánh Diều', 'Sigrid Amdahl']] as const) {
    expect(prompt('en-7').split('\n').filter((line) => line.includes(text)).every((line) => line.includes(`(about "${name}")`))).toBe(true);
  }
  expect(answers.filter(({ elsewhere }) => elsewhere !== undefined).map(({ id }) => id)).toEqual(['en-5', 'vi-4']);
});
