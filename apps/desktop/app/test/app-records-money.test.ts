import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  plainAmount,
  readMinor,
  showAmount,
  showMoney,
  typedAmount,
  typedMoney,
} from '../src/shared/app-records/money.ts';

test('an amount is an exact whole number, or nothing', () => {
  assert.equal(readMinor('0'), 0);
  assert.equal(readMinor('-1250'), -1250);
  assert.equal(readMinor('9007199254740991'), Number.MAX_SAFE_INTEGER);
  const wrong = [
    '9007199254740992',
    '-0',
    '007',
    '1.5',
    '1e3',
    '',
    ' 1',
    1,
    null,
  ];
  for (const one of wrong) assert.equal(readMinor(one), null, String(one));
});

test('what somebody types is never rounded or guessed', () => {
  assert.equal(typedMoney('1.250.000 ₫', 'VND', 'vi'), '1250000');
  assert.equal(typedMoney('1,250,000', 'VND', 'en'), '1250000');
  assert.equal(typedMoney('$1,250.5', 'USD', 'en'), '125050');
  assert.equal(typedMoney('-12,05', 'USD', 'vi'), '-1205');
  assert.equal(typedMoney('-0.05', 'USD', 'en'), '-5');
  for (const typed of ['', '-', '12.', '1.2.3', '1,25', '12.345', 'abc'])
    assert.equal(typedMoney(typed, 'USD', 'en'), null, typed);
  assert.equal(typedMoney('-$0.05', 'USD', 'en'), '-5');
  assert.equal(typedMoney('$ 5', 'USD', 'en'), '500');
  // The sign stands at one end, and it is the one of this currency.
  for (const typed of ['1$250', '$5$', '1 250', '$', '₫5', '5₫'])
    assert.equal(typedMoney(typed, 'USD', 'en'), null, typed);
  assert.equal(typedMoney('$5', 'VND', 'en'), null);
  // Decimals in đồng, and a point that is no separator of thousands.
  assert.equal(typedMoney('12,5', 'VND', 'vi'), null);
  assert.equal(typedMoney('12.5', 'VND', 'vi'), null);
  assert.equal(typedMoney('99999999999999999', 'VND', 'en'), null);
});

test('money is shown to the last digit, also a sum beyond exact numbers', () => {
  assert.equal(showMoney('125050', 'USD', 'en'), '$1,250.50');
  assert.equal(showMoney('-5', 'USD', 'en'), '-$0.05');
  assert.match(showMoney('1250000', 'VND', 'vi'), /^1\.250\.000\s₫$/);
  assert.match(
    showMoney('90071992547409931', 'VND', 'vi'),
    /^90\.071\.992\.547\.409\.931\s₫$/
  );
  assert.equal(plainAmount('5', 2), '0.05');
  assert.equal(plainAmount('-1250', 0), '-1250');
});

test('a quantity follows the same rules with the digits of its product', () => {
  assert.equal(typedAmount('1.500', 3, 'vi'), '1500000');
  assert.equal(typedAmount('1.500', 3, 'en'), '1500');
  assert.equal(typedAmount('1,5', 0, 'vi'), null);
  assert.equal(showAmount('1500', 3, 'vi'), '1,5');
  assert.equal(showAmount('1500', 3, 'en'), '1.5');
  assert.equal(showAmount('-1500000', 0, 'en'), '-1,500,000');
});
