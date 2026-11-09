// Desk frames and live canvas cards have independent geometry. Only explicit Island resizing
// changes a saved frame; previews, hit targets, rails and the map derive from that same frame.
import { GRID, ISLAND_HEAD, ISLAND_MIN, ISLAND_PAD, ISLAND_RAIL } from './catalog.js';

const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const NODE_SIZE = 50;
export const RESIZE_TARGET = 24;
export const SNAPSHOT_VERSION = 2;

export function islandFrameSize(value = {}) {
  return {
    w: Math.round(Math.max(ISLAND_MIN.w, finite(value.w, ISLAND_MIN.w)) / GRID) * GRID,
    h: Math.round(Math.max(ISLAND_MIN.h, finite(value.h, ISLAND_MIN.h)) / GRID) * GRID,
  };
}

export function intersectRects(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null;
}

export function islandLayout(size, sourceCards, scale = 1, view = 'full') {
  const frame = islandFrameSize(size);
  // A filtered view starts at its visible cards; their saved canvas coordinates never change.
  const origin = view !== 'full' && sourceCards.length
    ? { x: Math.min(...sourceCards.map((card) => card.x)), y: Math.min(...sourceCards.map((card) => card.y)) }
    : { x: 0, y: 0 };
  const cards = sourceCards.map((card) => ({ ...card, x: card.x - origin.x, y: card.y - origin.y }));
  const content = { x: ISLAND_PAD, y: ISLAND_HEAD, w: frame.w - ISLAND_PAD * 2, h: frame.h - ISLAND_HEAD - ISLAND_RAIL };
  const handle = RESIZE_TARGET / clamp(scale, 0.08, 1);
  // Reserve the corner for the resize control, even while zoomed out.
  const left = ISLAND_PAD + NODE_SIZE / 2;
  const right = Math.max(left, frame.w - handle - NODE_SIZE / 2 - GRID);
  const all = [...cards].sort((a, b) => (a.x + a.w / 2) - (b.x + b.w / 2) || a.y - b.y);
  const gap = NODE_SIZE + GRID;
  const capacity = Math.max(1, Math.floor((right - left) / gap) + 1);
  const overflow = all.length > capacity ? { x: right, cards: all.slice(capacity - 1) } : null;
  const ordered = overflow ? all.slice(0, capacity - 1) : all;
  const end = overflow ? right - gap : right;
  const xs = ordered.map((card, index) => clamp(content.x + card.x + card.w / 2, left + index * gap, end - (ordered.length - 1 - index) * gap));
  for (let index = 1; index < xs.length; index += 1) xs[index] = Math.max(xs[index], xs[index - 1] + gap);
  const nodes = ordered.map((card, index) => {
    const visible = intersectRects(content, { x: content.x + card.x, y: content.y + card.y, w: card.w, h: card.h });
    const from = visible ? { x: clamp(content.x + card.x + card.w / 2, visible.x, visible.x + visible.w), y: visible.y + visible.h } : null;
    return { card, x: xs[index], y: frame.h, size: NODE_SIZE, from };
  });
  return { frame, content, cards, nodes, overflow, handle, origin };
}
