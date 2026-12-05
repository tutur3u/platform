import { expect, test } from 'vitest';
import {
  focusFlag,
  generateDataset,
  parseFocusFlag,
  selectSplits,
} from '../src';

test('a focused run keeps only files that match every facet', async () => {
  const focus = parseFocusFlag('format=png-scan,format=pdf-scan,noise=rotated');
  const { files, truth, manifest } = await generateDataset({
    size: 6,
    seed: 'focus',
    focus,
  });
  expect(files).toHaveLength(6);
  expect(manifest.focus).toEqual({
    formats: ['pdf-scan', 'png-scan'],
    noise: ['rotated'],
  });
  const topLevel = truth.documents.filter((entry) => !entry.parentPath);
  expect(topLevel).toHaveLength(6);
  for (const document of topLevel) {
    expect(['png-scan', 'pdf-scan']).toContain(document.format);
    expect(document.noise.some((tag) => tag.startsWith('rotated-'))).toBe(true);
  }
  // Every case in the truth has at least one kept file, and splits still hold.
  const caseIds = new Set(topLevel.map((entry) => entry.caseId));
  expect(truth.cases.every((entry) => caseIds.has(entry.id))).toBe(true);
  expect(() => selectSplits(truth, ['held-out'], 'tuning')).toThrow();
});

test('language and fact-kind focus select mentions, and the flag round-trips', async () => {
  const focus = parseFocusFlag('language=vi,fact=transfer');
  expect(focusFlag(focus)).toBe('language=vi,fact=transfer');
  const { truth } = await generateDataset({ size: 4, seed: 'focus-vi', focus });
  const kinds = new Map(truth.facts.map((fact) => [fact.id, fact.kind]));
  const top = truth.documents.filter((entry) => !entry.parentPath);
  for (const document of top) {
    const mentions = truth.mentions.filter(
      (mention) =>
        mention.documentPath === document.path ||
        mention.documentPath.startsWith(`${document.path}!/`)
    );
    expect(mentions.some((mention) => mention.language === 'vi')).toBe(true);
    expect(
      mentions.some((mention) => kinds.get(mention.factId) === 'transfer')
    ).toBe(true);
  }
});

test('a focus is deterministic and leaves unfocused output untouched', async () => {
  const focus = parseFocusFlag('channel=table');
  const first = await generateDataset({ size: 3, seed: 's', focus });
  const second = await generateDataset({ size: 3, seed: 's', focus });
  expect(second.manifest).toEqual(first.manifest);
  const plain = await generateDataset({ size: 3, seed: 's' });
  expect(plain.manifest.focus).toBeUndefined();
});

test('invalid or unsatisfiable focus is refused', async () => {
  expect(() => parseFocusFlag('colour=red')).toThrow(/Invalid --focus/);
  expect(() => parseFocusFlag('language=fr')).toThrow(/languages/);
  expect(() => parseFocusFlag('format=../x')).toThrow(/formats/);
  await expect(
    generateDataset({ size: 1, seed: 'x', focus: { formats: ['no-such'] } })
  ).rejects.toThrow(/match the focus/);
});
