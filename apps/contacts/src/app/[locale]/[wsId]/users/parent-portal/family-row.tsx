'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import {
  isFamilyUnavailableError,
  isOwnFamilyError,
  isPortalDisabledError,
  type ParentPortalFamily,
  verifyParentPortalFamily,
} from './api';

export function FamilyRow({
  disabled = false,
  family,
  onOpen,
  selected,
  wsId,
}: {
  disabled?: boolean;
  family: ParentPortalFamily;
  onOpen: (id: string) => void;
  selected: boolean;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const queryClient = useQueryClient();
  const active = family.verification_id && !family.revoked_at;
  const eligible = family.eligible !== false;
  const hidden = family.hidden_releases ?? 0;
  const verify = useMutation({
    mutationFn: () => verifyParentPortalFamily(wsId, family.link_id),
    onSuccess: async (verificationId) => {
      toast.success(t('verified'));
      queryClient.removeQueries({
        queryKey: ['parent-portal', wsId, 'preview'],
        type: 'inactive',
      });
      onOpen(verificationId);
      queryClient.removeQueries({
        queryKey: ['parent-portal', wsId, 'families'],
        type: 'inactive',
      });
      await queryClient.invalidateQueries({
        queryKey: ['parent-portal', wsId, 'families'],
      });
    },
    onError: (error) =>
      toast.error(
        isPortalDisabledError(error)
          ? t('portal_disabled')
          : isFamilyUnavailableError(error)
            ? t('family_unavailable')
            : isOwnFamilyError(error)
              ? t('own_family')
              : t('action_failed')
      ),
  });

  return (
    <li className={`rounded-lg border p-3 ${selected ? 'border-primary' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">
            {family.child_name ?? t('unnamed_child')}
          </p>
          <p className="truncate text-muted-foreground text-xs">
            {t('guardian', {
              name: family.parent_name ?? t('unnamed_guardian'),
            })}
          </p>
        </div>
        {active ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              {t('shared_count', { count: family.active_releases })}
            </Badge>
            {hidden > 0 && (
              <Badge variant="destructive">
                {t('hidden_count', { count: hidden })}
              </Badge>
            )}
            {!eligible && <Badge variant="outline">{t('ineligible')}</Badge>}
            <Button
              disabled={disabled}
              onClick={() => {
                if (!disabled) onOpen(family.verification_id as string);
              }}
              size="sm"
              variant="outline"
            >
              {t('open')}
            </Button>
          </div>
        ) : (
          <Button
            disabled={disabled || verify.isPending || !eligible}
            onClick={() => {
              if (!disabled) verify.mutate();
            }}
            size="sm"
          >
            {family.revoked_at ? t('reverify') : t('verify')}
          </Button>
        )}
      </div>
      {!eligible && (
        <p className="mt-2 text-muted-foreground text-xs">
          {t('ineligible_hint')}
        </p>
      )}
    </li>
  );
}
