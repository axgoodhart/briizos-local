/**
 * Browser stand-in for electron/briizy/shell.js and the preload `shell` surface.
 * Only the stage at /briizy-stage.html uses it. The window-bounds math is a copy
 * of shell.js so the fake desktop window moves exactly as main moves the real
 * one; the simulated replies stand in for the runtime and saved Chats.
 */

// ==== MIRRORS electron/briizy/shell.js ====
const AVATAR_SIZE_MIN_PX = 48;
const AVATAR_SIZE_MAX_PX = 140;
const DEFAULT_AVATAR_SIZE_PX = 70;
const AVATAR_ASPECT_RATIO = 499 / 330.5;
const BUBBLE_WIDTH_PX = 296;
const WINDOW_PADDING_PX = 24;
const MIN_VISIBLE_PX = 40;          // a move keeps this much of the window on-screen
const DEFAULT_ORIGIN_INSET_PX = 40; // first placement, in from the bottom-right corner

// ==== SIMULATION TIMING ====
const DECIDE_DELAY_MS = 350;
const CHAT_FIRST_WORD_MS = 700;
const CHAT_WORD_MS = 70;
const LOG_LIMIT = 300;

const hasWindow = typeof window !== 'undefined';
const realScreen = hasWindow ? {
  width: window.screen.width,
  height: window.screen.height,
  availWidth: window.screen.availWidth,
  availHeight: window.screen.availHeight,
  availTop: window.screen.availTop ?? 0,
} : { width: 1512, height: 982, availWidth: 1512, availHeight: 875, availTop: 37 };

export const DESKTOPS = [
  {
    id: 'this-mac',
    label: 'this Mac',
    width: realScreen.width,
    height: realScreen.height,
    menuBar: realScreen.availTop,
    dock: Math.max(0, realScreen.height - realScreen.availTop - realScreen.availHeight),
  },
  { id: 'air13', label: 'MacBook Air 13"', width: 1470, height: 956, menuBar: 37, dock: 70 },
  { id: 'pro14', label: 'MacBook Pro 14"', width: 1512, height: 982, menuBar: 37, dock: 70 },
  { id: 'pro16', label: 'MacBook Pro 16"', width: 1728, height: 1117, menuBar: 37, dock: 70 },
  { id: 'display27', label: '27" display', width: 2560, height: 1440, menuBar: 25, dock: 70 },
];

export const AVATAR_STATES = ['idle', 'working', 'error', 'thinking', 'sleeping', 'speaking'];

// ==== SPRITE SEQUENCES (state, ms to hold it; 0 = stay) ====
export const SEQUENCES = [
  { id: 'wake', label: 'wake up', steps: [['sleeping', 1200], ['idle', 900], ['thinking', 1400], ['speaking', 2000], ['idle', 0]] },
  { id: 'task', label: 'task flow', steps: [['idle', 700], ['thinking', 1400], ['working', 2200], ['speaking', 1800], ['idle', 0]] },
  { id: 'trouble', label: 'trouble', steps: [['working', 1500], ['error', 2200], ['idle', 0]] },
  { id: 'all', label: 'all six', steps: AVATAR_STATES.map((state) => [state, 1000]) },
];

/** "idle 800, thinking 1200" → steps; unknown states and bad numbers are skipped. */
export function parseSequence(text) {
  return String(text).split(/[,\n;·]+/).map((part) => part.trim().split(/\s+/)).map(([state, ms]) => (
    AVATAR_STATES.includes(state) ? [state, Math.max(0, Number(ms) || 0)] : null
  )).filter(Boolean);
}

