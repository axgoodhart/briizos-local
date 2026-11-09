/**
 * Drag handles over the overlay's boxes in the close-up view. Dragging a box
 * changes the layout values that place it (tweaks.js), so what moves on the
 * picture is exactly what gets saved to briizy.css.
 */

import { useRef } from 'react';
import { tweakStore } from './tweaks.js';

/** For each box: which values a drag changes, and how pointer movement maps onto them. */
function dragPlan(name, side, boxes) {
  const wrap = boxes.find((box) => box.name === 'wrap');
  const hugsRight = side === 'left'; // bubble on the left → avatar hugs the right edge
  switch (name) {
    case 'wrap':
      return [
        { name: '--briizy-wrap-side', perX: hugsRight ? -1 : 1 },
        { name: '--briizy-wrap-bottom', perY: -1 },
      ];
    case 'avatar':
      return [
        { name: '--briizy-avatar-x', perX: 1 },
        { name: '--briizy-avatar-y', perY: 1 },
      ];
    case 'bubble':
      return [
        { name: '--briizy-bubble-overlap', perX: hugsRight ? 1 : -1 },
        { name: '--briizy-bubble-rise', perY: wrap ? -100 / wrap.height : 0 },
      ];
    case 'tip':
      return [
        { name: '--briizy-tip-overlap', perX: hugsRight ? 1 : -1 },
        { name: '--briizy-tip-rise', perY: wrap ? -100 / wrap.height : 0 },
      ];
    default:
      return [];
  }
}

export function DragLayer({ boxes, side, zoom, width, height, onMoved }) {
  const drag = useRef(null);

  const start = (event, box) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const plan = dragPlan(box.name, side, boxes);
    drag.current = {
      box: box.name,
      x: event.clientX,
      y: event.clientY,
      starts: Object.fromEntries(plan.map((part) => [part.name, tweakStore.get(part.name)])),
      plan,
    };
  };

  const move = (event) => {
    const state = drag.current;
    if (!state) return;
    const dx = (event.clientX - state.x) / zoom;
    const dy = (event.clientY - state.y) / zoom;
    state.plan.forEach((part) => {
      const delta = (part.perX ?? 0) * dx + (part.perY ?? 0) * dy;
      tweakStore.set(part.name, state.starts[part.name] + delta);
    });
    onMoved?.();
  };

  const end = () => {
    drag.current = null;
    onMoved?.();
  };

  return (
    <div className="stage-drag" style={{ width, height }}>
      {boxes.map((box) => (
        <div
          key={box.name}
          className={`stage-drag__box is-${box.name}`}
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
          onPointerDown={(event) => start(event, box)}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          title={`drag to move the ${box.name}`}
        >
          <span>{box.name}</span>
        </div>
      ))}
    </div>
  );
}

export default DragLayer;
