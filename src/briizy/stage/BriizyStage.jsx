/**
 * Stage for the briizy overlay: the real BriizyShell inside a stand-in for its
 * small desktop window, which the fake main-process shell moves and resizes.
 * Close-up view by default (the window, big, with anything spilling outside it
 * still visible); desktop view for drift and placement. The panel sends every
 * event main can send, logs every call the overlay makes back, and holds the
 * sliders that edit briizy.css's layout block (Tweaks.jsx, tweaks.js).
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { BriizyShell } from '../BriizyShell.jsx';
import {
  AVATAR_STATES, CHAT_MODES, DESKTOPS, FOCUS_PRESETS, SEQUENCES, STATUS_PRESETS, SUGGESTION_PRESETS, fakeShell, parseSequence,
} from './fakeShell.js';
import { tweakStore } from './tweaks.js';
import { Tweaks } from './Tweaks.jsx';
import { DragLayer } from './DragLayer.jsx';
import { RoutineWorkshop } from './RoutineWorkshop.jsx';
import { I } from './icons.jsx';

// ==== VIEW ====
const CLOSEUP_MARGIN_PX = 110; // room kept around the window in "fill" so spillover stays visible
const CLOSEUP_TOP_PX = 0;      // the chrome floats over the canvas, so nothing is reserved above it
const CLOSEUP_ZOOMS = [['fill', 'fill'], ['1', '1×'], ['2', '2×'], ['3', '3×']];
const DESKTOP_ZOOMS = [['fit', 'fit'], ['0.5', '50%'], ['1', '100%']];
const BOX_POLL_MS = 100;

const SPOTS = [['top-left', 'top left'], ['top-right', 'top right'], ['center', 'center'], ['bottom-left', 'bottom left'], ['bottom-right', 'bottom right']];
const DIR_LABEL = { in: 'to Briizy', out: 'from Briizy', sim: 'stage' };
const BOX_PARTS = [['wrap', '.briizy-avatar-wrap'], ['avatar', '.briizy-avatar'], ['bubble', '.briizy-bubble'], ['tip', '.briizy-tip']];

function Btn({ active, className = '', ...props }) {
  return <button type="button" className={`stage-btn${active ? ' is-active' : ''} ${className}`.trim()} {...props} />;
}

function clock(t) {
  const d = new Date(t);
  return `${d.toLocaleTimeString([], { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

/** Where the window sits on the screen, in words. */
function placeInWords(win, workArea) {
  if (!win) return '';
  const cx = (win.x + win.width / 2 - workArea.x) / workArea.width;
  const cy = (win.y + win.height / 2 - workArea.y) / workArea.height;
  const v = cy < 0.34 ? 'top' : cy > 0.66 ? 'bottom' : 'middle';
  const h = cx < 0.34 ? 'left' : cx > 0.66 ? 'right' : 'center';
  return v === 'middle' && h === 'center' ? 'center of the screen' : `${v}${h === 'center' ? '' : ` ${h}`} of the screen`;
}

function lastChangeInWords(entry, anchor) {
  if (!entry) return '—';
  const moving = Number.isFinite(entry.x) || Number.isFinite(entry.y);
  if (moving) return `moved to ${Math.round(entry.x)}, ${Math.round(entry.y)}`;
  if (!entry.width) return '—';
  return `resized to ${entry.width} × ${entry.height}; the ${entry.anchor || anchor} edge stayed put`;
}

