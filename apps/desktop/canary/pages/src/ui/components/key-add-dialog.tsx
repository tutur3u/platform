import { ProviderMark } from './provider-mark';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { keysQuery, type ProviderKeys, refreshAfterKeyChange } from '../keys-api';
import { KeychainTrouble, keepKeysIn, keychainRefused } from './keychain-trouble';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** Adds a labeled key: the provider is picked first, so a key is only ever saved under one provider. */
export function KeyAddDialog({
  open,
  onOpenChange,
  providers,
  initialProvider,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: ProviderKeys[];
  initialProvider?: string;
}) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const [provider, setProvider] = useState(initialProvider ?? '');
  const [label, setLabel] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);

  const close = (next: boolean) => {
    if (!next) {
      // The typed key never outlives the dialog.
      setValue('');
      setLabel('');
      setError('');
      setRefused(false);
    } else setProvider(initialProvider ?? '');
    onOpenChange(next);
  };

  /** `inFile`: the reader chose the key file after the keychain refused this key. */
  const save = async (inFile = false) => {
    setBusy(true);
    setError('');
    setRefused(false);
    try {
      if (inFile) await keepKeysIn('file');
      await api(`/api/keys/${encodeURIComponent(provider)}/slots`, { method: 'POST', body: { label, value } });
      await refreshAfterKeyChange(client);
      toast.success(t('keys.added'));
      close(false);
    } catch (failure) {
      if (keychainRefused(failure)) setRefused(true);
      else setError(errorMessage(failure));
      // The key can be saved even if marking it as active fails.
      await client.invalidateQueries({ queryKey: keysQuery.queryKey });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="keys-dialog">
        <DialogHeader>
          <DialogTitle>{t('keys.addTitle')}</DialogTitle>
          <DialogDescription>{t('keys.help')}</DialogDescription>
        </DialogHeader>
        <form id="key-add-form" className="grid gap-4" noValidate onSubmit={(event: FormEvent) => { event.preventDefault(); void save(); }}>
          <div className="grid gap-2">
            <Label htmlFor="key-add-provider">{t('keys.provider')}</Label>
            <Select value={provider} onValueChange={setProvider}>
              <SelectTrigger id="key-add-provider" className="w-full">
                <SelectValue placeholder={t('keys.choiceProvider')} />
              </SelectTrigger>
              <SelectContent>
                {providers.map((item) => (
                  <SelectItem key={item.name} value={item.name}>
                    <span className="inline-flex min-w-0 items-center gap-2"><ProviderMark provider={item.name} /><span className="truncate">{item.label}</span></span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="key-add-label">{t('keys.label')}</Label>
            <Input
              id="key-add-label"
              maxLength={40}
              autoComplete="off"
              placeholder={t('keys.labelPlaceholder')}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="key-add-value">{t('keys.value')}</Label>
            <Input
              id="key-add-value"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={t('keys.placeholder')}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </div>
          {refused && <KeychainTrouble busy={busy} onFile={() => void save(true)} />}
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            {t('app.cancel')}
          </Button>
          <Button type="submit" form="key-add-form" disabled={busy || !provider || !label.trim() || !value}>
            {t('keys.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
