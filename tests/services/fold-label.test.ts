/**
 * @fileoverview Comparison keys for location and Storm Events filters.
 * @module tests/services/fold-label.test
 */

import { describe, expect, it } from 'vitest';
import { foldLabel } from '@/services/fold-label.js';
import { expectLinearCpu } from '../helpers/linear-cpu.js';

describe('foldLabel', () => {
  it.each([
    ['\tSÁN\u00a0 José\n', ' san jose '],
    ['ＡＢＣe\u0301\u1ab0', 'abce'],
    ['“A–B” ‘C−D’', '"a-b" \'c-d\''],
    ['‐‑‒–—―−', '-------'],
    ["St. Mary's", "st. mary's"],
    ['\u0301', ''],
  ])('folds %j', (text, key) => {
    expect(foldLabel(text)).toBe(key);
  });

  it.each([
    ['trailing break', (n: number) => `${' '.repeat(n)}\nx`],
    ['breaks throughout', (n: number) => 'A\r\n '.repeat(n / 4)],
    ['combining marks', (n: number) => '\u0315\u0300'.repeat(n / 2)],
    ['typography', (n: number) => '‘é”–'.repeat(n / 4)],
  ] as const)('uses linear CPU for %s', (_, shape) => {
    expectLinearCpu(foldLabel, shape, 80_000);
  });
});
