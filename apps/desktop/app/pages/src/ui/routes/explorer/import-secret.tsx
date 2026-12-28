import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import type { ImportFile } from '../../../mind/import-report';
import { useDeleteOne } from '../../lib/use-delete-one';
import { useMindChanged } from '../../mind-api';
import { useImportWords } from './import-parts';

/** What the person can do about a file whose name says it may hold passwords or keys, one file at a time. */
export function SecretFile({ file, name, busy, onAllow }: { file: ImportFile; name: string; busy: boolean; onAllow: (path: string, allowed: boolean) => void }) {
  const { t } = useImportWords();
  const { deleteOne, deleting } = useDeleteOne();
  const changed = useMindChanged();
  const { record, secret, left, reading, renamed } = file;
  if (!secret) return null;
  // A deleted record stays deleted, so there is nothing to read the file for.
  const over = left === 'history' || left === 'erased';
  return (
    <div className="space-y-1">
      <p className="text-muted-foreground text-xs">{t(reading ? 'read.secret.now' : over ? `read.secret.${left}` : secret === 'allowed' ? renamed ? 'read.secret.allowedThen' : 'read.secret.allowed' : record ? renamed ? 'read.secret.stopped' : 'read.secret.before' : left ? 'read.secret.taken' : 'read.secret.closed')}</p>
      <div className="-ml-2 flex flex-wrap">
        {over ? null : secret === 'allowed'
          ? <Button size="sm" variant="ghost" className="h-8 px-2" disabled={busy} aria-label={`${t('read.secret.stop')}: ${name}`} onClick={() => onAllow(file.path, false)}>{t('read.secret.stop')}</Button>
          : <AlertDialog>
            <AlertDialogTrigger asChild><Button size="sm" variant="ghost" className="h-8 px-2" disabled={busy} aria-label={`${t('read.secret.allow')}: ${name}`}>{t('read.secret.allow')}</Button></AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle className="[overflow-wrap:anywhere]">{t('read.secret.title', { name })}</AlertDialogTitle>
                <AlertDialogDescription>{t('read.secret.body')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
                <AlertDialogAction onClick={() => onAllow(file.path, true)}>{t('read.secret.allow')}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>}
        {record && secret === 'closed' && <Button size="sm" variant="ghost" className="h-8 px-2" disabled={deleting} aria-label={`${t('read.secret.delete')}: ${name}`}
          onClick={() => void deleteOne(record.id, t('read.secret.deleted')).then(() => changed())}>{t('read.secret.delete')}</Button>}
      </div>
    </div>
  );
}
