import type { HelpTopic } from './help-format';

export const financeTransfersHelp: HelpTopic = {
  examples: [
    'ttr finance transfers create --from-wallet <wallet-id> --to-wallet <wallet-id> --amount 150000 --taken-at 2026-05-09',
    'ttr finance transfers update --from-transaction <tx-id> --to-transaction <tx-id> --from-wallet <wallet-id> --to-wallet <wallet-id> --amount 150000 --taken-at 2026-05-09',
    'ttr finance transfers migrate --from-transaction <tx-id> --to-transaction <tx-id> --from-wallet <wallet-id> --to-wallet <wallet-id> --amount 150000 --taken-at 2026-05-09',
  ],
  options: [
    '--from-wallet <id>          origin wallet id',
    '--to-wallet <id>            destination wallet id',
    '--from-transaction <id>     origin transaction id for update/migrate',
    '--to-transaction <id>       destination transaction id for update/migrate',
    '--amount <number>           source amount; source transaction is stored negative',
    '--destination-amount <num>  destination amount for cross-currency transfers',
    '--taken-at <date/time>      transfer date/time; local values use --timezone',
    '--timezone <iana>           timezone for date-only/local date-time inputs',
    '--description <text>        transfer description',
    '--tags <ids>                comma-separated tag ids',
    '--report-opt-in <boolean>   include in reports',
    '--json-payload <json>       explicit payload override',
    '--json                      print machine-readable JSON',
  ],
  usage: 'ttr finance transfers [create|update|migrate] [options]',
};
