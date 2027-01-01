import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import { Card, CardContent, CardHeader, CardTitle } from '@tuturuuu/ui/card';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import { Suspense } from 'react';
import {
  type CanaryInvitation,
  isCanaryAccessOn,
  readCanaryInvitation,
} from '@/lib/desktop/canary-invitation';
import { CanaryInvitationAnswer } from './answer';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

type CanaryInvitationPageProps = { params: Promise<{ locale: string }> };

export default function CanaryInvitationPage(props: CanaryInvitationPageProps) {
  return (
    <Suspense>
      <CanaryInvitationContent {...props} />
    </Suspense>
  );
}

async function CanaryInvitationContent({ params }: CanaryInvitationPageProps) {
  await connection();
  const enabled = isCanaryAccessOn();
  const [{ locale }, t] = await Promise.all([
    params,
    getTranslations('canary-invitation'),
  ]);
  const { user } = await resolveAuthenticatedSessionUser(await createClient());
  if (!user) {
    if (!enabled) notFound();
    const back = encodeURIComponent(`/${locale}/account/canary`);
    redirect(`/${locale}/login?nextUrl=${back}`);
  }

  let invitation: CanaryInvitation | null = null;
  let failed = false;
  try {
    invitation = await readCanaryInvitation(user.id);
  } catch {
    failed = true;
  }

  if (!enabled && !invitation) notFound();
  return (
    <main className="mx-auto grid min-h-[60dvh] w-full max-w-lg place-items-center px-4 py-12">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <p className="break-words text-muted-foreground text-sm">
            {t('account', { email: user.email ?? '' })}
          </p>
        </CardHeader>
        <CardContent>
          {invitation ? (
            <CanaryInvitationAnswer
              enabled={enabled}
              invitation={invitation}
              locale={locale}
              copy={{
                accept: t('accept'),
                accepted: t('accepted'),
                decline: t('decline'),
                description: t('description'),
                ends: t('ends'),
                failed: t('failed'),
                left: t('left'),
                privacy: t('privacy'),
                reload: t('reload'),
                saving: t('saving'),
                stop: t('stop'),
                unavailable: t('unavailable'),
              }}
            />
          ) : (
            <p>{failed ? t('failed') : t('unavailable')}</p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
