import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import logger from '../../lib/logger';
import { closeCanvas, getState, importPaths, openFullView, openPanel, select, setCanvasViewport, setUi } from './store';
import {
  attachCamera, centerOn, detachCamera, frameRects, getCamera, getScale, onCamera, panBy, screenToWorld, zoomBy, stopCameraMotion,
} from './camera';
import { trackPointer } from './gestures';
import { useStageInput } from './stageInput';
import { CARD_MIN, GLYPH, cardType } from './catalog';
import { snap, uid } from './util';
import { intersectRects, SNAPSHOT_VERSION } from './layout';
import CardFrame from './CardFrame';
import { placeFromTool } from './Island';

// ==== CANVAS ====
const FRAME_PAD = 120;                 // world units around the cards when the canvas opens
const SNAPSHOT_MIN_PX = 24;

// A window crop is only a card picture when the entire body is visible and unobscured.
async function takeSnapshots(stage, island, activityId) {
  if (!stage || !window.api.islandSnapshotCards) return null;
  const root = stage.closest('.fo-root');
  const detail = { islandId: island.id, activityId };
  const skipped = [];
  try {
    stopCameraMotion();
    if (root.dataset.snapshotting) return null;
    root.dataset.snapshotting = activityId;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!stage.isConnected) return null;
    const bounds = stage.getBoundingClientRect();
    const viewport = { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
    const visible = intersectRects(viewport, { x: bounds.left, y: bounds.top, w: bounds.width, h: bounds.height });
    const frames = [...stage.querySelectorAll('.fo-card[data-card-id]')].map((el) => ({ el, rect: el.getBoundingClientRect() }));
    const cards = [];
    for (const { el } of frames) {
      const card = island.cards.find((c) => c.id === el.dataset.cardId);
      // Structured cards render their own read-only contents. Webviews capture themselves.
      if (!card || card.kind !== 'terminal') continue;
      const body = el.querySelector('.fo-card__body');
      if (!body) continue;
      const r = body.getBoundingClientRect();
      const rect = { x: r.left, y: r.top, w: r.width, h: r.height };
      const clipped = visible && intersectRects(rect, visible);
      let reason = r.width < SNAPSHOT_MIN_PX || r.height < SNAPSHOT_MIN_PX ? 'too small' : '';
      if (!reason && (!clipped || clipped.w < r.width - 0.5 || clipped.h < r.height - 0.5)) reason = 'partly outside the canvas';
      if (!reason && frames.some((other) => other.el !== el && intersectRects(rect, { x: other.rect.left, y: other.rect.top, w: other.rect.width, h: other.rect.height }))) reason = 'overlaps another card';
      // Hit testing also catches app panels and ancestor clipping outside the Canvas component.
      for (let y = r.top + 1; !reason && y < r.bottom; y += 24) {
        for (let x = r.left + 1; x < r.right; x += 24) {
          const hit = document.elementFromPoint(x, y);
          const corner = hit === stage || hit?.classList?.contains('fo-canvas__ground') || hit?.classList?.contains('fo-world');
          if (!hit || (!body.contains(hit) && !corner)) { reason = 'covered by another surface'; break; }
        }
      }
      if (reason) { skipped.push({ card: card.title, reason }); continue; }
      cards.push({ cardId: card.id, cardWidth: card.w, cardHeight: card.h, rect: { x: r.left, y: r.top, width: r.width, height: r.height } });
    }
    if (skipped.length) logger.info('island.preview.capture', 'Kept the previous pictures for cards that were not fully visible.', { ...detail, skipped });
    if (!cards.length) return {};
    const result = await window.api.islandSnapshotCards({ islandId: island.id, activityId, version: SNAPSHOT_VERSION, cards, viewport: { width: window.innerWidth, height: window.innerHeight } });
    return result?.snapshots || {};
  } catch (error) {
    logger.warn('island.preview.capture', `Could not take the card pictures for “${island.name}”; the desk Preview keeps its last ones.`, { ...detail, problem: error?.message });
    return null;
  } finally {
    if (root?.dataset.snapshotting === activityId) delete root.dataset.snapshotting;
  }
}

