/** The panel group where Briizy's layout is adjusted: one slider per line of the BRIIZY LAYOUT block, plus save. */

import { useState, useSyncExternalStore } from 'react';
import { LAYOUT_CHANGE_EVENT } from '../BriizyShell.jsx';
import { TWEAKS, TWEAK_GROUPS, formatValue, tweakStore } from './tweaks.js';

export function Tweaks({ side, dragOn, onToggleDrag }) {
  const snap = useSyncExternalStore(tweakStore.subscribe, tweakStore.getSnapshot);
  const [open, setOpen] = useState(() => Object.fromEntries(TWEAK_GROUPS.map((group) => [group, true])));
  const hugs = side === 'left' ? 'right' : 'left';

  return (
    <div className="stage-group stage-tweaks">
      <h3>
        layout · <span className="stage-tweaks__file">src/briizy/briizy.css</span>
        {snap.dirty.length > 0 && <em className="stage-tweaks__dirty">{snap.dirty.length} unsaved</em>}
      </h3>
      <div className="stage-group__row">
        <button type="button" className={`stage-btn stage-btn--save${snap.dirty.length ? ' is-dirty' : ''}`} disabled={!snap.dirty.length || snap.saving} onClick={() => tweakStore.save()}>
          {snap.saving ? 'saving…' : 'save to briizy.css'}
        </button>
        <button type="button" className="stage-btn" disabled={!snap.dirty.length} onClick={() => tweakStore.revert()}>revert to file</button>
        <button type="button" className={`stage-btn${dragOn ? ' is-active' : ''}`} onClick={onToggleDrag} title="Drag the boxes on the picture to move them">drag boxes</button>
        <button type="button" className="stage-btn" onClick={() => window.dispatchEvent(new CustomEvent(LAYOUT_CHANGE_EVENT, { detail: { side: side === 'left' ? 'right' : 'left' } }))} title="Put the bubble on the other side, as a drift to the other half of the screen would">flip side</button>
        {snap.saveNote && <span className="stage-tweaks__note">{snap.saveNote}</span>}
      </div>

      {TWEAK_GROUPS.map((group) => (
        <details key={group} className="stage-tweaks__group" open={open[group]} onToggle={(event) => setOpen((o) => ({ ...o, [group]: event.target.open }))}>
          <summary className={`is-${group}`}>{group}{group === 'wrap' ? ` · hugs the ${hugs} edge` : ''}</summary>
          {TWEAKS.filter((tweak) => tweak.group === group).map((tweak) => {
            const value = snap.values[tweak.name];
            const changed = snap.dirty.includes(tweak.name);
            return (
              <label key={tweak.name} className={`stage-tweak${changed ? ' is-changed' : ''}`} title={tweak.name}>
                <span className="stage-tweak__label">{tweak.label}</span>
                <input type="range" min={tweak.min} max={tweak.max} step={tweak.step} value={value} onChange={(event) => tweakStore.set(tweak.name, event.target.value)} />
                <input type="number" className="stage-tweak__number" min={tweak.min} max={tweak.max} step={tweak.step} value={value} onChange={(event) => tweakStore.set(tweak.name, event.target.value)} />
                <span className="stage-tweak__unit">{tweak.unit || ' '}</span>
                {changed && <button type="button" className="stage-tweak__reset" title={`back to ${formatValue(tweak.name, snap.fileValues[tweak.name])} (the file)`} onClick={() => tweakStore.set(tweak.name, snap.fileValues[tweak.name])}>↺</button>}
              </label>
            );
          })}
        </details>
      ))}
    </div>
  );
}

export default Tweaks;