/** What the capture pipeline reports; the avatar state and hover tip derive from these. */
export const STATUS_PRESETS = [
  { id: 'watching', label: 'watching Safari', status: { state: 'capturingWindow', enabled: true, paused: false, captureStrategy: 'window', session: { kind: 'window' }, current: { appName: 'Safari', windowTitle: 'Stripe Docs — Webhooks' } } },
  { id: 'alternate', label: 'alternating', status: { state: 'capturingWindow', enabled: true, paused: false, captureStrategy: 'alternate', session: { kind: 'window' }, current: { appName: 'Mail' } } },
  { id: 'display', label: 'recording display', status: { state: 'capturingDisplay', enabled: true, paused: false, captureStrategy: 'display', session: { kind: 'display' } } },
  { id: 'paused', label: 'paused', status: { state: 'paused', enabled: true, paused: true } },
  { id: 'off', label: 'off', status: { state: 'paused', enabled: false, paused: false } },
  { id: 'permission', label: 'needs permission', status: { state: 'permissionRequired', enabled: true, paused: false } },
  { id: 'unavailable', label: 'helper unavailable', status: { state: 'unavailable', enabled: true, paused: false } },
  { id: 'error', label: 'error', status: { state: 'error', enabled: true, paused: false, lastError: 'The capture helper stopped responding.' } },
];

const LONG_TEXT = 'You have opened the same Stripe webhooks page three times in the last ten minutes and scrolled to the same spot each time. The retry schedule you keep looking for is under “Retries”, about halfway down, and it says attempts continue for up to three days with exponential backoff. If that is the question, the answer is already on screen; if it is something else, the search box at the top of that page indexes every heading.';

let proposalCounter = 0;
/** Shape of a `briizy_proposals` row as the runtime emits it. */
function proposal(fields) {
  proposalCounter += 1;
  const now = new Date().toISOString();
  return {
    id: `prop_stage_${proposalCounter}`,
    assistantId: 'insight',
    urgency: 'normal',
    title: null,
    rationale: null,
    evidence: [{ type: 'frame', frameId: 'frame_stage_1' }],
    state: 'pending',
    dedupeKey: null,
    extractionId: null,
    stagedTaskId: null,
    sourceFrameId: 'frame_stage_1',
    sourceSessionId: 'ses_stage_1',
    createdAt: now,
    updatedAt: now,
    revision: 1,
    ...fields,
  };
}

export const SUGGESTION_PRESETS = [
  { id: 'task', label: 'task', make: () => proposal({ assistantId: 'taskExtraction', kind: 'task', urgency: 'normal', title: 'Send Dana the revised invoice', summary: 'Send Dana the revised invoice — she asked for it by Thursday.', rationale: 'Seen in Mail (Re: October invoice). Time reference: "by Thursday"', stagedTaskId: 'staged_stage_1' }) },
  { id: 'insight-high', label: 'insight · high', make: () => proposal({ kind: 'insight', urgency: 'high', title: 'Same page, third time', summary: 'You have opened the Stripe webhooks page three times in ten minutes. The retry schedule is under “Retries”, halfway down.', rationale: 'Seen in Safari (Stripe Docs — Webhooks)' }) },
  { id: 'insight-low', label: 'insight · low, no title', make: () => proposal({ kind: 'insight', urgency: 'low', title: null, summary: 'The spreadsheet you keep switching to is already open in the other window.', rationale: 'Seen in Numbers' }) },
  { id: 'goal', label: 'goal drift', make: () => proposal({ assistantId: 'goals', kind: 'goal', urgency: 'normal', title: 'Finish the Islands desk spec', summary: 'Twenty minutes in YouTube since the last edit to the spec.', rationale: 'Drift against your goal, seen in Safari.' }) },
  { id: 'memory', label: 'memory', make: () => proposal({ assistantId: 'memoryExtraction', kind: 'memory', urgency: 'low', title: 'Remember this?', summary: 'Your dentist is Dr. Okafor on Pico Blvd.', rationale: 'Seen in Mail · would be added to People' }) },
  { id: 'long', label: 'long text', make: () => proposal({ kind: 'insight', urgency: 'normal', title: 'A long one, to see how the bubble wraps and grows past its usual height', summary: LONG_TEXT, rationale: `${LONG_TEXT} Seen in Safari over the last ten minutes.` }) },
];

export const FOCUS_PRESETS = [
  { id: 'focused', label: 'focused', payload: { state: 'focused', note: 'Editing the spec itself', goal: 'Finish the Islands desk spec', appName: 'Pages', durationMs: 240000 } },
  { id: 'adjacent', label: 'adjacent', payload: { state: 'adjacent', note: 'Reading a reference for the spec', goal: 'Finish the Islands desk spec', appName: 'Safari', durationMs: 90000 } },
  { id: 'drifting', label: 'drifting', payload: { state: 'drifting', note: 'YouTube, unrelated to the goal', goal: 'Finish the Islands desk spec', appName: 'Safari', durationMs: 600000 } },
  { id: 'clear', label: 'clear', payload: { state: null, reason: 'no active goal' } },
];

