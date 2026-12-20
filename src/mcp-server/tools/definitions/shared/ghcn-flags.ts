/**
 * @fileoverview Decode GHCN-Daily attributes without filling absent slots.
 * @module mcp-server/tools/definitions/shared/ghcn-flags
 */

/** Preserve explicit blanks and the original local observation time. */
export function ghcnFlags(attributes: string) {
  const slots = attributes.split(',');
  return {
    measurement: slots[0],
    ...(slots[1] !== undefined && { quality: slots[1] }),
    ...(slots[2] !== undefined && { source: slots[2] }),
    ...(slots[3] !== undefined && { observationTime: slots[3] }),
  };
}
