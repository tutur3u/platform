create index concurrently if not exists mail_inbound_jobs_receipt_recipients_idx
  on private.mail_inbound_jobs using gin (receipt_recipients);
