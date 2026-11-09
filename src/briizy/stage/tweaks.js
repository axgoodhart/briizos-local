/**
 * The stage's live copy of briizy.css's BRIIZY LAYOUT block. Sliders and dragging
 * change values here; they apply to the overlay at once as inline custom
 * properties on the stage's window, and "save" writes them into the file through
 * the dev server (vite.config.js, briizyStageSave).
 */

import { LAYOUT_CHANGE_EVENT } from '../BriizyShell.jsx';
import { fakeShell } from './fakeShell.js';

// ==== TWEAKS (one per line in briizy.css's BRIIZY LAYOUT block) ====
export const TWEAKS = [
  { name: '--briizy-window-padding', group: 'window', label: 'room around the avatar', min: 0, max: 80, step: 1, unit: 'px', fallback: 24 },
  { name: '--briizy-wrap-bottom', group: 'wrap', label: 'up from the bottom edge', min: -150, max: 250, step: 1, unit: 'px', fallback: 24 },
  { name: '--briizy-wrap-side', group: 'wrap', label: 'in from the edge it hugs', min: -150, max: 350, step: 1, unit: 'px', fallback: 24 },
  { name: '--briizy-avatar-size', group: 'avatar', label: 'fills this much of the wrap', min: 20, max: 150, step: 1, unit: '%', fallback: 80 },
  { name: '--briizy-avatar-x', group: 'avatar', label: 'nudge right', min: -100, max: 100, step: 1, unit: 'px', fallback: 0 },
  { name: '--briizy-avatar-y', group: 'avatar', label: 'nudge down', min: -100, max: 100, step: 1, unit: 'px', fallback: 0 },
  { name: '--briizy-hover-scale', group: 'avatar', label: 'size on hover', min: 0.8, max: 1.5, step: 0.01, unit: '', fallback: 1.06 },
  { name: '--briizy-swap', group: 'avatar', label: 'blink when the sprite changes', min: 0, max: 1000, step: 10, unit: 'ms', fallback: 180 },
  { name: '--briizy-bob-distance', group: 'bob', label: 'rises this % of its height', min: 0, max: 20, step: 0.1, unit: '', fallback: 3.5 },
  { name: '--briizy-bob-seconds', group: 'bob', label: 'seconds per rise', min: 0.2, max: 8, step: 0.1, unit: '', fallback: 2.4 },
  { name: '--briizy-bubble-rise', group: 'bubble', label: 'bottom sits this far up the wrap', min: -50, max: 150, step: 1, unit: '%', fallback: 62 },
  { name: '--briizy-bubble-overlap', group: 'bubble', label: 'reaches over the wrap by', min: -100, max: 150, step: 1, unit: 'px', fallback: 12 },
  { name: '--briizy-bubble-width', group: 'bubble', label: 'width', min: 160, max: 480, step: 2, unit: 'px', fallback: 296 },
  { name: '--briizy-tip-rise', group: 'tip', label: 'bottom sits this far up the wrap', min: -50, max: 150, step: 1, unit: '%', fallback: 58 },
  { name: '--briizy-tip-overlap', group: 'tip', label: 'reaches over the wrap by', min: -100, max: 150, step: 1, unit: 'px', fallback: 16 },
];
export const TWEAK_GROUPS = ['window', 'wrap', 'avatar', 'bob', 'bubble', 'tip'];
const SAVE_URL = '/__briizy-stage/layout';

const byName = Object.fromEntries(TWEAKS.map((tweak) => [tweak.name, tweak]));

export function formatValue(name, number) {
  const tweak = byName[name];
  const decimals = tweak.step < 1 ? String(tweak.step).split('.')[1].length : 0;
  return `${Number(number).toFixed(decimals)}${tweak.unit}`;
}

/** What briizy.css currently says, read off the document root (the stage's overrides sit lower in the tree). */
function readFileValues() {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(TWEAKS.map((tweak) => {
    const value = parseFloat(style.getPropertyValue(tweak.name));
    return [tweak.name, Number.isFinite(value) ? value : tweak.fallback];
  }));
}

class TweakStore {
  constructor() {
    this.node = null;          // the stage's window element: overrides go on it as inline custom properties
    this.fileValues = Object.fromEntries(TWEAKS.map((tweak) => [tweak.name, tweak.fallback])); // until attach() reads the file
    this.overrides = {};
    this.saving = false;
    this.saveNote = '';
    this.subscribers = new Set();
    this.snapshot = null;
  }

  attach(node) {
    this.node = node;
    this.fileValues = readFileValues();
    Object.entries(this.overrides).forEach(([name, value]) => node.style.setProperty(name, formatValue(name, value)));
    this._changed();
  }

  /** Called on the stage's poll so a hand edit of briizy.css shows up without a reload. */
  refreshFileValues() {
    const next = readFileValues();
    if (TWEAKS.some((tweak) => next[tweak.name] !== this.fileValues[tweak.name])) {
      this.fileValues = next;
      this._changed();
    }
  }

  subscribe = (callback) => {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  };

  dirtyNames() {
    return TWEAKS.filter((tweak) => tweak.name in this.overrides && this.overrides[tweak.name] !== this.fileValues[tweak.name]).map((tweak) => tweak.name);
  }

  getSnapshot = () => {
    if (!this.snapshot) {
      const values = { ...this.fileValues, ...this.overrides };
      const dirty = this.dirtyNames();
      this.snapshot = { values, fileValues: this.fileValues, dirty, saving: this.saving, saveNote: this.saveNote };
    }
    return this.snapshot;
  };

  _changed() {
    this.snapshot = null;
    this.subscribers.forEach((callback) => callback());
  }

  get(name) {
    return this.overrides[name] ?? this.fileValues[name] ?? byName[name]?.fallback ?? 0;
  }

  set(name, number) {
    const tweak = byName[name];
    if (!tweak) return;
    const clamped = Math.min(tweak.max, Math.max(tweak.min, Number(number)));
    const rounded = Number(clamped.toFixed(tweak.step < 1 ? 2 : 0));
    if (this.overrides[name] === rounded) return;
    this.overrides[name] = rounded;
    this.node?.style.setProperty(name, formatValue(name, rounded));
    this.saveNote = '';
    this._changed();
    window.dispatchEvent(new CustomEvent(LAYOUT_CHANGE_EVENT, { detail: { name } }));
  }

  /** Back to what the file says. */
  revert() {
    this.overrides = {};
    TWEAKS.forEach((tweak) => this.node?.style.removeProperty(tweak.name));
    this.saveNote = '';
    this._changed();
    fakeShell._log('sim', 'layout', 'reverted to what briizy.css says');
    window.dispatchEvent(new Event(LAYOUT_CHANGE_EVENT));
  }

  async save() {
    const values = Object.fromEntries(TWEAKS.map((tweak) => [tweak.name, formatValue(tweak.name, this.get(tweak.name))]));
    this.saving = true;
    this._changed();
    try {
      const response = await fetch(SAVE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || response.statusText);
      fakeShell._log('sim', 'layout', `saved to briizy.css: ${this.dirtyNames().map((name) => `${name.replace('--briizy-', '')} ${values[name]}`).join(', ')}`);
      this.fileValues = { ...this.fileValues, ...this.overrides };
      this.saveNote = `saved ${result.written.length} values to briizy.css`;
    } catch (error) {
      this.saveNote = `could not save: ${error.message}`;
    } finally {
      this.saving = false;
      this._changed();
    }
  }
}

export const tweakStore = new TweakStore();
