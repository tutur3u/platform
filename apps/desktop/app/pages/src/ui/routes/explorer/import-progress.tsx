import type { ImportReport } from '../../../mind/import-report';
import type { ImportState } from '../../../mind/import-states';
import { TONES, useImportWords } from './import-parts';
import { Dot } from './status';

/** What each colour means, with its number. Each opens the files it counts. While files wait, those left out have their place from the start, so no line is added on the way. */
export function ReadLegend({ report, onShow }: { report: ImportReport; onShow: (state: ImportState) => void }) {
  const { number, state } = useImportWords();
  const { files } = report;
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1">
      {(['done', 'skipped', 'failed', 'waiting'] as const).filter((item) => files[item] || item === 'done' || (item === 'skipped' && files.waiting)).map((item) => <li key={item}>
        <button type="button" className="flex min-h-6 items-center gap-1.5 rounded-sm text-sm underline-offset-2 hover:underline" onClick={() => onShow(item)}>
          <Dot color={TONES[item]} />{state(item)} <span className="font-medium tabular-nums">{number(files[item] ?? 0)}</span>
        </button>
      </li>)}
    </ul>
  );
}
