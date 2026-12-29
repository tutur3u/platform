-- Reverses apps/database/supabase/migrations/20261225060613_account_second_step.sql.
-- Restores the previous function, which asks for the second step only when the
-- account has the required policy, with the same search path and grants.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.account_required_mfa_satisfied()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  actor uuid := auth.uid();
  claims jsonb := auth.jwt();
  metadata jsonb;
  policy jsonb;
  boundary numeric;
  proof_time numeric;
  primary_time bigint;
  primary_boundary numeric;
  entry jsonb;
BEGIN
  -- This adds an opt-in MFA constraint; existing identity/RLS checks remain.
  IF actor IS NULL THEN RETURN auth.role() IS DISTINCT FROM 'authenticated'; END IF;
  SELECT raw_app_meta_data INTO metadata FROM auth.users WHERE id = actor;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT COALESCE(metadata ? 'tuturuuu_required_mfa', false) THEN
    RETURN true;
  END IF;
  policy := metadata -> 'tuturuuu_required_mfa';
  IF jsonb_typeof(policy) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF policy -> 'required' = 'false'::jsonb THEN RETURN true; END IF;
  IF (policy ? 'recoveryInProgress' AND policy -> 'recoveryInProgress' IS DISTINCT FROM 'false'::jsonb) THEN RETURN false; END IF;
  IF policy -> 'required' IS DISTINCT FROM 'true'::jsonb
    OR jsonb_typeof(policy -> 'verifiedAfter') IS DISTINCT FROM 'number'
  THEN RETURN false; END IF;
  boundary := (policy ->> 'verifiedAfter')::numeric;
  IF boundary < 0 OR boundary <> trunc(boundary)
    OR boundary > 9007199254740991 THEN RETURN false; END IF;
  IF jsonb_typeof(claims -> 'amr') = 'array' THEN
    SELECT max((v ->> 'timestamp')::bigint) INTO primary_time FROM jsonb_array_elements(claims -> 'amr') v
    WHERE v ->> 'method' IN ('password','otp','oauth','sso/saml','sso','magiclink','recovery','invite','passkey','web3','email/signup','phone/signup')
      AND jsonb_typeof(v -> 'timestamp') = 'number' AND pg_input_is_valid(v ->> 'timestamp', 'bigint');
  END IF;
  IF policy ? 'primaryVerifiedAfter' THEN
    IF jsonb_typeof(policy -> 'primaryVerifiedAfter') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
    primary_boundary := (policy ->> 'primaryVerifiedAfter')::numeric;
    IF primary_boundary < 0 OR primary_boundary <> trunc(primary_boundary)
      OR primary_boundary > 9007199254740991 OR primary_time IS NULL
      OR primary_time <= primary_boundary
      OR primary_time > extract(epoch FROM statement_timestamp()) THEN RETURN false; END IF;
  END IF;
  -- A consumed mobile approval is equivalent only for the exact authenticated
  -- browser session it approved, and only after the latest recovery boundary.
  IF COALESCE(claims ->> 'session_id', '') <> '' AND EXISTS (
    SELECT 1 FROM public.qr_login_challenges q
    WHERE q.approver_user_id = actor AND q.status = 'consumed'
      AND q.request_metadata ->> 'kind' = 'mfa_mobile_approval'
      AND q.request_metadata ->> 'requesterSessionId' = claims ->> 'session_id'
      AND q.approval_metadata ->> 'approverSessionId' = claims ->> 'session_id'
      AND floor(extract(epoch FROM q.approved_at)) > boundary
      AND q.approved_at <= statement_timestamp()
      AND q.consumed_at IS NOT NULL
      AND pg_input_is_valid(q.approval_metadata #>> '{requiredMfaProof,verifiedAt}', 'bigint')
      AND public.account_mfa_verified_factor(actor,
        q.approval_metadata #>> '{requiredMfaProof,sessionId}',
        CASE WHEN pg_input_is_valid(q.approval_metadata #>> '{requiredMfaProof,verifiedAt}', 'bigint') THEN (q.approval_metadata #>> '{requiredMfaProof,verifiedAt}')::bigint END,
        CASE WHEN pg_input_is_valid(q.approval_metadata #>> '{requiredMfaProof,primaryVerifiedAt}', 'bigint') THEN (q.approval_metadata #>> '{requiredMfaProof,primaryVerifiedAt}')::bigint END
      )::text = q.approval_metadata #>> '{requiredMfaProof,factorId}'
      AND CASE WHEN pg_input_is_valid(q.approval_metadata ->> 'mobileMfaValidUntil', 'timestamptz')
        THEN (q.approval_metadata ->> 'mobileMfaValidUntil')::timestamptz
        ELSE NULL END > statement_timestamp()
  ) THEN RETURN true; END IF;
  IF claims ->> 'aal' IS DISTINCT FROM 'aal2'
    OR COALESCE(claims ->> 'session_id', '') = ''
    OR jsonb_typeof(claims -> 'amr') IS DISTINCT FROM 'array'
  THEN RETURN false; END IF;
  -- Refresh-token issuance time does not count as a second-factor check.
  FOR entry IN SELECT value FROM jsonb_array_elements(claims -> 'amr') LOOP
    IF entry ->> 'method' IN ('totp', 'mfa/phone', 'mfa/webauthn', 'mfa/recovery_code')
      AND jsonb_typeof(entry -> 'timestamp') = 'number' THEN
      proof_time := (entry ->> 'timestamp')::numeric;
      IF proof_time = trunc(proof_time) AND proof_time > boundary
        AND proof_time <= extract(epoch FROM statement_timestamp())
        AND public.account_mfa_verified_factor(actor, claims ->> 'session_id', proof_time::bigint, primary_time) IS NOT NULL THEN
        RETURN true;
      END IF;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.account_required_mfa_satisfied() FROM PUBLIC, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.account_required_mfa_satisfied() review=own-session-only
GRANT EXECUTE ON FUNCTION public.account_required_mfa_satisfied() TO authenticated, service_role;

commit;
