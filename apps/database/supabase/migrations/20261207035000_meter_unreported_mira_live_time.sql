-- Server-side floor for Mira Live billing.
--
-- Live usage of a direct-token session is reported by the client: a session
-- that mints a token and never posts usage, closes with zero usage, or
-- under-reports was billed too little, and its reservation was refunded
-- almost entirely. Every close of a direct-token Live session (client close,
-- expiry sweep, reservation-TTL release) bills greatest(reported cost,
-- elapsed audio-input time), capped at the reserved credits. A direct-token
-- session is one whose token the server recorded in token_issued_at. A
-- session relayed by the server never carries that mark, because the server
-- observes its usage itself; it bills that usage with no floor.
--
-- Floor = max(30, seconds from token issue to close or session expiry,
-- whichever is earlier) x audio_input_tokens_per_second x
-- input_audio_per_million / 1e6 USD, converted to credits with the same
-- 0.0001 USD credit and the same markup as reported usage. Every input is a
-- server fact (session row, price snapshot, clock); nothing comes from the
-- request.
--
-- Closed or expired sessions refuse a second close with
-- RESERVATION_NOT_ACTIVE and accept no usage; a non-close report on such a
-- session returns closed = true with no change. The replay of an
-- already-accepted sequence on an active session stays an idempotent no-op.
-- Function signatures and security mode are unchanged; expire_ai_live_sessions
-- pins pg_catalog first in search_path and service_role-only grants are restated.

-- Audio input tokens per second of audio, per model. Gemini models use 32
-- tokens per second of audio, as documented in the Gemini API token guide:
-- https://ai.google.dev/gemini-api/docs/tokens
-- Any other model gets the conservative 100. There is no default, so a new
-- price row must state its own rate.
ALTER TABLE private.ai_live_model_prices
  ADD COLUMN audio_input_tokens_per_second NUMERIC(14,6);

UPDATE private.ai_live_model_prices
SET audio_input_tokens_per_second = CASE
  WHEN model_id LIKE 'gemini%' THEN 32
  ELSE 100
END;

ALTER TABLE private.ai_live_model_prices
  ALTER COLUMN audio_input_tokens_per_second SET NOT NULL;
ALTER TABLE private.ai_live_model_prices
  ADD CONSTRAINT ai_live_model_prices_audio_input_tokens_per_second_check
  CHECK (audio_input_tokens_per_second > 0);

COMMENT ON COLUMN private.ai_live_model_prices.audio_input_tokens_per_second IS
  'Audio input tokens per second of audio; prices the server-side minimum charge of a Live session.';

-- Server record that a provider token was handed to a client. It is set by
-- the server after a token is created and before the token leaves the server,
-- so a session without it never had a client-held token. Only such direct-token
-- sessions report usage the server cannot observe; a server-relayed session
-- never carries the mark and bills the usage the server observed.
ALTER TABLE private.ai_live_sessions
  ADD COLUMN token_issued_at TIMESTAMPTZ;

