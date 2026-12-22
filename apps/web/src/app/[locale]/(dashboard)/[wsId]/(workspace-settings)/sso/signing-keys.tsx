'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  changeSsoSigningKey,
  registerSsoSigningKey,
  type SsoPublicKey,
} from '@tuturuuu/internal-api/sso';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { SsoMutationError } from './mutation-error';
import { CopyValue } from './public-setup';
import { ssoKey } from './query-key';

const DATE_FIELDS = [
  'notBefore',
  'notAfter',
  'createdAt',
  'activatedAt',
  'retiredAt',
  'revokedAt',
] as const;
type Change = { key: SsoPublicKey; action: 'promote' | 'revoke' };

export function SigningKeys({
  wsId,
  clientId,
  keys,
  refreshing,
}: {
  wsId: string;
  clientId: string;
  keys: SsoPublicKey[];
  refreshing: boolean;
}) {
  const t = useTranslations('workspace-sso');
  const cache = useQueryClient();
  const [confirm, setConfirm] = useState<Change | null>(null);
  const onSuccess = () => cache.invalidateQueries({ queryKey: ssoKey(wsId) });
  const register = useMutation({
    mutationFn: (input: { kid: string; certificate: string }) =>
      registerSsoSigningKey(wsId, clientId, input),
    onSuccess,
  });
  const change = useMutation({
    mutationFn: ({ key, action }: Change) =>
      changeSsoSigningKey(wsId, clientId, {
        kid: key.kid,
        expectedRevision: key.revision,
        action,
      }),
    onSuccess,
  });
  const busy = register.isPending || change.isPending || refreshing;
  return (
    <section className="space-y-3" aria-labelledby="sso-keys">
      <h2 id="sso-keys" className="font-semibold">
        {t('keys')}
      </h2>
      <p className="text-muted-foreground text-sm">{t('keysHelp')}</p>
      <SsoMutationError error={register.error ?? change.error} />
      {keys.length === 0 && <p>{t('noKeys')}</p>}
      {keys.map((key) => (
        <article key={key.kid} className="space-y-2 rounded-lg border p-4">
          <h3 className="font-medium">
            {key.kid} · {t(`keyStatus.${key.status}`)}
          </h3>
          <dl className="text-sm">
            {DATE_FIELDS.map((field) => (
              <div key={field} className="flex flex-wrap gap-2">
                <dt>{t(`keyDates.${field}`)}</dt>
                <dd>{key[field] ?? t('notSet')}</dd>
              </div>
            ))}
          </dl>
          <CopyValue
            label={t('publicCertificate')}
            value={key.publicCertificate}
          />
          <div className="flex flex-wrap gap-2">
            {key.status === 'pending' && (
              <Button
                disabled={busy}
                aria-label={t('promoteKeyNamed', { kid: key.kid })}
                onClick={() => setConfirm({ key, action: 'promote' })}
              >
                {t('promoteKey')}
              </Button>
            )}
            {key.status !== 'revoked' && (
              <Button
                variant="outline"
                disabled={busy}
                aria-label={t('revokeKeyNamed', { kid: key.kid })}
                onClick={() => setConfirm({ key, action: 'revoke' })}
              >
                {t('revokeKey')}
              </Button>
            )}
          </div>
        </article>
      ))}
      <form
        className="space-y-3 rounded-lg border p-4"
        onSubmit={(event) => {
          event.preventDefault();
          const element = event.currentTarget;
          const form = new FormData(element);
          register.mutate(
            {
              kid: String(form.get('kid') ?? '').trim(),
              certificate: String(form.get('certificate') ?? ''),
            },
            { onSuccess: () => element.reset() }
          );
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="sso-key-kid">{t('keyId')}</Label>
          <Input
            id="sso-key-kid"
            name="kid"
            required
            maxLength={63}
            pattern="[a-z0-9][a-z0-9\-]*"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="sso-key-certificate">{t('publicCertificate')}</Label>
          <Textarea
            id="sso-key-certificate"
            name="certificate"
            required
            maxLength={16384}
            rows={6}
            variant="code"
          />
          <p className="text-muted-foreground text-sm">
            {t('registerKeyHelp')}
          </p>
        </div>
        <Button type="submit" variant="outline" disabled={busy}>
          {t('registerKey')}
        </Button>
      </form>
      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t(
                confirm?.action === 'promote'
                  ? 'promoteKeyNamed'
                  : 'revokeKeyNamed',
                { kid: confirm?.key.kid ?? '' }
              )}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                confirm?.action === 'promote'
                  ? 'promoteKeyWarning'
                  : 'revokeKeyWarning'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm) change.mutate(confirm);
              }}
            >
              {t(confirm?.action === 'promote' ? 'promoteKey' : 'revokeKey')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
