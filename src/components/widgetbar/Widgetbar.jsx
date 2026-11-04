import { useCallback, useEffect, useRef, useState } from 'react';
import logger from '../../lib/logger';
import LiveTerminal from '../terminal/LiveTerminal';
import CanvasSurface from '../canvases/CanvasSurface';

// ==== WIDGETBAR ====
const SETTING_KEY = 'widgetbar';
const SESSION_ID = 'widgetbar:main';
const HEIGHT_DEFAULT = 220;
const HEIGHT_MIN = 110;
const HEIGHT_MAX_SHARE = 0.75;   // of the window height
const SPLIT_DEFAULT = 0.56;      // terminal share of the width
const SPLIT_MIN = 0.2;
const SPLIT_MAX = 0.85;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const maxHeight = () => Math.round(window.innerHeight * HEIGHT_MAX_SHARE);
const homeShort = (dir = '') => dir.replace(/^\/Users\/[^/]+/, '~');

function useWidgetbarSettings() {
  const [settings, setSettings] = useState({ folder: null, height: HEIGHT_DEFAULT, split: SPLIT_DEFAULT });
  const [loaded, setLoaded] = useState(false);
  const latest = useRef(settings);
  latest.current = settings;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const row = await window.api?.localData?.settings?.get(SETTING_KEY);
        const value = row?.value || {};
        if (!cancelled) {
          setSettings({
            folder: value.folder || null,
            height: Number.isFinite(value.height) ? value.height : HEIGHT_DEFAULT,
            split: Number.isFinite(value.split) ? value.split : SPLIT_DEFAULT,
          });
        }
      } catch (error) {
        logger.warn('widgetbar', 'The Widgetbar could not read its saved folder and size, so it opened at its default size.', { problem: error?.message });
      }
      if (!cancelled) setLoaded(true);
    })();
    return () => { cancelled = true; };
  }, []);

  const save = useCallback((patch) => {
    const next = { ...latest.current, ...patch };
    setSettings(next);
    window.api?.localData?.settings?.set(SETTING_KEY, next)?.catch((error) => {
      logger.warn('widgetbar', 'The Widgetbar could not save its folder and size. They reset the next time briizOS opens.', { problem: error?.message, attempted: next });
    });
    return next;
  }, []);

  return { settings, setSettings, save, loaded };
}

// Pointer drag that reports each move and the final value.
function useDrag(onMove, onEnd) {
  return useCallback((event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    document.body.classList.add('is-widgetbar-dragging');
    let last = null;
    const move = (e) => { last = onMove(e); };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      document.body.classList.remove('is-widgetbar-dragging');
      if (last != null) onEnd(last);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }, [onMove, onEnd]);
}

function WidgetTile({ canvas }) {
  const [html, setHtml] = useState('');
  const [meta, setMeta] = useState({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await window.api?.canvasLoad?.(canvas.filename);
        const loadedMeta = await window.api?.canvasLoadMeta?.(canvas.filename);
        if (cancelled) return;
        setHtml(raw || '');
        setMeta(loadedMeta || {});
      } catch (error) {
        logger.error('widgetbar', `The widget “${canvas.title || canvas.filename}” could not load, so its space in the Widgetbar is blank.`, { canvas: canvas.filename, problem: error?.message });
      }
    })();
    return () => { cancelled = true; };
  }, [canvas.filename, canvas.title]);

  return (
    <div className="widgetbar__widget" title={canvas.title || canvas.filename}>
      <CanvasSurface title={canvas.title} html={html} meta={meta} canvasKey={`widget:${canvas.filename}`} className="widgetbar__widget-frame" />
    </div>
  );
}

export default function Widgetbar({ open, widgets = [], onBuildWidget }) {
  const { settings, setSettings, save, loaded } = useWidgetbarSettings();
  const rootRef = useRef(null);
  const askedRef = useRef(false);

  const chooseFolder = useCallback(async () => {
    if (!window.api?.islandOpenDirectoryDialog) return;
    logger.info('widgetbar', 'Asked for a folder for your work in briizOS. The Widgetbar terminal starts there.');
    const dir = await window.api.islandOpenDirectoryDialog({ title: 'Choose a folder for your work in briizOS', buttonLabel: 'Use This Folder' });
    if (!dir) {
      logger.info('widgetbar', 'No folder was chosen, so the Widgetbar terminal is waiting. Choose one from the Widgetbar any time.');
      return;
    }
    save({ folder: dir });
    logger.info('widgetbar', `The Widgetbar terminal now starts in ${homeShort(dir)}`, { folder: dir });
  }, [save]);

  useEffect(() => {
    if (open && loaded && !settings.folder && !askedRef.current) {
      askedRef.current = true;
      chooseFolder();
    }
  }, [open, loaded, settings.folder, chooseFolder]);

  const resizeHeight = useDrag(
    useCallback((e) => {
      const height = clamp(Math.round(window.innerHeight - e.clientY), HEIGHT_MIN, maxHeight());
      setSettings((s) => ({ ...s, height }));
      return height;
    }, [setSettings]),
    useCallback((height) => {
      save({ height });
      logger.info('widgetbar', `Widgetbar height set to ${height}px`, { height });
    }, [save]),
  );

  const resizeSplit = useDrag(
    useCallback((e) => {
      const box = rootRef.current?.querySelector('.widgetbar__body')?.getBoundingClientRect();
      if (!box?.width) return null;
      const split = clamp((e.clientX - box.left) / box.width, SPLIT_MIN, SPLIT_MAX);
      setSettings((s) => ({ ...s, split }));
      return split;
    }, [setSettings]),
    useCallback((split) => {
      save({ split });
      logger.info('widgetbar', `Widgetbar terminal now takes ${Math.round(split * 100)}% of the width`, { split });
    }, [save]),
  );

  const height = clamp(settings.height, HEIGHT_MIN, Math.max(HEIGHT_MIN, maxHeight()));

  return (
    <section
      ref={rootRef}
      className={`widgetbar ${open ? '' : 'closed'}`}
      style={{ '--widgetbar-height': `${height}px`, '--widgetbar-split': settings.split }}
      aria-label="Widgetbar"
      aria-hidden={!open}
      data-theme-role="widgetbar"
      data-theme-component="Application"
    >
      {open ? (
        <>
          <div className="widgetbar__grip" role="separator" aria-orientation="horizontal" aria-label="Resize the Widgetbar" title="Drag to resize" onPointerDown={resizeHeight} />
          <div className="widgetbar__body">
            <div className="widgetbar__terminal">
              {settings.folder ? (
                <LiveTerminal sessionId={SESSION_ID} kind="widgetbar" label="Widgetbar terminal" cwd={settings.folder} logCategory="widgetbar.terminal" autoFocus />
              ) : loaded ? (
                <button type="button" className="widgetbar__choose" onClick={chooseFolder}>Choose a folder for your work</button>
              ) : null}
            </div>
            <div className="widgetbar__split" role="separator" aria-orientation="vertical" aria-label="Resize terminal and widgets" onPointerDown={resizeSplit} />
            <div className="widgetbar__widgets">
              {widgets.length ? (
                <div className="widgetbar__widget-row">
                  {widgets.map((canvas) => <WidgetTile key={canvas.filename} canvas={canvas} />)}
                </div>
              ) : (
                <p className="widgetbar__empty">
                  No widgets. <button type="button" className="widgetbar__build" onClick={onBuildWidget}>Build one?</button>
                </p>
              )}
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}
