import { useCallback, useEffect, useRef, useState } from 'react';
import { getRoutineLibrary, subscribeRoutineLibrary } from './routineLibrary.js';
import { RoutinePlayer, ROUTINE_COMMAND, ROUTINE_TRIGGER } from './routinePlayer.js';
import log from '../lib/logger.js';

export function useBriizyRoutines(nodeRef) {
  const playerRef = useRef(null);
  const fireRef = useRef(() => false);
  const busyRef = useRef(false);
  const [sprite, setSprite] = useState(null);
  const [padding, setPadding] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const player = new RoutinePlayer(nodeRef.current, { onSprite: setSprite, onPadding: setPadding, onBusy: value => { busyRef.current = value; setBusy(value); } });
    playerRef.current = player;
    let armed = false;
    let draft = null;
    const cooldowns = new Map();
    const pending = new Map();
    let idleTimers = [];
    let lastActivity = 0;
    const candidates = () => window.__BRIIZY_WORKSHOP__ ? (armed && draft ? [draft] : []) : getRoutineLibrary().routines.filter(routine => routine.enabled);
    const fire = (event, probe = false) => {
      if (!probe && busyRef.current && player.routine?.trigger === 'idle' && ['hover', 'click', 'doubleclick', 'rightclick'].includes(event)) player.stop(false);
      const matches = candidates().filter(routine => routine.trigger === event);
      if (!matches.length) return false;
      if (probe) return true;
      const canInterrupt = player.routine?.iterations === 0 || player.animation?.playState === 'finished'
        || ['click', 'doubleclick', 'rightclick', 'chat-error', 'sprite:error'].includes(event);
      if (busyRef.current && !canInterrupt) return true;
      const now = Date.now();
      // Library order is the visible, deterministic priority for shared triggers.
      const routine = matches.find(item => !pending.has(item.id) && now - (cooldowns.get(item.id) || 0) >= item.cooldown);
      if (!routine) return true;
      cooldowns.set(routine.id, now);
      const run = () => {
        pending.delete(routine.id);
        if (!candidates().some(item => item.id === routine.id) || (busyRef.current && !canInterrupt) || document.hidden) return;
        try {
          player.play(routine, { preview: !!window.__BRIIZY_WORKSHOP__ });
          window.dispatchEvent(new CustomEvent(ROUTINE_TRIGGER, { detail: { event, name: routine.name } }));
        } catch (error) {
          log.error('briizy.routine.failed', `“${routine.name}” could not play.`, { error: error.message });
          player.stop(false);
        }
      };
      if (routine.delay) pending.set(routine.id, setTimeout(run, routine.delay));
      else run();
      return true;
    };
    fireRef.current = fire;
    const clearPending = () => { pending.forEach(clearTimeout); pending.clear(); };
    const resetIdle = () => {
      idleTimers.forEach(clearTimeout);
      idleTimers = candidates().filter(routine => routine.trigger === 'idle').map(routine => setTimeout(() => { fire('idle'); resetIdle(); }, routine.idle));
    };
    const pointerActivity = () => { if (Date.now() - lastActivity > 250) { lastActivity = Date.now(); resetIdle(); } };
    const command = event => {
      const detail = event.detail || {};
      try {
        switch (detail.type) {
          case 'play': clearPending(); player.play(detail.routine, { preview: true, at: detail.at }); break;
          case 'pause': player.pause(); break;
          case 'resume': player.resume(); break;
          case 'seek': clearPending(); player.seek(detail.routine, detail.at); break;
          case 'stop': clearPending(); player.stop(); break;
          case 'trigger': fire(detail.event); break;
          case 'arm': armed = detail.enabled === true; draft = detail.routine; clearPending(); player.stop(false); resetIdle(); break;
        }
      } catch (error) {
        log.error('briizy.routine.failed', 'The routine could not play. Review its moments and try again.', { error: error.message });
        player.stop(false);
      }
    };
    const visibility = () => { if (document.hidden) { clearPending(); player.stop(false); } resetIdle(); };
    const unsubscribe = subscribeRoutineLibrary(() => { clearPending(); if (player.routine && !candidates().some(item => item.id === player.routine.id)) player.stop(false); resetIdle(); });
    window.addEventListener(ROUTINE_COMMAND, command);
    window.addEventListener('pointerdown', resetIdle);
    window.addEventListener('pointermove', pointerActivity);
    document.addEventListener('visibilitychange', visibility);
    resetIdle();
    return () => {
      unsubscribe(); clearPending(); idleTimers.forEach(clearTimeout); player.stop(false);
      window.removeEventListener(ROUTINE_COMMAND, command);
      window.removeEventListener('pointerdown', resetIdle);
      window.removeEventListener('pointermove', pointerActivity);
      document.removeEventListener('visibilitychange', visibility);
      fireRef.current = () => false;
    };
  }, [nodeRef]);

  const fire = useCallback((event, probe) => fireRef.current(event, probe), []);
  return { sprite, padding, busy, busyRef, fire };
}
