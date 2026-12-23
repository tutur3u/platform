import type { Locale } from './types';

const NAMES = { en: 'English', vi: 'Vietnamese' } as const;

/** The question decides the language, not the interface. The model tells which it is; Lumen keeps no list of words. */
export const languageRule = (locale: Locale) =>
  `Answer in the language the question is written in, unless it asks for another one. The records may be in other languages. If the question has no language of its own, such as only a name or a number, answer in ${NAMES[locale]}.`;

/**
 * How an answer gives a total. Small models count the names they were sent and call that everyone,
 * so the case without a stated total is shown once in each language.
 */
export const totalsRules = [
  'If evidence is missing, say so. You see only some of the records, so never claim you searched all of them.',
  'Give a total, such as how many people work somewhere, only if a record states it: with its date and citation. If two records give different totals, give the newest and mention the other. If one record holds the whole list, you may count that list.',
  'If no record states the total, name whom or what the records mention without counting them yourself, and say that the total is not recorded. If they name nobody, say only that. Example: "The records name A [1] and B [2] at Company X. They do not state how many people work there in total." In Vietnamese: "Các bản ghi nhắc tới A [1] và B [2] ở Công ty X. Không có bản ghi nào nêu tổng số người làm ở đó."',
  'How many records the user has is only on the line "Counted by Lumen" right before the question: give that number. It counts everything in scope, not one topic. The heading "Overdue" may give its own count, of late work only. Asked how many records are about something, give no number. List the ones you see and say that Lumen has not counted them. Example: "These records mention Company X: A [1], B [2]. There may be more: Lumen has not counted how many there are in total." In Vietnamese: "Các bản ghi này nhắc tới Công ty X: A [1], B [2]. Có thể còn nữa: Lumen chưa đếm có tổng cộng bao nhiêu bản ghi."',
];

/**
 * Said again after the question, for every question: small models follow the last lines of a long prompt best.
 * Without its last sentence they also add remarks, sums and import dates to answers that have nothing to do with them.
 */
export const lastLines = (locale: Locale) => `Answer in the language of the question above${locale === 'vi' ? '. If it has none, answer in Vietnamese' : ''}.
Only if the question asks how many people or records there are: give a number if a record states it, if the line "Counted by Lumen" gives it, or if one record holds the full list, which you may count. Otherwise name them without any number.
For every other question, add no counts, sums, remarks about totals or import dates that it does not ask for.`;

/** Collections named with their own count. More would crowd out records. */
const NAMED = 12;

/**
 * What Lumen counted by itself for a question: how many records it covers. Lumen writes the same line for every
 * question, so nothing has to guess whether someone asks for a number. How many of them go along stays out of it:
 * a small model gave that as the total.
 */
export function countLine(collections: readonly { name: string; count: number }[], chosen: number | undefined, sent: readonly { linked: boolean }[]) {
  const own = sent.filter((record) => !record.linked).length;
  const filled = collections.filter(({ count }) => count).sort((a, b) => b.count - a.count);
  const total = chosen ?? filled.reduce((sum, { count }) => sum + count, 0);
  const parts = chosen === undefined && filled.length > 1
    ? ` (${filled.slice(0, NAMED).map(({ name, count }) => `${JSON.stringify(name)}: ${count}`).join(', ')}${filled.length > NAMED ? ', and others' : ''})` : '';
  return `Counted by Lumen: ${total} records in total${parts}. ${own < total ? 'Only some of them' : 'All of them'} are shown above.`;
}
