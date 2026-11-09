/**
 * The roaming avatar and its speech bubbles (PLAN-BRIIZY.md §9).
 *
 * Two things carry the weight here:
 *
 * 1. Hit testing. The window is click-through with `forward: true`, so mousemove
 *    still arrives. Whenever the pointer enters the avatar or an open bubble we
 *    ask main to make the window interactive, and give that back the moment it
 *    leaves. Without this the overlay would either swallow every desktop click
 *    or never receive one.
 *
 * 2. Restraint. briizy drifts slowly, only speaks when given something to say,
 *    and never grabs focus. Accept/dismiss are forwarded to the runtime — this
 *    component decides nothing (I6).
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import moodSheet from './assets/briizy-moods.png';
import { useBriizyRoutines } from './useBriizyRoutines.js';

/** Sprite-sheet cell order in briizy-moods.png (6 frames, left to right). */
const AVATAR_CELLS = {
  idle: 0,
  working: 1,
  error: 2,
  thinking: 3,
  sleeping: 4,
  speaking: 5,
};
const AVATAR_CELL_COUNT = Object.keys(AVATAR_CELLS).length;

const DEFAULT_AVATAR_SIZE_PX = 70;
const AVATAR_SIZE_MIN_PX = 48;
const AVATAR_SIZE_MAX_PX = 140;
/** Sheet cell is 330.5 x 499, so the character keeps its proportions at 0.662. */
const AVATAR_ASPECT_RATIO = 499 / 330.5;

function normalizeAvatarSizePx(value) {
  const size = Math.round(Number(value));
  if (!Number.isFinite(size)) return DEFAULT_AVATAR_SIZE_PX;
  return Math.min(AVATAR_SIZE_MAX_PX, Math.max(AVATAR_SIZE_MIN_PX, size));
}

/** How long a bubble stays up before it retires itself, by urgency. */
const BUBBLE_TTL_MS = { high: 60000, normal: 30000, low: 18000 };
/** Idle drift: pick a new resting spot in this window of time. */
const DRIFT_MIN_MS = 22000;
const DRIFT_MAX_MS = 48000;
const EDGE_MARGIN = 28;
const BUBBLE_WIDTH_PX = 296;
// Fallbacks for the BRIIZY LAYOUT block in briizy.css, which is the real source.
const WINDOW_PADDING_PX = 24;
const BUBBLE_RISE_PERCENT = 62;
const BOB_DISTANCE_PERCENT = 3.5;
const BOB_SECONDS = 2.4;
/** The stage fires this on the window after changing a layout value; the bob restarts and the window re-sizes. */
export const LAYOUT_CHANGE_EVENT = 'briizy-layout-change';

const shell = () => (typeof window !== 'undefined' ? window.briizy?.shell : null);

/** A number from the BRIIZY LAYOUT block, read where `node` sits so the stage's overrides count. */
function cssNumber(node, name, fallback) {
  if (!node) return fallback;
  const value = parseFloat(getComputedStyle(node).getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}

function getScreenWorkArea() {
  // In the small pet window, window.innerWidth is the window size, not the
  // screen. Use screen.availWidth/availHeight (workArea minus Dock/menu bar)
  // like OpenPets does with NSScreen.visibleFrame.
  const s = typeof window !== 'undefined' ? window.screen : null;
  if (s && s.availWidth && s.availHeight) {
    const availLeft = s.availLeft ?? 0;
    const availTop = s.availTop ?? 0;
    // Some environments report availLeft/Top, others just width/height.
    return {
      x: availLeft,
      y: availTop,
      width: s.availWidth,
      height: s.availHeight,
    };
  }
  // Fallback to inner viewport (e.g., tests)
  return { x: 0, y: 0, width: typeof window !== 'undefined' ? window.innerWidth : 1280, height: typeof window !== 'undefined' ? window.innerHeight : 800 };
}

/** Window size from the measured bubble, so any bubble content (chat, long replies) fits. */
function windowSizeFor(avatarW, avatarH, bubble, node) {
  const pad = cssNumber(node, '--briizy-window-padding', WINDOW_PADDING_PX);
  if (bubble) {
    const rise = cssNumber(node, '--briizy-bubble-rise', BUBBLE_RISE_PERCENT) / 100;
    return {
      width: avatarW + Math.max(BUBBLE_WIDTH_PX, bubble.width) + pad * 2 + 12,
      height: Math.ceil(Math.max(avatarH, avatarH * rise + bubble.height)) + pad * 2,
    };
  }
  return {
    width: avatarW + pad * 2,
    height: avatarH + pad * 2,
  };
}

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
}