/** Layout boxes of the overlay's parts, relative to the window's top-left, before any animation or hover transform. */
function useBoxes(win) {
  const [boxes, setBoxes] = useState({ rows: [], avatarShows: null, side: 'left' });
  const winRef = useRef(win);
  winRef.current = win;
  const lastRef = useRef('');
  const refresh = useCallback(() => {
    const winEl = document.querySelector('.stage-window');
    const size = winRef.current;
    if (!winEl || !size) return;
    tweakStore.refreshFileValues();
    const rows = BOX_PARTS.map(([name, selector]) => {
      const el = winEl.querySelector(selector);
      if (!el) return null;
      let x = 0;
      let y = 0;
      for (let n = el; n && n !== winEl; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      const spill = [];
      if (x < 0) spill.push(`${-x}px past the left edge`);
      if (y < 0) spill.push(`${-y}px above the top`);
      if (x + width > size.width) spill.push(`${x + width - size.width}px past the right edge`);
      if (y + height > size.height) spill.push(`${y + height - size.height}px below the bottom`);
      return { name, x, y, width, height, spill };
    }).filter(Boolean);
    const avatarShows = winEl.querySelector('.briizy-avatar')?.className.match(/\bis-([a-z]+)/)?.[1] || null;
    const side = winEl.querySelector('.briizy-avatar-wrap')?.classList.contains('briizy-avatar-wrap--right') ? 'right' : 'left';
    const next = { rows, avatarShows, side };
    const key = JSON.stringify(next);
    if (key !== lastRef.current) { lastRef.current = key; setBoxes(next); }
  }, []);
  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, BOX_POLL_MS);
    return () => window.clearInterval(id);
  }, [refresh]);
  return { ...boxes, refresh };
}

/**
 * The close-up camera: the point on the fake screen drawn at the view's centre.
 * It follows the window when the window moves. When the window only resizes
 * around a kept corner (a bubble opening), or the "fill" zoom changes because of
 * that, the kept corner stays exactly where it was on the view, so Briizy holds
 * still while the bubble grows out of it, as on the real desktop.
 */
