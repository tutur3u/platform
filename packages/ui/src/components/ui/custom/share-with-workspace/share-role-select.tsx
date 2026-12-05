'use client';

import {
  RESOURCE_GRANT_ROLES,
  type ResourceGrantRole,
} from '@tuturuuu/internal-api/resource-grants';
import { useTranslations } from 'next-intl';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../select';
import { roleDescription, roleLabel } from './share-grant-labels';

interface ShareRoleSelectProps {
  id?: string;
  value: ResourceGrantRole;
  onChange: (role: ResourceGrantRole) => void;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
}

/** Role picker: each option carries its one-line description. */
export function ShareRoleSelect({
  id,
  value,
  onChange,
  ariaLabel,
  disabled,
  className,
}: ShareRoleSelectProps) {
  const t = useTranslations('share-with-workspace');
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next as ResourceGrantRole)}
      disabled={disabled}
    >
      <SelectTrigger id={id} aria-label={ariaLabel} className={className}>
        <SelectValue placeholder={t('role_placeholder')}>
          {roleLabel(t, value)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {RESOURCE_GRANT_ROLES.map((role) => (
          <SelectItem key={role} value={role} textValue={roleLabel(t, role)}>
            <span className="flex flex-col items-start gap-0.5">
              <span>{roleLabel(t, role)}</span>
              <span className="text-muted-foreground text-xs">
                {roleDescription(t, role)}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
