import type { Booth } from '../../../../../../src/shared/worlds/booths';
import { BOXES, type Box } from './hall';
import type { Say } from './visitor-words';

export type Booths = ReadonlyMap<string, Booth>;

/** Without accents and capitals, so "ha noi" finds "Hà Nội". */
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('đ', 'd')
    .trim();

const textOf = ({ exhibit, ...booth }: Booth) =>
  [
    ...[booth.title.vi, booth.title.en, booth.school, booth.presenter],
    ...[booth.level, booth.province, exhibit?.levelEn, exhibit?.provinceEn],
    ...[exhibit?.subject?.vi, exhibit?.subject?.en],
    ...[exhibit?.subtitle?.vi, exhibit?.subtitle?.en],
  ].join(' ');

/** As visitors find them: a number from its first digit, or words of the booth. Null when nothing is typed. */
export function findBoxes(
  typed: string,
  say: Say,
  booths: Booths
): Box[] | null {
  const wanted = plain(typed);
  if (!wanted) return null;
  const digits = /^(?:b|booth|gian)?\s*0*(\d+)$/.exec(wanted)?.[1];
  return BOXES.filter(({ id, number }) => {
    if (digits) return String(number).startsWith(digits);
    const booth = booths.get(id);
    return (
      plain(say('booth', { number })).includes(wanted) ||
      (booth !== undefined && plain(textOf(booth)).includes(wanted))
    );
  });
}
