import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { canVerifiedAccountHostMeeting } from '@tuturuuu/utils/meet-hosting';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { canUserLinkUpskii } from '@/lib/integrations/upskii/access';
import { isLinkId } from '@/lib/integrations/upskii/link-service';
import { createExternalAccountLinkStore } from '@/lib/integrations/upskii/link-store';
import {
  UPSKII_LIVE_CLASS_PERMISSION_PATH,
  upskiiLiveClassPermissionPath,
} from '@/lib/integrations/upskii/live-class-permission-path';
import { liveClassStore } from '@/lib/integrations/upskii/live-class-store';
import { buildConsentCopy, type ConsentTranslate } from './consent-copy';
import type { ConsentAccount, ConsentView } from './consent-model';
import { ConsentFrame } from './consent-parts';
import { ConsentScreen, ConsentSkeleton } from './consent-screen';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

const NAMESPACE = 'upskii-live-class-permission';

async function consentTranslate(
  locale: 'en' | 'vi'
): Promise<ConsentTranslate> {
  const t = await getTranslations({ locale, namespace: NAMESPACE });
  type Key = Parameters<typeof t>[0];
  return {
    message: (key, values) => t(key as Key, values),
    raw: (key) => t.raw(key as Key),
  };
}

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ link?: string | string[] }>;
};

export default async function UpskiiLiveClassPermissionPage({
  params,
  searchParams,
}: Props) {
  const locale = (await params).locale === 'vi' ? 'vi' : 'en';
  const copy = buildConsentCopy(await consentTranslate(locale), null);
  return (
    <ConsentFrame copy={copy} locale={locale}>
      <Suspense fallback={<ConsentSkeleton label={copy.loading} />}>
        <PermissionContent locale={locale} searchParams={searchParams} />
      </Suspense>
    </ConsentFrame>
  );
}

async function loadAccount(
  admin: TypedSupabaseClient,
  user: { id: string; email?: string | null }
): Promise<ConsentAccount> {
  const { data } = await admin
    .from('users')
    .select('display_name, avatar_url')
    .eq('id', user.id)
    .maybeSingle();
  return {
    avatarUrl: data?.avatar_url ?? null,
    displayName: data?.display_name ?? null,
    email: user.email ?? '',
  };
}

async function PermissionContent({
  locale,
  searchParams,
}: {
  locale: 'en' | 'vi';
  searchParams: Props['searchParams'];
}) {
  await connection();
  const [search, { user }, t] = await Promise.all([
    searchParams,
    resolveAuthenticatedSessionUser(await createClient()),
    consentTranslate(locale),
  ]);
  const linkId =
    typeof search.link === 'string' && isLinkId(search.link) ? search.link : '';
  const prefix = locale === 'vi' ? '/vi' : '';
  const returnPath = linkId
    ? upskiiLiveClassPermissionPath(locale, linkId)
    : `${prefix}${UPSKII_LIVE_CLASS_PERMISSION_PATH}`;
  if (!user && linkId)
    redirect(`${prefix}/login?nextUrl=${encodeURIComponent(returnPath)}`);
  const switchHref = `${prefix}/login?multiAccount=true&returnUrl=${encodeURIComponent(returnPath)}`;

  const view = user ? await resolveView(user, linkId) : null;
  const resolved: ConsentView = view ?? { kind: 'not-linked', account: null };
  const upskiiEmail = 'upskiiEmail' in resolved ? resolved.upskiiEmail : null;
  return (
    <ConsentScreen
      copy={buildConsentCopy(t, upskiiEmail)}
      locale={locale}
      switchHref={switchHref}
      view={resolved}
    />
  );
}

/** The session's own active link decides the state; the URL only names it. */
async function resolveView(
  user: NonNullable<
    Awaited<ReturnType<typeof resolveAuthenticatedSessionUser>>['user']
  >,
  linkId: string
): Promise<ConsentView> {
  const admin = await createAdminClient({ noCookie: true });
  const [account, active] = await Promise.all([
    loadAccount(admin, user),
    createExternalAccountLinkStore(admin).findActiveByUser(user.id),
  ]);
  if (!linkId || active?.id !== linkId) return { kind: 'not-linked', account };

  const upskiiEmail = active.external_email;
  if (await liveClassStore(admin).hasGrant(active.id))
    return { kind: 'granted', account, linkId: active.id, upskiiEmail };
  const entitled =
    (await canUserLinkUpskii(admin, user.id, { upskiiEmail })) &&
    (await canVerifiedAccountHostMeeting(user.id, user));
  return entitled
    ? { kind: 'needs-grant', account, linkId: active.id, upskiiEmail }
    : { kind: 'hosting-unavailable', account, upskiiEmail };
}