export function BriizyShell() {
  const [avatar, setAvatar] = useState('idle');
  const [status, setStatus] = useState(null);
  const [suggestion, setSuggestion] = useState(null);
  const [result, setResult] = useState(null);
  const [focus, setFocus] = useState(null);
  const [hovered, setHovered] = useState(false);
  const [side, setSide] = useState('left');
  const [avatarSizePx, setAvatarSizePx] = useState(DEFAULT_AVATAR_SIZE_PX);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [quickChat, setQuickChat] = useState({ requestId: null, status: 'idle', response: '' });
  const [bubbleSize, setBubbleSize] = useState(null);

  const avatarWidth = normalizeAvatarSizePx(avatarSizePx);
  const avatarHeight = Math.round(avatarWidth * AVATAR_ASPECT_RATIO);

  const avatarRef = useRef(null);
  const spriteRef = useRef(null);
  const routine = useBriizyRoutines(spriteRef);
  const bubbleRef = useRef(null);
  const bubbleSizeRef = useRef(null);
  const interactiveRef = useRef(false);
  const driftTimer = useRef(null);
  const bubbleTimer = useRef(null);

  /* ── Interactivity handshake ─────────────────────────────────────── */

  const setInteractive = useCallback((next) => {
    if (interactiveRef.current === next) return;
    interactiveRef.current = next;
    shell()?.setInteractive(next);
  }, []);

  useEffect(() => {
    const pad = 8;
    const within = (rect, x, y) => (
      rect && x >= rect.left - pad && x <= rect.right + pad
      && y >= rect.top - pad && y <= rect.bottom + pad
    );

    const onMove = (event) => {
      const overAvatar = within(spriteRef.current?.getBoundingClientRect(), event.clientX, event.clientY);
      const overBubble = within(bubbleRef.current?.getBoundingClientRect(), event.clientX, event.clientY);
      const over = overAvatar || overBubble;
      setHovered(overAvatar);
      setInteractive(over);
    };

    // A pointer that leaves the window entirely must release interactivity, or a
    // fast exit can leave the overlay swallowing clicks.
    const onLeave = () => {
      setHovered(false);
      setInteractive(false);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseout', onLeave);
    window.addEventListener('blur', onLeave);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseout', onLeave);
      window.removeEventListener('blur', onLeave);
    };
  }, [setInteractive]);

  /* ── Main-process wiring ─────────────────────────────────────────── */

  useEffect(() => {
    const bridge = shell();
    if (!bridge) return undefined;

    const offState = bridge.onState((payload) => {
      if (payload?.avatar) setAvatar(payload.avatar);
      if (payload?.status) setStatus(payload.status);
      if (payload?.avatarSizePx !== undefined) {
        setAvatarSizePx(normalizeAvatarSizePx(payload.avatarSizePx));
      }
    });
    const offSuggestion = bridge.onSuggestion((payload) => {
      setSuggestion(payload);
      setResult(null);
      routine.fire('suggestion');
    });
    const offDismiss = bridge.onDismissSuggestion((payload) => {
      setSuggestion((current) => (!payload?.id || current?.id === payload.id ? null : current));
    });
    const offFocus = bridge.onFocus?.((payload) => setFocus(payload?.state ? payload : null));
    const offResult = bridge.onActionResult((payload) => {
      setResult(payload);
      // Let the outcome read for a beat, then clear the bubble.
      window.setTimeout(() => {
        setResult(null);
        setSuggestion(null);
      }, 2600);
    });
    const offChatResponse = bridge.onChatResponse?.((payload) => {
      setQuickChat((current) => (
        !payload?.requestId || payload.requestId === current.requestId
          ? { ...current, ...payload }
          : current
      ));
      if (payload?.status === 'approval') setChatOpen(true);
      if (payload?.status === 'done') routine.fire('reply');
      if (payload?.status === 'error') routine.fire('chat-error');
    });

    bridge.ready();
    return () => {
      offState?.();
      offSuggestion?.();
      offDismiss?.();
      offFocus?.();
      offResult?.();
      offChatResponse?.();
    };
  }, []);

  /* ── Bubble lifetime ────────────────────────────────────────────── */

  useEffect(() => {
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current);
    if (!suggestion || result) return undefined;
    const ttl = BUBBLE_TTL_MS[suggestion.urgency] ?? BUBBLE_TTL_MS.normal;
    bubbleTimer.current = window.setTimeout(() => setSuggestion(null), ttl);
    return () => window.clearTimeout(bubbleTimer.current);
  }, [suggestion, result]);

  /* ── Idle drift (pet-style: move the window, not the inner div) ────── */
  // The window is now sized to the avatar (+ bubble when visible), so drift
  // moves the window origin via shell.updateBounds. The avatar itself stays
  // anchored inside the window (bottom padding) and only bobs.

  const syncWindowBounds = useCallback(() => {
    const { width: winW, height: winH } = windowSizeFor(avatarWidth, avatarHeight, bubbleSizeRef.current, avatarRef.current);
    // Resize in place; main keeps the avatar's corner still (avatar sits right when bubble points left).
    shell()?.updateBounds?.({ width: winW + routine.padding * 2, height: winH + routine.padding * 2, routineInset: routine.padding, anchor: side === 'left' ? 'right' : 'left' });
  }, [avatarWidth, avatarHeight, side, routine.padding]);

  const drift = useCallback(() => {
    const { width: winW, height: winH } = windowSizeFor(avatarWidth, avatarHeight, bubbleSizeRef.current, avatarRef.current);
    const workArea = getScreenWorkArea();
    const maxX = workArea.x + workArea.width - winW - EDGE_MARGIN;
    const maxY = workArea.y + workArea.height - winH - EDGE_MARGIN;
    const minX = workArea.x + EDGE_MARGIN;
    const minY = workArea.y + EDGE_MARGIN;
    // Stay along the right two-fifths of the screen: near enough to notice,
    // far enough from where most work happens. Like OpenPets default
    // windowOrigin at maxX -40, minY +40.
    const targetX = Math.max(minX, maxX - Math.random() * (workArea.width * 0.18));
    const targetY = Math.max(minY, minY + Math.random() * Math.max(1, maxY - minY));
    const nextSide = targetX > workArea.x + workArea.width * 0.5 ? 'left' : 'right';
    setSide(nextSide);

    // Move the window itself. Use immediate set when reduced motion, otherwise
    // the main process will animate via setBounds (no GSAP transform on the
    // wrapper — that would push the avatar outside the small window).
    shell()?.updateBounds?.({ x: targetX, y: targetY, width: winW, height: winH });
  }, [avatarWidth, avatarHeight]);

  useEffect(() => {
    const node = avatarRef.current;
    if (!node) return undefined;

    // Initial window already parked bottom-right by main. Just start bob.
    let bob = null;
    const startBob = () => {
      bob?.kill();
      gsap.set(node, { yPercent: 0 });
      if (prefersReducedMotion() || routine.busy) return;
      bob = gsap.to(node, {
        yPercent: -cssNumber(node, '--briizy-bob-distance', BOB_DISTANCE_PERCENT),
        duration: cssNumber(node, '--briizy-bob-seconds', BOB_SECONDS),
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      });
    };
    startBob();

    syncWindowBounds();

    // The stage changed a layout value: pick up the new numbers without a reload.
    const onLayoutChange = (event) => {
      if (event.detail?.side === 'left' || event.detail?.side === 'right') setSide(event.detail.side);
      if (!event.detail?.name || event.detail.name.startsWith('--briizy-bob')) startBob();
      syncWindowBounds();
    };
    window.addEventListener(LAYOUT_CHANGE_EVENT, onLayoutChange);

    const scheduleDrift = () => {
      driftTimer.current = window.setTimeout(() => {
        if (!routine.busyRef.current && !window.__BRIIZY_WORKSHOP__ && !bubbleSizeRef.current && !interactiveRef.current) drift();
        scheduleDrift();
      }, DRIFT_MIN_MS + Math.random() * (DRIFT_MAX_MS - DRIFT_MIN_MS));
    };
    scheduleDrift();

    let previousWorkArea = getScreenWorkArea();
    const onResize = () => {
      // Screen workArea changed — re-clamp is handled in main's fitToDisplay,
      // but side may need flipping if window straddles center.
      const workArea = getScreenWorkArea();
      if (workArea.x === previousWorkArea.x && workArea.y === previousWorkArea.y && workArea.width === previousWorkArea.width && workArea.height === previousWorkArea.height) return;
      previousWorkArea = workArea;
      // Keep window on-screen by drifting if needed; main also clamps.
      if (!routine.busyRef.current && !window.__BRIIZY_WORKSHOP__ && !bubbleSizeRef.current && !interactiveRef.current) drift();
    };
    // Screen avail size change is not a window resize in small-window mode,
    // so listen to screen orientation if available.
    window.addEventListener('resize', onResize);
    const requestedDrift = () => { if (!routine.busyRef.current) drift(); };
    window.addEventListener('briizy-drift-request', requestedDrift);
    return () => {
      bob?.kill();
      gsap.killTweensOf(node);
      window.clearTimeout(driftTimer.current);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('briizy-drift-request', requestedDrift);
      window.removeEventListener(LAYOUT_CHANGE_EVENT, onLayoutChange);
    };
  }, [drift, syncWindowBounds, routine.busy]);

  const hasBubble = !!(suggestion || result || chatOpen);

  // Measure whatever bubble is up; content changes (replies, approval text) re-measure too.
  useLayoutEffect(() => {
    const node = bubbleRef.current;
    if (!hasBubble || !node) {
      setBubbleSize(null);
      return undefined;
    }
    const measure = () => setBubbleSize((current) => (
      current?.width === node.offsetWidth && current?.height === node.offsetHeight
        ? current
        : { width: node.offsetWidth, height: node.offsetHeight }
    ));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasBubble]);

  // Window follows the measured bubble (or shrinks back to the avatar when none).
  useEffect(() => {
    bubbleSizeRef.current = bubbleSize;
    syncWindowBounds();
  }, [bubbleSize, syncWindowBounds]);

  // Quick chat needs the keyboard; the overlay is otherwise never focusable.
  useEffect(() => {
    shell()?.setChatActive?.(chatOpen);
  }, [chatOpen]);


  /* ── Actions ─────────────────────────────────────────────────────── */

  const decide = async (verdict) => {
    if (!suggestion) return;
    setAvatar('thinking');
    await shell()?.decide({ id: suggestion.id, verdict, kind: suggestion.kind });
  };

  const openInApp = () => {
    shell()?.openInApp({
      route: suggestion?.route || 'notefalls',
      sessionId: suggestion?.sessionId,
      frameId: suggestion?.frameId,
    });
    setSuggestion(null);
  };

  const submitQuickChat = (event) => {
    event.preventDefault();
    const message = chatInput.trim();
    if (!message || ['queued', 'working'].includes(quickChat.status)) return;
    const requestId = crypto.randomUUID();
    setQuickChat({ requestId, status: 'queued', response: '' });
    setChatInput('');
    shell()?.requestChat?.({ requestId, message });
  };

  const baseAvatar = useMemo(() => {
    if (result) return result.result?.ok ? 'working' : 'error';
    if (suggestion || chatOpen) return 'speaking';
    return avatar;
  }, [avatar, suggestion, result, chatOpen]);

  const previousAvatar = useRef(null);
  useEffect(() => {
    if (previousAvatar.current !== baseAvatar) routine.fire(`sprite:${baseAvatar}`);
    previousAvatar.current = baseAvatar;
  }, [baseAvatar, routine.fire]);
  const previousChatOpen = useRef(false);
  useEffect(() => {
    if (chatOpen && !previousChatOpen.current) routine.fire('chat-open');
    previousChatOpen.current = chatOpen;
  }, [chatOpen, routine.fire]);
  const effectiveAvatar = routine.sprite || baseAvatar;

  const cell = AVATAR_CELLS[effectiveAvatar] ?? AVATAR_CELLS.idle;
  // A percentage background-position spreads the sheet's overflow across 0–100%, so cell n sits at n/(cells-1).
  const cellOffset = `${(cell / (AVATAR_CELL_COUNT - 1)) * 100}%`;

  // Blink over the sprite swap (.briizy-avatar.is-swapping, length from --briizy-swap).
  const [swapping, setSwapping] = useState(false);
  const lastCellRef = useRef(cell);
  useEffect(() => {
    if (lastCellRef.current === cell) return;
    lastCellRef.current = cell;
    setSwapping(true);
  }, [cell]);
  const statusLine = status ? describeStatus(status) : '';

  return (
    <div className="briizy-stage">
      {/* Ambient focus feedback: a coloured screen edge, no popup, no sound, and
          nothing to dismiss. Rendered in the existing overlay rather than a
          second transparent window — this one already covers the display and is
          already click-through. */}
      {focus && (
        <div
          className={`briizy-glow is-${focus.state}`}
          title={focus.note || `${focus.state} — ${focus.goal || ''}`}
        />
      )}

      <div
        className={`briizy-avatar-wrap briizy-avatar-wrap--${side}`}
        ref={avatarRef}
        style={{ '--briizy-w': `${avatarWidth}px`, '--briizy-h': `${avatarHeight}px`, bottom: `calc(var(--briizy-wrap-bottom) + ${routine.padding}px)`, [side === 'left' ? 'right' : 'left']: `calc(var(--briizy-wrap-side) + ${routine.padding}px)` }}
      >
        {(suggestion || result || chatOpen) && (
          <div
            className={`briizy-bubble briizy-bubble--${side}${result ? ' is-result' : ''}`}
            ref={bubbleRef}
          >
            {chatOpen ? (
              <>
                <p className="briizy-bubble__title">Briizy</p>
                <p className="briizy-bubble__body" aria-live="polite">
                  {quickChat.status === 'approval'
                    ? quickChat.response || 'I need your approval in briizOS before I can continue.'
                    : quickChat.response || (['queued', 'working'].includes(quickChat.status) ? 'Thinking…' : 'What’s on your mind?')}
                </p>
                <form className="briizy-chat-form" onSubmit={submitQuickChat}>
                  <input
                    aria-label="Message Briizy"
                    placeholder="Talk to Briizy…"
                    autoFocus
                    value={chatInput}
                    disabled={['queued', 'working'].includes(quickChat.status)}
                    onChange={(event) => setChatInput(event.target.value)}
                  />
                  <button type="submit" disabled={!chatInput.trim() || ['queued', 'working'].includes(quickChat.status)}>send</button>
                </form>
                <div className="briizy-bubble__actions briizy-chat-actions">
                  <button type="button" className="briizy-btn briizy-btn--open" onClick={() => shell()?.openInApp({ route: 'chat' })}>open in briizOS</button>
                  <button type="button" className="briizy-btn" onClick={() => setChatOpen(false)}>close</button>
                </div>
              </>
            ) : result ? (
              <p className="briizy-bubble__result">
                {result.result?.ok
                  ? (result.decision?.verdict === 'accept' ? 'Added to your tasks — nothing started.' : 'Dismissed.')
                  : `Couldn't do that: ${result.result?.reason || 'unknown reason'}`}
              </p>
            ) : (
              <>
                {suggestion.title && <p className="briizy-bubble__title">{suggestion.title}</p>}
                <p className="briizy-bubble__body">{suggestion.summary || suggestion.body}</p>
                {suggestion.rationale && (
                  <p className="briizy-bubble__why">{suggestion.rationale}</p>
                )}
                <div className="briizy-bubble__actions">
                  <button
                    type="button"
                    className="briizy-btn briizy-btn--accept"
                    onClick={() => decide('accept')}
                    title="Add this as a pending task — nothing runs on its own"
                  >
                    ✓
                  </button>
                  <button
                    type="button"
                    className="briizy-btn briizy-btn--dismiss"
                    onClick={() => decide('dismiss')}
                    title="Dismiss"
                  >
                    ✗
                  </button>
                  <button type="button" className="briizy-btn briizy-btn--open" onClick={openInApp}>
                    open in briizOS
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {hovered && !suggestion && statusLine && (
          <div className={`briizy-tip briizy-tip--${side}`}>{statusLine}</div>
        )}

        <button
          ref={spriteRef}
          type="button"
          className={`briizy-avatar is-${effectiveAvatar}${hovered ? ' is-hovered' : ''}${swapping ? ' is-swapping' : ''}`}
          style={{
            backgroundImage: `url(${moodSheet})`,
            backgroundPositionX: cellOffset,
          }}
          onAnimationEnd={(event) => { if (event.animationName === 'briizy-swap') setSwapping(false); }}
          onPointerEnter={() => routine.fire('hover')}
          onPointerLeave={() => routine.fire('leave')}
          onClick={() => { if (!routine.fire('click') && !routine.fire('doubleclick', true)) setChatOpen((open) => !open); }}
          onDoubleClick={() => routine.fire('doubleclick')}
          onContextMenu={(event) => {
            event.preventDefault();
            if (routine.fire('rightclick')) return;
            shell()?.hide();
          }}
          aria-label={`briizy — ${effectiveAvatar}. Click to chat, right-click to hide.`}
        />
      </div>
    </div>
  );
}

/** One short line for the hover tip — what briizy is doing right now. */
function describeStatus(status) {
  switch (status.state) {
    case 'capturingWindow':
      return status.captureStrategy === 'alternate' && status.session?.kind !== 'display'
        ? 'next: active window'
        : `watching ${status.current?.appName || 'the active window'}`;
    case 'capturingDisplay':
      return status.captureStrategy === 'alternate' && status.session?.kind !== 'display'
        ? 'next: full display'
        : 'recording this display';
    case 'paused': return status.enabled ? 'paused' : 'off';
    case 'permissionRequired': return 'needs Screen Recording permission';
    case 'unavailable': return 'capture helper unavailable';
    case 'error': return status.lastError || 'something went wrong';
    default: return 'idle';
  }
}

export default BriizyShell;
