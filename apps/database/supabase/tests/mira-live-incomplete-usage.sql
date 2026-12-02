BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(4);

-- A Live session whose usage coverage has a gap (for example, a room voice
-- pause that closed before the reply's usage frame) settles with
-- `incomplete` in its usage. The closing settlement must keep that flag on
-- the durable reservation and credit transaction records.
CREATE TEMP TABLE incomplete_live_context AS
SELECT wm.user_id, wm.ws_id
FROM public.workspace_members AS wm
ORDER BY wm.created_at
LIMIT 1;

CREATE TEMP TABLE incomplete_live_start AS
SELECT started.*, context.user_id, context.ws_id
FROM incomplete_live_context AS context
CROSS JOIN LATERAL private.begin_ai_live_session(
  context.user_id,
  context.ws_id,
  context.ws_id,
  'gemini-3.1-flash-live-preview',
  now() + interval '5 minutes'
) AS started;

CREATE TEMP TABLE incomplete_live_close AS
SELECT closed.*
FROM incomplete_live_start AS started
CROSS JOIN LATERAL private.settle_ai_live_session(
  started.live_session_id, started.user_id, 1,
  jsonb_build_object(
    'inputTextTokens', 1000, 'inputAudioTokens', 0,
    'inputImageTokens', 0, 'inputVideoTokens', 0,
    'outputTextTokens', 0, 'outputAudioTokens', 40,
    'thinkingTokens', 0, 'searchQueries', 0,
    'incomplete', true
  ), true
) AS closed;

SELECT ok(
  (SELECT success AND closed AND billed_credits > 0
    FROM incomplete_live_close),
  'An incomplete usage report still settles and closes the session'
);
SELECT results_eq(
  $$SELECT reservation.metadata -> 'usage' ->> 'incomplete'
    FROM private.ai_credit_reservations AS reservation
    JOIN incomplete_live_start AS started
      ON started.reservation_id = reservation.id$$,
  ARRAY['true'::TEXT],
  'The committed reservation records the usage coverage gap'
);
SELECT results_eq(
  $$SELECT txn.metadata -> 'usage' ->> 'incomplete'
    FROM public.ai_credit_transactions AS txn
    JOIN incomplete_live_start AS started
      ON txn.metadata ->> 'live_session_id' = started.live_session_id::TEXT$$,
  ARRAY['true'::TEXT],
  'The credit transaction records the usage coverage gap'
);
SELECT results_eq(
  $$SELECT (txn.metadata -> 'usage' ->> 'outputAudioTokens')::BIGINT
    FROM public.ai_credit_transactions AS txn
    JOIN incomplete_live_start AS started
      ON txn.metadata ->> 'live_session_id' = started.live_session_id::TEXT$$,
  ARRAY[40::BIGINT],
  'The usage reported before the gap is still billed'
);

SELECT * FROM finish();
ROLLBACK;
