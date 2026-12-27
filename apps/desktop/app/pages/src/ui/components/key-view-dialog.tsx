import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useI18n } from '../i18n';
import type { ViewResult } from '../keys-api';
import { copyText } from '../lib/clipboard';

type Guide = Extract<ViewResult, { result: 'keychain' | 'terminal' }>;

/** Where to view a key when no system window can show it. It names the entry; it never holds the key. */
export function KeyViewDialog({ guide, onClose }: { guide: Guide | null; onClose: () => void }) {
  const { t } = useI18n();
  // Only names are copied: the account of a keychain entry, or the command that asks before it prints.
  const copied = guide?.result === 'keychain' ? guide.account : guide?.command ?? '';
  const copy = async () => {
    if (await copyText(copied)) toast.success(t('keys.copied'));
    else toast.error(t('error.clipboard'));
  };
  return (
    <Dialog open={Boolean(guide)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="keys-dialog">
        <DialogHeader>
          <DialogTitle>{t(guide?.result === 'keychain' ? 'keys.viewKeychainTitle' : 'keys.viewTerminalTitle')}</DialogTitle>
          <DialogDescription>{t(guide?.result === 'keychain' ? 'keys.viewKeychainBody' : 'keys.viewTerminalBody')}</DialogDescription>
        </DialogHeader>
        {guide?.result === 'keychain' && (
          <dl className="keys-entry">
            <dt>{t('keys.service')}</dt>
            <dd>{guide.service}</dd>
            <dt>{t('keys.account')}</dt>
            <dd>{guide.account}</dd>
          </dl>
        )}
        {guide?.result === 'terminal' && <code className="keys-command">{guide.command}</code>}
        <DialogFooter>
          <Button variant="outline" onClick={() => void copy()}>
            {t(guide?.result === 'keychain' ? 'keys.copyAccount' : 'keys.copyCommand')}
          </Button>
          <Button onClick={onClose}>{t('app.close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
