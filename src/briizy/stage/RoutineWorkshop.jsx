import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import moodSheet from '../assets/briizy-moods.png';
import { EASINGS, FIELDS, SPRITES, TRIGGERS, frameAt, makeFrame, makeRoutine, routineCSS, validateLibrary } from '../routineModel.js';
import { getRoutineLibrary, subscribeRoutineLibrary } from '../routineLibrary.js';
import { ROUTINE_PROGRESS, ROUTINE_TRIGGER, routineCommand } from '../routinePlayer.js';
import log, { getLogBuffer, subscribeLogs } from '../../lib/logger.js';
import { starterLibrary } from './routinePresets.js';
import { ColorPicker } from './ColorPicker.jsx';
import { I } from './icons.jsx';

// ==== WORKSHOP ====
const DRAFT_KEY = 'briizy.routine-workshop.v1';
const NUDGE_STEPS = [1, 5, 10, 25, 50];  // px per D-pad press; the centre badge cycles them
const FILTERS = ['opacity', 'hue', 'saturate', 'brightness', 'contrast', 'blur', 'grayscale', 'invert', 'glow'];
const SPINS = [['rotate', 'Spin'], ['rotateX', 'Tilt'], ['rotateY', 'Turn']];
const TOAST_MS = 3200;

const clone = value => JSON.parse(JSON.stringify(value));
const triggerLabel = id => TRIGGERS.find(([value]) => value === id)?.[1] || id;
const seconds = ms => `${Number((ms / 1000).toFixed(2))}s`;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const snap = (value, step) => Number((Math.round(value / step) * step).toFixed(4));
const field = key => FIELDS.find(item => item.key === key);
const fmt = (key, value) => key === 'opacity' ? `${Math.round(value * 100)}%` : `${Number(value.toFixed(2))}${field(key).unit}`;
const cell = sprite => ({ backgroundImage: `url(${moodSheet})`, backgroundPositionX: `${SPRITES.indexOf(sprite) * 20}%` });
const midSprite = routine => routine.frames[Math.floor(routine.frames.length / 2)].sprite;
const signature = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);

const QUICK = [
  ...FIELDS.map(item => ({ kind: 'field', key: item.key, label: item.label.toLowerCase(), words: `${item.label} ${item.key}`.toLowerCase() })),
  ...SPRITES.map(sprite => ({ kind: 'sprite', key: sprite, label: sprite, words: `${sprite} sprite` })),
  { kind: 'flip', key: 'flip', label: 'mirror', words: 'mirror flip' },
];
function matchQuick(query) {
  const [, word = '', number] = query.trim().toLowerCase().match(/^([a-z\s]*?)\s*(-?\d*\.?\d+)?$/) || [];
  const q = word.trim();
  if (!q) return { hit: null };
  const hit = QUICK.find(item => item.label.startsWith(q)) || QUICK.find(item => item.words.split(' ').some(part => part.startsWith(q))) || QUICK.find(item => item.words.includes(q));
  return { hit, number: number === undefined ? undefined : Number(number) };
}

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

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function NumberField({ label, value, min, max, step = 1, unit, onChange, disabled = false }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return <label className="rw-number-field"><span>{label}</span><span><input type="number" disabled={disabled} value={text} min={min} max={max} step={step}
    onChange={event => { setText(event.target.value); const number = Number(event.target.value); if (event.target.value !== '' && Number.isFinite(number) && number >= min && number <= max) onChange(number); }}
    onBlur={() => { const number = Number(text); const next = Number.isFinite(number) ? clamp(number, min, max) : value; setText(String(next)); if (next !== value) onChange(next); }} />{unit && <small>{unit}</small>}</span></label>;
}

function Slider({ field: item, value, label = item.label, active = false, compact = false, onChange, onBegin, onEnd }) {
  return <label className={`rw-slider${active ? ' is-active' : ''}${compact ? ' is-compact' : ''}`} style={{ '--p': (value - item.min) / (item.max - item.min) }}>
    <span>{label}</span>
    <span className="rw-slider-track">
      <input type="range" min={item.min} max={item.max} step={item.step} value={value} aria-label={item.label} onPointerDown={onBegin} onPointerUp={onEnd} onPointerCancel={onEnd} onBlur={onEnd} onChange={event => onChange(Number(event.target.value))} />
      <output>{fmt(item.key, value)}</output>
    </span>
  </label>;
}

