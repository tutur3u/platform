import { Check } from '@tuturuuu/icons/lucide-static';
import { SsoError } from '@tuturuuu/sso';
import { Button } from '@tuturuuu/ui/button';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import {
  cookieName,
  csrfFor,
  handleSchema,
  unseal,
} from '@/lib/sso/browser-state';
import { configuration, enabled } from '@/lib/sso/config';
import { consentIdentity } from '@/lib/sso/identity';
import { consentRemembered, mayContinue } from '@/lib/sso/remembered-consent';
import { adminClient } from '@/lib/sso/store';
import {
  ConfirmIdentityIllustration,
  ConsentIllustration,
  ExpiredLinkIllustration,
} from '../../login/auth-illustrations';
import { AuthStateCard } from '../../login/auth-state-card';
import { NameForm } from './name-form';
import { Reauthenticate } from './reauthenticate';

export default async function ConsentPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ transaction?: string; denied?: string }>;
}) {
  await connection();
  if (!enabled()) notFound();
  const locale = (await params).locale === 'vi' ? 'vi' : 'en';
  const t = await getTranslations({ locale, namespace: 'sso_consent' });
  const query = await searchParams;
  if (query.denied === '1') return <ConsentDenied title={t('denied')} />;
  const handle = handleSchema.safeParse(query.transaction);
  if (!handle.success) notFound();
  const config = configuration();
  const state = await unseal(
    (await cookies()).get(cookieName(handle.data))?.value,
    handle.data,
    config
  );
  const admin = await adminClient();
  let context: Awaited<ReturnType<typeof consentIdentity>>;
  try {
    context = await consentIdentity(
      new Request(config.origin, { headers: await headers() }),
      admin,
      config,
      state
    );
  } catch (error) {
    if (error instanceof SsoError && error.code === 'session_changed')
      return <ConsentDenied title={t('denied')} />;
    if (error instanceof SsoError && error.code === 'email_review_required')
      return (
        <ConsentDenied
          title={t('email_review_title')}
          description={t('email_review_required')}
        />
      );
    const returnPath = `/${locale}/sso/consent?transaction=${handle.data}`;
    const loginPath = `/${locale}/login?mfa=totp&nextUrl=${encodeURIComponent(returnPath)}`;
    return (
      <ConsentFrame>
        {error instanceof SsoError && error.code === 'mfa_required' ? (
          <Reauthenticate
            description={t('authentication_required')}
            loginPath={loginPath}
          />
        ) : (
          <AuthStateCard
            description={t('authentication_required')}
            illustration={<ConfirmIdentityIllustration />}
            title={t('title')}
            titleAs="h1"
          >
            <Button asChild className="h-12 w-full font-bold">
              <a href={loginPath}>{t('sign_in')}</a>
            </Button>
          </AuthStateCard>
        )}
      </ConsentFrame>
    );
  }
  const appName = context.current.name;
  const csrf = csrfFor(state, context.actor);
  const email = context.actor.email ?? '';
  if (context.nameRequired)
    return (
      <ConsentFrame>
        <AuthStateCard
          description={t('name_required', { name: appName })}
          illustration={<ConfirmIdentityIllustration />}
          title={t('name_required_title')}
          titleAs="h1"
        >
          <NameForm
            csrf={csrf}
            handle={handle.data}
            labels={{
              given: t('given_name_label'),
              family: t('family_name_label'),
              save: t('save_name'),
            }}
            locale={locale}
          />
        </AuthStateCard>
      </ConsentFrame>
    );
  if (await consentRemembered(admin, config, state, context.actor))
    return (
      <ConsentFrame>
        <AuthStateCard
          description={t('remembered')}
          illustration={<ConsentIllustration />}
          title={t('continue_title', { name: appName })}
          titleAs="h1"
        >
          <form
            method="post"
            action={`/api/v1/sso/transactions/${handle.data}/decision`}
            className="flex flex-col gap-2.5"
          >
            <input type="hidden" name="csrf" value={csrf} />
            <input type="hidden" name="locale" value={locale} />
            <Button
              type="submit"
              className="h-auto min-h-12 whitespace-normal wrap-anywhere"
              size="cta"
              name="decision"
              value="continue"
            >
              <span className="py-2">{t('continue_as', { email })}</span>
            </Button>
            <Button
              type="submit"
              size="cta"
              name="decision"
              value="deny"
              variant="outline"
            >
              {t('cancel')}
            </Button>
          </form>
          <p className="text-center text-xs">
            <LogoutLink label={t('not_you')} locale={locale} />
          </p>
        </AuthStateCard>
      </ConsentFrame>
    );
  return (
    <ConsentFrame>
      <AuthStateCard
        illustration={<ConsentIllustration />}
        title={t('share_title', { name: appName })}
        titleAs="h1"
      >
        <p className="text-center text-muted-foreground text-sm">
          {t('description')}
        </p>
        <ul className="flex flex-col rounded-2xl border px-3.5 py-1">
          {CLAIM_KEYS.map((key) => (
            <li
              className="flex items-start gap-2.5 border-b py-2.5 text-sm last:border-b-0"
              key={key}
            >
              <Check
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-dynamic-green"
              />
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground text-xs leading-relaxed">
          {mayContinue(state)
            ? t('remember_notice')
            : t('each_login', { name: appName })}
        </p>
        <form
          method="post"
          action={`/api/v1/sso/transactions/${handle.data}/decision`}
          className="grid grid-cols-2 gap-2.5"
        >
          <input type="hidden" name="csrf" value={csrf} />
          <input type="hidden" name="locale" value={locale} />
          <Button
            type="submit"
            className="h-12 font-bold"
            name="decision"
            value="deny"
            variant="outline"
          >
            {t('deny')}
          </Button>
          <Button
            type="submit"
            className="h-12 font-bold"
            name="decision"
            value="approve"
          >
            {t('approve')}
          </Button>
        </form>
        <p className="text-center text-muted-foreground text-xs">
          {t('signed_in_as', { email })}{' '}
          <LogoutLink label={t('not_you')} locale={locale} />
        </p>
      </AuthStateCard>
    </ConsentFrame>
  );
}

const CLAIM_KEYS = ['subject', 'email', 'first_name', 'last_name'] as const;

function LogoutLink({ label, locale }: { label: string; locale: 'en' | 'vi' }) {
  return (
    <a
      className="font-semibold text-foreground underline underline-offset-4"
      href={locale === 'vi' ? '/vi/logout' : '/logout'}
    >
      {label}
    </a>
  );
}

/** The consent screens share the 400px auth column, centred on the page. */
function ConsentFrame({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4 text-foreground">
      <div className="flex w-full max-w-[400px] flex-col gap-4">{children}</div>
    </main>
  );
}

function ConsentDenied({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <ConsentFrame>
      <AuthStateCard
        description={description}
        illustration={<ExpiredLinkIllustration />}
        title={title}
        titleAs="h1"
      />
    </ConsentFrame>
  );
}