-- Settles a Live session. Every close of a direct-token session bills at least
-- the elapsed audio-input time; a session without a token mark bills the usage
-- reported to it. A closed or expired session refuses a second close and
-- accepts no usage.
CREATE OR REPLACE FUNCTION private.settle_ai_live_session(
  p_live_session_id UUID,
  p_user_id UUID,
  p_sequence INTEGER,
  p_usage JSONB,
  p_close BOOLEAN DEFAULT false
)
RETURNS TABLE (
  success BOOLEAN,
  billed_credits NUMERIC,
  provider_cost_usd NUMERIC,
  remaining_reserved_credits NUMERIC,
  closed BOOLEAN,
  error_code TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_session private.ai_live_sessions%ROWTYPE;
  v_price private.ai_live_model_prices%ROWTYPE;
  v_reservation private.ai_credit_reservations%ROWTYPE;
  v_balance public.workspace_ai_credit_balances%ROWTYPE;
  v_input_text BIGINT := coalesce((p_usage ->> 'inputTextTokens')::BIGINT, 0);
  v_input_audio BIGINT := coalesce((p_usage ->> 'inputAudioTokens')::BIGINT, 0);
  v_input_image BIGINT := coalesce((p_usage ->> 'inputImageTokens')::BIGINT, 0);
  v_input_video BIGINT := coalesce((p_usage ->> 'inputVideoTokens')::BIGINT, 0);
  v_output_text BIGINT := coalesce((p_usage ->> 'outputTextTokens')::BIGINT, 0);
  v_output_audio BIGINT := coalesce((p_usage ->> 'outputAudioTokens')::BIGINT, 0);
  v_thinking BIGINT := coalesce((p_usage ->> 'thinkingTokens')::BIGINT, 0);
  v_search INTEGER := coalesce((p_usage ->> 'searchQueries')::INTEGER, 0);
  v_cost NUMERIC;
  v_markup NUMERIC := 1;
  v_credits NUMERIC;
  v_floor_seconds NUMERIC;
  v_floor_cost NUMERIC;
  v_floor_applied BOOLEAN := false;
  v_floor_credits NUMERIC;
  v_charged_cost NUMERIC;
  v_refund NUMERIC;
  v_pack_refund NUMERIC;
  v_pack_consumed NUMERIC;
BEGIN
  -- Unlocked reads only locate the balance; every decision below is made on
  -- rows re-read under locks taken in the documented order.
  SELECT * INTO v_session
  FROM private.ai_live_sessions
  WHERE id = p_live_session_id;
  IF NOT FOUND OR v_session.user_id IS DISTINCT FROM p_user_id THEN
    RETURN QUERY SELECT false, 0::NUMERIC, 0::NUMERIC, 0::NUMERIC,
      false, 'LIVE_SESSION_NOT_FOUND'::TEXT;
    RETURN;
  END IF;
  SELECT * INTO v_reservation
  FROM private.ai_credit_reservations
  WHERE id = v_session.reservation_id;

  SELECT * INTO v_balance
  FROM public.workspace_ai_credit_balances
  WHERE id = v_reservation.balance_id
  FOR UPDATE;
  PERFORM 1
  FROM public.workspace_credit_pack_purchases AS purchase
  WHERE purchase.id IN (
    SELECT draw.pack_purchase_id
    FROM private.ai_credit_reservation_pack_draws AS draw
    WHERE draw.reservation_id = v_reservation.id
  )
  ORDER BY purchase.id
  FOR UPDATE;
  SELECT * INTO v_reservation
  FROM private.ai_credit_reservations
  WHERE id = v_session.reservation_id
  FOR UPDATE;
  SELECT * INTO v_session
  FROM private.ai_live_sessions
  WHERE id = p_live_session_id
  FOR UPDATE;

  IF NOT FOUND OR v_session.user_id IS DISTINCT FROM p_user_id THEN
    RETURN QUERY SELECT false, 0::NUMERIC, 0::NUMERIC, 0::NUMERIC,
      false, 'LIVE_SESSION_NOT_FOUND'::TEXT;
    RETURN;
  END IF;

  -- A closed or expired session never closes (or refunds) a second time.
  IF p_close AND v_session.status <> 'active' THEN
    RETURN QUERY SELECT false, v_session.billed_credits,
      v_session.provider_cost_usd, 0::NUMERIC, false,
      'RESERVATION_NOT_ACTIVE'::TEXT;
    RETURN;
  END IF;

  -- A report on a closed or expired session accepts no usage and reports the
  -- session as closed, so the caller stops.
  IF v_session.status <> 'active' THEN
    RETURN QUERY SELECT true, v_session.billed_credits,
      v_session.provider_cost_usd,
      greatest(v_session.reserved_credits - v_session.billed_credits, 0),
      true, NULL::TEXT;
    RETURN;
  END IF;

  IF p_sequence <= v_session.last_sequence THEN
    RETURN QUERY SELECT true, v_session.billed_credits,
      v_session.provider_cost_usd,
      greatest(v_session.reserved_credits - v_session.billed_credits, 0),
      false, NULL::TEXT;
    RETURN;
  END IF;

  IF least(
    v_input_text, v_input_audio, v_input_image, v_input_video,
    v_output_text, v_output_audio, v_thinking, v_search
  ) < 0 OR greatest(
    v_input_text, v_input_audio, v_input_image, v_input_video,
    v_output_text, v_output_audio, v_thinking
  ) > 100000000 OR v_search > 10000 THEN
    RETURN QUERY SELECT false, v_session.billed_credits,
      v_session.provider_cost_usd,
      greatest(v_session.reserved_credits - v_session.billed_credits, 0),
      false, 'INVALID_USAGE'::TEXT;
    RETURN;
  END IF;

  IF v_input_text < v_session.input_text_tokens
    OR v_input_audio < v_session.input_audio_tokens
    OR v_input_image < v_session.input_image_tokens
    OR v_input_video < v_session.input_video_tokens
    OR v_output_text < v_session.output_text_tokens
    OR v_output_audio < v_session.output_audio_tokens
    OR v_thinking < v_session.thinking_tokens
    OR v_search < v_session.search_queries THEN
    RETURN QUERY SELECT false, v_session.billed_credits,
      v_session.provider_cost_usd,
      greatest(v_session.reserved_credits - v_session.billed_credits, 0),
      false, 'USAGE_REGRESSION'::TEXT;
    RETURN;
  END IF;

  SELECT * INTO v_price
  FROM private.ai_live_model_prices
  WHERE id = v_session.pricing_id;

  v_cost :=
    (v_input_text * v_price.input_text_per_million / 1000000) +
    (v_input_audio * v_price.input_audio_per_million / 1000000) +
    ((v_input_image + v_input_video) * v_price.input_image_video_per_million / 1000000) +
    ((v_output_text + v_thinking) * v_price.output_text_per_million / 1000000) +
    (v_output_audio * v_price.output_audio_per_million / 1000000) +
    (v_search * v_price.search_per_query);

  SELECT coalesce(allocation.markup_multiplier, 1) INTO v_markup
  FROM public.ai_credit_plan_allocations AS allocation
  WHERE allocation.tier = public._resolve_workspace_tier(v_session.billing_ws_id)
    AND allocation.is_active
  LIMIT 1;

  v_credits := CASE
    WHEN v_cost <= 0 THEN 0
    ELSE greatest(1, (v_cost / 0.0001) * coalesce(v_markup, 1))
  END;
  v_credits := least(v_credits, v_session.reserved_credits);
  v_charged_cost := v_cost;

  -- Usage of a direct-token session is reported by the client, so every close
  -- of a session whose token the server issued bills at least the elapsed
  -- audio-input time, measured from server timestamps: from the token issue
  -- to the close or the session expiry, whichever is earlier, and never less
  -- than 30 seconds. Honest usage above the floor is billed unchanged. A
  -- session without the token mark is relayed by the server, which observes
  -- its usage itself, and bills that usage with no floor.
  IF p_close AND v_session.token_issued_at IS NOT NULL THEN
    v_floor_seconds := greatest(
      30,
      extract(epoch FROM (
        least(now(), v_session.expires_at)
        - coalesce(v_session.token_issued_at, v_session.created_at)
      ))
    );
    v_floor_cost := v_floor_seconds
      * v_price.audio_input_tokens_per_second
      * v_price.input_audio_per_million / 1000000;
    v_floor_credits := CASE
      WHEN v_floor_cost <= 0 THEN 0
      ELSE greatest(1, (v_floor_cost / 0.0001) * coalesce(v_markup, 1))
    END;
    v_floor_credits := least(v_floor_credits, v_session.reserved_credits);
    IF v_floor_credits > v_credits THEN
      v_credits := v_floor_credits;
      v_charged_cost := greatest(v_cost, v_floor_cost);
      v_floor_applied := true;
    END IF;
  END IF;

  UPDATE private.ai_live_sessions
  SET
    last_sequence = p_sequence,
    billed_credits = v_credits,
    provider_cost_usd = v_cost,
    input_text_tokens = v_input_text,
    input_audio_tokens = v_input_audio,
    input_image_tokens = v_input_image,
    input_video_tokens = v_input_video,
    output_text_tokens = v_output_text,
    output_audio_tokens = v_output_audio,
    thinking_tokens = v_thinking,
    search_queries = v_search,
    updated_at = now()
  WHERE id = v_session.id;

  IF p_close THEN
    -- The balance, packs and reservation are already locked above.
    IF v_reservation.status <> 'reserved' THEN
      RETURN QUERY SELECT false, v_credits, v_cost,
        greatest(v_session.reserved_credits - v_credits, 0),
        false, 'RESERVATION_NOT_ACTIVE'::TEXT;
      RETURN;
    END IF;

    -- Unused credits return in reverse draw order: packs, then included.
    v_refund := greatest(v_reservation.amount - v_credits, 0);
    v_pack_refund := private.refund_ai_credit_reservation_packs(
      v_reservation.id, v_refund
    );
    v_pack_consumed := greatest(v_reservation.pack_amount - v_pack_refund, 0);
    UPDATE public.workspace_ai_credit_balances
    SET total_used = greatest(total_used - (v_refund - v_pack_refund), 0),
        updated_at = now()
    WHERE id = v_balance.id;

    UPDATE private.ai_credit_reservations
    SET
      amount = CASE WHEN v_credits > 0 THEN v_credits ELSE amount END,
      status = CASE WHEN v_credits > 0 THEN 'committed' ELSE 'released' END,
      committed_at = CASE WHEN v_credits > 0 THEN now() ELSE NULL END,
      released_at = CASE WHEN v_credits = 0 THEN now() ELSE NULL END,
      metadata = coalesce(metadata, '{}'::JSONB) || jsonb_build_object(
        'live_session_id', v_session.id,
        'provider_cost_usd', v_charged_cost,
        'reported_cost_usd', v_cost,
        'floor_applied', v_floor_applied,
        'floor_seconds', v_floor_seconds,
        'pricing_id', v_session.pricing_id,
        'usage', p_usage,
        'pack_credits', v_pack_consumed
      ),
      updated_at = now()
    WHERE id = v_reservation.id;

    IF v_credits > 0 THEN
      INSERT INTO public.ai_credit_transactions (
        ws_id, user_id, balance_id, transaction_type, amount, cost_usd,
        model_id, feature, input_tokens, output_tokens, reasoning_tokens,
        search_count, metadata
      ) VALUES (
        v_reservation.ws_id, v_session.user_id, v_balance.id, 'deduction',
        -v_credits, v_charged_cost, 'google/' || v_session.model_id, 'voice_live',
        least(v_input_text + v_input_audio + v_input_image + v_input_video, 2147483647)::INTEGER,
        least(v_output_text + v_output_audio, 2147483647)::INTEGER,
        least(v_thinking, 2147483647)::INTEGER,
        v_search,
        coalesce(v_reservation.metadata, '{}'::jsonb) || jsonb_build_object(
          'live_session_id', v_session.id,
          'pricing_id', v_session.pricing_id,
          'usage', p_usage,
          'reported_cost_usd', v_cost,
          'floor_applied', v_floor_applied,
          'floor_seconds', v_floor_seconds,
          'included_credits', v_credits - v_pack_consumed,
          'pack_credits', v_pack_consumed
        )
      );
    END IF;

    UPDATE private.ai_live_sessions
    SET status = CASE WHEN expires_at <= now() THEN 'expired' ELSE 'closed' END,
        closed_at = now(), updated_at = now()
    WHERE id = v_session.id;
  END IF;

  RETURN QUERY SELECT true, v_credits, v_cost,
    greatest(v_session.reserved_credits - v_credits, 0),
    p_close, NULL::TEXT;
END;
$$;


-- Expiry sweep. A session is settled when its token expiry has passed or when
-- the reservation behind it has reached its TTL. A direct-token session settles
-- through the floor, so the reservation release never refunds its hold in full.
CREATE OR REPLACE FUNCTION private.expire_ai_live_sessions(p_balance_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, private, public, pg_temp
AS $$
DECLARE
  v_session private.ai_live_sessions%ROWTYPE;
BEGIN
  FOR v_session IN
    SELECT session.*
    FROM private.ai_live_sessions AS session
    JOIN private.ai_credit_reservations AS reservation
      ON reservation.id = session.reservation_id
    WHERE reservation.balance_id = p_balance_id
      AND reservation.status = 'reserved'
      AND session.status = 'active'
      AND (
        session.expires_at <= now()
        OR reservation.expires_at <= now()
      )
    ORDER BY session.created_at
  LOOP
    PERFORM * FROM private.settle_ai_live_session(
      v_session.id,
      v_session.user_id,
      v_session.last_sequence + 1,
      jsonb_build_object(
        'inputTextTokens', v_session.input_text_tokens,
        'inputAudioTokens', v_session.input_audio_tokens,
        'inputImageTokens', v_session.input_image_tokens,
        'inputVideoTokens', v_session.input_video_tokens,
        'outputTextTokens', v_session.output_text_tokens,
        'outputAudioTokens', v_session.output_audio_tokens,
        'thinkingTokens', v_session.thinking_tokens,
        'searchQueries', v_session.search_queries
      ),
      true
    );
  END LOOP;
END;
$$;

-- Records that a token was issued for a session. Called by the server once
-- the provider token exists and before it is returned to the client or
-- relay. Returns false when the session is not active or not the caller's.
CREATE FUNCTION private.mark_ai_live_token_issued(
  p_live_session_id UUID,
  p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  UPDATE private.ai_live_sessions
  SET token_issued_at = coalesce(token_issued_at, now()), updated_at = now()
  WHERE id = p_live_session_id
    AND user_id = p_user_id
    AND status = 'active';
  RETURN FOUND;
END;
$$;

-- Server-side abort for a failed mint. It releases the whole hold at zero
-- credits only while the server has no record of a token for the session;
-- once a token was issued it refuses, and the session settles through the
-- floor like any other. The decision rests on the session row read under
-- lock, never on the request.
CREATE FUNCTION private.abort_ai_live_session(
  p_live_session_id UUID,
  p_user_id UUID
)
RETURNS TABLE (
  success BOOLEAN,
  billed_credits NUMERIC,
  closed BOOLEAN,
  error_code TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_session private.ai_live_sessions%ROWTYPE;
  v_reservation private.ai_credit_reservations%ROWTYPE;
  v_balance public.workspace_ai_credit_balances%ROWTYPE;
  v_refund NUMERIC;
  v_pack_refund NUMERIC;
  v_pack_consumed NUMERIC;
BEGIN
  SELECT * INTO v_session
  FROM private.ai_live_sessions
  WHERE id = p_live_session_id;
  IF NOT FOUND OR v_session.user_id IS DISTINCT FROM p_user_id THEN
    RETURN QUERY SELECT false, 0::NUMERIC, false, 'LIVE_SESSION_NOT_FOUND'::TEXT;
    RETURN;
  END IF;
  SELECT * INTO v_reservation
  FROM private.ai_credit_reservations
  WHERE id = v_session.reservation_id;

  -- Same lock order as settlement: balance, packs by id, reservation, session.
  SELECT * INTO v_balance
  FROM public.workspace_ai_credit_balances
  WHERE id = v_reservation.balance_id
  FOR UPDATE;
  PERFORM 1
  FROM public.workspace_credit_pack_purchases AS purchase
  WHERE purchase.id IN (
    SELECT draw.pack_purchase_id
    FROM private.ai_credit_reservation_pack_draws AS draw
    WHERE draw.reservation_id = v_reservation.id
  )
  ORDER BY purchase.id
  FOR UPDATE;
  SELECT * INTO v_reservation
  FROM private.ai_credit_reservations
  WHERE id = v_session.reservation_id
  FOR UPDATE;
  SELECT * INTO v_session
  FROM private.ai_live_sessions
  WHERE id = p_live_session_id
  FOR UPDATE;

  IF NOT FOUND OR v_session.user_id IS DISTINCT FROM p_user_id THEN
    RETURN QUERY SELECT false, 0::NUMERIC, false, 'LIVE_SESSION_NOT_FOUND'::TEXT;
    RETURN;
  END IF;
  IF v_session.status <> 'active' OR v_reservation.status <> 'reserved' THEN
    RETURN QUERY SELECT false, v_session.billed_credits, false,
      'RESERVATION_NOT_ACTIVE'::TEXT;
    RETURN;
  END IF;
  IF v_session.token_issued_at IS NOT NULL THEN
    RETURN QUERY SELECT false, v_session.billed_credits, false,
      'TOKEN_ISSUED'::TEXT;
    RETURN;
  END IF;

  v_refund := greatest(v_reservation.amount, 0);
  v_pack_refund := private.refund_ai_credit_reservation_packs(
    v_reservation.id, v_refund
  );
  v_pack_consumed := greatest(v_reservation.pack_amount - v_pack_refund, 0);
  UPDATE public.workspace_ai_credit_balances
  SET total_used = greatest(total_used - (v_refund - v_pack_refund), 0),
      updated_at = now()
  WHERE id = v_balance.id;

  UPDATE private.ai_credit_reservations
  SET
    status = 'released',
    released_at = now(),
    metadata = coalesce(metadata, '{}'::JSONB) || jsonb_build_object(
      'live_session_id', v_session.id,
      'aborted', 'token_never_issued',
      'pack_credits', v_pack_consumed
    ),
    updated_at = now()
  WHERE id = v_reservation.id;

  UPDATE private.ai_live_sessions
  SET status = 'closed', closed_at = now(), updated_at = now()
  WHERE id = v_session.id;

  RETURN QUERY SELECT true, 0::NUMERIC, true, NULL::TEXT;
END;
$$;

REVOKE ALL ON FUNCTION private.mark_ai_live_token_issued(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.mark_ai_live_token_issued(UUID, UUID)
  TO service_role;
REVOKE ALL ON FUNCTION private.abort_ai_live_session(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.abort_ai_live_session(UUID, UUID)
  TO service_role;
REVOKE ALL ON FUNCTION private.settle_ai_live_session(UUID, UUID, INTEGER, JSONB, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.settle_ai_live_session(UUID, UUID, INTEGER, JSONB, BOOLEAN)
  TO service_role;
REVOKE ALL ON FUNCTION private.expire_ai_live_sessions(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.expire_ai_live_sessions(UUID)
  TO service_role;

-- One-time cleanup of Live sessions that are still active after their token
-- expiry. A session whose reservation is still held settles and closes,
-- exactly as the expiry sweep would: a session carrying the token mark settles
-- through the floor, any other session at the usage it reported. A session
-- whose reservation was already released has no hold left to settle against;
-- it is closed without a new charge. Each call handles at most p_limit
-- sessions, oldest expiry first, so a rerun finds only sessions left over by
-- the limit and changes nothing once none remain. The function runs once at
-- the end of this migration and is dropped right after.
-- tuturuuu: no-grant (internal)
CREATE FUNCTION private.close_stale_ai_live_sessions(p_limit INTEGER DEFAULT 1000)
RETURNS TABLE (
  settled INTEGER,
  closed_without_charge INTEGER
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_session RECORD;
  v_settled INTEGER := 0;
  v_closed INTEGER := 0;
  v_result RECORD;
BEGIN
  FOR v_session IN
    SELECT
      session.id,
      session.user_id,
      session.last_sequence,
      session.input_text_tokens,
      session.input_audio_tokens,
      session.input_image_tokens,
      session.input_video_tokens,
      session.output_text_tokens,
      session.output_audio_tokens,
      session.thinking_tokens,
      session.search_queries,
      reservation.status AS reservation_status
    FROM private.ai_live_sessions AS session
    JOIN private.ai_credit_reservations AS reservation
      ON reservation.id = session.reservation_id
    WHERE session.status = 'active'
      AND session.expires_at < now()
    ORDER BY session.expires_at, session.id
    LIMIT greatest(coalesce(p_limit, 0), 0)
  LOOP
    IF v_session.reservation_status = 'reserved' THEN
      SELECT * INTO v_result FROM private.settle_ai_live_session(
        v_session.id,
        v_session.user_id,
        v_session.last_sequence + 1,
        jsonb_build_object(
          'inputTextTokens', v_session.input_text_tokens,
          'inputAudioTokens', v_session.input_audio_tokens,
          'inputImageTokens', v_session.input_image_tokens,
          'inputVideoTokens', v_session.input_video_tokens,
          'outputTextTokens', v_session.output_text_tokens,
          'outputAudioTokens', v_session.output_audio_tokens,
          'thinkingTokens', v_session.thinking_tokens,
          'searchQueries', v_session.search_queries
        ),
        true
      );
      IF coalesce(v_result.success, false) THEN
        v_settled := v_settled + 1;
      END IF;
    ELSE
      UPDATE private.ai_live_sessions
      SET status = 'expired', closed_at = now(), updated_at = now()
      WHERE id = v_session.id AND status = 'active';
      IF FOUND THEN
        v_closed := v_closed + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN QUERY SELECT v_settled, v_closed;
END;
$$;

REVOKE ALL ON FUNCTION private.close_stale_ai_live_sessions(INTEGER)
  FROM PUBLIC, anon, authenticated;

SELECT * FROM private.close_stale_ai_live_sessions(1000);

DROP FUNCTION private.close_stale_ai_live_sessions(INTEGER);
