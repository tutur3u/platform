import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cellNote,
  resultNotes,
} from '../pages/src/ui/office/sheets/cell-notes.ts';
import {
  cellDoubt,
  cellNumber,
} from '../pages/src/ui/office/sheets/cell-number.ts';

test('zeros at the end belong to a number', () => {
  for (const [source, value] of [
    ['12.50', 12.5],
    ['10.00', 10],
    ['1.0', 1],
    ['-3.20', -3.2],
    ['0.10', 0.1],
    ['1500000', 1_500_000],
    ['-0', 0],
  ] as const) {
    assert.equal(cellNumber(source), value, source);
    assert.equal(cellDoubt(source), undefined, source);
  }
});

test('an amount that is not counted is marked, and never guessed', () => {
  for (const source of [
    '12,50',
    '1.500.000',
    '1,500,000.50',
    '1 500 000',
    '100.000.000 đ',
    '$1,200',
    '50%',
    '+5',
    '.5',
    '5.',
    ' 12',
    '1234567890123456',
  ]) {
    assert.equal(cellNumber(source), null, source);
    assert.equal(cellDoubt(source), 'notCounted', source);
  }
});

test('a point before three digits counts as decimals and says so', () => {
  assert.equal(cellNumber('1.500'), 1.5);
  assert.equal(cellDoubt('1.500'), 'point');
  assert.equal(cellDoubt('-12.345'), 'point');
  assert.equal(cellDoubt('0.125'), undefined);
});

test('words, codes, phone numbers and dates are plain text', () => {
  for (const source of [
    'Tiền nhà',
    '007',
    '0912345678',
    '091 234 567',
    '24.12.2026',
    '24/12/2026',
    '1-2',
    'A1',
    '%',
    '',
  ]) {
    assert.equal(cellNumber(source), null, source);
    assert.equal(cellDoubt(source), undefined, source);
  }
});

test('the note for a point names both readings', () => {
  assert.deepEqual(cellNote('1.500'), {
    is: 'point',
    value: '1.5',
    whole: '1500',
  });
  assert.deepEqual(cellNote('12,50'), { is: 'notCounted' });
  assert.equal(cellNote('12.50'), undefined);
});

test('a result says how many cells below it are not counted', () => {
  const notes = resultNotes([
    {
      name: 'Chi',
      cells: {
        A1: '12,50',
        A2: '3',
        A3: '1.500',
        A4: '=SUM(A1:A3)',
        A5: '=SUM(A2:A2)',
        A6: '=A4+A1',
        A7: '=A7+A1',
        A8: '1,000',
        A9: '=A8',
      },
      literals: { A8: true },
    },
    { name: 'Tong', cells: { A1: '=chi!A6*2', A2: '=A2' } },
  ]);
  const both = { is: 'result', notCounted: 1, point: 1 };
  assert.deepEqual(
    [...notes],
    [
      ['CHI:3:0', both],
      ['CHI:5:0', both],
      ['CHI:6:0', { is: 'result', notCounted: 1, point: 0 }],
      ['TONG:0:0', both],
    ]
  );
});

test('a range beyond the limits is refused before its cells are listed', () => {
  // A small one goes first: without the limit it fails here and never reaches the whole sheet.
  for (const range of ['A1:A5000', 'A1:XFD1048576', 'A1:A9999999999'])
    assert.throws(
      () =>
        resultNotes([
          { name: 'Chi', cells: { A1: '12,50', B1: `=SUM(${range})` } },
        ]),
      RangeError,
      range
    );
});

test('a very long row of digits is looked at quickly', () => {
  const started = performance.now();
  assert.equal(cellDoubt(`${'1'.repeat(200_000)}x`), undefined);
  assert.ok(performance.now() - started < 1000);
});
