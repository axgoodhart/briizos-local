import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import moodSheet from '../assets/briizy-moods.png';
import { EASINGS, FIELDS, SPRITES, TRIGGERS, frameAt, makeFrame, makeRoutine, routineCSS, validateLibrary } from '../routineModel.js';
import { getRoutineLibrary, subscribeRoutineLibrary } from '../routineLibrary.js';
import { ROUTINE_PROGRESS, ROUTINE_TRIGGER, routineCommand } from '../routinePlayer.js';
import log, { getLogBuffer, subscribeLogs } from '../../lib/logger.js';
import { starterLibrary } from './routinePresets.js';

const DRAFT_KEY = 'briizy.routine-workshop.v1';
const clone = value => JSON.parse(JSON.stringify(value));
const triggerLabel = id => TRIGGERS.find(([value]) => value === id)?.[1] || id;
const seconds = ms => `${Number((ms / 1000).toFixed(2))}s`;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const signature = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);

function loadDraft() {
  try {
    const stored = localStorage.getItem(DRAFT_KEY);
    if (stored) return { library: validateLibrary(JSON.parse(stored).library), recovered: true };
  } catch (error) {
    log.error('briizy.workshop.recovery', 'The workshop draft could not be restored. The saved routine file is still available.', { error: error.message });
  }
  const saved = getRoutineLibrary();
  return { library: clone(saved.routines.length ? saved : starterLibrary()), recovered: false };
}

