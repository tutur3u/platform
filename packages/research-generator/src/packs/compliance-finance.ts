import type { NameFactory } from '../names';
import type { Random } from '../random';
import type { TruthEdge, TruthEntity, TruthFact } from '../truth';

export interface CaseGraph {
  entities: TruthEntity[];
  facts: TruthFact[];
  edges: TruthEdge[];
}

const rulePrefixes = ['AML', 'KYC', 'FX', 'CTR', 'SANC'];
const currencies = ['VND', 'USD', 'EUR'] as const;
const purposes = [
  'consulting fees',
  'equipment import',
  'loan repayment',
  'service retainer',
  'commodity purchase',
];

function isoDate(random: Random, year: number): string {
  const month = random.int(1, 12);
  const day = random.int(1, 28);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function amountFor(random: Random, currency: string): number {
  return currency === 'VND'
    ? random.int(50, 9_000) * 1_000_000
    : random.int(5_000, 950_000);
}

/**
 * Builds one fictional compliance case: a company, its officers, a bank account,
 * outgoing transfers, a regulation, and a filed report flagging one transfer.
 */
export function buildComplianceCase(
  caseId: string,
  random: Random,
  names: NameFactory
): CaseGraph {
  const entities: TruthEntity[] = [];
  const facts: TruthFact[] = [];
  const edges: TruthEdge[] = [];
  const entity = (
    kind: TruthEntity['kind'],
    name: string,
    attributes: TruthEntity['attributes'] = {}
  ) => {
    const created: TruthEntity = {
      id: `${caseId}-e${entities.length + 1}`,
      caseId,
      kind,
      name,
      attributes,
    };
    entities.push(created);
    return created;
  };
  const fact = (
    kind: string,
    claim: string,
    linked: readonly TruthEntity[],
    values: TruthFact['values'],
    relations: readonly [TruthEntity, TruthEntity, string][]
  ) => {
    const created: TruthFact = {
      id: `${caseId}-f${facts.length + 1}`,
      caseId,
      kind,
      claim,
      entityIds: linked.map((entry) => entry.id),
      values,
    };
    facts.push(created);
    for (const [from, to, relation] of relations) {
      edges.push({
        id: `${caseId}-r${edges.length + 1}`,
        caseId,
        fromEntityId: from.id,
        toEntityId: to.id,
        relation,
        factId: created.id,
      });
    }
    return created;
  };

  const year = random.int(2023, 2026);
  const company = entity('organisation', names.organisation());
  const officer = entity('person', names.person(), {
    role: 'compliance officer',
  });
  const director = entity('person', names.person(), { role: 'director' });
  const bank = entity('bank', names.bank());
  const account = entity('account', names.code('', 12), { bankId: bank.id });
  const rule = entity(
    'regulation',
    `${random.pick(rulePrefixes)}-${random.int(100, 999)}`
  );

  fact(
    'officer_of',
    `${officer.name} is the compliance officer of ${company.name}.`,
    [officer, company],
    {},
    [[officer, company, 'compliance_officer_of']]
  );
  fact(
    'director_of',
    `${director.name} is a director of ${company.name}.`,
    [director, company],
    {},
    [[director, company, 'director_of']]
  );
  const opened = isoDate(random, year - 1);
  fact(
    'holds_account',
    `${company.name} holds account ${account.name} at ${bank.name}, opened on ${opened}.`,
    [company, account, bank],
    { opened },
    [
      [company, account, 'holds'],
      [account, bank, 'held_at'],
    ]
  );

  const transferCount = random.int(2, 4);
  const transfers: TruthEntity[] = [];
  for (let index = 0; index < transferCount; index++) {
    const counterparty = entity('organisation', names.organisation());
    const currency = random.pick(currencies);
    const amount = amountFor(random, currency);
    const date = isoDate(random, year);
    const reference = names.code('TX', 8);
    const purpose = random.pick(purposes);
    const transfer = entity('transaction', reference, {
      amount,
      currency,
      date,
      purpose,
    });
    transfers.push(transfer);
    fact(
      'transfer',
      `On ${date}, account ${account.name} paid ${amount} ${currency} to ${counterparty.name} (${reference}) for ${purpose}.`,
      [account, counterparty, transfer],
      { amount, currency, date, reference, purpose },
      [
        [account, transfer, 'sent'],
        [transfer, counterparty, 'received_by'],
      ]
    );
  }

  const flagged = random.pick(transfers);
  const report = entity('report', names.code('STR-', 6));
  const filed = isoDate(random, year);
  fact(
    'filed_report',
    `${company.name} filed report ${report.name} under ${rule.name} on ${filed}.`,
    [company, report, rule],
    { filed },
    [
      [company, report, 'filed'],
      [report, rule, 'under_rule'],
    ]
  );
  fact(
    'flagged',
    `Transaction ${flagged.name} was flagged under ${rule.name} by ${officer.name}.`,
    [flagged, rule, officer],
    {},
    [
      [flagged, rule, 'flagged_under'],
      [officer, flagged, 'flagged'],
    ]
  );
  return { entities, facts, edges };
}
