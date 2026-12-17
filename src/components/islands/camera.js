// Desk camera: pan/zoom applied straight to the world element so panning never re-renders React.
import logger from '../../lib/logger';
import { clamp } from './util';

// ==== CAMERA ====
const MIN_SCALE = 0.08;
const MAX_SCALE = 2.5;
const FLY_MS = 380;
const SETTLE_MS = 180;                 // after the last pan/zoom frame, let the browser redraw sharp
const PAN_LIMIT = 5000000;             // px; the database refuses saved viewports past 10,000,000
const REJECT_LOG_GAP_MS = 10000;       // one warning per cause per 10 s

const cam = { x: 260, y: 160, scale: 1, world: null, stage: null, grid: null, frame: 0, settle: 0 };
const listeners = new Set();
const rejectedAt = {};

// A camera position the desk can draw and the database can save, or null.
function usable(next) {
  const x = Number(next.x ?? cam.x);
  const y = Number(next.y ?? cam.y);
  const scale = Number(next.scale ?? cam.scale);
  const ok = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(scale)
    && Math.abs(x) <= PAN_LIMIT && Math.abs(y) <= PAN_LIMIT && scale > 0;
  return ok ? { x, y, scale: clamp(scale, MIN_SCALE, MAX_SCALE) } : null;
}

// Every camera change passes here; an impossible position is dropped and the last good one stays.
function accept(next, cause) {
  const to = usable(next);
  if (!to) { reject(cause, next); return false; }
  Object.assign(cam, to);
  return true;
}

function reject(cause, attempted = {}) {
  const now = Date.now();
  if (now - (rejectedAt[cause] || 0) < REJECT_LOG_GAP_MS) return;
  rejectedAt[cause] = now;
  const show = (value) => (value === undefined ? 'unchanged' : String(value));
  logger.warn('island.camera', `The desk view was asked to move somewhere it cannot show (${cause}), so it stayed where it was. Your islands are still in place.`, {
    cause,
    attempted: { x: show(attempted.x), y: show(attempted.y), scale: show(attempted.scale) },
    kept: { x: cam.x, y: cam.y, scale: cam.scale },
    stage: stageRect().width ? 'visible' : 'no size',
    nextStep: 'No action is needed. If islands look missing, press the zoom percentage to fit the desk.',
  });
}

export function attachCamera(stage, world, initial) {
  cancelAnimationFrame(cam.frame);
  cam.stage = stage;
  cam.world = world;
  cam.grid = stage.querySelector('.fo-desk__grid');
  if (initial) {
    const inRange = (value) => Number.isFinite(value) && Math.abs(value) <= PAN_LIMIT;
    cam.x = inRange(initial.x) ? initial.x : 0;
    cam.y = inRange(initial.y) ? initial.y : 0;
    cam.scale = Number.isFinite(initial.scale) && initial.scale > 0 ? clamp(initial.scale, MIN_SCALE, MAX_SCALE) : 1;
  }
  apply();
}

export function detachCamera(world) {
  if (cam.world !== world) return;
  cam.world = null; cam.stage = null; cam.grid = null;
  cancelAnimationFrame(cam.frame);
  clearTimeout(cam.settle);
}

export const getCamera = () => ({ x: cam.x, y: cam.y, scale: cam.scale });
export const getScale = () => cam.scale;
export const stopCameraMotion = () => cancelAnimationFrame(cam.frame);

