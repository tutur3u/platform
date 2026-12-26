import {
  BILL_SPLIT_PROOF_MAX_BYTES,
  buildBillSplitShareUrl,
  computeBillSplitLedger,
  computeEqualShares,
  computeExactShares,
  computePercentageShares,
  formatBasisPoints,
  formatBillSplitMinor,
  MAX_BILL_SPLIT_MINOR,
  parseBillSplitBasisPoints,
  parseBillSplitPositiveMinor,
  parseBillSplitShareMinor,
  validateBillSplitProof,
} from './splitLogic';

describe('splitLogic exact minor-unit math and rules', () => {
  test('parses typed amounts and basis points through the shared parser for both comma and dot', () => {
    expect(parseBillSplitPositiveMinor('100,50', 'USD', 'en')).toBe(10050n);
    expect(parseBillSplitPositiveMinor('100.50', 'USD', 'en')).toBe(10050n);
    expect(parseBillSplitPositiveMinor('100,50', 'USD', 'vi')).toBe(10050n);
    expect(parseBillSplitPositiveMinor('100.50', 'USD', 'vi')).toBe(10050n);
    expect(parseBillSplitPositiveMinor('1.250.000', 'VND', 'vi')).toBe(
      1250000n
    );
    expect(parseBillSplitPositiveMinor('50.000', 'VND', 'vi')).toBe(50000n);
    expect(parseBillSplitPositiveMinor('50,000', 'VND', 'en')).toBe(50000n);
    // VND has 0 decimals, so both 50.000 and 50,000 mean 50000 in both languages.
    expect(parseBillSplitPositiveMinor('50.000', 'VND', 'en')).toBe(50000n);
    expect(parseBillSplitPositiveMinor('50,000', 'VND', 'vi')).toBe(50000n);
    expect(parseBillSplitShareMinor('50.000', 'VND', 'en')).toBe(50000n);
    // Pasted grouped USD amounts work in both languages.
    expect(parseBillSplitPositiveMinor('1.250,50', 'USD', 'en')).toBe(125050n);
    expect(parseBillSplitPositiveMinor('1,250.50', 'USD', 'vi')).toBe(125050n);
    // Ambiguous 1-vs-1,000 amounts in 2-decimal currencies are refused, never guessed.
    expect(parseBillSplitPositiveMinor('1.250', 'USD', 'en')).toBeNull();
    expect(parseBillSplitPositiveMinor('1,000', 'USD', 'vi')).toBeNull();
    expect(parseBillSplitShareMinor('1.250', 'USD', 'en')).toBeNull();
    expect(parseBillSplitShareMinor('1,000', 'USD', 'vi')).toBeNull();
    // Explicit minorDigits override is honored for parsing and formatting.
    expect(parseBillSplitPositiveMinor('10', 'USD', 'en', 0)).toBe(10n);
    expect(parseBillSplitPositiveMinor('10.5', 'USD', 'en', 0)).toBeNull();
    expect(parseBillSplitPositiveMinor('1.234', 'USD', 'en', 3)).toBe(1234n);
    expect(formatBillSplitMinor(10n, 'USD', 0)).toBe('$10');
    expect(formatBillSplitMinor(1234n, 'USD', 3)).toBe('$1.234');
    expect(parseBillSplitPositiveMinor('500.5', 'VND', 'en')).toBeNull();
    expect(parseBillSplitPositiveMinor('0', 'USD', 'en')).toBeNull();
    expect(parseBillSplitPositiveMinor('-10', 'USD', 'en')).toBeNull();
    expect(parseBillSplitPositiveMinor('10+5', 'USD', 'en')).toBeNull();
    expect(
      parseBillSplitPositiveMinor(
        (MAX_BILL_SPLIT_MINOR + 1n).toString(),
        'VND',
        'en'
      )
    ).toBeNull();

    expect(parseBillSplitShareMinor('0', 'USD', 'en')).toBe(0n);
    expect(parseBillSplitShareMinor('1,25', 'USD', 'en')).toBe(125n);
    expect(parseBillSplitBasisPoints('25,25', 'en')).toBe(2525n);
    expect(parseBillSplitBasisPoints('74.75', 'vi')).toBe(7475n);
    expect(parseBillSplitBasisPoints('100.01', 'en')).toBeNull();
    expect(parseBillSplitBasisPoints('33.333', 'en')).toBeNull();
    expect(formatBasisPoints(2525n)).toBe('25.25%');
    expect(formatBasisPoints(1000n)).toBe('10%');
    expect(formatBasisPoints(1n)).toBe('0.01%');
  });

  test('equal shares match server compareId order even when ids differ from insertion order', () => {
    // Insertion order is linh, minh, hoa; lexicographical id order is hoa < linh < minh.
    const usdShares = computeEqualShares(1000n, ['linh', 'minh', 'hoa']);
    expect(usdShares).toEqual([
      {
        participantId: 'linh',
        amountMinor: 333n,
        carriesRemainder: false,
        remainderMinor: 0n,
      },
      {
        participantId: 'minh',
        amountMinor: 333n,
        carriesRemainder: false,
        remainderMinor: 0n,
      },
      {
        participantId: 'hoa',
        amountMinor: 334n,
        carriesRemainder: true,
        remainderMinor: 1n,
      },
    ]);
    const total = usdShares.reduce((acc, row) => acc + row.amountMinor, 0n);
    expect(total).toBe(1000n);

    const vndShares = computeEqualShares(100000n, ['linh', 'minh', 'hoa']);
    expect(vndShares.map((s) => s.amountMinor)).toEqual([
      33333n,
      33333n,
      33334n,
    ]);
    expect(vndShares.map((s) => s.carriesRemainder)).toEqual([
      false,
      false,
      true,
    ]);
  });

  test('exact shares report exact mismatch amount and reject invalid totals', () => {
    const shortRes = computeExactShares(
      125n,
      ['linh', 'minh'],
      { linh: '0', minh: '1.24' },
      'USD',
      'en'
    );
    expect(shortRes.ok).toBe(false);
    expect(shortRes.diffMinor).toBe(-1n);

    const overRes = computeExactShares(
      125n,
      ['linh', 'minh'],
      { linh: '0.50', minh: '1.00' },
      'USD',
      'en'
    );
    expect(overRes.ok).toBe(false);
    expect(overRes.diffMinor).toBe(25n);

    const exactRes = computeExactShares(
      125n,
      ['linh', 'minh'],
      { linh: '0', minh: '1,25' },
      'USD',
      'en'
    );
    expect(exactRes.ok).toBe(true);
    expect(exactRes.diffMinor).toBe(0n);
    expect(exactRes.shares.map((s) => s.amountMinor)).toEqual([0n, 125n]);
  });

  test('percentage shares enforce exact 100.00% and distribute leftover units accurately', () => {
    const shortPct = computePercentageShares(
      1000n,
      ['linh', 'minh'],
      { linh: '25,25', minh: '74.74' },
      'en'
    );
    expect(shortPct.ok).toBe(false);
    expect(shortPct.diffBasisPoints).toBe(-1n);

    const validPct = computePercentageShares(
      1000n,
      ['linh', 'minh', 'hoa'],
      { linh: '33.34', minh: '33.33', hoa: '33.33' },
      'en'
    );
    expect(validPct.ok).toBe(true);
    const sum = validPct.shares.reduce((acc, s) => acc + s.amountMinor, 0n);
    expect(sum).toBe(1000n);
    expect(validPct.shares.some((s) => s.carriesRemainder)).toBe(true);

    // Tied remainders break by lexicographical participantId (a-id < z-id), not insertion order.
    const tiedPct = computePercentageShares(
      1n,
      ['z-id', 'a-id'],
      { 'z-id': '50', 'a-id': '50' },
      'en'
    );
    expect(tiedPct.ok).toBe(true);
    expect(tiedPct.shares).toEqual([
      {
        participantId: 'z-id',
        amountMinor: 0n,
        carriesRemainder: false,
        remainderMinor: 0n,
        basisPoints: 5000n,
      },
      {
        participantId: 'a-id',
        amountMinor: 1n,
        carriesRemainder: true,
        remainderMinor: 1n,
        basisPoints: 5000n,
      },
    ]);
  });

  test('never mixes currencies in ledger computation', () => {
    const shares = computeEqualShares(1000n, ['linh', 'minh']);
    expect(
      computeBillSplitLedger({
        splitCurrency: 'USD',
        expenseCurrency: 'VND',
        totalMinor: 1000n,
        payerId: 'linh',
        participantIds: ['linh', 'minh'],
        shares,
      })
    ).toBeNull();

    const validLedger = computeBillSplitLedger({
      splitCurrency: 'USD',
      expenseCurrency: 'usd',
      totalMinor: 1000n,
      payerId: 'linh',
      participantIds: ['linh', 'minh'],
      shares,
    });
    expect(validLedger?.settlement.transfers).toEqual([
      { from: 'minh', to: 'linh', amountMinor: 500n },
    ]);
  });

  test('validates proof image formats and 256 KB ceiling, and enforces https share URLs', () => {
    expect(
      validateBillSplitProof({
        fileName: 'receipt.png',
        contentType: 'image/png',
        sizeBytes: 1024,
        base64: 'AAAA',
      })
    ).not.toBeNull();
    expect(
      validateBillSplitProof({
        fileName: 'receipt.png',
        contentType: 'image/png',
        sizeBytes: BILL_SPLIT_PROOF_MAX_BYTES + 1,
        base64: 'AAAA',
      })
    ).toBeNull();
    expect(
      validateBillSplitProof({
        fileName: 'receipt.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1024,
        base64: 'AAAA',
      })
    ).toBeNull();

    expect(
      buildBillSplitShareUrl({
        locale: 'en',
        workspaceId: 'ws-demo',
        splitId: 'split-1',
      })
    ).toBe('https://tuturuuu.com/en/ws-demo/finance/bill-splits/split-1');
    expect(
      buildBillSplitShareUrl({
        locale: 'en',
        workspaceId: 'ws-demo',
        splitId: 'split-1',
        participantId: 'p-1',
      })
    ).toBe(
      'https://tuturuuu.com/en/ws-demo/finance/bill-splits/split-1/participants/p-1'
    );
    expect(
      buildBillSplitShareUrl({
        locale: 'en',
        workspaceId: 'ws-demo',
        splitId: 'split-1',
        settlement: true,
      })
    ).toBe(
      'https://tuturuuu.com/en/ws-demo/finance/bill-splits/split-1/settlement'
    );
    expect(
      buildBillSplitShareUrl({
        origin: 'http://tuturuuu.com',
        locale: 'en',
        workspaceId: 'ws-demo',
        splitId: 'split-1',
      })
    ).toBeNull();
    expect(
      buildBillSplitShareUrl({
        origin: 'javascript:alert(1)',
        locale: 'en',
        workspaceId: 'ws-demo',
        splitId: 'split-1',
      })
    ).toBeNull();
  });
});
