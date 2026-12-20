/**
 * @fileoverview Comparison keys for CDO location names and Storm Events labels.
 * @module services/fold-label
 */

/**
 * Keep edge spaces for substring matches. Exact matches trim the key.
 * Strip marks before and after decomposition to keep matching linear.
 */
export function foldLabel(text: string): string {
  return text
    .replace(/\p{M}+/gu, '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ');
}