export const CHAT_MODES = [
  { id: 'reply', label: 'short reply' },
  { id: 'long', label: 'long reply' },
  { id: 'approval', label: 'needs approval' },
  { id: 'error', label: 'error' },
  { id: 'silent', label: 'never answers' },
];

const CHAT_REPLY_SHORT = 'Your next free block is 2:30 to 4:00. I can hold it for the spec if you want.';
const CHAT_REPLY_LONG = `${LONG_TEXT}\n\nIf you want, I can pin that section in Notefalls so it is one click away next time, and I can add a task to write the webhook handler once you have the retry rule settled.`;

const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const short = (id) => (id ? String(id).slice(-6) : '—');

class FakeShell {
  constructor() {
    this.listeners = new Map();   // channel → Set(callback)   (what preload's onX register)
    this.subscribers = new Set(); // stage UI
    this.log = [];
    this.desktop = DESKTOPS[0];
    this.dockHidden = false;
    this.config = { avatarVisible: true, avatarSizePx: DEFAULT_AVATAR_SIZE_PX };
    this.statusId = STATUS_PRESETS[0].id;
    this.status = STATUS_PRESETS[0].status;
    this.window = null;
    this.visible = false;
    this.interactive = false;
    this.focusable = false;
    this.anchor = 'right';
    this.lastAvatar = null;
    this.lastBounds = null;
    this.sequence = null;       // { label, step, loop } while a sprite sequence plays
    this.sequenceTimer = null;
    this.suggestion = null;
    this.focus = null;
    this.failNextDecision = false;
    this.chatMode = 'reply';
    this.installed = false;
    this.snapshot = null;
    this._changed();
  }

  /* ── Stage plumbing ─────────────────────────────────────────────── */

  get screen() { return { width: this.desktop.width, height: this.desktop.height }; }

  get workArea() {
    const dock = this.dockHidden ? 0 : this.desktop.dock;
    return { x: 0, y: this.desktop.menuBar, width: this.desktop.width, height: this.desktop.height - this.desktop.menuBar - dock };
  }

  install() {
    if (this.installed || !hasWindow) return;
    this.installed = true;
    // BriizyShell reads screen.avail* for its drift maths; point those at the fake desktop.
    const picks = { availWidth: (wa) => wa.width, availHeight: (wa) => wa.height, availLeft: (wa) => wa.x, availTop: (wa) => wa.y };
    Object.entries(picks).forEach(([key, pick]) => {
      try { Object.defineProperty(window.screen, key, { configurable: true, get: () => pick(this.workArea) }); } catch { /* keep the real value */ }
    });
    window.briizy = { shell: this.surface() };
    this.createWindow();
    this.show();
  }

  subscribe = (callback) => {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  };

  getSnapshot = () => this.snapshot;

  _changed() {
    this.snapshot = {
      desktop: this.desktop,
      dockHidden: this.dockHidden,
      screen: this.screen,
      workArea: this.workArea,
      window: this.window ? { ...this.window } : null,
      visible: this.visible,
      interactive: this.interactive,
      focusable: this.focusable,
      anchor: this.anchor,
      config: { ...this.config },
      statusId: this.statusId,
      lastAvatar: this.lastAvatar,
      lastBounds: this.lastBounds,
      sequence: this.sequence,
      suggestion: this.suggestion,
      focus: this.focus,
      failNextDecision: this.failNextDecision,
      chatMode: this.chatMode,
      log: this.log,
    };
    this.subscribers.forEach((callback) => callback());
  }

  /** dir: 'in' = main → overlay, 'out' = overlay → main, 'sim' = stage button. */
  _log(dir, channel, summary, data) {
    this.log = [{ id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, t: Date.now(), dir, channel, summary, data }, ...this.log].slice(0, LOG_LIMIT);
    this._changed();
  }

  clearLog() {
    this.log = [];
    this._changed();
  }

  /* ── Preload surface (what BriizyShell calls) ────────────────────── */