function DPad({ step, onStep, onNudge }) {
  return <div className="rw-dpad" role="group" aria-label="Nudge Briizy">
    <button type="button" className="rw-dpad-up" onClick={() => onNudge(0, -step)} aria-label={`Up ${step}px`}><I.up /></button>
    <button type="button" className="rw-dpad-left" onClick={() => onNudge(-step, 0)} aria-label={`Left ${step}px`}><I.left /></button>
    <button type="button" className="rw-dpad-step" onClick={onStep} title="Pixels per press; click to change">{step}<small>px</small></button>
    <button type="button" className="rw-dpad-right" onClick={() => onNudge(step, 0)} aria-label={`Right ${step}px`}><I.right /></button>
    <button type="button" className="rw-dpad-down" onClick={() => onNudge(0, step)} aria-label={`Down ${step}px`}><I.down /></button>
  </div>;
}

function DurationPill({ ms, onChange }) {
  const [text, setText] = useState(null);
  if (text === null) return <button type="button" className="rw-pill" onClick={() => setText(String(ms / 1000))} title="Routine duration; click to edit">{seconds(ms)}</button>;
  const commit = () => { const number = Number(text); if (Number.isFinite(number) && number >= 0.1 && number <= 120) onChange(Math.round(number * 1000)); setText(null); };
  return <input className="rw-pill rw-pill-input" autoFocus type="number" min="0.1" max="120" step="0.1" value={text} aria-label="Routine duration in seconds"
    onChange={event => setText(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') commit(); if (event.key === 'Escape') setText(null); }} />;
}

export function RoutineWorkshop({ zoom, onDiagnostics, diagnostics, tools = null, canvas = null }) {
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
  const [drawer, setDrawer] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [quick, setQuick] = useState(false);
  const [query, setQuery] = useState('');
  const [activeKey, setActiveKey] = useState('opacity');
  const [stepIndex, setStepIndex] = useState(2);
  const [note, setNote] = useState(initial.recovered ? 'Your workshop draft has been restored.' : 'Choose a moment. Drag Briizy or adjust his pose, then press Play.');
  const [toast, setToast] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [events, setEvents] = useState(() => getLogBuffer().slice(0, 8));
  const [, setHistoryVersion] = useState(0);
  const history = useRef({ past: [], future: [] });
  const current = useRef(library);
  const grouped = useRef(false);
  const importRef = useRef(null);
  const quickRef = useRef(null);
  const trackRef = useRef(null);
  const drag = useRef(null);
  current.current = library;
  const routine = library.routines.find(item => item.id === selectedId) || library.routines[0];
  const index = Math.min(momentIndex, (routine?.frames.length || 1) - 1);
  const moment = routine?.frames[index];
  const dirty = signature(library) !== savedText;
  const endpoint = index === 0 || index === (routine?.frames.length || 1) - 1;
  const step = NUDGE_STEPS[stepIndex];
  const { hit, number } = matchQuick(query);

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
  const editMoment = (change, record = true) => {
    const item = current.current.routines.find(entry => entry.id === routine.id); // fresh frames, safe mid-drag
    edit(routine.id, { frames: item.frames.map((frame, i) => i === index ? { ...frame, ...change } : frame) }, record);
  };
  const beginGroup = () => { remember(); grouped.current = true; };
  const endGroup = () => { grouped.current = false; };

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
  useEffect(() => { setToast(true); const timer = setTimeout(() => setToast(false), TOAST_MS); return () => clearTimeout(timer); }, [note]);
  useEffect(() => { if (quick) quickRef.current?.focus(); }, [quick]);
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
      else if (!editing && event.key === '/') { event.preventDefault(); setQuick(true); }
      else if (event.key === 'Escape') { routineCommand({ type: 'stop' }); setPlaying(false); setArmed(false); setQuick(false); setSheet(false); }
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

  const choose = id => { routineCommand({ type: 'stop' }); setSelectedId(id); setMomentIndex(0); setArmed(false); setConfirmDelete(false); setSheet(false); };
  const select = i => { setMomentIndex(i); setAt(routine.frames[i].at); routineCommand({ type: 'seek', routine, at: routine.frames[i].at }); };
  const scrub = value => { setAt(value); setPlaying(false); routineCommand({ type: 'seek', routine, at: value }); };
  const arm = on => { setArmed(on); log('briizy.workshop.triggers', on ? 'Workshop trigger rehearsal enabled.' : 'Returned to editing poses.'); };
  const addRoutine = () => {
    if (library.routines.length >= 64) { setNote('This library is full. Export or remove a routine before adding another.'); return; }
    const next = makeRoutine('New routine'); commit({ ...library, routines: [...library.routines, next] }); choose(next.id);
  };
  const duplicateRoutine = () => {
    if (library.routines.length >= 64) { setNote('The library is full.'); return; }
    const duplicate = { ...clone(routine), id: `routine_${crypto.randomUUID()}`, name: `${routine.name.slice(0, 73)} copy`, enabled: false };
    commit({ ...library, routines: [...library.routines, duplicate] }); choose(duplicate.id);
  };
  const deleteRoutine = () => {
    commit({ ...library, routines: library.routines.filter(item => item.id !== routine.id) });
    choose(library.routines.find(item => item.id !== routine.id)?.id);
    log('briizy.workshop.delete', 'Removed a routine from the draft.', { routine: routine.name });
  };
  const addMoment = () => {
    const position = Math.round(at * 10) / 10;
    if (routine.frames.some(frame => Math.abs(frame.at - position) < 0.1)) { setNote('Move the playhead between existing moments, then add a moment.'); return; }
    if (routine.frames.length >= 100) { setNote('This routine already has 100 moments.'); return; }
    const frames = [...routine.frames, frameAt(routine, position)].sort((a, b) => a.at - b.at);
    edit(routine.id, { frames }); setMomentIndex(frames.findIndex(frame => frame.at === position));
  };
  const removeMoment = () => { edit(routine.id, { frames: routine.frames.filter((_, i) => i !== index) }); setMomentIndex(Math.max(0, index - 1)); };
  const nudge = (dx, dy) => editMoment({ x: clamp(moment.x + dx, -1000, 1000), y: clamp(moment.y + dy, -1000, 1000) });
  const markerDown = event => {
    if (endpoint || event.button !== 0) return;
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
    beginGroup();
    const rect = trackRef.current.getBoundingClientRect();
    const lo = routine.frames[index - 1].at + 0.1, hi = routine.frames[index + 1].at - 0.1;
    const move = e => editMoment({ at: clamp(Math.round((e.clientX - rect.left - 11) / (rect.width - 22) * 1000) / 10, lo, hi) });
    const up = () => { endGroup(); event.target.removeEventListener('pointermove', move); event.target.removeEventListener('pointerup', up); event.target.removeEventListener('pointercancel', up); };
    event.target.addEventListener('pointermove', move); event.target.addEventListener('pointerup', up); event.target.addEventListener('pointercancel', up);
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
  const copyCSS = async () => {
    try { await navigator.clipboard.writeText(routineCSS(routine)); setNote('CSS copied.'); log('briizy.workshop.copy', 'Copied the routine CSS.'); }
    catch (error) { setNote('Clipboard unavailable. Select the CSS and copy it.'); log.error('briizy.workshop.copy-failed', 'The CSS could not be copied automatically. Select it to copy manually.', { error: error.message }); }
  };
  const quickKey = event => {
    if (event.key === 'Escape') { setQuick(false); return; }
    if (!hit || !moment) return;
    if (hit.kind === 'field') {
      const item = field(hit.key);
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const delta = (event.key === 'ArrowUp' ? 1 : -1) * item.step * (event.shiftKey ? 10 : 1);
        editMoment({ [item.key]: clamp(snap(moment[item.key] + delta, item.step), item.min, item.max) });
      } else if (event.key === 'Enter' && number !== undefined) {
        const value = item.key === 'opacity' && number > 1 ? number / 100 : number;
        editMoment({ [item.key]: clamp(snap(value, item.step), item.min, item.max) }); setQuery(hit.label);
      }
    } else if (event.key === 'Enter') editMoment(hit.kind === 'sprite' ? { sprite: hit.key } : { flip: !moment.flip });
  };
  const quickValue = !hit || !moment ? '' : hit.kind === 'field' ? fmt(hit.key, moment[hit.key]) : hit.kind === 'sprite' ? (moment.sprite === hit.key ? 'on' : 'off') : (moment.flip ? 'on' : 'off');
  const sliderProps = key => ({ field: field(key), value: moment[key], active: activeKey === key, onBegin: () => { setActiveKey(key); beginGroup(); }, onEnd: endGroup, onChange: value => { setActiveKey(key); editMoment({ [key]: value }); } });

  const rail = <nav className="rw-rail" aria-label="Workshop">
    <div className="rw-rail-group">
      <button type="button" className={`rw-rail-btn${dirty ? ' is-dirty' : ''}`} disabled={saving || !dirty} onClick={save} title={dirty ? 'Save to desktop · Command/Ctrl S' : 'Saved to the project'}><I.save /></button>
      <button type="button" className="rw-rail-btn" disabled={!history.current.past.length} onClick={() => undo()} title="Undo · Command/Ctrl Z"><I.undo /></button>
      <button type="button" className="rw-rail-btn" disabled={!history.current.future.length} onClick={() => undo(true)} title="Redo · Command/Ctrl Shift Z"><I.redo /></button>
    </div>
    <div className="rw-rail-routines" role="tablist" aria-label="Routines">
      {library.routines.map(item => <button type="button" key={item.id} role="tab" className={`rw-rail-routine${item.id === routine?.id ? ' is-selected' : ''}`} aria-selected={item.id === routine?.id} onClick={() => choose(item.id)} title={item.name}><span style={cell(midSprite(item))} /></button>)}
    </div>
    <div className="rw-rail-group">
      <button type="button" className={`rw-rail-btn${quick ? ' is-on' : ''}`} aria-pressed={quick} onClick={() => setQuick(value => !value)} title="Find a property · /"><I.search /></button>
      <button type="button" className={`rw-rail-btn${drawer ? ' is-on' : ''}`} aria-pressed={drawer} onClick={() => setDrawer(value => !value)} title="Show or hide the controls"><I.gear /></button>
    </div>
  </nav>;

  if (!routine) return <>{rail}<main className="rw-main"><div className="rw-empty"><h2>Give Briizy something to do.</h2><button type="button" className="rw-primary" onClick={addRoutine}>Create a routine</button></div></main></>;

  return <>
    {rail}
    <main className={`rw-main${drawer ? ' has-drawer' : ''}`}>
      {canvas}

      <header className="rw-titlebar">
        <div className="rw-titlebar-left">
          <div className="rw-title-tab"><input className="rw-title" aria-label="Routine name" value={routine.name} maxLength={80} size={Math.max(3, routine.name.length)} onChange={event => edit(routine.id, { name: event.target.value || 'Untitled' })} /></div>
          <div className="rw-subtabs">
            <button type="button" className={`rw-subtab${sheet ? ' is-on' : ''}`} aria-expanded={sheet} onClick={() => setSheet(value => !value)}>view all</button>
            <button type="button" className="rw-subtab" onClick={addRoutine} title="New routine" aria-label="New routine"><I.plus /></button>
          </div>
        </div>
        <div className="rw-viewtools">{tools}</div>
      </header>

      {sheet && <aside className="rw-sheet" aria-label="Routine library">
        <header><h2>Routines</h2><div className="rw-inline">
          <button type="button" onClick={addRoutine}>New</button><button type="button" onClick={() => importRef.current.click()}>Import</button><button type="button" onClick={exportLibrary}>Export</button>
          <button type="button" className="rw-icon" onClick={() => setSheet(false)} aria-label="Close"><I.close /></button>
        </div></header>
        <div className="rw-routine-list">
          {library.routines.map(item => <button type="button" key={item.id} className={`rw-routine${item.id === routine.id ? ' is-selected' : ''}`} aria-pressed={item.id === routine.id} onClick={() => choose(item.id)}>
            <span className="rw-mini-sprite" style={cell(midSprite(item))} />
            <span><strong>{item.name}</strong><small>{seconds(item.duration)} · {item.trigger === 'manual' ? 'Play manually' : triggerLabel(item.trigger)}</small><em>{item.enabled ? 'Enabled on desktop' : 'Desktop off'}</em></span>
          </button>)}
        </div>
        <footer className="rw-routine-actions">{confirmDelete
          ? <><span>Delete “{routine.name}”?</span><button type="button" className="rw-danger" onClick={deleteRoutine}>Delete</button><button type="button" onClick={() => setConfirmDelete(false)}>Keep</button></>
          : <><button type="button" onClick={duplicateRoutine}>Duplicate</button><button type="button" onClick={() => setConfirmDelete(true)}>Delete routine</button></>}</footer>
        <details className="rw-event-log"><summary>Activity</summary><ol>{events.map((entry, i) => <li key={entry.id || i}><time>{new Date(entry.timestamp || entry.t || Date.now()).toLocaleTimeString()}</time><span>{entry.message}</span></li>)}</ol></details>
        <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={readImport} />
      </aside>}

      {quick && <div className="rw-quick">
        <div className="rw-quick-sprites">{SPRITES.map(sprite => <button type="button" key={sprite} className={moment.sprite === sprite ? 'is-selected' : ''} aria-pressed={moment.sprite === sprite} onClick={() => editMoment({ sprite })} title={sprite}><span style={cell(sprite)} /></button>)}</div>
        <input ref={quickRef} className="rw-quick-input" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={quickKey} placeholder="opacity 45, spin, sleeping…" aria-label="Find a property" spellCheck={false} />
        <div className="rw-quick-card">
          {hit ? <><strong>{hit.label}</strong><em>{quickValue}</em></> : <span>Type a property, then ↑ ↓ or a number</span>}
          <I.search className="rw-quick-glass" />
          <button type="button" className={`rw-icon rw-quick-gear${drawer ? ' is-on' : ''}`} aria-pressed={drawer} onClick={() => setDrawer(value => !value)} title="Show or hide the controls"><I.gear /></button>
        </div>
      </div>}

      <output className={`rw-toast${toast ? ' is-shown' : ''}`} role="status">{note}</output>

      <section className="rw-timeline" aria-label="Routine timeline">
        <div className="rw-transport">
          <button type="button" className="rw-icon" disabled={playing} onClick={() => routineCommand({ type: 'play', routine, at })} title="Play · Space"><I.play /></button>
          <button type="button" className="rw-icon" disabled={!playing} onClick={() => routineCommand({ type: 'pause' })} title="Pause · Space"><I.pause /></button>
          <button type="button" className={`rw-icon${routine.iterations === 0 ? ' is-on' : ''}`} aria-pressed={routine.iterations === 0} onClick={() => edit(routine.id, { iterations: routine.iterations === 0 ? 1 : 0 })} title="Loop"><I.loop /></button>
          <button type="button" className={`rw-icon${armed ? ' is-armed' : ''}`} aria-pressed={armed} onClick={() => arm(!armed)} title={armed ? `Rehearsing: ${triggerLabel(routine.trigger)} · Escape returns to editing` : 'Try the trigger'}><I.record /></button>
        </div>
        <div className="rw-track" ref={trackRef} style={{ '--at': at / 100 }}>
          <div className="rw-track-bar" />
          <input className="rw-scrubber" type="range" min="0" max="100" step="0.1" value={at} aria-label="Playhead" onChange={event => scrub(Number(event.target.value))} />
          {routine.frames.map((frame, i) => i === index
            ? <button type="button" key={i} className={`rw-marker is-selected${endpoint ? '' : ' is-free'}`} style={{ '--x': frame.at / 100 }} aria-pressed="true" aria-label={`Selected moment at ${frame.at}%${endpoint ? '' : ', drag to move'}`} onPointerDown={markerDown}><b><span>{frame.at}<small>%</small></span></b></button>
            : <button type="button" key={i} className="rw-marker" style={{ '--x': frame.at / 100 }} aria-pressed="false" aria-label={`Moment at ${seconds(routine.duration * frame.at / 100)}, ${frame.sprite}`} onClick={() => select(i)} title={`${frame.at}% · ${frame.sprite}`}><i /><small>{frame.at}%</small></button>)}
          <div className="rw-marker-tools" style={{ '--x': moment.at / 100 }}>
            <DurationPill ms={routine.duration} onChange={value => edit(routine.id, { duration: value })} />
            <div className="rw-inline">
              <button type="button" className="rw-add" onClick={addMoment} title="Add a moment at the playhead" aria-label="Add a moment at the playhead"><I.plus /></button>
              <button type="button" className="rw-remove" disabled={routine.frames.length <= 2 || endpoint} onClick={removeMoment} title="Remove this moment" aria-label="Remove this moment"><I.minus /></button>
            </div>
          </div>
        </div>
        <output className="rw-clock">{seconds(routine.duration * at / 100)}<span> / {seconds(routine.duration)}</span></output>
      </section>

      {drawer && <section className={`rw-drawer is-${tab}`} aria-label="Routine controls">
        <div className="rw-drawer-tabs" role="tablist">{[['pose', 'Pose'], ['trigger', 'Trigger'], ['code', 'CSS']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
        {tab === 'pose' && <>
          <div className="rw-col rw-move"><h3>Move</h3>
            <Slider {...sliderProps('scale')} label="Size" compact />
            <DPad step={step} onStep={() => setStepIndex(value => (value + 1) % NUDGE_STEPS.length)} onNudge={nudge} />
            {SPINS.map(([key, label]) => <Slider key={key} {...sliderProps(key)} label={label} compact />)}
            <button type="button" className={`rw-flip${moment.flip ? ' is-on' : ''}`} aria-pressed={moment.flip} onClick={() => editMoment({ flip: !moment.flip })}><I.flip /> Mirror</button>
          </div>
          <div className="rw-col rw-filters">{FILTERS.map(key => <Slider key={key} {...sliderProps(key)} />)}</div>
          <div className="rw-col rw-glow"><h3>Glow color</h3>
            <ColorPicker value={moment.glowColor} onChange={glowColor => editMoment({ glowColor })} onBegin={beginGroup} onEnd={endGroup} />
          </div>
          <div className="rw-col rw-sprites-col"><h3>Sprites</h3>
            <div className="rw-sprites">{SPRITES.map(sprite => <button key={sprite} type="button" aria-pressed={moment.sprite === sprite} className={moment.sprite === sprite ? 'is-selected' : ''} onClick={() => editMoment({ sprite })}><span style={cell(sprite)} /><small>{sprite}</small></button>)}</div>
            <label className="rw-select">Transition to the next moment<select value={moment.easing} onChange={event => editMoment({ easing: event.target.value })}>{EASINGS.map(easing => <option key={easing}>{easing}</option>)}</select></label>
          </div>
        </>}
        {tab === 'trigger' && <div className="rw-form">
          <label className="rw-select">Trigger<select value={routine.trigger} onChange={event => edit(routine.id, { trigger: event.target.value })}>{TRIGGERS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          {routine.trigger === 'idle' && <NumberField label="After no interaction for" value={routine.idle / 1000} min={1} max={600} step={0.5} unit="s" onChange={value => edit(routine.id, { idle: value * 1000 })} />}
          <NumberField label="Wait before playing" value={routine.delay / 1000} min={0} max={60} step={0.1} unit="s" onChange={value => edit(routine.id, { delay: value * 1000 })} />
          <NumberField label="Wait before retriggering" value={routine.cooldown / 1000} min={0} max={60} step={0.1} unit="s" onChange={value => edit(routine.id, { cooldown: value * 1000 })} />
          <NumberField label="Duration" value={routine.duration / 1000} min={0.1} max={120} step={0.1} unit="s" onChange={value => edit(routine.id, { duration: Math.round(value * 1000) })} />
          <NumberField label="Repetitions · 0 loops" value={routine.iterations} min={0} max={100} onChange={value => edit(routine.id, { iterations: Math.round(value) })} />
          <label className="rw-select">Direction<select value={routine.direction} onChange={event => edit(routine.id, { direction: event.target.value })}><option value="normal">Forward</option><option value="reverse">Backward</option><option value="alternate">Back and forth</option><option value="alternate-reverse">Backward, then forward</option></select></label>
          <label className="rw-select">When finished<select value={routine.finish} onChange={event => edit(routine.id, { finish: event.target.value })}><option value="restore">Return to normal</option><option value="hold">Hold the last pose until stopped</option></select></label>
          <label className="rw-check rw-desktop-switch"><input type="checkbox" checked={routine.enabled} onChange={event => edit(routine.id, { enabled: event.target.checked })} />Enable on desktop after saving</label>
          <div className="rw-inline"><button type="button" disabled={!armed || diagnostics} onClick={() => routineCommand({ type: 'trigger', event: routine.trigger })}>Send a test event</button><button type="button" aria-pressed={diagnostics} onClick={onDiagnostics}>Layout & diagnostics</button></div>
          <p className="rw-help">The record button rehearses this draft here; Save applies enabled routines to Briizy. When routines share a trigger, the first available one in the library plays. Click and right-click routines replace opening chat or hiding Briizy for that gesture; idle routines stop when you interact.</p>
        </div>}
        {tab === 'code' && <div className="rw-form rw-code-form">
          <textarea className="rw-code" aria-label="Generated routine CSS" readOnly spellCheck={false} value={routineCSS(routine)} />
          <div className="rw-inline"><button type="button" onClick={copyCSS}>Copy CSS</button><button type="button" onClick={() => { download(`${routine.id}.css`, routineCSS(routine), 'text/css'); log('briizy.workshop.export-css', 'Exported routine CSS.', { routine: routine.name }); }}>Export CSS</button><span className="rw-help">Generated from your moments. The routine file keeps sprite changes and triggers alongside this motion.</span></div>
        </div>}
      </section>}
    </main>
  </>;
}
