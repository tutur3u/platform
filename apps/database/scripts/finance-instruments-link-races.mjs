/**
 * Two people saving at the same moment: linking one payment, importing one file,
 * and removing a rate table while a lot is entered on it. `run` answers with what
 * psql prints for one connection, and rejects when the database refuses.
 */
const id = (n) =>
  `16819000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const caller = `'${id(10)}', '${id(1)}'`;

export async function runLinkRaces(run, { productId, rateTableId }) {
  const attempt = (sql) =>
    run(sql).then(
      (stdout) => ({ ok: true, stdout: stdout.trim() }),
      (error) => ({ ok: false, stderr: String(error.stderr || error.message) })
    );
  const count = async (from) => (await run(`select count(*) from ${from};`)).trim();
  const expect = (holds, race, found) => {
    if (!holds) throw new Error(`${race} failed: ${JSON.stringify(found)}`);
    console.log(`ok - ${race}`);
  };
  const lot = (n, date, table) => `private.create_finance_instrument_lot(
    ${caller}, '${id(n)}', '${productId}', 1, date '${date}', '${table}')`;

  // Race 7: one payment of 100,000,000 for two lots of 100,000,000 each
  await run(`select ${lot(1071, '2026-01-01', rateTableId)};`);
  await run(`select ${lot(1072, '2026-01-01', rateTableId)};`);
  await run(`insert into public.wallet_transactions (id, amount, taken_at, wallet_id)
    values ('${id(9071)}', -100000000, '2026-01-01', '${id(102)}');`);
  const link = (n) => `select private.link_finance_instrument_transaction(
    ${caller}, 'purchase_out', array['${id(n)}'::uuid], '${id(9071)}');`;
  const links = await Promise.all([
    attempt(`begin; ${link(1071)} select pg_sleep(0.5); commit;`),
    attempt(`select pg_sleep(0.15); ${link(1072)}`),
  ]);
  expect(
    links[0].ok &&
      !links[1].ok &&
      links[1].stderr.includes('smaller than the entries') &&
      (await count(
        `private.finance_instrument_transactions where transaction_id = '${id(9071)}'`
      )) === '1',
    'Race 7: one payment is not linked to more than it paid for',
    links
  );

  // Race 8: one file saved twice at once
  const file = JSON.stringify({
    lots: [
      {
        line: 'race',
        product: 'cd',
        purchase_date: '2026-01-02',
        quantity: 1,
      },
    ],
    products: [
      {
        currency: 'VND',
        face_value: 100_000_000,
        holding_wallet_id: id(101),
        issuer_name: 'Synthetic Race Bank',
        key: 'cd',
        product_name: 'Synthetic Race CD',
      },
    ],
  });
  const imported = (rest, field) =>
    `select private.import_finance_instruments(${caller}, '${file}'::jsonb${rest})->>'${field}';`;
  const digest = (await run(imported('', 'digest'))).trim();
  const save = imported(`, true, '${digest}'`, 'saved');
  const saves = await Promise.all([
    attempt(`begin; ${save} select pg_sleep(0.5); commit;`),
    attempt(`select pg_sleep(0.15); ${save}`),
  ]);
  expect(
    saves[0].ok &&
      saves[0].stdout.includes('true') &&
      saves[1].ok &&
      saves[1].stdout.includes('false') &&
      (await count(
        `private.finance_instrument_lots where line_label = 'race'`
      )) === '1',
    'Race 8: one file saved twice at once is entered once',
    saves
  );

  // Race 9: a rate table is removed while a lot is entered on it
  const table = (
    await run(`select private.create_finance_rate_table(${caller}, '${productId}',
      date '2028-01-01', null, '[{"min_days":1,"max_days":1830}]'::jsonb,
      '[{"min_amount":0,"max_amount":null}]'::jsonb,
      '[{"band_index":0,"tier_index":0,"annual_rate":8.5}]'::jsonb, 'draft')->>'id';`)
  ).trim();
  const removal = await Promise.all([
    attempt(
      `begin; select ${lot(1073, '2028-01-10', table)}; select pg_sleep(0.5); commit;`
    ),
    attempt(`select pg_sleep(0.15);
      select private.remove_finance_instrument_entry(${caller}, 'rate_table', '${table}', true);`),
  ]);
  expect(
    removal[0].ok &&
      !removal[1].ok &&
      removal[1].stderr.includes('Rate table has lots') &&
      (await count(`private.finance_rate_tables where id = '${table}'`)) === '1',
    'Race 9: a rate table stays when a lot was just entered on it',
    removal
  );
}
