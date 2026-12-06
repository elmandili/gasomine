import { assert } from './errors.js';

/** Parse a decimal string without floating point. No silent truncation. */
export function scaled(value: string, digits: number, allowNegative = false): number {
  assert(typeof value === 'string' && value.length <= 32, 'Enter a valid decimal amount.');
  const expression = allowNegative ? /^-?\d+(?:\.\d+)?$/ : /^\d+(?:\.\d+)?$/;
  assert(expression.test(value.trim()), 'Enter a valid decimal amount.');
  const negative = value.trim().startsWith('-');
  const [whole, fraction = ''] = value.trim().replace('-', '').split('.');
  assert(fraction.length <= digits, `Use no more than ${digits} decimal places.`);
  const result =
    (BigInt(whole) * 10n ** BigInt(digits) + BigInt(fraction.padEnd(digits, '0'))) *
    (negative ? -1n : 1n);
  assert(
    result <= 2_147_483_647n && result >= -2_147_483_647n,
    'Amount exceeds the supported per-record limit.',
  );
  return Number(result);
}
export const money = (value: string) => scaled(value, 2);
export const liters = (value: string, negative = false) => scaled(value, 3, negative);
export const unitPrice = (value: string) => scaled(value, 4);
export function saleTotal(volumeMl: number, priceTenThousandths: number): number {
  const rounded = (BigInt(volumeMl) * BigInt(priceTenThousandths) + 50_000n) / 100_000n;
  assert(rounded <= 2_147_483_647n, 'Transaction total is too large.');
  return Number(rounded);
}
export function decimal(value: number, digits: number): string {
  const scale = 10n ** BigInt(digits);
  const n = BigInt(value);
  const a = n < 0n ? -n : n;
  return `${n < 0n ? '-' : ''}${a / scale}.${String(a % scale).padStart(digits, '0')}`;
}
