import { paragraph } from './filler';
import type { DataSet } from './generate';
import { type Lang, random } from './world';

/** What went wrong in one invented project: the cause as each language may say it, and the days it cost. */
const DELAYS: { cause: string; vi: string; words: RegExp; days: number }[] = [
  { cause: 'the crane broke down', vi: 'cần cẩu bị hỏng', words: /crane|cẩu/i, days: 9 },
  { cause: 'the roof tiles arrived cracked', vi: 'ngói lợp mái giao đến bị nứt', words: /tile|ngói|gạch/i, days: 14 },
  { cause: 'the fire permit was refused', vi: 'giấy phép phòng cháy bị từ chối', words: /permit|giấy phép/i, days: 21 },
  { cause: 'the cellar was flooded', vi: 'tầng hầm bị ngập', words: /flood|ngập/i, days: 17 },
  { cause: 'the electrician fell ill', vi: 'thợ điện bị ốm', words: /electrician|thợ điện/i, days: 6 },
  { cause: 'the glass was cut to the wrong size', vi: 'kính bị cắt sai kích thước', words: /glass|kính/i, days: 12 },
  { cause: 'the quay wall had to be strengthened', vi: 'tường kè phải được gia cố', words: /quay wall|tường (?:bến|kè|cầu)/i, days: 33 },
  { cause: 'the paint would not dry in the frost', vi: 'sơn không khô vì trời lạnh giá', words: /paint|sơn/i, days: 8 },
];
export const LARGE = { records: 400, name: 'Lantern Quay' } as const;
export const LARGE_ASKS: Record<Lang, string> = {
  en: `What delayed the ${LARGE.name} project, what caused each delay, and how many days did each one cost?`,
  vi: `Dự án ${LARGE.name} đã bị chậm trễ những lần nào, nguyên nhân của từng lần là gì và mỗi lần mất bao nhiêu ngày?`,
};

/** Every so many reports one tells of a delay, and the reports named by AGAIN after it come back to it. */
const EVERY = Math.floor(LARGE.records / DELAYS.length);
const AGAIN = [7, 14, 21, 28];

/**
 * One project with 400 site reports, in English with a line in Vietnamese where a delay is told. Eight tell of one,
 * and four after each repeat it with the day it was told first, so a question about them
 * reads about 30 records, which is about all the text that goes with one question.
 */
export function largeProject(): Pick<DataSet, 'docs'> {
  const rng = random(20270103);
  const dayOf = (at: number) => new Date(Date.UTC(2025, 8, 1 + at)).toISOString().slice(0, 10);
  return { docs: Array.from({ length: LARGE.records }, (_, at) => {
    const delay = DELAYS[Math.floor(at / EVERY)]!;
    const after = at % EVERY - 5;
    const told = dayOf(at - after);
    const delayed = `Delay: ${delay.cause}, which cost the ${LARGE.name} project ${delay.days} days.\nChậm trễ: ${delay.vi}, dự án ${LARGE.name} mất ${delay.days} ngày.`;
    const news = after === 0 ? delayed : AGAIN.includes(after) ? `${delayed}\nReported on ${told}. Đã báo cáo ngày ${told}.` : `Work on ${LARGE.name} went on as planned.`;
    const parts = [`# ${LARGE.name} site report ${dayOf(at)}`, paragraph(rng, 'en', 5), news, paragraph(rng, 'en', 5)];
    return { path: `reports/${LARGE.name} ${dayOf(at)}.md`, text: `${parts.join('\n\n')}\n`, about: [] };
  }) };
}

/** How many of the delays the answer gives with their cause and their days. */
export const scoreLarge = (answer: string): [number, number] =>
  [DELAYS.filter(({ words, days }) => words.test(answer) && new RegExp(`(?<!\\d)${days}(?!\\d)`).test(answer)).length, DELAYS.length];
