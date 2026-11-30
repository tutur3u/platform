'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Combobox } from '@tuturuuu/ui/custom/combobox';
import { Label } from '@tuturuuu/ui/label';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { type GrantMember, memberLabel } from '@/lib/ai-credit-grants/target';

export type GrantFormTarget =
  | {
      kind: 'workspace';
      /** A member was requested, but this workspace's tier grants to itself. */
      memberConflict: boolean;
    }
  | {
      kind: 'member';
      members: GrantMember[];
      selectedId: string | null;
      /** The requested member is not a MEMBER: the operator must pick again. */
      missing: boolean;
      query: string;
    };

const SEARCH_DELAY_MS = 300;

/**
 * Names the tier and the balance that receives the grant. FREE-tier grants
 * go to a member's own balance; members are searched on the server, and
 * picking one reloads that member's balance.
 */
export function GrantRecipient({
  tier,
  recipient,
  target,
  disabled,
}: {
  tier: string | null;
  recipient: string | null;
  target: GrantFormTarget;
  disabled: boolean;
}) {
  const t = useTranslations('ai-credit-grants');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const navigate = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    router.replace(`${pathname}?${next}`, { scroll: false });
  };

  const selectMember = (value: string | string[]) => {
    const id = Array.isArray(value) ? value[0] : value;
    if (id) navigate({ member: id });
  };

  const searchMembers = (query: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(
      () => navigate({ mq: query.trim().slice(0, 100) || null }),
      SEARCH_DELAY_MS
    );
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{t('recipient_label')}</span>
        {tier && <Badge variant="secondary">{tier}</Badge>}
        <span className="font-medium">{recipient ?? t('recipient_none')}</span>
      </div>
      {target.kind === 'workspace' && target.memberConflict && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <p className="text-destructive text-xs">{t('member_conflict')}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => navigate({ member: null })}
          >
            {t('member_clear')}
          </Button>
        </div>
      )}
      {target.kind === 'member' && (
        <div className="space-y-2">
          <Label id="ai-credit-grant-member-label">{t('member_label')}</Label>
          <Combobox
            mode="single"
            options={target.members.map((member) => ({
              value: member.id,
              label: memberLabel(member),
              description: member.handle ?? undefined,
            }))}
            selected={target.selectedId ?? ''}
            onChange={selectMember}
            onSearchChange={searchMembers}
            shouldFilter={false}
            disabled={disabled}
            ariaLabel={t('member_label')}
            ariaInvalid={target.missing}
            ariaDescribedBy="ai-credit-grant-member-note"
            placeholder={t('member_placeholder')}
            searchPlaceholder={t('member_search_placeholder')}
            emptyText={t('member_empty')}
            className="w-full"
          />
          <p
            id="ai-credit-grant-member-note"
            className={
              target.missing
                ? 'text-destructive text-xs'
                : 'text-muted-foreground text-xs'
            }
          >
            {target.missing ? t('member_missing') : t('member_note')}
          </p>
        </div>
      )}
    </div>
  );
}
