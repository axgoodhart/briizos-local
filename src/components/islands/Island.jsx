import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  cardsForView, moveIsland, openCanvas, openFullView, openPanel, resizeIsland, select, setFog, setIslandView,
  setUi, shapeOf, snapIslandShape, updateIsland, addCard, importPaths, getIsland, getState, addFilesToIsland,
} from './store';
import { getScale, screenToWorld } from './camera';
import { pickFiles, trackPointer } from './gestures';
import {
  CARD_MIN, GLYPH, ISLAND_SHAPES, ISLAND_VIEWS, cardType,
} from './catalog';
import { snap, toFileUrl, uid } from './util';
import { islandLayout, islandFrameSize } from './layout';
import CardPreview from './CardPreview';

// What a drag with the current tool makes on an island. Shared with the Canvas view.
export async function placeFromTool(island, tool, rect, screen) {
  if (tool === 'attach') {
    const paths = await pickFiles();
    if (paths.length) importPaths(paths, { islandId: island.id });
    return;
  }
  if (tool === 'folder') {
    const dir = await window.api.islandOpenDirectoryDialog?.();
    if (!dir) return;
    const name = dir.split('/').filter(Boolean).pop() || dir;
    const record = { id: uid('file'), name, path: dir, typeGroup: 'folder', ext: '', size: 0, modifiedAt: new Date().toISOString() };
    const card = addCard(island.id, { kind: 'docs', title: name, rect, data: { fileIds: [], openFileId: record.id } });
    addFilesToIsland(island.id, [record], { cardId: card?.id, source: 'linked folder' });
    if (!getIsland(island.id)?.rootPath) updateIsland(island.id, { rootPath: dir });
    return;
  }
  if (TOOL_KINDS[tool]) {
    addCard(island.id, { kind: TOOL_KINDS[tool], rect });
    return;
  }
  setUi({ menu: { islandId: island.id, rect, screen } });
}

// Desk Preview: read-only content in the card's saved rectangle.
export function PreviewCard({ island, card, selected, isMain, onOpen, fileStatus, tasks, terminal }) {
  const type = cardType(card.kind);
  return (
    <article
      className="fo-card fo-card--preview"
      data-card-id={card.id}
      data-kind={card.kind}
      data-selected={selected ? 'true' : undefined}
      data-main={isMain ? 'true' : undefined}
      style={{ left: card.x, top: card.y, width: card.w, height: card.h }}
      onPointerDown={(e) => { e.stopPropagation(); select({ islandId: island.id, cardId: card.id }); }}
      onDoubleClick={(e) => { e.stopPropagation(); onOpen(); }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
      title={`${card.title} · double-click to open the canvas`}
    >
      <header className="fo-card__head">
        <span className="fo-glyph fo-card__glyph">{type.glyph}</span>
        <span className="fo-card__title">{card.title}</span>
      </header>
      <div className="fo-card__body fo-preview" inert="">
        <CardPreview island={island} card={card} fileStatus={fileStatus} tasks={tasks} terminal={terminal} />
      </div>
    </article>
  );
}

// The size snapper beside the resize handle: Small, Medium, Large.
function SizeSnapper({ island, size, onClose }) {
  const current = shapeOf(size.w, size.h);
  const scale = 1 / Math.max(0.05, getScale());
  useEffect(() => {
    const away = (e) => { if (!e.target.closest?.('.fo-snapper, .fo-island__resize')) onClose(); };
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key); };
  }, [onClose]);
  return (
    <div className="fo-snapper" style={{ '--snap-scale': scale }} onPointerDown={(e) => e.stopPropagation()}>
      {ISLAND_SHAPES.map((shape) => (
        <button
          key={shape.id}
          type="button"
          className="fo-snapper__shape"
          data-shape={shape.id}
          aria-pressed={current === shape.id}
          title={`${shape.label} · ${shape.w}×${shape.h}`}
          aria-label={shape.label}
          onClick={() => { snapIslandShape(island.id, shape.id); onClose(); }}
        ><i style={{ aspectRatio: `${shape.w} / ${shape.h}` }} /></button>
      ))}
    </div>
  );
}

// Palette tools that make a card directly when you drag on an island.
export const TOOL_KINDS = { terminal: 'terminal', doc: 'docs', web: 'webview', text: 'thoughts', pencil: 'planning' };

