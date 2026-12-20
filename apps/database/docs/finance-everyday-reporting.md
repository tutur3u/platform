# Everyday reporting permissions

Migration 20261220110000 replaces broad category INSERT and UPDATE privileges with grants on the existing columns. New columns added to public.transaction_categories are **not writable by authenticated clients unless explicitly granted**. Decide access separately for each future column. Keep both reporting flags server-writable only. Row-level security continues to govern the legacy columns.

The Finance API requires manage_finance in addition to the category create or update permission for a reporting default. Existing transactions inherit the current category setting unless an individual override forces everyday or one-off. A null override restores inheritance. Transfers never participate in either group.

Recover an older app by reverting the application only. Leave the additive columns, classification data, restricted grants and private RPC intact. Replaying the migration must keep the flags and the previous category privileges. The older app combines one-off and everyday amounts, so inform users before reverting.
