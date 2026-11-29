'use client';

import type {
  LiveParleyScenario,
  LiveParleySnapshot,
} from '@tuturuuu/realtime/meet';
import { Badge } from '@tuturuuu/ui/badge';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

type Role = LiveParleyScenario['roles'][number];

/**
 * The scenario's roles: who plays each one, and an action beside the ones
 * this person may take or give up.
 */
export function ParleyRoles({
  roles,
  claims,
  nameOf,
  action,
}: {
  roles: readonly Role[];
  claims: LiveParleySnapshot['claims'];
  nameOf?: (participantId: string) => string;
  action?: (role: Role, holder: string | null) => ReactNode;
}) {
  const t = useTranslations('meet.call.live_activities.parley');
  if (!roles.length) return null;
  return (
    <ul className="space-y-1.5" aria-label={t('roles')}>
      {roles.map((role) => {
        const holder =
          claims.find((claim) => claim.role === role.name)?.participantId ??
          null;
        return (
          <li
            key={role.name}
            className="flex items-center gap-2 rounded-xl bg-muted/40 px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="wrap-break-word font-semibold text-sm">
                {role.name}
              </p>
              {role.controller === 'human' && nameOf && (
                <p className="text-muted-foreground text-xs">
                  {holder ? nameOf(holder) : t('open_role')}
                </p>
              )}
            </div>
            <Badge variant="outline">
              {t(`controllers.${role.controller}`)}
            </Badge>
            {action?.(role, holder)}
          </li>
        );
      })}
    </ul>
  );
}
