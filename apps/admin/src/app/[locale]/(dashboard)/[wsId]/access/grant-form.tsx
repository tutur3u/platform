'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  type AdminAccessRole,
  type CreateAdminAccessGrantResponse,
  createAdminAccessGrant,
} from '@tuturuuu/internal-api/infrastructure';
import { InternalApiError } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  ADMIN_ACCESS_ROLES,
  ADMIN_ACCESS_SECTION_IDS,
} from '@/lib/admin-access/sections';
import {
  canSubmitDraft,
  draftCanEditAnySection,
  draftForRole,
  draftToPayload,
  EXPIRY_CHOICES,
  type ExpiryChoice,
  initialGrantDraft,
  toggleDraftSection,
} from './grant-draft';
import { ADMIN_ACCESS_GRANTS_QUERY_KEY } from './query-keys';

function errorKey(error: unknown) {
  const code = error instanceof InternalApiError ? error.code : undefined;
  return code === 'already_granted' || code === 'invalid' ? code : 'generic';
}

export function GrantForm() {
  const t = useTranslations('admin-access');
  const id = useId();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(initialGrantDraft);

  const mutation = useMutation({
    mutationFn: () => createAdminAccessGrant(draftToPayload(draft)),
    onSuccess: (result: CreateAdminAccessGrantResponse) => {
      toast.success(t('form.success', { email: result.grant.email }));
      if (result.invite === 'failed' || result.invite === 'blocked') {
        toast.warning(t('form.invite_failed'));
      }
      setDraft((current) => draftForRole(initialGrantDraft(), current.role));
      void queryClient.invalidateQueries({
        queryKey: ADMIN_ACCESS_GRANTS_QUERY_KEY,
      });
    },
  });

  const editable = draftCanEditAnySection(draft);

  return (
    <SettingsSection title={t('form.title')}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmitDraft(draft) && !mutation.isPending) mutation.mutate();
        }}
      >
        <SettingsSectionBlock>
          <div className="grid gap-5">
            <div className="grid gap-2">
              <Label htmlFor={`${id}-email`}>{t('form.email')}</Label>
              <Input
                autoComplete="off"
                id={`${id}-email`}
                inputMode="email"
                onChange={(event) =>
                  setDraft({ ...draft, email: event.target.value })
                }
                placeholder={t('form.email_placeholder')}
                type="email"
                value={draft.email}
              />
            </div>

            <div className="grid gap-2">
              <Label id={`${id}-role`}>{t('form.role')}</Label>
              <ToggleGroup
                aria-labelledby={`${id}-role`}
                onValueChange={(value) => {
                  if (value) {
                    setDraft(draftForRole(draft, value as AdminAccessRole));
                  }
                }}
                type="single"
                value={draft.role}
                variant="segmented"
              >
                {ADMIN_ACCESS_ROLES.map((role) => (
                  <ToggleGroupItem key={role} value={role}>
                    {t(`roles.${role}`)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <p className="text-muted-foreground text-sm">
                {t(`role_hints.${draft.role}`)}
              </p>
            </div>

            <fieldset className="grid gap-2">
              <legend className="mb-2 font-medium text-sm">
                {t('form.sections')}
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {ADMIN_ACCESS_SECTION_IDS.map((section) => (
                  <div className="flex items-center gap-2" key={section}>
                    <Checkbox
                      checked={draft.sections.includes(section)}
                      id={`${id}-section-${section}`}
                      onCheckedChange={(checked) =>
                        setDraft(
                          toggleDraftSection(draft, section, checked === true)
                        )
                      }
                    />
                    <Label htmlFor={`${id}-section-${section}`}>
                      {t(`sections.${section}`)}
                    </Label>
                  </div>
                ))}
              </div>
            </fieldset>

            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={`${id}-write`}>{t('form.can_write')}</Label>
              <Switch
                checked={editable && draft.canWrite}
                disabled={!editable}
                id={`${id}-write`}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, canWrite: checked })
                }
              />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor={`${id}-expiry`}>{t('form.expiry')}</Label>
                <Select
                  onValueChange={(value) =>
                    setDraft({ ...draft, expiry: value as ExpiryChoice })
                  }
                  value={draft.expiry}
                >
                  <SelectTrigger id={`${id}-expiry`}>
                    <SelectValue placeholder={t('form.expiry_placeholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPIRY_CHOICES.map((choice) => (
                      <SelectItem key={choice} value={choice}>
                        {choice === 'none'
                          ? t('expiry.none')
                          : t('expiry.days', { count: Number(choice) })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor={`${id}-note`}>{t('form.note')}</Label>
                <Input
                  id={`${id}-note`}
                  maxLength={500}
                  onChange={(event) =>
                    setDraft({ ...draft, note: event.target.value })
                  }
                  placeholder={t('form.note_placeholder')}
                  value={draft.note}
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Checkbox
                checked={draft.sendInvite}
                id={`${id}-invite`}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, sendInvite: checked === true })
                }
              />
              <Label htmlFor={`${id}-invite`}>{t('form.send_invite')}</Label>
            </div>
          </div>
        </SettingsSectionBlock>

        {mutation.isError && (
          <SettingsSectionMessage role="alert" tone="error">
            {t(`form.errors.${errorKey(mutation.error)}`)}
          </SettingsSectionMessage>
        )}

        <SettingsSectionFooter>
          <Button
            disabled={!canSubmitDraft(draft) || mutation.isPending}
            type="submit"
          >
            {t('form.submit')}
          </Button>
        </SettingsSectionFooter>
      </form>
    </SettingsSection>
  );
}