function chipsFor(island) {
  const counts = new Map();
  island.cards.forEach((card) => {
    const files = card.kind === 'docs' || card.kind === 'media' ? (card.data.fileIds || []).length : 0;
    counts.set(card.kind, (counts.get(card.kind) || 0) + (files || 1));
  });
  return [...counts.entries()].map(([kind, count]) => ({ kind, count, glyph: cardType(kind).glyph }));
}

function IslandSummary({ island, fog, onAdd }) {
  const chips = useMemo(() => chipsFor(island), [island]);
  return (
    <div className="fo-summary">
      <div className="fo-summary__chips">
        {!fog && chips.map((chip) => (
          <span key={chip.kind} className="fo-summary__chip" data-kind={chip.kind}>
            <span className="fo-glyph">{chip.glyph}</span>×{chip.count}
          </span>
        ))}
        <button type="button" className="fo-summary__add" onClick={onAdd} title="Open full view">{GLYPH.plus}</button>
      </div>
      <h2 className="fo-summary__name">{island.name}</h2>
    </div>
  );
}

function NodeRail({ island, layout, terminals, tasks, selectedCardId }) {
  const [more, setMore] = useState(false);
  const moreRef = useRef(null);
  useEffect(() => {
    if (!more) return undefined;
    const close = (event) => { if (!moreRef.current?.contains(event.target)) setMore(false); };
    const escape = (event) => { if (event.key === 'Escape') setMore(false); };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', escape); };
  }, [more]);
  return (
    <div className="fo-rail">
      {layout.nodes.map(({ card, x, size, from }) => {
        const task = card.kind === 'agent' ? tasks[card.data.taskId] : null;
        const live = (card.kind === 'terminal' && terminals[card.id]?.running)
          || (task && task.automated && ['active', 'in_progress', 'running', 'pending'].includes(task.status));
        const dx = from ? x - from.x : 0;
        const dy = from ? layout.frame.h - from.y : 0;
        return (
          <div key={card.id} className="fo-rail__node-wrap" style={{ left: x }}>
            {from && <span className="fo-rail__line" style={{ left: from.x - x, top: from.y, height: Math.hypot(dx, dy), transform: `rotate(${-Math.atan2(dx, dy)}rad)` }} />}
            <button
              type="button"
              className="fo-rail__node"
              style={{ '--node-size': `${size}px` }}
              data-kind={card.kind}
              data-live={live ? 'true' : undefined}
              data-waiting={task?.status === 'waiting' ? 'true' : undefined}
              aria-pressed={selectedCardId === card.id}
              title={`${card.title} · open on canvas`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); openCanvas(island.id, card.id); }}
            >
              <span className="fo-glyph">{cardType(card.kind).glyph}</span>
            </button>
          </div>
        );
      })}
      {layout.overflow && (
        <div ref={moreRef} className="fo-rail__node-wrap" style={{ left: layout.overflow.x }}>
          <button type="button" className="fo-rail__node" aria-expanded={more} aria-label={`Open ${layout.overflow.cards.length} more cards`} title="More cards" onPointerDown={(e) => e.stopPropagation()} onClick={() => setMore((open) => !open)}>
            <span className="fo-glyph">{GLYPH.more}</span>
          </button>
          {more && <div className="fo-menu fo-rail__overflow-menu" onPointerDown={(e) => e.stopPropagation()}>
            {layout.overflow.cards.map((card) => <button key={card.id} type="button" className="fo-menu__item" onClick={() => openCanvas(island.id, card.id)}><span className="fo-glyph">{cardType(card.kind).glyph}</span> {card.title}</button>)}
          </div>}
        </div>
      )}
    </div>
  );
}

function ViewMenu({ islandId, current, onClose }) {
  return (
    <div className="fo-menu fo-island__viewmenu" onPointerDown={(e) => e.stopPropagation()}>
      {ISLAND_VIEWS.map((view) => (
        <button
          key={view.id}
          type="button"
          className="fo-menu__item"
          aria-pressed={current === view.id}
          onClick={() => { setIslandView(islandId, view.id); onClose(); }}
        >{view.label}</button>
      ))}
    </div>
  );
}

