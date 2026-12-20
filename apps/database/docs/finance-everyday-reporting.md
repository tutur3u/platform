# Everyday reporting permissions

Migration 20261220110000 preserves the existing category grants and row-level security. Member imports can still create and edit ordinary categories. A private trigger checks the current database role. It rejects inserts by anon and authenticated with a reporting default other than false, and rejects changes to that field on update. PostgreSQL supplies false when an insert omits the field. An explicit false has the same effect. Table grants can also cover future columns, so review each new sensitive field separately.

The Finance API requires manage_finance in addition to the category create or update permission for a reporting default. Existing transactions inherit the current category setting unless an individual override forces everyday or one-off. A null override restores inheritance. Transfers never participate in either group. The authenticated HTTP handlers check permissions before sending writes through the service client. Direct client writes to wallet transactions remain revoked.

Recover an older app by reverting the application only. Leave the additive columns, classification data, trigger, wallet restrictions and private RPC intact. Replaying the migration must keep the flags and the previous category privileges. The older app combines one-off and everyday amounts, so inform users before reverting.
