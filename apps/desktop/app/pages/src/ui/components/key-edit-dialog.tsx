import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { type FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { type KeySlotStatus, refreshAfterKeyChange, slotPath } from '../keys-api';

/** Renames a saved key, or replaces its value while keeping its name and whether it is in use. `again` asks for one of the project's own that cannot be read. */
export function KeyEditDialog({
  mode,
  provider,
  slot,
  label,
  onClose,
}: {
  mode: 'rename' | 'replace' | 'again' | null;
  provider: string;
  slot: Pick<KeySlotStatus, 'id' | 'label'>;
  label: string;
  onClose: () => void;
}) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // A typed key is cleared whenever the dialog opens or closes.
  useEffect(() => {
    setText(mode === 'rename' ? slot.label : '');
    setError('');
  }, [mode, slot.label]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const body = mode === 'rename' ? { label: text } : mode === 'again' ? { value: text, again: true } : { value: text };
      await api(mode === 'again' ? `/api/keys/${encodeURIComponent(provider)}` : slotPath(provider, slot.id), { method: 'PUT', body });
      await refreshAfterKeyChange(client);
      toast.success(t(mode === 'rename' ? 'keys.renamed' : 'keys.savedToast'));
      setText('');
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const id = `key-edit-${provider}-${slot.id}`;
  return (
    <Dialog open={mode !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="keys-dialog">
        <DialogHeader>
          <DialogTitle>{t(mode === 'rename' ? 'keys.renameTitle' : mode === 'again' ? 'keys.againTitle' : 'keys.replaceTitle', { label })}</DialogTitle>
          {mode === 'again' && <DialogDescription>{t('keys.againHint')}</DialogDescription>}
        </DialogHeader>
        <form id={id} className="grid gap-2" noValidate onSubmit={(event) => void submit(event)}>
          <Label htmlFor={`${id}-input`}>{t(mode === 'rename' ? 'keys.label' : 'keys.value')}</Label>
          <Input
            id={`${id}-input`}
            type={mode === 'rename' ? 'text' : 'password'}
            maxLength={mode === 'rename' ? 40 : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder={t(mode === 'rename' ? 'keys.labelPlaceholder' : mode === 'again' ? 'keys.placeholder' : 'keys.replacePlaceholder')}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button type="submit" form={id} disabled={busy || !text.trim()}>
            {t('app.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