const Island = memo(function Island({
  island, x, y, viewId, showAgents, summary, selected, selectedCardId, dimmed, tool, fileStatus, terminals, tasks, frame, scale,
}) {
  const ref = useRef(null);
  const [renaming, setRenaming] = useState(false);
  const [viewMenu, setViewMenu] = useState(false);
  const [marquee, setMarquee] = useState(null);
  const [snapper, setSnapper] = useState(false);
  const gesture = getState().ui.islandGesture;
  const resizing = gesture?.islandId === island.id && gesture.kind === 'resize';
  const gestureRef = useRef(null);
  useEffect(() => () => gestureRef.current?.(), []);
  const view = viewId || 'full';
  const visible = useMemo(() => cardsForView(island, view, showAgents), [island, view, showAgents]);
  const layout = useMemo(() => islandLayout(frame || island, visible, scale, view), [frame, island, visible, scale, view]);
  const { frame: size, content, cards, origin: viewOrigin } = layout;
  const viewLabel = ISLAND_VIEWS.find((v) => v.id === view)?.label || 'Full view';

  const startMove = (event) => {
    if (event.button !== 0 || event.target.closest('.fo-island__gear, .fo-island__full, .fo-island__canvas, .fo-island__fog, .fo-island__resize, .fo-snapper, .fo-summary__add')) return;
    const onView = !!event.target.closest('.fo-island__view');
    const dragScale = getScale();
    gestureRef.current?.();
    gestureRef.current = trackPointer(event, {
      threshold: 3,
      onMove: (dx, dy) => setUi({ islandGesture: { kind: 'move', islandId: island.id, x: x + dx / dragScale, y: y + dy / dragScale } }),
      onEnd: (dx, dy, e, clicked) => {
        setUi({ islandGesture: null });
        if (!e) return;
        if (clicked) {
          if (onView) setViewMenu((v) => !v);
          else select({ islandId: island.id });
        } else moveIsland(island.id, { x: x + dx / dragScale, y: y + dy / dragScale });
      },
    });
  };

  const startResize = (event) => {
    if (event.button !== 0) return;
    const dragScale = getScale();
    setSnapper(false);
    gestureRef.current?.();
    gestureRef.current = trackPointer(event, {
      threshold: 3,
      onMove: (dx, dy) => setUi({ islandGesture: { kind: 'resize', islandId: island.id, ...islandFrameSize({ w: size.w + dx / dragScale, h: size.h + dy / dragScale }) } }),
      onEnd: (dx, dy, e, clicked) => {
        setUi({ islandGesture: null });
        if (!e) return;
        if (clicked) setSnapper(true);
        else resizeIsland(island.id, { w: size.w + dx / dragScale, h: size.h + dy / dragScale });
      },
    });
  };

  // Ground coordinates are relative to the island's card area.
  const groundPoint = (clientX, clientY) => {
    const at = screenToWorld(clientX, clientY);
    return { x: at.x - x - content.x, y: at.y - y - content.y };
  };

  const onGroundPointerDown = (event) => {
    if (event.target !== event.currentTarget || event.button !== 0 || tool === 'hand') return;
    setUi({ menu: null, naming: null }, false);
    const origin = groundPoint(event.clientX, event.clientY);
    trackPointer(event, {
      threshold: 4,
      onMove: (dx, dy) => {
        const scale = getScale();
        setMarquee({
          x: Math.min(origin.x, origin.x + dx / scale), y: Math.min(origin.y, origin.y + dy / scale),
          w: Math.abs(dx / scale), h: Math.abs(dy / scale),
        });
      },
      onEnd: (dx, dy, e, clicked) => {
        setMarquee(null);
        if (clicked) { select({ islandId: island.id }); return; }
        const scale = getScale();
        const w = Math.abs(dx / scale);
        const h = Math.abs(dy / scale);
        if (w < CARD_MIN.w / 3 && h < CARD_MIN.h / 3) return;
        const rect = {
          x: snap(Math.max(0, Math.min(origin.x, origin.x + dx / scale))),
          y: snap(Math.max(0, Math.min(origin.y, origin.y + dy / scale))),
          w: snap(Math.max(CARD_MIN.w, w)),
          h: snap(Math.max(CARD_MIN.h, h)),
        };
        placeFromTool(island, tool, { ...rect, x: rect.x + viewOrigin.x, y: rect.y + viewOrigin.y }, { x: e.clientX, y: e.clientY });
      },
    });
  };

  const onGroundDoubleClick = (event) => {
    if (event.target !== event.currentTarget) return;
    const at = groundPoint(event.clientX, event.clientY);
    setUi({ menu: { islandId: island.id, rect: { x: snap(Math.max(0, at.x)) + viewOrigin.x, y: snap(Math.max(0, at.y)) + viewOrigin.y, w: 0, h: 0 }, screen: { x: event.clientX, y: event.clientY } } });
  };

  const commitName = (value) => {
    setRenaming(false);
    const name = value.trim();
    if (name && name !== island.name) updateIsland(island.id, { name });
  };

  return (
    <section
      ref={ref}
      className="fo-island"
      data-island-id={island.id}
      data-selected={selected ? 'true' : undefined}
      data-dimmed={dimmed ? 'true' : undefined}
      data-summary={summary ? 'true' : undefined}
      data-fog={island.fog ? 'true' : undefined}
      data-cover={island.cover ? 'true' : undefined}
      data-resizing={resizing ? 'true' : undefined}
      data-moving={gesture?.islandId === island.id && gesture.kind === 'move' ? 'true' : undefined}
      data-controls={snapper || viewMenu ? 'true' : undefined}
      style={{ left: x, top: y, width: size.w, height: size.h, '--accent': island.accent, '--accent-rgb': island.accentRgb }}
    >
      {island.cover && (
        <div className="fo-island__cover" aria-hidden="true">
          <img src={toFileUrl(island.cover.path)} alt="" loading="lazy" draggable={false} />
        </div>
      )}
      {summary ? (
        <div className="fo-island__summary-hit" onPointerDown={startMove} onDoubleClick={() => setUi({ zoomTo: island.id })}>
          <IslandSummary island={island} fog={island.fog} onAdd={(e) => { e.stopPropagation(); openFullView(island.id); }} />
        </div>
      ) : (
        <>
          <header className="fo-island__head">
            <div className="fo-island__tab" onPointerDown={startMove}>
              <button type="button" className="fo-island__view">{viewLabel}</button>
              <button type="button" className="fo-island__gear" onClick={(e) => { e.stopPropagation(); openPanel('settings', island.id); }} title="Island settings">
                <span className="fo-glyph">{GLYPH.gear}</span>
              </button>
            </div>
            {viewMenu && <ViewMenu islandId={island.id} current={view} onClose={() => setViewMenu(false)} />}
            {renaming ? (
              <input
                className="fo-island__name-input"
                defaultValue={island.name}
                autoFocus
                onPointerDown={(e) => e.stopPropagation()}
                onBlur={(e) => commitName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') setRenaming(false);
                }}
              />
            ) : (
              <h2 className="fo-island__name" onPointerDown={startMove} onDoubleClick={() => setRenaming(true)}>{island.name}</h2>
            )}
            <button type="button" className="fo-island__fog" aria-pressed={island.fog} onClick={(e) => { e.stopPropagation(); setFog(island.id, !island.fog); }} title={island.fog ? 'Lift the fog' : 'Fog: hide what is inside'}>
              <span className="fo-glyph">{island.fog ? GLYPH.eyeClosed : GLYPH.eye}</span>
            </button>
            <button type="button" className="fo-island__canvas" onClick={(e) => { e.stopPropagation(); openCanvas(island.id); }} title="Open on its own canvas">
              <span className="fo-glyph">􀥩</span>
            </button>
            <button type="button" className="fo-island__full" onClick={(e) => { e.stopPropagation(); openFullView(island.id); }} title="Open full screen view">
              <span className="fo-glyph">{GLYPH.plus}</span>
            </button>
          </header>
          <div
            className="fo-island__ground"
            data-tool={tool}
            style={{ left: content.x, top: content.y, width: content.w, height: content.h }}
            onPointerDown={onGroundPointerDown}
            onDoubleClick={onGroundDoubleClick}
          >
            {island.fog && <div className="fo-island__fogbank" aria-hidden="true" />}
            {!island.fog && cards.map((card) => (
              <PreviewCard
                key={card.id}
                island={island}
                card={card}
                selected={selectedCardId === card.id}
                isMain={island.mainCardId === card.id}
                fileStatus={fileStatus}
                tasks={tasks}
                terminal={terminals[card.id]}
                onOpen={() => openCanvas(island.id, card.id)}
              />
            ))}
            {marquee && <div className="fo-marquee fo-marquee--card" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
          </div>
          {!island.fog && <NodeRail island={island} layout={layout} terminals={terminals} tasks={tasks} selectedCardId={selectedCardId} />}
        </>
      )}
      <button type="button" className="fo-island__resize" onPointerDown={startResize} onClick={(e) => { if (e.detail === 0) setSnapper((open) => !open); }} aria-label="Resize island or choose a size" aria-expanded={snapper} title="Drag to resize · click for sizes" />
      {snapper && <SizeSnapper island={island} size={size} onClose={() => setSnapper(false)} />}
    </section>
  );
});

export default Island;