export function onCamera(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ==== GRID ====
const FAR_SCALE = 0.35;                // below this, the fine grid lines drop out

// While moving, the world is one fixed-resolution GPU layer; once still, it redraws sharp at the new zoom.
function apply(reason = 'frame') {
  const world = cam.world;
  if (world) {
    world.style.setProperty('--fo-scale', cam.scale);
    world.style.transform = `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.scale})`;
    if (world.style.willChange !== 'transform') world.style.willChange = 'transform';
    clearTimeout(cam.settle);
    cam.settle = setTimeout(() => { if (cam.world === world) world.style.willChange = 'auto'; }, SETTLE_MS);
  }
  // Grid variables live on the grid itself so a pan never restyles the islands.
  if (cam.grid) {
    const style = cam.grid.style;
    style.setProperty('--fo-scale', cam.scale);
    style.setProperty('--fo-pan-x', `${cam.x}px`);
    style.setProperty('--fo-pan-y', `${cam.y}px`);
    const zoom = cam.scale < FAR_SCALE ? 'far' : 'near';
    if (cam.grid.dataset.zoom !== zoom) cam.grid.dataset.zoom = zoom;
  }
  listeners.forEach((fn) => fn(cam, reason));
}

// The world area on screen; w/h are 0 when the stage is detached or has no size.
export function viewRect(margin = 0) {
  const rect = stageRect();
  const w = rect.width / cam.scale;
  const h = rect.height / cam.scale;
  return { x: -cam.x / cam.scale - w * margin, y: -cam.y / cam.scale - h * margin, w: w * (1 + margin * 2), h: h * (1 + margin * 2) };
}

export function setCamera(next, cause = 'set') {
  if (accept(next, cause)) apply();
}

export function panBy(dx, dy) {
  cancelAnimationFrame(cam.frame);
  if (accept({ x: cam.x + dx, y: cam.y + dy }, 'pan')) apply('navigate');
}

export function stageRect() {
  return cam.stage?.getBoundingClientRect() || { left: 0, top: 0, width: 0, height: 0 };
}

export function screenToWorld(clientX, clientY) {
  const rect = stageRect();
  return { x: (clientX - rect.left - cam.x) / cam.scale, y: (clientY - rect.top - cam.y) / cam.scale };
}

export function worldToScreen(x, y) {
  const rect = stageRect();
  return { x: rect.left + cam.x + x * cam.scale, y: rect.top + cam.y + y * cam.scale };
}

export function zoomAt(clientX, clientY, factor) {
  cancelAnimationFrame(cam.frame);
  const rect = stageRect();
  const px = clientX - rect.left;
  const py = clientY - rect.top;
  const scale = clamp(cam.scale * factor, MIN_SCALE, MAX_SCALE);
  const ratio = scale / cam.scale;
  if (accept({ x: px - (px - cam.x) * ratio, y: py - (py - cam.y) * ratio, scale }, 'zoom')) apply('navigate');
}

export function zoomBy(factor) {
  const rect = stageRect();
  zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
}

function animateTo(target, reason = 'frame', cause = reason) {
  const to = usable(target);
  if (!to) { reject(cause, target); return; }
  cancelAnimationFrame(cam.frame);
  const from = { x: cam.x, y: cam.y, scale: cam.scale };
  const start = performance.now();
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const step = (now) => {
    const t = reduce ? 1 : Math.min(1, (now - start) / FLY_MS);
    const e = 1 - (1 - t) ** 3;
    cam.x = from.x + (to.x - from.x) * e;
    cam.y = from.y + (to.y - from.y) * e;
    cam.scale = from.scale + (to.scale - from.scale) * e;
    apply(reason);
    if (t < 1) cam.frame = requestAnimationFrame(step);
  };
  cam.frame = requestAnimationFrame(step);
}

export function frameRects(rects, { pad = 80, maxScale = 1, animate = true } = {}) {
  const boxes = rects.filter((r) => r && [r.x, r.y, r.w, r.h].every(Number.isFinite));
  if (!boxes.length) {
    if (rects.length) reject('frame', { x: 'no measurable rectangles', y: 'no measurable rectangles', scale: maxScale });
    return;
  }
  const rect = stageRect();
  const minX = Math.min(...boxes.map((r) => r.x));
  const minY = Math.min(...boxes.map((r) => r.y));
  const maxX = Math.max(...boxes.map((r) => r.x + r.w));
  const maxY = Math.max(...boxes.map((r) => r.y + r.h));
  const scale = clamp(Math.min((rect.width - pad * 2) / Math.max(1, maxX - minX), (rect.height - pad * 2) / Math.max(1, maxY - minY), maxScale), MIN_SCALE, MAX_SCALE);
  const target = {
    scale,
    x: rect.width / 2 - ((minX + maxX) / 2) * scale,
    y: rect.height / 2 - ((minY + maxY) / 2) * scale,
  };
  if (animate) animateTo(target, 'frame');
  else setCamera(target, 'frame');
}

export function centerOn(x, y) {
  const rect = stageRect();
  animateTo({ scale: cam.scale, x: rect.width / 2 - x * cam.scale, y: rect.height / 2 - y * cam.scale }, 'navigate', 'map jump');
}