function useCloseupCamera(win, zoom, mode, viewSize) {
  const camRef = useRef(null);
  const prevRef = useRef(null);
  const [, bump] = useReducer((n) => n + 1, 0);
  useLayoutEffect(() => {
    if (!win) return;
    const prev = prevRef.current;
    prevRef.current = { win, zoom, mode };
    const center = { x: win.x + win.width / 2, y: win.y + win.height / 2 };
    if (!prev || !camRef.current || prev.mode !== mode) { camRef.current = center; bump(); return; }
    const p = prev.win;
    const keptLeft = p.x === win.x;
    const keptRight = p.x + p.width === win.x + win.width;
    const keptTop = p.y === win.y;
    const keptBottom = p.y + p.height === win.y + win.height;
    const sizeChanged = p.width !== win.width || p.height !== win.height;
    if (!(keptLeft || keptRight) || !(keptTop || keptBottom)) { camRef.current = center; bump(); return; } // a move
    if (!sizeChanged) return; // a zoom change alone keeps the view centre
    const corner = { x: keptRight && !keptLeft ? win.x + win.width : win.x, y: keptBottom && !keptTop ? win.y + win.height : win.y };
    const viewPos = { x: (corner.x - camRef.current.x) * prev.zoom, y: (corner.y - camRef.current.y) * prev.zoom };
    const cam = { x: corner.x - viewPos.x / zoom, y: corner.y - viewPos.y / zoom };
    // Pan only as far as needed to keep the whole window in view (when it fits), so a bubble never grows off the edge.
    const fit = (camAxis, pos, size, viewLen, pad) => {
      const left = viewLen / 2 + (pos - camAxis) * zoom;
      const right = left + size * zoom;
      if (size * zoom > viewLen - pad * 2) return camAxis;
      if (left < pad) return camAxis - (pad - left) / zoom;
      if (right > viewLen - pad) return camAxis + (right - (viewLen - pad)) / zoom;
      return camAxis;
    };
    camRef.current = { x: fit(cam.x, win.x, win.width, viewSize.width, 16), y: fit(cam.y, win.y, win.height, viewSize.height - CLOSEUP_TOP_PX, 16) };
    bump();
  }, [win?.x, win?.y, win?.width, win?.height, zoom, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const recenter = useCallback(() => {
    if (!win) return;
    camRef.current = { x: win.x + win.width / 2, y: win.y + win.height / 2 };
    bump();
  }, [win]);
  return { camera: camRef.current, recenter };
}

export function BriizyStage() {
  const snap = useSyncExternalStore(fakeShell.subscribe, fakeShell.getSnapshot);
  const [view, setView] = useState({ mode: 'closeup', closeupZoom: '2', desktopZoom: 'fit', guides: false, clip: true, drag: false });
  const [diagnostics, setDiagnostics] = useState(false);
  const [viewSize, setViewSize] = useState({ width: 900, height: 700 });
  const [loop, setLoop] = useState(false);
  const [customSequence, setCustomSequence] = useState('idle 800, thinking 1200, speaking 2000, idle 0');
  const viewRef = useRef(null);
  const shellNode = useMemo(() => <BriizyShell />, []); // mounted once, like the real overlay document
  const attachWindow = useCallback((node) => { if (node) tweakStore.attach(node); }, []); // overrides from the sliders live on this element
  const { rows: boxes, avatarShows, side, refresh } = useBoxes(snap.window);

  const { screen, workArea, desktop, window: win } = snap;

  useEffect(() => {
    const node = viewRef.current;
    if (!node) return undefined;
    const update = () => {
      const rect = node.getBoundingClientRect();
      setViewSize({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const closeup = view.mode === 'closeup';
  let zoom = 1;
  if (closeup) {
    if (view.closeupZoom === 'fill' && win) {
      zoom = Math.min(3, Math.max(0.5,
        Math.min((viewSize.width - 32) / (win.width + CLOSEUP_MARGIN_PX * 2), (viewSize.height - 90) / (win.height + CLOSEUP_MARGIN_PX * 2))));
    } else if (view.closeupZoom !== 'fill') zoom = Number(view.closeupZoom);
  } else if (view.desktopZoom === 'fit') {
    zoom = Math.max(0.1, Math.min((viewSize.width - 32) / screen.width, (viewSize.height - 64) / screen.height));
  } else zoom = Number(view.desktopZoom);
  const { camera, recenter } = useCloseupCamera(win, zoom, view.mode, viewSize);

  const dock = snap.dockHidden ? 0 : desktop.dock;
  const activeStatus = STATUS_PRESETS.find((preset) => preset.id === snap.statusId);
  const dragOn = closeup && view.drag;
  const windowClass = [
    'stage-window',
    snap.interactive ? 'is-interactive' : '',
    snap.focusable ? 'is-focusable' : '',
    view.guides ? 'show-guides' : '',
    view.clip ? 'is-clipped' : '',
    snap.visible ? '' : 'is-hidden',
  ].filter(Boolean).join(' ');
  const windowLabel = win ? `${win.width} × ${win.height} · ${snap.interactive ? 'takes clicks' : 'clicks pass through'}${snap.focusable ? ' · has the keyboard' : ''}` : '';
  const zooms = closeup ? CLOSEUP_ZOOMS : DESKTOP_ZOOMS;
  const zoomKey = closeup ? 'closeupZoom' : 'desktopZoom';

  const labelStyle = closeup
    ? { left: 0, top: -16 }
    : { left: win?.x ?? 0, top: win?.y ?? 0, transform: `translateY(-100%) scale(${1 / zoom})`, transformOrigin: '0 100%' };
  const cam = camera || (win ? { x: win.x + win.width / 2, y: win.y + win.height / 2 } : { x: 0, y: 0 });
  const canvasStyle = closeup
    ? { width: win?.width ?? 0, height: win?.height ?? 0, transform: `translate(${((win?.x ?? 0) - cam.x) * zoom}px, ${((win?.y ?? 0) - cam.y) * zoom}px) scale(${zoom})` }
    : { width: screen.width, height: screen.height, transform: `scale(${zoom})` };

  const playCustom = (event) => {
    event.preventDefault();
    fakeShell.playSequence(parseSequence(customSequence), 'custom', loop);
  };

  const toggleDiagnostics = () => { setDiagnostics((value) => !value); setView((value) => ({ ...value, drag: false })); };
  const fitZoom = closeup ? 'fill' : 'fit';
  const tools = (
    <>
      <div className="rw-zoom" role="group" aria-label="Zoom">
        <div className="rw-zoom-row">
          {zooms.filter(([value]) => value !== fitZoom).map(([value, label]) => (
            <button key={value} type="button" className={view[zoomKey] === value ? 'is-on' : ''} aria-pressed={view[zoomKey] === value} onClick={() => setView((v) => ({ ...v, [zoomKey]: value }))}>{label}</button>
          ))}
        </div>
        <button type="button" className={`rw-zoom-fill${view[zoomKey] === fitZoom ? ' is-on' : ''}`} aria-pressed={view[zoomKey] === fitZoom} onClick={() => setView((v) => ({ ...v, [zoomKey]: fitZoom }))}>{fitZoom}</button>
      </div>
      <div className="rw-tools">
        <button type="button" className={`rw-icon${view.guides ? ' is-on' : ''}`} aria-pressed={view.guides} onClick={() => setView((v) => ({ ...v, guides: !v.guides }))} title="Guides: outline and name each box"><I.guides /></button>
        <button type="button" className={`rw-icon${closeup ? ' is-on' : ''}`} aria-pressed={closeup} onClick={() => setView((v) => ({ ...v, mode: closeup ? 'desktop' : 'closeup' }))} title={closeup ? 'Close-up · click for the desktop view' : 'Desktop · click for the close-up'}><I.monitor /></button>
        <button type="button" className={`rw-icon${view.clip ? ' is-on' : ''}`} aria-pressed={view.clip} onClick={() => setView((v) => ({ ...v, clip: !v.clip }))} title="Clip to the window, as the real window does"><I.scissors /></button>
        <button type="button" className={`rw-icon${diagnostics ? ' is-on' : ''}`} aria-pressed={diagnostics} onClick={toggleDiagnostics} title="Layout & diagnostics"><I.lens /></button>
      </div>
      {closeup
        ? <button type="button" className="rw-icon rw-tools-extra" onClick={recenter} title="Bring the window back to the middle"><I.center /></button>
        : <div className="rw-desktop-tools">
            <select value={desktop.id} onChange={(event) => fakeShell.setDesktop(event.target.value)} aria-label="Screen">
              {DESKTOPS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label} · {entry.width}×{entry.height}</option>)}
            </select>
            <Btn active={!snap.dockHidden} onClick={() => fakeShell.setDockHidden(!snap.dockHidden)}>Dock</Btn>
          </div>}
      <span className="rw-zoom-readout">{Math.round(zoom * 100)}%</span>
    </>
  );
  const canvas = (
    <section className={`stage-view${closeup ? ' is-closeup' : ' is-desktop'}`} ref={viewRef}>

      {/* One canvas for both views: the window element keeps its place in the tree, so the overlay never remounts. */}
      <div className={`stage-canvas-box${closeup ? ' is-closeup' : ' is-desktop'}`} style={closeup ? undefined : { width: screen.width * zoom, height: screen.height * zoom }}>
        <div className="stage-canvas" style={canvasStyle}>
          {!closeup && (
            <>
              <div className="stage-menubar" style={{ height: desktop.menuBar }}>
                <b>briizOS</b><span>File</span><span>Edit</span><span>View</span>
                <span className="stage-menubar__right">{new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
              </div>
              <div className="stage-workarea" style={{ left: workArea.x, top: workArea.y, width: workArea.width, height: workArea.height }} />
              {dock > 0 && <div className="stage-dock" style={{ height: dock }} />}
            </>
          )}
          {win && (
            <div key="label" className="stage-window-label" style={{ ...labelStyle, visibility: snap.visible ? 'visible' : 'hidden' }}>{windowLabel}</div>
          )}
          {win && (
            <div
              key="window"
              className={windowClass}
              ref={attachWindow}
              style={closeup ? { left: 0, top: 0, width: win.width, height: win.height } : { left: win.x, top: win.y, width: win.width, height: win.height }}
            >
              <div className="briizy-root">{shellNode}</div>
            </div>
          )}
          {dragOn && win && snap.visible && (
            <DragLayer boxes={boxes} side={side} zoom={zoom} width={win.width} height={win.height} onMoved={refresh} />
          )}
        </div>
      </div>

      {closeup && !snap.visible && <p className="stage-closeup__hidden">Briizy is hidden. Use “show” in the window group to bring it back.</p>}
      {dragOn && snap.visible && <p className="stage-drag__hint">Drag a box to move it. Wrap and avatar move by pixels; bubble and tip by their rise and overlap. Briizy's own clicks are off while this is on.</p>}
      {closeup && win && (
        <button type="button" className="stage-minimap" style={{ height: 150 * (screen.height / screen.width) }} onClick={() => setView((v) => ({ ...v, mode: 'desktop' }))} title="Open the desktop view">
          <span className="stage-minimap__work" style={{ left: `${(workArea.x / screen.width) * 100}%`, top: `${(workArea.y / screen.height) * 100}%`, width: `${(workArea.width / screen.width) * 100}%`, height: `${(workArea.height / screen.height) * 100}%` }} />
          <span className="stage-minimap__win" style={{ left: `${(win.x / screen.width) * 100}%`, top: `${(win.y / screen.height) * 100}%`, width: `${(win.width / screen.width) * 100}%`, height: `${(win.height / screen.height) * 100}%` }} />
          <span className="stage-minimap__caption">{placeInWords(win, workArea)} · {win.x}, {win.y}</span>
        </button>
      )}
    </section>
  );

  return (
    <div className="stage is-workshop">
      <RoutineWorkshop zoom={zoom} diagnostics={diagnostics} onDiagnostics={toggleDiagnostics} tools={tools} canvas={canvas} />
      <aside className="stage-panel" hidden={!diagnostics}>
        <div className="stage-panel__scroll">
          <dl className="stage-readout">
            <dt>window</dt><dd>{win ? `${win.width} × ${win.height} · ${placeInWords(win, workArea)}` : 'none'}{snap.visible ? '' : ' · hidden'}</dd>
            <dt>clicks</dt><dd>{snap.interactive ? 'land on Briizy' : 'pass through to the desktop'}</dd>
            <dt>keyboard</dt><dd>{snap.focusable ? 'taken by the chat box' : 'not taken'}</dd>
            <dt>looks</dt><dd>{avatarShows || '—'}{avatarShows && snap.lastAvatar && avatarShows !== snap.lastAvatar ? ` (main sent ${snap.lastAvatar})` : ''} · {snap.config.avatarSizePx}px wide{snap.sequence ? ` · playing ${snap.sequence.label} ${snap.sequence.step + 1}/${snap.sequence.total}` : ''}</dd>
            <dt>bubble side</dt><dd>{side === 'left' ? 'left of the avatar; the avatar hugs the window’s right edge' : 'right of the avatar; the avatar hugs the window’s left edge'}</dd>
            <dt>capture</dt><dd>{activeStatus?.label || '—'}</dd>
            <dt>last change</dt><dd>{lastChangeInWords(snap.lastBounds, snap.anchor)}</dd>
            <dt>bubble</dt><dd>{snap.suggestion ? `${snap.suggestion.kind} suggestion · ${snap.suggestion.urgency}` : 'none pending'}</dd>
            <dt>focus tint</dt><dd>{snap.focus?.state || 'none'}</dd>
          </dl>

          <div className="stage-group">
            <h3>boxes · from the window's top-left corner, before animation</h3>
            {boxes.length === 0 ? <p className="stage-empty">nothing rendered</p> : (
              <table className="stage-boxes">
                <tbody>
                  {boxes.map((box) => (
                    <tr key={box.name} className={`is-${box.name}`}>
                      <th>{box.name}</th>
                      <td>{box.x}, {box.y}</td>
                      <td>{box.width} × {box.height}</td>
                      <td className={box.spill.length ? 'is-spill' : ''}>{box.spill.length ? box.spill.join(' · ') : 'inside the window'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <Tweaks side={side} dragOn={dragOn} onToggleDrag={() => setView((v) => ({ ...v, mode: 'closeup', drag: !v.drag }))} />

          <div className="stage-group">
            <h3>avatar · sprite</h3>
            <div className="stage-group__row">
              {AVATAR_STATES.map((state) => (
                <Btn key={state} active={snap.lastAvatar === state} onClick={() => fakeShell.pushAvatar(state)}>{state}</Btn>
              ))}
            </div>
            <label className="stage-slider">
              <input type="range" min="48" max="140" step="1" value={snap.config.avatarSizePx} onChange={(event) => fakeShell.setAvatarSize(event.target.value)} />
              <span>{snap.config.avatarSizePx}px</span>
            </label>
            <h4>sequences · one sprite after another</h4>
            <div className="stage-group__row">
              {SEQUENCES.map((sequence) => (
                <Btn key={sequence.id} active={snap.sequence?.label === sequence.label} onClick={() => fakeShell.playSequence(sequence.steps, sequence.label, loop)}>{sequence.label}</Btn>
              ))}
              <label className="stage-check">
                <input type="checkbox" checked={loop} onChange={(event) => setLoop(event.target.checked)} />
                loop
              </label>
              <Btn disabled={!snap.sequence} onClick={() => fakeShell.stopSequence()}>stop</Btn>
            </div>
            <form className="stage-sequence" onSubmit={playCustom}>
              <input value={customSequence} onChange={(event) => setCustomSequence(event.target.value)} aria-label="Custom sequence: state and milliseconds, comma-separated" spellCheck={false} />
              <button type="submit" className="stage-btn">play</button>
            </form>
          </div>

          <div className="stage-group">
            <h3>capture status</h3>
            <div className="stage-group__row">
              {STATUS_PRESETS.map((preset) => (
                <Btn key={preset.id} active={snap.statusId === preset.id} onClick={() => fakeShell.setStatus(preset.id)}>{preset.label}</Btn>
              ))}
            </div>
          </div>

          <div className="stage-group">
            <h3>suggestion</h3>
            <div className="stage-group__row">
              {SUGGESTION_PRESETS.map((preset) => (
                <Btn key={preset.id} onClick={() => fakeShell.showSuggestion(preset.id)}>{preset.label}</Btn>
              ))}
            </div>
            <div className="stage-group__row">
              <Btn disabled={!snap.suggestion} onClick={() => fakeShell.dismissSuggestion()}>retract it</Btn>
              <label className="stage-check">
                <input type="checkbox" checked={snap.failNextDecision} onChange={(event) => fakeShell.setFailNextDecision(event.target.checked)} />
                next ✓ or ✗ fails
              </label>
            </div>
          </div>

          <div className="stage-group">
            <h3>focus tint</h3>
            <div className="stage-group__row">
              {FOCUS_PRESETS.map((preset) => (
                <Btn key={preset.id} active={(snap.focus?.state || 'clear') === preset.id} onClick={() => fakeShell.sendFocus(preset.id)}>{preset.label}</Btn>
              ))}
            </div>
          </div>

          <div className="stage-group">
            <h3>quick chat · answer the next message with</h3>
            <div className="stage-group__row">
              {CHAT_MODES.map((mode) => (
                <Btn key={mode.id} active={snap.chatMode === mode.id} onClick={() => fakeShell.setChatMode(mode.id)}>{mode.label}</Btn>
              ))}
            </div>
            <div className="stage-group__row">
              <Btn onClick={() => fakeShell.pushApproval()} title="What saved Chats sends when a tool needs your OK">approval prompt now</Btn>
            </div>
          </div>

          <div className="stage-group">
            <h3>window</h3>
            <div className="stage-group__row">
              {SPOTS.map(([id, label]) => <Btn key={id} onClick={() => fakeShell.moveTo(id)}>{label}</Btn>)}
            </div>
            <div className="stage-group__row">
              <Btn onClick={() => fakeShell.parkDefault()}>park default</Btn>
              <Btn onClick={() => fakeShell.fitToDisplay()}>fit to display</Btn>
              <Btn onClick={() => fakeShell.nudgeDrift()} title="Sends the screen-change event the overlay drifts on">drift now</Btn>
              <Btn onClick={() => fakeShell.setAvatarVisible(!snap.config.avatarVisible)}>{snap.config.avatarVisible ? 'hide' : 'show'}</Btn>
            </div>
          </div>
        </div>

        <div className="stage-log">
          <div className="stage-log__bar">
            <span>{snap.log.length} events · <i className="is-in">to Briizy</i> = main sends · <i className="is-out">from Briizy</i> = overlay asks</span>
            <Btn onClick={() => fakeShell.clearLog()}>clear</Btn>
          </div>
          <ol>
            {snap.log.map((entry) => (
              <li key={entry.id} className={`dir-${entry.dir}`}>
                <time>{clock(entry.t)}</time>
                <span className="dir">{DIR_LABEL[entry.dir]}</span>
                <details>
                  <summary><b>{entry.channel}</b> {entry.summary}</summary>
                  {entry.data !== undefined && <pre>{JSON.stringify(entry.data, null, 1)}</pre>}
                </details>
              </li>
            ))}
          </ol>
        </div>
      </aside>
    </div>
  );
}

export default BriizyStage;