  surface() {
    const on = (channel) => (callback) => {
      if (!this.listeners.has(channel)) this.listeners.set(channel, new Set());
      this.listeners.get(channel).add(callback);
      return () => this.listeners.get(channel)?.delete(callback);
    };
    return {
      ready: () => { this._log('out', 'ready', 'overlay finished loading'); this.pushState(); },
      setInteractive: (interactive) => this.setInteractive(interactive),
      setChatActive: (active) => this.setChatActive(active),
      hide: () => { this._log('out', 'hide', 'right-click on the avatar'); this.setAvatarVisible(false); },
      openInApp: (options) => this.focusMainWindow(options || {}),
      decide: (decision) => this.decide(decision),
      updateBounds: (bounds) => this.setWindowBounds(bounds || {}),
      requestChat: (request) => this.requestQuickChat(request || {}),
      sendChatResponse: (update) => this._send('chatResponse', update || {}),
      onState: on('state'),
      onSuggestion: on('suggestion'),
      onFocus: on('focus'),
      onDismissSuggestion: on('dismissSuggestion'),
      onActionResult: on('actionResult'),
      onChatResponse: on('chatResponse'),
    };
  }

  _send(channel, payload) {
    if (!this.window) return;
    const summaries = {
      state: (p) => `avatar ${p.avatar} · ${p.status?.state || 'no status'} · ${p.avatarSizePx}px`,
      suggestion: (p) => `${p.kind} · ${p.urgency} · ${p.title || p.summary}`,
      dismissSuggestion: (p) => `dismiss ${short(p.id)}`,
      focus: (p) => (p.state ? `${p.state} · ${p.note || ''}` : `cleared (${p.reason})`),
      actionResult: (p) => `${p.decision?.verdict} → ${p.result?.ok ? 'ok' : `failed: ${p.result?.reason}`}`,
      chatResponse: (p) => `${p.status}${p.response ? ` · ${String(p.response).slice(0, 48)}${p.response.length > 48 ? '…' : ''}` : ''}`,
    };
    this._log('in', channel, summaries[channel]?.(payload) ?? '', payload);
    this.listeners.get(channel)?.forEach((callback) => callback(payload));
  }

  /* ── Window (copied from shell.js) ──────────────────────────────── */

  _windowBoundsForAvatar(avatarSizePx, suggestionVisible = false) {
    const size = Math.min(AVATAR_SIZE_MAX_PX, Math.max(AVATAR_SIZE_MIN_PX, Math.round(Number(avatarSizePx)) || DEFAULT_AVATAR_SIZE_PX));
    const avatarW = size;
    const avatarH = Math.round(size * AVATAR_ASPECT_RATIO);
    const contentW = suggestionVisible ? avatarW + BUBBLE_WIDTH_PX + WINDOW_PADDING_PX * 2 + 12 : avatarW + WINDOW_PADDING_PX * 2;
    const contentH = suggestionVisible ? Math.max(avatarH, 240) + WINDOW_PADDING_PX * 2 + 24 : avatarH + WINDOW_PADDING_PX * 2;
    return { avatarW, avatarH, contentW, contentH };
  }

  _defaultWindowOrigin(contentW, contentH) {
    const { workArea } = this;
    return {
      x: Math.round(workArea.x + workArea.width - contentW - DEFAULT_ORIGIN_INSET_PX),
      y: Math.round(workArea.y + workArea.height - contentH - DEFAULT_ORIGIN_INSET_PX),
    };
  }

  createWindow() {
    if (this.window) return;
    const { contentW, contentH } = this._windowBoundsForAvatar(this.config.avatarSizePx, false);
    const origin = this._defaultWindowOrigin(contentW, contentH);
    this.window = { x: origin.x, y: origin.y, width: contentW, height: contentH };
    this.interactive = false;
    this._log('sim', 'window', `created ${contentW}×${contentH} at ${origin.x},${origin.y}`, this.window);
  }

  parkDefault() {
    if (!this.window) return;
    const origin = this._defaultWindowOrigin(this.window.width, this.window.height);
    this._log('sim', 'window', 'parked at the default bottom-right spot');
    this.setWindowBounds({ x: origin.x, y: origin.y });
  }