export default function CanvasView({ island, focusCardId, selectedCardId, tool, fileStatus, terminals, tasks }) {
  const stageRef = useRef(null);
  const worldRef = useRef(null);
  const [marquee, setMarquee] = useState(null);
  const [zoom, setZoom] = useState(100);
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const spaceDown = useStageInput(stageRef);
  const islandRef = useRef(island);
  islandRef.current = island;

  // Camera: the island's remembered canvas view, else every card framed.
  useLayoutEffect(() => {
    closingRef.current = false;
    setClosing(false);
    const world = worldRef.current;
    attachCamera(stageRef.current, world, island.canvasViewport);
    const focused = island.cards.find((card) => card.id === focusCardId);
    let initialFrame = 0;
    if (focused) initialFrame = requestAnimationFrame(() => frameRects([focused], { pad: FRAME_PAD, maxScale: 1, animate: false }));
    else if (!island.canvasViewport) {
      const rects = island.cards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }));
      initialFrame = requestAnimationFrame(() => frameRects(rects.length ? rects : [{ x: 0, y: 0, w: 1200, h: 700 }], { pad: FRAME_PAD, maxScale: 1, animate: false }));
    }
    setZoom(Math.round(getScale() * 100));
    let timer = null;
    const off = onCamera((cam) => {
      setZoom(Math.round(cam.scale * 100));
      clearTimeout(timer);
      timer = setTimeout(() => setCanvasViewport(island.id, getCamera()), 500);
    });
    return () => { off(); clearTimeout(timer); cancelAnimationFrame(initialFrame); setCanvasViewport(island.id, getCamera()); detachCamera(world); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [island.id]);

  const leave = async (toFull = false) => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    const current = islandRef.current;
    const activityId = uid('island-capture');
    setCanvasViewport(current.id, getCamera());
    const snapshots = await takeSnapshots(stageRef.current, current, activityId);
    if (!stageRef.current?.isConnected || getState().ui.canvasIslandId !== current.id) return;
    closeCanvas({ snapshots, islandId: current.id, activityId });
    if (toFull === true) openFullView(current.id);
  };
  const toFullScreen = () => leave(true);

  useEffect(() => {
    window.addEventListener('island-canvas-close', leave);
    return () => window.removeEventListener('island-canvas-close', leave);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const isGround = (target) => target === stageRef.current || target === worldRef.current || target.classList?.contains('fo-desk__grid') || target.classList?.contains('fo-canvas__ground');

  const startPan = (event) => {
    let last = { x: 0, y: 0 };
    trackPointer(event, { onMove: (dx, dy) => { panBy(dx - last.x, dy - last.y); last = { x: dx, y: dy }; } });
  };

  // Empty canvas: drag with the pointer tool draws a new card, like the island's ground on the desk.
  const onPointerDown = (event) => {
    if (closingRef.current || !isGround(event.target)) return;
    if (spaceDown || event.button === 1 || tool === 'hand') { startPan(event); return; }
    if (event.button !== 0) return;
    setUi({ menu: null, naming: null }, false);
    const origin = screenToWorld(event.clientX, event.clientY);
    trackPointer(event, {
      threshold: 4,
      onMove: (dx, dy) => {
        const scale = getScale();
        setMarquee({ x: Math.min(origin.x, origin.x + dx / scale), y: Math.min(origin.y, origin.y + dy / scale), w: Math.abs(dx / scale), h: Math.abs(dy / scale) });
      },
      onEnd: (dx, dy, e, clicked) => {
        setMarquee(null);
        if (clicked) { select({ islandId: island.id }); return; }
        const scale = getScale();
        const w = Math.abs(dx / scale);
        const h = Math.abs(dy / scale);
        if (w < CARD_MIN.w / 3 && h < CARD_MIN.h / 3) return;
        const rect = {
          x: snap(Math.min(origin.x, origin.x + dx / scale)),
          y: snap(Math.min(origin.y, origin.y + dy / scale)),
          w: snap(Math.max(CARD_MIN.w, w)),
          h: snap(Math.max(CARD_MIN.h, h)),
        };
        placeFromTool(island, tool, rect, { x: e.clientX, y: e.clientY });
      },
    });
  };

  const onDoubleClick = (event) => {
    if (closingRef.current || !isGround(event.target)) return;
    const at = screenToWorld(event.clientX, event.clientY);
    setUi({ menu: { islandId: island.id, rect: { x: snap(at.x), y: snap(at.y), w: 0, h: 0 }, screen: { x: event.clientX, y: event.clientY } } });
  };

  const onDragOver = (event) => {
    if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (event) => {
    if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
    event.preventDefault();
    const paths = Array.from(event.dataTransfer.files || []).map((f) => window.api.mediaGetFilePath(f)).filter(Boolean);
    const cardId = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-card-id]')?.dataset.cardId || null;
    importPaths(paths, { islandId: island.id, cardId, rect: screenToWorld(event.clientX, event.clientY) });
  };

  const jumpTo = (card) => {
    select({ islandId: island.id, cardId: card.id });
    centerOn(card.x + card.w / 2, card.y + card.h / 2);
  };

  return (
    <main
      ref={stageRef}
      className="fo-desk fo-canvas"
      style={{ '--accent': island.accent, '--accent-rgb': island.accentRgb }}
      data-panning={spaceDown || tool === 'hand' ? 'true' : undefined}
      data-closing={closing ? 'true' : undefined}
      onPointerDownCapture={(event) => { if (closingRef.current) { event.preventDefault(); event.stopPropagation(); } }}
      onKeyDownCapture={(event) => { if (closingRef.current) { event.preventDefault(); event.stopPropagation(); } }}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onDragOver={onDragOver}
      onDrop={onDrop}
      tabIndex={-1}
    >
      <div className="fo-desk__grid" aria-hidden="true" />
      <div ref={worldRef} className="fo-world">
        <div className="fo-canvas__ground" data-tool={tool} />
        {island.cards.map((card) => (
          <CardFrame
            key={card.id}
            island={island}
            card={card}
            packed={false}
            selected={selectedCardId === card.id}
            isMain={island.mainCardId === card.id}
            terminal={card.kind === 'terminal' ? terminals[card.id] : null}
            task={card.kind === 'agent' ? tasks[card.data.taskId] : null}
            tasks={card.kind === 'goals' || card.kind === 'agent' ? tasks : null}
            fileStatus={card.kind === 'docs' || card.kind === 'media' ? fileStatus : null}
          />
        ))}
        {marquee && <div className="fo-marquee fo-marquee--card" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
      </div>

      <div className="fo-canvas__frame" aria-hidden="true" />
      <div className="fo-canvas__tab" onPointerDown={(e) => e.stopPropagation()}>
        <span className="fo-full__tab-label">Canvas</span>
        <button type="button" className="fo-island__gear" onClick={() => openPanel('settings', island.id)} title="Island settings"><span className="fo-glyph">{GLYPH.gear}</span></button>
      </div>
      <div className="fo-canvas__corner" onPointerDown={(e) => e.stopPropagation()}>
        <div className="fo-controls__zoom fo-canvas__zoom">
          <button type="button" onClick={() => zoomBy(1 / 1.2)} title="Zoom out"><span className="fo-glyph">{GLYPH.minus}</span></button>
          <button
            type="button"
            className="fo-controls__pct"
            title="Fit every card"
            onClick={() => frameRects(island.cards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h })), { pad: FRAME_PAD, maxScale: 1 })}
          >{zoom}%</button>
          <button type="button" onClick={() => zoomBy(1.2)} title="Zoom in"><span className="fo-glyph">{GLYPH.plus}</span></button>
        </div>
        <button type="button" className="fo-icon-btn fo-full__close" onClick={() => openPanel('journal', island.id)} title="Journal"><span className="fo-glyph">{GLYPH.journal}</span></button>
        <button type="button" className="fo-icon-btn fo-full__close" onClick={toFullScreen} title="Full screen view"><span className="fo-glyph">{GLYPH.plus}</span></button>
        <button type="button" className="fo-icon-btn fo-full__close" onClick={leave} title="Back to the desk (Esc)"><span className="fo-glyph">{GLYPH.close}</span></button>
      </div>
      {!island.cards.length && <p className="fo-desk__empty">Drag across the canvas to make a card.</p>}

      <div className="fo-full__rail fo-canvas__rail" onPointerDown={(e) => e.stopPropagation()}>
        {island.cards.map((card) => {
          const task = card.kind === 'agent' ? tasks[card.data.taskId] : null;
          const live = (card.kind === 'terminal' && terminals[card.id]?.running)
            || (task && task.automated && ['active', 'in_progress', 'running', 'pending'].includes(task.status));
          return (
            <button
              key={card.id}
              type="button"
              className="fo-full__node"
              data-kind={card.kind}
              data-live={live ? 'true' : undefined}
              data-waiting={task?.status === 'waiting' ? 'true' : undefined}
              aria-pressed={selectedCardId === card.id}
              title={card.title}
              onClick={() => jumpTo(card)}
            >
              <span className="fo-glyph">{cardType(card.kind).glyph}</span>
            </button>
          );
        })}
      </div>
    </main>
  );
}
