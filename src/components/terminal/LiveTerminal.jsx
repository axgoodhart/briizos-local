import { useEffect, useRef, useState } from 'react';
import { init, Terminal, FitAddon } from 'ghostty-web';
import logger from '../../lib/logger';
import { onTerminalData, terminalAvailable } from '../../lib/terminalSessions';
import { readTerminalTheme, watchTerminalTheme } from '../../lib/terminalTheme';

let engineReady = null;
function loadEngine() {
  if (!engineReady) engineReady = init().catch((error) => { engineReady = null; throw error; });
  return engineReady;
}

function release(sub) {
  if (typeof sub === 'function') sub();
  else sub?.dispose?.();
}

const twoFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/**
 * A Ghostty terminal view attached to a shell kept open in the main process.
 * Unmounting only hides the view; the shell keeps running until its owner closes it.
 * Ghostty fixes colors when a terminal opens, so a theme change builds a recolored
 * copy hidden underneath and swaps it in once drawn — no blank frame.
 */
export default function LiveTerminal({ sessionId, kind = 'widgetbar', label = 'Terminal', cwd, initialCommand, autoFocus = false, logCategory = 'terminal', className = '' }) {
  const screenRef = useRef(null);
  const [problem, setProblem] = useState('');
  const openArgs = useRef(null);
  openArgs.current = { kind, label, cwd, initialCommand };

  useEffect(() => {
    const screen = screenRef.current;
    if (!screen || !sessionId) return undefined;
    if (!terminalAvailable()) {
      setProblem('The terminal only works inside the briizOS app.');
      return undefined;
    }
    let disposed = false;
    let active = null;
    let stopWatching = () => {};
    const views = new Set();

    const take = (view, data, total) => {
      if (total <= view.seen) return;
      const start = total - data.length;
      view.term.write(start < view.seen ? data.slice(view.seen - start) : data);
      view.seen = total;
    };
    const offData = onTerminalData(sessionId, (data, total) => {
      views.forEach((view) => (view.caughtUp ? take(view, data, total) : view.queue.push([data, total])));
    });

    const build = (hidden) => {
      const layer = document.createElement('div');
      layer.className = 'live-terminal__layer';
      if (hidden) layer.style.visibility = 'hidden';
      screen.appendChild(layer);
      const look = readTerminalTheme(layer);
      const term = new Terminal({ fontSize: look.fontSize, fontFamily: look.fontFamily, theme: look.theme, cursorBlink: true, scrollback: 10000 });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(layer);
      fit.fit();
      fit.observeResize();
      const view = { layer, term, fit, seen: 0, caughtUp: false, queue: [], subs: [] };
      view.subs.push(term.onData((data) => window.api.terminalWrite({ id: sessionId, data })));
      view.subs.push(term.onResize(({ cols, rows }) => {
        if (active === view) window.api.terminalResize({ id: sessionId, cols, rows });
      }));
      views.add(view);
      return view;
    };
    const catchUp = (view, snap) => {
      if (snap?.buffer) view.term.write(snap.buffer);
      view.seen = snap?.total || 0;
      view.caughtUp = true;
      view.queue.splice(0).forEach(([data, total]) => take(view, data, total));
    };
    const destroy = (view) => {
      views.delete(view);
      view.subs.forEach(release);
      view.fit.dispose();
      view.term.dispose();
      view.layer.remove();
    };

    let rebuilding = false;
    let again = false;
    const recolor = async () => {
      if (rebuilding) { again = true; return; }
      rebuilding = true;
      const started = performance.now();
      try {
        const old = active;
        const view = build(true);
        const snap = await window.api.terminalSnapshot({ id: sessionId, cols: view.term.cols, rows: view.term.rows });
        if (disposed) return;
        catchUp(view, snap);
        await twoFrames();
        if (disposed) return;
        const hadFocus = !!old?.layer.contains(document.activeElement);
        view.layer.style.visibility = '';
        active = view;
        if (old) destroy(old);
        if (hadFocus) view.term.focus();
        window.api.terminalResize({ id: sessionId, cols: view.term.cols, rows: view.term.rows });
        logger.debug(logCategory, `Recolored “${label}” for the new theme`, { swapMs: Math.round(performance.now() - started) });
      } catch (error) {
        logger.warn(logCategory, `“${label}” could not take the new theme colors, so it keeps the previous ones until it reopens.`, { problem: error?.message });
      } finally {
        rebuilding = false;
        if (again && !disposed) { again = false; recolor(); }
      }
    };

    (async () => {
      try {
        await loadEngine();
      } catch (error) {
        setProblem('The terminal engine did not load.');
        logger.error(logCategory, `The Ghostty terminal engine did not load, so “${label}” cannot show its shell. The shell itself is unaffected.`, {
          problem: error?.message, nextStep: 'Reload the window. If it repeats, reinstall packages so ghostty-web is present.',
        });
        return;
      }
      if (disposed) return;
      const view = build(false);
      active = view;
      try {
        const snap = await window.api.terminalOpen({ id: sessionId, ...openArgs.current, cols: view.term.cols, rows: view.term.rows });
        if (disposed) return;
        catchUp(view, snap);
        setProblem('');
        if (autoFocus) view.term.focus();
        stopWatching = watchTerminalTheme(screen, recolor);
      } catch (error) {
        if (disposed) return;
        setProblem('The shell did not open. The Log Panel has the details.');
        logger.error(logCategory, `“${label}” could not open its shell`, { problem: error?.message, folder: openArgs.current.cwd || null });
      }
    })();

    return () => {
      disposed = true;
      stopWatching();
      offData();
      [...views].forEach(destroy);
    };
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`live-terminal ${className}`}>
      <div className="live-terminal__screen" ref={screenRef} />
      {problem ? <div className="live-terminal__problem">{problem}</div> : null}
    </div>
  );
}
