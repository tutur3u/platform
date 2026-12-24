import { createHash } from 'node:crypto';
import { SAMPLE_ASSETS, type SamplePack, sampleType } from '../src/samples/types';
import { zip } from './office-files';

export const GARDEN = {
  'README.txt': 'Everything here is made up. Mọi thứ ở đây đều là hư cấu.',
  'notes/monday.md': '# Monday\n\nLan Example watered bed 4 at 07:10. The gate was already open.',
  'tables/beds.csv': 'Bed,Plant,Watered\n1,"Beans, climbing",yes\n4,Tomatoes,no\n',
  'letters/board.html': '<h1>To the garden board</h1><p>Write to board@garden.example about bed 4.</p>',
};

/** One pixel, and the first bytes of a video. */
export const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export const CLIP = Buffer.from('\0\0\0\x18ftypisom\0\0\0\0isommp42', 'latin1');

/** A small pack, as it is described in the manifest. */
export function samplePackOf(files: Record<string, string | Uint8Array> = GARDEN, change: Partial<SamplePack> = {}) {
  const data = zip(files);
  const counts: Record<string, number> = {};
  for (const path of Object.keys(files)) counts[sampleType(path) ?? 'other'] = (counts[sampleType(path) ?? 'other'] ?? 0) + 1;
  const pack: SamplePack = {
    format: 1, id: 'garden', name: { en: 'Community garden', vi: 'Vườn cộng đồng' },
    story: { en: 'Someone waters the wrong beds. The notes tell who was there.', vi: 'Có người tưới nhầm luống. Ghi chép cho biết ai đã ở đó.' },
    inside: { en: ['Notes of the week', 'List of beds'], vi: ['Ghi chép trong tuần', 'Danh sách luống'] },
    questions: [{ language: 'en', text: 'Who watered bed 4 on Monday?' }, { language: 'vi', text: 'Luống nào chưa được tưới?' }],
    preview: ['notes/monday.md', 'tables/beds.csv'], files: counts as SamplePack['files'],
    bytes: data.length, unpacked: Object.values(files).reduce((sum, text) => sum + Buffer.byteLength(text), 0),
    sha256: createHash('sha256').update(data).digest('hex'), ...change,
  };
  return { pack, data };
}

/** What a Lumen with these packs carries. */
export const carries = (packs: { pack: unknown; data?: Buffer }[], format: unknown = 1) => async () => Object.fromEntries([
  [`${SAMPLE_ASSETS}manifest.json`, { body: JSON.stringify({ format, packs: packs.map(({ pack }) => pack) }) }],
  ...packs.flatMap(({ pack, data }) => data ? [[`${SAMPLE_ASSETS}${(pack as SamplePack).id}.zip`, { body: new Blob([new Uint8Array(data)]) }]] : []),
]) as Record<string, { body: string | Blob }>;
