/**
 * @fileoverview Optional process-local canvas supplied during application setup.
 * @module services/canvas-accessor
 */
import type { DataCanvas } from '@cyanheads/mcp-ts-core/canvas';

let canvas: DataCanvas | undefined;

/** Wire the service owned by the framework, including its disabled state. */
export function setCanvas(service: DataCanvas | undefined) {
  canvas = service;
}

/** Undefined means paging only. */
export function getCanvas() {
  return canvas;
}
