import { Button } from '@tuturuuu/ui/button';
import { useI18n } from '../i18n';
import type { Dropped } from '../lib/dropped-items';

const zip = (name: string) => /\.zip$/i.test(name);

/** So many are named. Of more it says how many. */
const NAMED = 3;

/** Folders and zips that were dropped or chosen beside a question. They would become part of the data, so this says so and asks first. */
export function FolderQuestion({ sources: { paths, groups }, onYes, onNo }: { sources: Dropped; onYes: () => void; onNo: () => void }) {
  const { t, language } = useI18n();
  const known = paths.map((path) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path);
  const folders = groups.filter(({ name }) => name);
  const names = [...known, ...folders.map(({ name }) => name!), ...groups.flatMap(({ name, files }) => name ? [] : files.map(({ file }) => file!.name))];
  const count = folders.reduce((sum, { files }) => sum + files.length, 0);
  return (
    <div role="alert" className="chat-limits" data-folder-question="">
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-medium text-foreground wrap-anywhere">{names.length === 1 ? t('many.ask', { name: names[0]! }) : t('many.askAll', { n: names.length })}</p>
        {names.length > 1 && <p className="wrap-anywhere">{names.slice(0, NAMED).map((name) => `“${name}”`).join(', ')}{names.length > NAMED && ` ${t('many.askMore', { n: names.length - NAMED })}`}</p>}
        <p>{t(known.some((name) => !zip(name)) ? 'many.askConnect' : 'many.askRead')}{count > 0 && ` ${t('many.askCount', { n: count.toLocaleString(language) })}`} {t('many.askCode')} {t('many.askInstead')}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onYes}>{t('many.askYes')}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onNo}>{t('app.cancel')}</Button>
      </div>
    </div>
  );
}