  fitToDisplay() {
    if (!this.window) return;
    const { workArea } = this;
    const bounds = this.window;
    const clampedX = Math.min(Math.max(bounds.x, workArea.x), workArea.x + workArea.width - bounds.width);
    const clampedY = Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - bounds.height);
    if (clampedX !== bounds.x || clampedY !== bounds.y) {
      this._applyBounds({ x: clampedX, y: clampedY, width: bounds.width, height: bounds.height });
      this._log('sim', 'window', `re-clamped to the display at ${clampedX},${clampedY}`);
    }
  }

  setWindowBounds(nextBounds) {
    if (!this.window) return;
    const { workArea } = this;
    const current = this.window;
    const width = Math.round(Number(nextBounds.width)) || current.width;
    const height = Math.round(Number(nextBounds.height)) || current.height;
    if (nextBounds.anchor === 'left' || nextBounds.anchor === 'right') this.anchor = nextBounds.anchor;
    const moving = Number.isFinite(nextBounds.x) || Number.isFinite(nextBounds.y);
    const inset = Math.max(0, Math.min(10000, Number(nextBounds.routineInset ?? this.routineInset) || 0));
    const previousInset = this.routineInset || 0;
    const insetChange = inset - previousInset;
    this.routineInset = inset;
    let x;
    let y;
    if (moving) {
      x = Number.isFinite(nextBounds.x) ? Math.round(nextBounds.x) : current.x;
      y = Number.isFinite(nextBounds.y) ? Math.round(nextBounds.y) : current.y;
      x = Math.min(Math.max(x, workArea.x - width + MIN_VISIBLE_PX), workArea.x + workArea.width - MIN_VISIBLE_PX);
      y = Math.min(Math.max(y, workArea.y - height + MIN_VISIBLE_PX), workArea.y + workArea.height - MIN_VISIBLE_PX);
    } else {
      x = this.anchor === 'right' ? current.x + current.width - width + insetChange : current.x - insetChange;
      y = current.y + current.height - height + insetChange;
      if (!inset && !previousInset) {
        x = Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - width);
        y = Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - height);
      }
    }
    this.lastBounds = { ...nextBounds };
    if (x === current.x && y === current.y && width === current.width && height === current.height) { this._changed(); return; }
    this._log('out', 'updateBounds', moving
      ? `move to ${x},${y} (${width}×${height})`
      : `resize to ${width}×${height}, ${this.anchor} corner stays`, nextBounds);
    this._applyBounds({ x, y, width, height });
  }

  _applyBounds(next) {
    const sizeChanged = next.width !== this.window.width || next.height !== this.window.height;
    this.window = next;
    this._changed();
    // The real window's renderer gets a resize event when main changes its size.
    if (sizeChanged && hasWindow) queueMicrotask(() => window.dispatchEvent(new Event('resize')));
  }

  moveTo(where) {
    if (!this.window) return;
    const { workArea } = this;
    const { width, height } = this.window;
    const spots = {
      'top-left': { x: workArea.x, y: workArea.y },
      'top-right': { x: workArea.x + workArea.width - width, y: workArea.y },
      center: { x: Math.round(workArea.x + (workArea.width - width) / 2), y: Math.round(workArea.y + (workArea.height - height) / 2) },
      'bottom-left': { x: workArea.x, y: workArea.y + workArea.height - height },
      'bottom-right': { x: workArea.x + workArea.width - width, y: workArea.y + workArea.height - height },
    };
    const spot = spots[where];
    if (!spot) return;
    this._log('sim', 'window', `moved to ${where}`);
    this.setWindowBounds(spot);
  }

  /** Same path the overlay takes when the screen changes: it picks a new drift spot. */
  nudgeDrift() {
    this._log('sim', 'resize', 'screen-change event sent to the overlay');
    if (hasWindow) window.dispatchEvent(new Event('briizy-drift-request'));
  }

  setDesktop(id) {
    const next = DESKTOPS.find((desktop) => desktop.id === id);
    if (!next) return;
    this.desktop = next;
    this._log('sim', 'display', `${next.label} · ${next.width}×${next.height}`);
    this.fitToDisplay();
    this._changed();
  }

  setDockHidden(hidden) {
    this.dockHidden = !!hidden;
    this._log('sim', 'display', this.dockHidden ? 'Dock hidden' : 'Dock shown');
    this.fitToDisplay();
    this._changed();
  }

  setChatActive(active) {
    const next = !!active;
    if (next === this.focusable) return;
    this.focusable = next;
    this._log('out', 'setChatActive', next ? 'chat open · window takes the keyboard' : 'chat closed · keyboard given back');
  }

  show() {
    this.createWindow();
    this.visible = true;
    this._log('sim', 'window', 'shown (without taking focus)');
    this.pushState();
  }

  hide() {
    if (!this.window) return;
    this.visible = false;
    this._log('sim', 'window', 'hidden');
    this._changed();
  }

  setInteractive(interactive) {
    const next = !!interactive;
    if (next === this.interactive) return;
    this.interactive = next;
    this._log('out', 'setInteractive', next ? 'pointer over avatar or bubble · window takes clicks' : 'pointer left · window is click-through');
  }

  getPresentation(config = this.config) {
    const requestedSize = Math.round(Number(config?.avatarSizePx));
    return {
      avatarVisible: config?.avatarVisible !== false,
      avatarSizePx: Number.isFinite(requestedSize) ? Math.min(AVATAR_SIZE_MAX_PX, Math.max(AVATAR_SIZE_MIN_PX, requestedSize)) : DEFAULT_AVATAR_SIZE_PX,
    };
  }

  applyPresentation(config = this.config) {
    const presentation = this.getPresentation(config);
    if (this.window) {
      const { contentW, contentH } = this._windowBoundsForAvatar(presentation.avatarSizePx, false);
      if (this.window.width !== contentW || this.window.height !== contentH) this.setWindowBounds({ width: contentW, height: contentH });
    }
    if (presentation.avatarVisible) {
      if (this.visible) this.pushState(presentation);
      else this.show();
    } else if (this.visible) {
      this.hide();
    } else {
      this.pushState(presentation);
    }
    return presentation;
  }

  setAvatarVisible(visible) {
    this.config = { ...this.config, avatarVisible: visible === true };
    this.applyPresentation();
  }

  setAvatarSize(px) {
    this.config = { ...this.config, avatarSizePx: Math.round(Number(px)) || DEFAULT_AVATAR_SIZE_PX };
    this._log('sim', 'config', `avatar size ${this.config.avatarSizePx}px`);
    this.applyPresentation();
  }

  /* ── State (copied from shell.js) ───────────────────────────────── */

  avatarStateFor(status) {
    if (!status) return 'idle';
    if (status.state === 'error') return 'error';
    if (status.state === 'unavailable' || status.state === 'permissionRequired') return 'error';
    if (!status.enabled || status.paused) return 'sleeping';
    if (status.session?.kind === 'display') return 'working';
    return 'idle';
  }

  pushState(overrides = {}) {
    const presentation = this.getPresentation();
    const payload = { avatar: overrides.avatar || this.avatarStateFor(this.status), status: this.status, ...presentation, ...overrides };
    this.lastAvatar = payload.avatar;
    this._send('state', payload);
  }

  setStatus(id) {
    const preset = STATUS_PRESETS.find((entry) => entry.id === id);
    if (!preset) return;
    this.statusId = preset.id;
    this.status = preset.status;
    this._log('sim', 'status', preset.label);
    this.pushState();
  }

  /** One-off override, the way main pushes `speaking` with a suggestion. The next status push resets it. */
  pushAvatar(avatar) {
    this._log('sim', 'avatar', `override: ${avatar}`);
    this.pushState({ avatar });
  }

  /** Walk a list of [state, ms] steps, pushing each like main would; loop until stopped if asked. */
  playSequence(steps, label = 'custom', loop = false) {
    this.stopSequence(false);
    if (!steps.length) return;
    this._log('sim', 'sequence', `${label}: ${steps.map(([state, ms]) => `${state} ${ms}ms`).join(' → ')}${loop ? ' (looping)' : ''}`);
    const run = (index) => {
      const [state, ms] = steps[index];
      this.sequence = { label, step: index, total: steps.length, loop };
      this.pushState({ avatar: state });
      const last = index === steps.length - 1;
      if (last && !loop) { this.sequence = null; this._changed(); return; }
      if (!ms && last) { this.sequence = null; this._changed(); return; }
      this.sequenceTimer = window.setTimeout(() => run(last ? 0 : index + 1), ms || 0);
    };
    run(0);
  }

  stopSequence(log = true) {
    window.clearTimeout(this.sequenceTimer);
    this.sequenceTimer = null;
    if (this.sequence && log) this._log('sim', 'sequence', 'stopped');
    this.sequence = null;
    this._changed();
  }

  /* ── Suggestions, focus, decisions ──────────────────────────────── */

  showSuggestion(presetId) {
    const preset = SUGGESTION_PRESETS.find((entry) => entry.id === presetId);
    if (!preset) return;
    const suggestion = preset.make();
    if (!this.getPresentation().avatarVisible) {
      this._log('sim', 'suggestion', 'kept off-screen: the avatar is hidden');
      return;
    }
    this.show();
    // Pre-grow so the bubble never clips on its first frame; the overlay then sends the measured size.
    const { contentW, contentH } = this._windowBoundsForAvatar(this.config.avatarSizePx, true);
    const cur = this.window;
    if (cur.width < contentW || cur.height < contentH) {
      this._log('sim', 'window', 'pre-grown for the bubble');
      this.setWindowBounds({ width: Math.max(cur.width, contentW), height: Math.max(cur.height, contentH) });
    }
    this.suggestion = suggestion;
    this._send('suggestion', suggestion);
    this.pushState({ avatar: 'speaking' });
  }

  dismissSuggestion() {
    if (!this.suggestion) return;
    const { id } = this.suggestion;
    this.suggestion = null;
    this._send('dismissSuggestion', { id });
  }

  sendFocus(presetId) {
    const preset = FOCUS_PRESETS.find((entry) => entry.id === presetId);
    if (!preset) return;
    this.focus = preset.payload.state ? preset.payload : null;
    this._send('focus', preset.payload);
  }

  setFailNextDecision(fail) {
    this.failNextDecision = !!fail;
    this._changed();
  }

  async decide(decision) {
    this._log('out', 'decide', `${decision?.verdict} · ${decision?.kind} ${short(decision?.id)}`, decision);
    await delay(DECIDE_DELAY_MS);
    const result = this.failNextDecision
      ? { ok: false, reason: 'that suggestion is no longer pending' }
      : { ok: true, proposalId: decision?.id, state: decision?.verdict === 'accept' ? 'accepted' : 'dismissed' };
    this.failNextDecision = false;
    this.suggestion = null;
    this._send('actionResult', { decision, result });
    this.pushState();
    return result;
  }

  focusMainWindow(options) {
    this._log('out', 'openInApp', `briizOS comes forward${options.route ? ` → ${options.route}` : ''}`, options);
  }

  /* ── Quick chat (stands in for main + saved Chats) ──────────────── */

  setChatMode(id) {
    this.chatMode = id;
    this._changed();
  }

  pushApproval() {
    this._send('chatResponse', { requestId: null, status: 'approval', response: 'I need your approval in briizOS before I can continue.' });
  }

  async requestQuickChat(request) {
    const { requestId, message } = request;
    this._log('out', 'requestChat', `"${message}"`, request);
    const mode = this.chatMode;
    if (mode === 'silent') return;
    if (mode === 'error') {
      await delay(300);
      this._send('chatResponse', { requestId, status: 'error', response: 'Choose an available model in Chats before asking Briizy.' });
      return;
    }
    this._send('chatResponse', { requestId, status: 'working', response: '' });
    await delay(CHAT_FIRST_WORD_MS);
    if (mode === 'approval') {
      this.pushApproval();
      return;
    }
    const words = (mode === 'long' ? CHAT_REPLY_LONG : CHAT_REPLY_SHORT).split(' ');
    let text = '';
    for (const word of words) {
      text += (text ? ' ' : '') + word;
      this.listeners.get('chatResponse')?.forEach((callback) => callback({ requestId, status: 'working', response: text }));
      await delay(CHAT_WORD_MS);
    }
    this._send('chatResponse', { requestId, status: 'done', response: text });
  }
}

export const fakeShell = new FakeShell();
export const installFakeShell = () => fakeShell.install();
