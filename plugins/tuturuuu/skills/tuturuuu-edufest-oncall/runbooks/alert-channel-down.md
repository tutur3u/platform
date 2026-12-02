# An alert channel is failing

Scenario `alert-channel-down`.

## Symptoms

Two failed deliveries in a row to one sink (`mira`, `owner` or `whatsapp`). The other sinks still deliver.

## Check

1. `ttr edufest sentinel status` — `router.failures` and the outbox.

## Fix

1. Owner inbox down: send the open critical alerts to the owner thread yourself.
2. WhatsApp down or capped: the owner still gets the inbox alert; do not try another WhatsApp path (hourly provider caps).
3. Mira desk down: the owner gets this alert directly; the fleet picks up on-call.

## Verify

- Failures back to 0 on the next delivery.

## Rollback

- None.
