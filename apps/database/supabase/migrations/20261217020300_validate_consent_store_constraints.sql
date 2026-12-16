-- Validates the constraints 20261217020200 added NOT VALID. VALIDATE takes
-- SHARE UPDATE EXCLUSIVE, so reads and writes continue during the scan.

begin;
set local lock_timeout = '5s';

alter table private.legal_document_acceptances
  validate constraint legal_document_acceptances_user_id_fkey;
alter table private.user_ai_data_consent
  validate constraint user_ai_data_consent_source_check;
alter table private.user_ai_data_consent_events
  validate constraint user_ai_data_consent_events_source_check;
alter table private.user_product_analytics_consent
  validate constraint user_product_analytics_consent_source_check;
alter table private.user_product_analytics_consent_events
  validate constraint user_product_analytics_consent_events_source_check;

commit;
