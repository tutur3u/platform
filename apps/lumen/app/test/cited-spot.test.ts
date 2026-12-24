import { describe, expect, test } from 'bun:test';
import { saidWith, spotIn } from '../src/ui/lib/cited-spot';
import { fileMark } from '../src/ui/lib/file-mark';

describe('what an answer says with a source', () => {
  const answer = 'Two openings moved.\n\n- **Quiet Harbour:** now 24 April, as customs was late. [1][2]\n- **Winter Compass** opens on 23 July [2]. Nobody objected.\n\n| Lantern | 15 May [3] |';
  test('is each sentence, list item or table row with its number', () => {
    expect(saidWith(answer, 1)).toBe('- **Quiet Harbour:** now 24 April, as customs was late .');
    expect(saidWith(answer, 2)).toBe('- **Quiet Harbour:** now 24 April, as customs was late .\n- **Winter Compass** opens on 23 July .');
    expect(saidWith(answer, 3)).toBe('| Lantern | 15 May |');
    expect(saidWith(answer, 4)).toBe('');
  });
});

describe('where that stands in the source', () => {
  const minutes = '## Text\n# Minutes of 7 December\n\nEverybody was there. The coffee machine is broken again.\n\nThe opening of Quiet Harbour moves to 24 April 2027, because the customs inspection is late.\n\nThe opening of the canteen moves to another day.';
  test('is the line with the most in common, and numbers count more than words', () => {
    expect(spotIn(minutes, 'Quiet Harbour: now 24 April, as customs was late.')).toBe('The opening of Quiet Harbour moves to 24 April 2027, because the customs inspection is late.');
    // In another language names and numbers are still the same.
    expect(spotIn(minutes, 'Quiet Harbour dời sang ngày 24 tháng 4.')).toBe('The opening of Quiet Harbour moves to 24 April 2027, because the customs inspection is late.');
  });

  test('is not guessed when nothing stands out', () => {
    expect(spotIn(minutes, 'Somebody planted a willow.')).toBeUndefined();
    expect(spotIn(minutes, '')).toBeUndefined();
    expect(spotIn('', 'Quiet Harbour opens on 24 April.')).toBeUndefined();
  });

  test('in a long line is one sentence, and never more than a few lines', () => {
    const long = `${'Nothing happened on that day at all. '.repeat(12)}The crane came back on 9 March. ${'Nothing happened on that day at all. '.repeat(12)}`;
    expect(spotIn(long, 'The crane is back since 9 March.')).toBe('The crane came back on 9 March.');
    expect(spotIn(`The crane ${'and the crane '.repeat(60)}came on 9 March`, 'The crane came on 9 March.')!.length).toBeLessThan(290);
  });
});

test('a file is known by its name', () => {
  expect(['a.pdf', 'Budget.XLSX', 'crane.jpeg', 'noise', 'x.verylongending'].map((name) => fileMark(name).kind)).toEqual(['PDF', 'XLSX', 'JPEG', undefined, undefined]);
  expect(fileMark('a.csv').Icon).toBe(fileMark('b.xlsx').Icon);
  expect(fileMark('a.pdf').Icon).not.toBe(fileMark('a.csv').Icon);
});