function NumberField({ label, value, min, max, step = 1, unit, onChange, disabled = false }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return <label className="rw-number-field"><span>{label}</span><span><input type="number" disabled={disabled} value={text} min={min} max={max} step={step}
    onChange={event => { setText(event.target.value); const number = Number(event.target.value); if (event.target.value !== '' && Number.isFinite(number) && number >= min && number <= max) onChange(number); }}
    onBlur={() => { const number = Number(text); const next = Number.isFinite(number) ? clamp(number, min, max) : value; setText(String(next)); if (next !== value) onChange(next); }} />{unit && <small>{unit}</small>}</span></label>;
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RoutineWorkshop({ zoom, onDiagnostics, diagnostics }) {
  const [initial] = useState(loadDraft);
  const [library, setLibrary] = useState(initial.library);
  const saved = useSyncExternalStore(subscribeRoutineLibrary, getRoutineLibrary);
  const [savedText, setSavedText] = useState(() => signature(saved));
  const [selectedId, setSelectedId] = useState(library.routines[0]?.id);
  const [momentIndex, setMomentIndex] = useState(0);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [armed, setArmed] = useState(false);
  const [tab, setTab] = useState('pose');
  const [note, setNote] = useState(initial.recovered ? 'Your workshop draft has been restored.' : 'Choose a moment. Drag Briizy or adjust his pose, then press Play.');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [events, setEvents] = useState(() => getLogBuffer().slice(0, 8));
  const [, setHistoryVersion] = useState(0);
  const history = useRef({ past: [], future: [] });
  const current = useRef(library);
  const grouped = useRef(false);
  const importRef = useRef(null);
  const drag = useRef(null);
  current.current = library;
  const routine = library.routines.find(item => item.id === selectedId) || library.routines[0];
  const index = Math.min(momentIndex, (routine?.frames.length || 1) - 1);
  const moment = routine?.frames[index];
  const dirty = signature(library) !== savedText;

  const remember = useCallback(() => {
    history.current.past.push(clone(current.current));
    history.current.past = history.current.past.slice(-80);
    history.current.future = [];
    setHistoryVersion(value => value + 1);
  }, []);
  const commit = useCallback((next, record = true) => {
    if (record && !grouped.current) remember();
    current.current = next;
    setLibrary(next);
  }, [remember]);
  const edit = useCallback((id, change, record = true) => {
    commit({ ...current.current, routines: current.current.routines.map(item => item.id === id ? { ...item, ...change } : item) }, record);
  }, [commit]);
  const editMoment = (change, record = true) => edit(routine.id, { frames: routine.frames.map((frame, i) => i === index ? { ...frame, ...change } : frame) }, record);

  const undo = useCallback((redo = false) => {
    const source = redo ? history.current.future : history.current.past;
    const destination = redo ? history.current.past : history.current.future;
    if (!source.length) return;
    destination.push(clone(current.current));
    const next = source.pop();
    current.current = next; setLibrary(next); setMomentIndex(0); setPlaying(false);
    setHistoryVersion(value => value + 1);
    log('briizy.workshop.history', redo ? 'Redid the workshop change.' : 'Undid the workshop change.');
  }, []);

  useEffect(() => setSavedText(signature(saved)), [saved]);
  useEffect(() => subscribeLogs(entries => setEvents(entries.slice(0, 8))), []);
  useEffect(() => {
    const persist = () => {
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ library: current.current })); }
      catch (error) { setNote('Draft recovery is unavailable. Export your routines or save them to the desktop.'); log.error('briizy.workshop.draft-failed', 'The workshop draft could not be saved in this browser.', { error: error.message }); }
    };
    const timer = setTimeout(() => {
      persist();
      log('briizy.workshop.draft', 'Workshop changes saved as a recoverable draft.', { routine: routine?.name, moment: moment?.at });
    }, 500);
    window.addEventListener('pagehide', persist);
    return () => { clearTimeout(timer); window.removeEventListener('pagehide', persist); };
  }, [library]);
  useEffect(() => {
    if (!routine) return;
    setPlaying(false);
    routineCommand({ type: 'arm', enabled: armed && !diagnostics, routine });
    if (!armed && !diagnostics) { routineCommand({ type: 'seek', routine, at: moment.at }); setAt(moment.at); }
  }, [routine, index, armed, diagnostics]);
  useEffect(() => {
    const progress = event => { setAt(event.detail.at); setPlaying(event.detail.playing); };
    const triggered = event => setNote(`${triggerLabel(event.detail.event)} → ${event.detail.name}`);
    window.addEventListener(ROUTINE_PROGRESS, progress);
    window.addEventListener(ROUTINE_TRIGGER, triggered);
    return () => { window.removeEventListener(ROUTINE_PROGRESS, progress); window.removeEventListener(ROUTINE_TRIGGER, triggered); routineCommand({ type: 'stop' }); };
  }, []);

  const save = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    try {
      const valid = validateLibrary(current.current);
      log('briizy.workshop.save-request', 'Saving routines for the desktop assistant.', { routines: valid.routines.map(item => item.name) });
      const response = await fetch('/__briizy-stage/routines', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(valid) });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error || `Save returned ${response.status}`); }
      setSavedText(signature(valid));
      setNote('Saved. Enabled routines are available to the desktop assistant.');
      log('briizy.workshop.saved', 'Routines saved to the project. Enabled triggers are available to Briizy.', { enabled: valid.routines.filter(item => item.enabled).map(item => item.name) });
    } catch (error) {
      setNote(`Could not save: ${error.message}. Your draft is still here; you can also Export it.`);
      log.error('briizy.workshop.save-failed', 'Routines could not be saved to the project. The workshop draft is retained.', { error: error.message });
    } finally { setSaving(false); }
  }, [saving]);

  useEffect(() => {
    const key = event => {
      const editing = event.target.closest('input, textarea, select, [contenteditable="true"]');
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); }
      else if (!editing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); undo(event.shiftKey); }
      else if (!editing && event.code === 'Space' && routine) { event.preventDefault(); if (playing) routineCommand({ type: 'pause' }); else routineCommand({ type: 'play', routine, at }); }
      else if (event.key === 'Escape') { routineCommand({ type: 'stop' }); setPlaying(false); setArmed(false); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [save, undo, routine, playing, at]);

  useEffect(() => {
    const view = document.querySelector('.stage-view');
    if (!view || !routine || armed || diagnostics) return;
    const down = event => {
      if (!event.target.closest('.briizy-avatar') || event.button !== 0) return;
      event.preventDefault(); event.stopPropagation();
      view.setPointerCapture(event.pointerId);
      remember();
      drag.current = { x: event.clientX, y: event.clientY, frame: clone(current.current.routines.find(item => item.id === routine.id).frames[index]), id: routine.id, index };
      routineCommand({ type: 'pause' });
    };
    const move = event => {
      if (!drag.current) return;
      const start = drag.current;
      const item = current.current.routines.find(entry => entry.id === start.id);
      const next = { ...start.frame, x: clamp(Math.round(start.frame.x + (event.clientX - start.x) / zoom), -1000, 1000), y: clamp(Math.round(start.frame.y + (event.clientY - start.y) / zoom), -1000, 1000) };
      edit(start.id, { frames: item.frames.map((frame, i) => i === start.index ? next : frame) }, false);
    };
    const up = () => { if (drag.current) log('briizy.workshop.position', 'Moved Briizy in the selected moment.'); drag.current = null; };
    const click = event => { if (event.target.closest('.briizy-avatar')) { event.preventDefault(); event.stopPropagation(); } };
    view.addEventListener('pointerdown', down, true);
    view.addEventListener('pointermove', move);
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
    view.addEventListener('click', click, true);
    view.addEventListener('contextmenu', click, true);
    return () => { view.removeEventListener('pointerdown', down, true); view.removeEventListener('pointermove', move); view.removeEventListener('pointerup', up); view.removeEventListener('pointercancel', up); view.removeEventListener('click', click, true); view.removeEventListener('contextmenu', click, true); };
  }, [routine?.id, index, armed, diagnostics, zoom, remember, edit]);

  const choose = id => { routineCommand({ type: 'stop' }); setSelectedId(id); setMomentIndex(0); setArmed(false); setConfirmDelete(false); };
  const addRoutine = () => {
    if (library.routines.length >= 64) { setNote('This library is full. Export or remove a routine before adding another.'); return; }
    const next = makeRoutine('New routine'); commit({ ...library, routines: [...library.routines, next] }); choose(next.id);
  };
  const addMoment = () => {
    const position = Math.round(at * 10) / 10;
    if (routine.frames.some(frame => Math.abs(frame.at - position) < 0.1)) { setNote('Move the playhead between existing moments, then add a moment.'); return; }
    if (routine.frames.length >= 100) { setNote('This routine already has 100 moments.'); return; }
    const frames = [...routine.frames, frameAt(routine, position)].sort((a, b) => a.at - b.at);
    edit(routine.id, { frames }); setMomentIndex(frames.findIndex(frame => frame.at === position));
  };
  const readImport = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 2000000) throw new Error('Choose a routine file smaller than 2 MB.');
      const imported = validateLibrary(JSON.parse(await file.text()));
      const combined = { version: 1, routines: [...current.current.routines, ...imported.routines.map(item => ({ ...item, id: `routine_${crypto.randomUUID()}` }))] };
      commit(validateLibrary(combined));
      setNote('Imported routines added to your draft. Save when you want them on the desktop.');
      log('briizy.workshop.import', 'Imported routine library into the workshop.', { file: file.name });
    } catch (error) { setNote(`Could not import: ${error.message}`); log.error('briizy.workshop.import-failed', 'The routine file could not be imported; the current draft is unchanged.', { error: error.message }); }
  };
  const exportLibrary = () => {
    try { download('briizy-routines.json', JSON.stringify(validateLibrary(library), null, 2), 'application/json'); log('briizy.workshop.export', 'Exported the routine library.'); }
    catch (error) { setNote(error.message); log.error('briizy.workshop.export-failed', 'The routine library could not be exported.', { error: error.message }); }
  };
  const scrub = value => { setAt(value); setPlaying(false); routineCommand({ type: 'seek', routine, at: value }); };
  const beginGroup = () => { remember(); grouped.current = true; };
  const endGroup = () => { grouped.current = false; };

  return <>
    <header className="rw-header">
      <div className="rw-brand"><strong>Briizy <span>stage</span></strong><span>Little routines. A little personality.</span></div>
      <div className="rw-header-actions">
        <span className={`rw-save-state${dirty ? ' is-dirty' : ''}`}>{dirty ? 'Draft changes' : 'Saved to project'}</span>
        <button type="button" onClick={() => undo()} disabled={!history.current.past.length} title="Undo · Command/Ctrl Z">Undo</button>
        <button type="button" onClick={() => undo(true)} disabled={!history.current.future.length} title="Redo · Command/Ctrl Shift Z">Redo</button>
        <button type="button" aria-pressed={diagnostics} onClick={onDiagnostics}>Layout & diagnostics</button>
        <button type="button" className="rw-primary" disabled={saving || !dirty} onClick={save}>{saving ? 'Saving…' : 'Save to desktop'}</button>
      </div>
    </header>

    <nav className="rw-library" aria-label="Routines">
      <div className="rw-section-heading"><h2>Routines</h2><button type="button" onClick={addRoutine}>New</button></div>
      <div className="rw-routine-list">
        {library.routines.map(item => <button type="button" key={item.id} className={`rw-routine${item.id === routine?.id ? ' is-selected' : ''}`} aria-pressed={item.id === routine?.id} onClick={() => choose(item.id)}>
          <span className="rw-mini-sprite" style={{ backgroundImage: `url(${moodSheet})`, backgroundPositionX: `${SPRITES.indexOf(item.frames[Math.floor(item.frames.length / 2)].sprite) * 20}%` }} />
          <span><strong>{item.name}</strong><small>{seconds(item.duration)} · {item.trigger === 'manual' ? 'Play manually' : triggerLabel(item.trigger)}</small><em>{item.enabled ? 'Enabled on desktop' : 'Desktop off'}</em></span>
        </button>)}
      </div>
      <p className="rw-library-help">Choose a routine, then a moment on its timeline. Each moment is a pose Briizy moves toward.</p>
      <div className="rw-file-actions"><button type="button" onClick={() => importRef.current.click()}>Import</button><button type="button" onClick={exportLibrary}>Export library</button><input ref={importRef} type="file" accept=".json,application/json" hidden onChange={readImport} /></div>
    </nav>

    {routine && <aside className="rw-inspector">
      <label className="rw-name"><span>Routine name</span><input aria-label="Routine name" value={routine.name} maxLength={80} onChange={event => edit(routine.id, { name: event.target.value || 'Untitled' })} /></label>
      <div className="rw-tabs" role="tablist" aria-label="Routine controls">{[['pose', 'Moment'], ['trigger', 'Trigger'], ['code', 'CSS']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} aria-controls={`rw-panel-${id}`} id={`rw-tab-${id}`} onClick={() => setTab(id)}>{label}</button>)}</div>
      <div className="rw-inspector-scroll" role="tabpanel" id={`rw-panel-${tab}`} aria-labelledby={`rw-tab-${tab}`}>
        {tab === 'pose' && <>
          <div className="rw-section-heading"><h2>Moment at {seconds(routine.duration * moment.at / 100)}</h2><button type="button" onClick={() => editMoment(makeFrame(moment.at))}>Reset pose</button></div>
          <label className="rw-select">Selected moment<select value={index} onChange={event => { const next = Number(event.target.value); setMomentIndex(next); setAt(routine.frames[next].at); routineCommand({ type: 'seek', routine, at: routine.frames[next].at }); }}>{routine.frames.map((frame, i) => <option key={i} value={i}>{frame.at}% · {seconds(routine.duration * frame.at / 100)} · {frame.sprite}</option>)}</select></label>
          <NumberField label="Position in routine" disabled={index === 0 || index === routine.frames.length - 1} value={moment.at} min={index === 0 ? 0 : routine.frames[index - 1].at + 0.1} max={index === routine.frames.length - 1 ? 100 : routine.frames[index + 1].at - 0.1} step={0.1} unit="%" onChange={value => { if (index > 0 && index < routine.frames.length - 1) editMoment({ at: Math.round(value * 10) / 10 }); }} />
          <h3>Sprite</h3>
          <div className="rw-sprites">{SPRITES.map((sprite, i) => <button key={sprite} type="button" aria-pressed={moment.sprite === sprite} className={moment.sprite === sprite ? 'is-selected' : ''} onClick={() => editMoment({ sprite })}><span style={{ backgroundImage: `url(${moodSheet})`, backgroundPositionX: `${i * 20}%` }} /><small>{sprite}</small></button>)}</div>
          {['Position', 'Appearance'].map(group => <section key={group} className="rw-properties"><h3>{group}</h3>{FIELDS.filter(field => field.group === group).map(field => <div className="rw-property" key={field.key}>
            <NumberField label={field.label} value={moment[field.key]} min={field.min} max={field.max} step={field.step} unit={field.unit} onChange={value => editMoment({ [field.key]: value })} />
            <input type="range" aria-label={field.label} min={field.min} max={field.max} step={field.step} value={moment[field.key]} onPointerDown={beginGroup} onPointerUp={endGroup} onPointerCancel={endGroup} onBlur={endGroup} onChange={event => editMoment({ [field.key]: Number(event.target.value) })} />
          </div>)}{group === 'Position' && <label className="rw-check"><input type="checkbox" checked={moment.flip} onChange={event => editMoment({ flip: event.target.checked })} />Mirror horizontally</label>}{group === 'Appearance' && <label className="rw-color">Glow color<input type="color" value={moment.glowColor} onChange={event => editMoment({ glowColor: event.target.value })} /></label>}</section>)}
          <label className="rw-select">Transition to the next moment<select value={moment.easing} onChange={event => editMoment({ easing: event.target.value })}>{EASINGS.map(easing => <option key={easing}>{easing}</option>)}</select></label>
          <p className="rw-help">Sprites switch at a moment. Position and filters transition between moments. Use closely spaced moments for sudden changes.</p>
        </>}
        {tab === 'trigger' && <>
          <h2>When should this happen?</h2>
          <label className="rw-select">Trigger<select value={routine.trigger} onChange={event => edit(routine.id, { trigger: event.target.value })}>{TRIGGERS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          {routine.trigger === 'idle' && <NumberField label="After no interaction for" value={routine.idle / 1000} min={1} max={600} step={0.5} unit="s" onChange={value => edit(routine.id, { idle: value * 1000 })} />}
          <NumberField label="Wait before playing" value={routine.delay / 1000} min={0} max={60} step={0.1} unit="s" onChange={value => edit(routine.id, { delay: value * 1000 })} />
          <NumberField label="Wait before retriggering" value={routine.cooldown / 1000} min={0} max={60} step={0.1} unit="s" onChange={value => edit(routine.id, { cooldown: value * 1000 })} />
          <label className="rw-check rw-desktop-switch"><input type="checkbox" checked={routine.enabled} onChange={event => edit(routine.id, { enabled: event.target.checked })} />Enable on desktop after saving</label>
          <p className="rw-help">“Try trigger” lets you rehearse this draft here. “Save to desktop” applies your enabled routines to Briizy. If routines share a trigger, the first available one in the library plays.</p>
          <p className="rw-help">Click and right-click routines replace opening chat or hiding Briizy for that gesture. Idle routines stop when you interact. Loops and held poses can yield to another trigger; clicks and errors can interrupt a routine.</p>
          <button type="button" disabled={!armed || diagnostics} onClick={() => routineCommand({ type: 'trigger', event: routine.trigger })}>Send a test event</button>
          <h3>Playback</h3>
          <NumberField label="Duration" value={routine.duration / 1000} min={0.1} max={120} step={0.1} unit="s" onChange={value => edit(routine.id, { duration: Math.round(value * 1000) })} />
          <NumberField label="Repetitions · 0 loops" value={routine.iterations} min={0} max={100} onChange={value => edit(routine.id, { iterations: Math.round(value) })} />
          <label className="rw-select">Direction<select value={routine.direction} onChange={event => edit(routine.id, { direction: event.target.value })}><option value="normal">Forward</option><option value="reverse">Backward</option><option value="alternate">Back and forth</option><option value="alternate-reverse">Backward, then forward</option></select></label>
          <label className="rw-select">When finished<select value={routine.finish} onChange={event => edit(routine.id, { finish: event.target.value })}><option value="restore">Return to normal</option><option value="hold">Hold the last pose until stopped</option></select></label>
        </>}
        {tab === 'code' && <>
          <h2>The CSS behind this routine</h2><p className="rw-help">Generated from your moments. The routine file keeps the sprite changes and JavaScript triggers alongside this motion.</p>
          <textarea className="rw-code" aria-label="Generated routine CSS" readOnly spellCheck={false} value={routineCSS(routine)} />
          <div className="rw-inline"><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(routineCSS(routine)); setNote('CSS copied.'); log('briizy.workshop.copy', 'Copied the routine CSS.'); } catch (error) { setNote('Clipboard unavailable. Select the CSS above and copy it.'); log.error('briizy.workshop.copy-failed', 'The CSS could not be copied automatically. Select it to copy manually.', { error: error.message }); } }}>Copy CSS</button><button type="button" onClick={() => { download(`${routine.id}.css`, routineCSS(routine), 'text/css'); log('briizy.workshop.export-css', 'Exported routine CSS.', { routine: routine.name }); }}>Export CSS</button></div>
        </>}
      </div>
      <div className="rw-routine-actions">{confirmDelete ? <><span>Delete “{routine.name}”?</span><button type="button" className="rw-danger" onClick={() => { commit({ ...library, routines: library.routines.filter(item => item.id !== routine.id) }); choose(library.routines.find(item => item.id !== routine.id)?.id); log('briizy.workshop.delete', 'Removed a routine from the draft.', { routine: routine.name }); }}>Delete</button><button type="button" onClick={() => setConfirmDelete(false)}>Keep</button></> : <><button type="button" onClick={() => { if (library.routines.length >= 64) { setNote('The library is full.'); return; } const duplicate = { ...clone(routine), id: `routine_${crypto.randomUUID()}`, name: `${routine.name.slice(0, 73)} copy`, enabled: false }; commit({ ...library, routines: [...library.routines, duplicate] }); choose(duplicate.id); }}>Duplicate</button><button type="button" onClick={() => setConfirmDelete(true)}>Delete routine</button></>}</div>
    </aside>}

    <section className="rw-timeline" aria-label="Routine timeline">
      {routine ? <>
        <div className="rw-transport"><div className="rw-inline">
          <button type="button" className="rw-primary" onClick={() => { if (playing) routineCommand({ type: 'pause' }); else routineCommand({ type: 'play', routine, at }); }} title="Play or pause · Space">{playing ? 'Pause' : 'Play routine'}</button>
          <button type="button" onClick={() => { routineCommand({ type: 'stop' }); setPlaying(false); setAt(0); }}>Stop</button>
          <label className={`rw-trigger-mode${armed ? ' is-active' : ''}`}><input type="checkbox" checked={armed} onChange={event => { setArmed(event.target.checked); log('briizy.workshop.triggers', event.target.checked ? 'Workshop trigger rehearsal enabled.' : 'Returned to editing poses.'); }} />Try trigger</label>
        </div><output>{seconds(routine.duration * at / 100)} <span>/ {seconds(routine.duration)}</span></output></div>
        <div className="rw-timeline-heading"><strong>{armed ? triggerLabel(routine.trigger) : 'Drag Briizy to position this moment'}</strong><span>{armed ? 'Interact with him above. Escape returns to editing.' : 'Select a moment below, or scrub to explore the movement.'}</span></div>
        <input className="rw-scrubber" type="range" min="0" max="100" step="0.1" value={at} aria-label="Routine playhead" onChange={event => scrub(Number(event.target.value))} />
        <div className="rw-track" style={{ '--rw-progress': `${at}%` }}>
          <div className="rw-track-line" /><div className="rw-playhead" />
          {routine.frames.map((frame, i) => <button type="button" key={i} className={`rw-moment${index === i ? ' is-selected' : ''}`} style={{ left: `${frame.at}%` }} aria-label={`Moment at ${seconds(routine.duration * frame.at / 100)}, ${frame.sprite}`} aria-pressed={index === i} onClick={() => { setMomentIndex(i); setAt(frame.at); routineCommand({ type: 'seek', routine, at: frame.at }); }} title={`${frame.at}% · ${frame.sprite}`}><span /><small>{frame.at}%</small></button>)}
        </div>
        <div className="rw-timeline-bottom"><div className="rw-inline"><button type="button" onClick={addMoment}>Add moment here</button><button type="button" disabled={routine.frames.length <= 2 || index === 0 || index === routine.frames.length - 1} onClick={() => { edit(routine.id, { frames: routine.frames.filter((_, i) => i !== index) }); setMomentIndex(Math.max(0, index - 1)); }}>Remove moment</button></div><NumberField label="Duration" value={routine.duration / 1000} min={0.1} max={120} step={0.1} unit="s" onChange={value => edit(routine.id, { duration: Math.round(value * 1000) })} /></div>
      </> : <div className="rw-empty"><h2>Give Briizy something to do.</h2><button type="button" className="rw-primary" onClick={addRoutine}>Create a routine</button></div>}
    </section>
    <footer className="rw-footer"><p role="status">{note}</p><details className="rw-event-log"><summary>Activity log</summary><ol>{events.map((entry, i) => <li key={entry.id || i}><time>{new Date(entry.timestamp || entry.t || Date.now()).toLocaleTimeString()}</time><span>{entry.message}</span></li>)}</ol></details></footer>
  </>;
}
