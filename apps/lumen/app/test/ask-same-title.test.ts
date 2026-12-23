import { afterEach, expect, test } from 'bun:test';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

// Only one record of each pair shares a third word with the question, by chance: "phụ" in "phụ huynh", and "each".
const worlds = [
  { lang: 'vi', ask: 'Ai phụ trách dự án New website của từng tổ chức?', short: 'Ai phụ trách dự án New website?', title: 'New website', goals: ['Bán đèn qua mạng.', 'Cho phụ huynh đăng ký lớp học.'] },
  { lang: 'vi', ask: 'Ai phụ trách dự án Hội chợ xuân của từng tổ chức trong năm nay vậy bạn?', short: 'Ai phụ trách dự án Hội chợ xuân?', title: 'Hội chợ xuân', goals: ['Bán đèn.', 'Mời phụ huynh, tổ trưởng và bạn bè.'] },
  { lang: 'en', ask: 'Who looks after the New website project for each of my two groups this year?', short: 'Who looks after the New website project for each group?', title: 'New website', goals: ['Sell lamps online.', 'Let parents sign up for each class.'] },
] as const;

for (const method of ['classic', 'hybrid']) for (const { lang, ask, short, title, goals } of worlds) {
  test(`${method}: both records called "${title}" reach the model, ${lang}`, async () => {
    const fake = fakeStudio({ loaded: 8_192 });
    const app = openWith(fake.fetcher, cleanup);
    app.store.setSetting('retrieval.method', method);
    const fields = ['name', 'of', 'person', 'goal'].map((key) => ({ key, label: key === 'of' ? 'Belongs to' : key[0]!.toUpperCase() + key.slice(1), type: 'text' }));
    const projects = app.store.createCollection({ name: 'Projects', fields });
    app.store.createRecords(projects.id, [
      { name: title, of: 'Fernlight Studio', person: 'Isolde Brandvik', goal: goals[0] }, { name: title, of: 'Quỹ Cánh Diều', person: 'Lộ Gia Khiêm', goal: goals[1] },
      ...Array.from({ length: 30 }, (_, n) => ({ name: `Balcony ${n}`, of: 'Home', person: 'Marlo Quist', goal: `Grow herb ${n}.` })),
    ], 'import');
    for (const question of [ask, short]) {
      await app.generation.ask({ provider: 'lmstudio', model: MODEL, question, locale: lang });
      const sent = JSON.stringify(fake.state.chats.at(-1)!.messages);
      expect(['Isolde Brandvik', 'Lộ Gia Khiêm'].filter((name) => !sent.includes(name))).toEqual([]);
    }
  });
}
