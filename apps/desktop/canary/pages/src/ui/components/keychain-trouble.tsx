import { TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { ApiError, api } from '../api';
import { useI18n } from '../i18n';

/** What a save answers when the keychain did not take the key. Nothing was saved then. */
const REFUSED = ['key_not_saved', 'keychain_unavailable', 'keychain_off'];
export const keychainRefused = (error: unknown) => error instanceof ApiError && REFUSED.includes(error.code);

export const keepKeysIn = (store: 'file' | 'keychain') => api('/api/key-store', { method: 'PUT', body: { store } });

/** Shown only while the keychain does not work: what is wrong, and the file as the other choice. */
export function KeychainTrouble({ busy, onFile }: { busy: boolean; onFile: () => void }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="space-y-3 rounded-lg border p-4 text-sm">
      <p className="flex items-start gap-2 font-medium"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />{t('keys.unavailable')}</p>
      <p className="text-muted-foreground">{t('keys.fileHint')}</p>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onFile}>{t('keys.useFile')}</Button>
    </div>
  );
}
