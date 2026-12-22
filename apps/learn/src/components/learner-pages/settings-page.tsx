'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Languages, Monitor, Moon, Sun } from '@tuturuuu/icons';
import {
  getTulearnBootstrap,
  type TulearnBootstrapResponse,
  updateTulearnProfile,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { type ReactNode, useState } from 'react';
import { LanguageSwitcher } from '../language-switcher';
import {
  type IconComponent,
  Section,
  SurfaceCard,
  SurfaceIcon,
  usePageMotion,
} from './shared';

const bootstrapKey = ['tulearn', 'bootstrap'];

export function SettingsPage() {
  const t = useTranslations();
  const { setTheme, theme } = useTheme();
  const scopeRef = usePageMotion();
  const queryClient = useQueryClient();
  // Null until the person types, so a late profile never replaces their text.
  const [typedName, setTypedName] = useState<string | null>(null);
  const bootstrap = useQuery({
    queryFn: () => getTulearnBootstrap(),
    queryKey: bootstrapKey,
  });
  const savedName = bootstrap.data?.profile.display_name ?? '';
  const displayName = typedName ?? savedName;
  const newName = displayName.trim();
  const canSave = newName !== '' && newName !== savedName.trim();
  const save = useMutation({
    mutationFn: (name: string) => updateTulearnProfile({ displayName: name }),
    onError: () => toast.error(t('settings-account.error-occurred')),
    onSuccess: async (_data, name) => {
      toast.success(t('settings-account.profile-updated'));
      // A profile requested before the save could still carry the old name.
      await queryClient.cancelQueries({ queryKey: bootstrapKey });
      const data =
        queryClient.getQueryData<TulearnBootstrapResponse>(bootstrapKey);
      if (data) {
        queryClient.setQueryData(bootstrapKey, {
          ...data,
          profile: { ...data.profile, display_name: name },
        });
      }
      void queryClient.invalidateQueries({ queryKey: bootstrapKey });
    },
  });

  return (
    <Section
      description={t('settings.description')}
      refValue={scopeRef}
      title={t('settings.title')}
    >
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <SurfaceCard className="p-6">
          <h2 className="font-bold text-2xl tracking-normal">
            {t('settings.profile')}
          </h2>
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="display-name">{t('settings.displayName')}</Label>
              <Input
                className="h-12 rounded-lg border border-border"
                id="display-name"
                onChange={(event) => setTypedName(event.target.value)}
                value={displayName}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">{t('settings.email')}</Label>
              <Input
                aria-describedby="email-note"
                className="h-12 rounded-lg border border-border bg-muted/40"
                id="email"
                readOnly
                type="email"
                value={bootstrap.data?.profile.email ?? ''}
              />
              <p className="text-muted-foreground text-sm" id="email-note">
                {t('satellite-account-settings.email_managed_centrally')}
              </p>
            </div>
          </div>
          <Button
            className="mt-6 h-12 rounded-lg border border-border bg-primary font-semibold text-primary-foreground hover:bg-primary"
            disabled={!canSave || save.isPending}
            onClick={() => save.mutate(newName)}
          >
            {save.isPending ? t('common.saving') : t('common.save')}
          </Button>
        </SurfaceCard>

        <div className="space-y-5 lg:sticky lg:top-24">
          <SettingsPanel
            className="!border-border !bg-background !"
            icon={Sun}
            title={t('settings.theme')}
          >
            <div className="grid gap-3">
              <ThemeChoice
                active={(theme ?? 'system') === 'system'}
                icon={Monitor}
                label={t('settings.system')}
                onClick={() => setTheme('system')}
              />
              <ThemeChoice
                active={theme === 'light'}
                icon={Sun}
                label={t('settings.light')}
                onClick={() => setTheme('light')}
              />
              <ThemeChoice
                active={theme === 'dark'}
                icon={Moon}
                label={t('settings.dark')}
                onClick={() => setTheme('dark')}
              />
            </div>
          </SettingsPanel>

          <SettingsPanel
            className="!border-border !bg-background !"
            icon={Languages}
            title={t('settings.language')}
          >
            <LanguageSwitcher />
          </SettingsPanel>
        </div>
      </div>

      <SurfaceCard className="bg-muted/60 p-6">
        <h2 className="font-bold text-2xl tracking-normal">
          {t('settings.linkedStudents')}
        </h2>
        <div className="mt-4 flex flex-wrap gap-2">
          {bootstrap.data?.linkedStudents.length ? (
            bootstrap.data.linkedStudents.map((student) => (
              <span
                className="rounded-lg border border-border bg-background px-4 py-2 font-semibold text-sm"
                key={student.id}
              >
                {student.name ?? t('common.learner')}
              </span>
            ))
          ) : (
            <p className="text-muted-foreground">{t('common.empty')}</p>
          )}
        </div>
      </SurfaceCard>
    </Section>
  );
}

function SettingsPanel({
  children,
  className,
  icon: Icon,
  title,
}: {
  children: ReactNode;
  className?: string;
  icon: IconComponent;
  title: string;
}) {
  return (
    <SurfaceCard className={cn('p-5', className)} reveal={false}>
      <div className="mb-4 flex items-center gap-3">
        <SurfaceIcon className="h-10 w-10" icon={Icon} />
        <h2 className="font-bold text-xl tracking-normal">{title}</h2>
      </div>
      {children}
    </SurfaceCard>
  );
}

function ThemeChoice({
  active,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: IconComponent;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      aria-pressed={active}
      className={cn(
        'h-12 justify-start rounded-lg border border-border font-semibold transition',
        active
          ? '!bg-primary !text-primary-foreground hover:!bg-primary'
          : '!bg-background !text-foreground hover:!bg-muted'
      )}
      onClick={onClick}
      type="button"
      variant="secondary"
    >
      <Icon className="h-4 w-4" />
      {label}
    </Button>
  );
}
