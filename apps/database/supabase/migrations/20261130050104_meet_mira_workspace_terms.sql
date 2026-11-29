-- A workspace audience declaration and acceptance of the Mira terms are recorded together.
-- Existing audience declarations need an explicit confirmation under the current terms.
SET lock_timeout = '5s';

ALTER TABLE private.workspace_mira_audience_attestations
  ADD COLUMN terms_version text;

COMMENT ON COLUMN private.workspace_mira_audience_attestations.terms_version IS
  'Mira workspace terms version accepted by the recorded actor. NULL means no terms acceptance.';

RESET lock_timeout;
