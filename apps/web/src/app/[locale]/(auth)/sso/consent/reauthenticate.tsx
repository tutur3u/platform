'use client';

import { useMutation } from '@tanstack/react-query';
import { signOutBrowserSession } from '@tuturuuu/internal-api/auth';
import { createClient } from '@tuturuuu/supabase/next/client';
import { Button } from '@tuturuuu/ui/button';
import { LoadingIndicator } from '@tuturuuu/ui/custom/loading-indicator';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AuthCodeField } from '../../login/auth-code-field';
import { ConfirmIdentityIllustration } from '../../login/auth-illustrations';
import { AuthStateCard } from '../../login/auth-state-card';
import { RequiredMfaEnrollment } from '../../login/required-mfa-enrollment';

/**
 * "Confirm it's you": a fresh authenticator code for the SSO consent, or a
 * fresh sign-in instead. Reuses the account enrollment surface and the
 * provider challenge service; the server re-checks everything on refresh.
 */
export function Reauthenticate({
  description,
  loginPath,
  onVerified,
}: {
  /** The consent screen's own explanation, resolved on the server. */
  description?: string;
  loginPath: string;
  /** Called after a code was accepted, before the page refreshes. */
  onVerified?: () => void;
}) {
  const t = useTranslations('login');
  const router = useRouter();
  const [client] = useState(() => createClient());
  const [code, setCode] = useState('');
  const verified = async () => {
    setCode('');
    onVerified?.();
    router.refresh();
  };
  const verify = useMutation({
    mutationFn: async () => {
      const { data, error } = await client.auth.mfa.listFactors();
      if (error) throw error;
      const factors = data.totp.filter((f) => f.status === 'verified');
      let failure: unknown = new Error('MFA required');
      // The code can come from any of the account's authenticators.
      for (const factor of factors) {
        try {
          const { error } = await client.auth.mfa.challengeAndVerify({
            factorId: factor.id,
            code,
          });
          if (error) throw error;
        } catch (error) {
          failure = error;
          continue;
        }
        return await verified();
      }
      throw failure;
    },
  });
  const signInAgain = async () => {
    await signOutBrowserSession(client.auth);
    window.location.assign(loginPath);
  };
  return (
    <>
      <RequiredMfaEnrollment onVerified={verified}>
        <AuthStateCard
          description={description ?? t('mfa_step_up_description')}
          illustration={<ConfirmIdentityIllustration />}
          testId="sso-reauthenticate"
          title={t('reauthenticate_title')}
          titleAs="h1"
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              verify.mutate();
            }}
          >
            <label className="sr-only" htmlFor="sso-totp">
              {t('verification_code_label')}
            </label>
            <AuthCodeField
              disabled={verify.isPending}
              id="sso-totp"
              idPrefix="sso-totp"
              invalid={verify.isError}
              onChange={setCode}
              value={code}
            />
            {verify.isError && (
              <p
                className="rounded-2xl bg-dynamic-red/10 px-3.5 py-3 font-semibold text-dynamic-red text-sm"
                role="alert"
              >
                {t('required_mfa_error')}
              </p>
            )}
            <Button
              className="h-12 w-full font-bold"
              disabled={verify.isPending || !/^\d{6}$/.test(code)}
              type="submit"
            >
              {verify.isPending ? (
                <LoadingIndicator className="size-4" />
              ) : null}
              {t('required_mfa_verify')}
            </Button>
          </form>
        </AuthStateCard>
      </RequiredMfaEnrollment>
      {/* Outside the enrolment surface, as before: always available. */}
      <Button
        className="h-12 w-full font-bold"
        onClick={() => void signInAgain()}
        variant="ghost"
      >
        {t('reauthenticate_sign_in_instead')}
      </Button>
    </>
  );
}
