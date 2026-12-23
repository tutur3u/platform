import type { Field, RecordData } from '../../src/domain/fields';
import type { openApp } from '../../src/app';

const FIELDS: Field[] = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'summary', label: 'Summary', type: 'longtext' },
  { key: 'stage', label: 'Stage', type: 'choice', options: ['idea', 'active', 'done'] },
  { key: 'cost', label: 'Cost', type: 'number' },
  { key: 'due', label: 'Due', type: 'date' },
];
const ASKS = [
  { lang: 'en', ask: 'Small repair jobs in a community workshop, one sentence of summary each.' },
  { lang: 'vi', ask: 'Các việc sửa chữa nhỏ trong một xưởng cộng đồng, mỗi việc tóm tắt một câu.' },
  { lang: 'en', ask: 'Events a neighbourhood library could hold next spring.' },
  { lang: 'vi', ask: 'Những sự kiện thư viện phường có thể tổ chức vào mùa xuân tới.' },
  { lang: 'en', ask: 'Steps to open a small ceramics studio, in the order they happen.' },
  { lang: 'vi', ask: 'Các bước mở một xưởng gốm nhỏ, theo đúng thứ tự.' },
] as const;
const COUNT = 5;
const VIETNAMESE = /[ăâđêôơưàảãạáằẳẵặắầẩẫậấèẻẽẹéềểễệếìỉĩịíòỏõọóồổỗộốờởỡợớùủũụúừửữựứỳỷỹỵý]/i;

export interface Drafted { lang: string; made: number; full: number; rightLanguage: number; skipped: number; asksAgain: number; error?: string; ms: number }

/** Generate, as the app does it: does the model return records that fit the fields, in the language asked for? */
export async function draftRecords(app: ReturnType<typeof openApp>, provider: string, model: string, stream: (path: string, body: object) => Promise<Response>, limit: number = ASKS.length) {
  const collection = app.store.createCollection({ name: 'Workshop', fields: FIELDS });
  const results: Drafted[] = [];
  const asksAgain = () => app.logger.list({ limit: 500 }).entries.filter((entry) => entry.event === 'retry').length;
  for (const { lang, ask } of ASKS.slice(0, limit)) {
    const before = asksAgain();
    const started = performance.now();
    const result: Drafted = { lang, made: 0, full: 0, rightLanguage: 0, skipped: 0, asksAgain: 0, ms: 0 };
    try {
      const response = await stream(`/api/collections/${collection.id}/generate/stream`, { provider, model, instruction: ask, count: COUNT, locale: lang });
      for (const line of (await response.text()).split('\n').filter(Boolean).map((text) => JSON.parse(text))) {
        if (line.type === 'skipped') result.skipped += 1;
        if (line.type === 'error') result.error = line.code;
        if (line.type !== 'record') continue;
        const data = line.data as RecordData;
        result.made += 1;
        if (FIELDS.every(({ key }) => data[key] !== null && data[key] !== undefined && data[key] !== '')) result.full += 1;
        if (VIETNAMESE.test(`${data.name} ${data.summary}`) === (lang === 'vi')) result.rightLanguage += 1;
      }
    } catch (error) {
      result.error = (error as { code?: string }).code ?? String(error);
    }
    results.push({ ...result, asksAgain: asksAgain() - before, ms: Math.round(performance.now() - started) });
  }
  const sum = (key: 'made' | 'full' | 'rightLanguage' | 'skipped' | 'asksAgain') => results.reduce((total, item) => total + item[key], 0);
  const asked = results.length * COUNT;
  return { asked, fitTheFields: sum('made'), everyFieldFilled: sum('full'), rightLanguage: sum('rightLanguage'), refusedByLumen: sum('skipped'),
    asksAgain: sum('asksAgain'), failed: results.filter((item) => item.error).length, msMedian: results.map((item) => item.ms).sort((a, b) => a - b)[results.length >> 1] ?? null, runs: results };
}
