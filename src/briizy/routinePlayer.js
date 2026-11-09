import { frameCSS, validateLibrary } from './routineModel.js';
import log from '../lib/logger.js';

export const ROUTINE_COMMAND = 'briizy-routine-command';
export const ROUTINE_PROGRESS = 'briizy-routine-progress';
export const ROUTINE_TRIGGER = 'briizy-routine-trigger';
export const routineCommand = detail => window.dispatchEvent(new CustomEvent(ROUTINE_COMMAND, { detail }));

export class RoutinePlayer {
  constructor(node, { onSprite, onPadding, onBusy }) {
    this.node = node;
    this.onSprite = onSprite;
    this.onPadding = onPadding;
    this.onBusy = onBusy;
    this.animation = null;
    this.frame = 0;
    this.sprite = null;
  }

  notify = () => {
    if (!this.animation) return;
    const timing = this.animation.effect.getComputedTiming();
    const progress = timing.progress ?? 0;
    const at = progress * 100;
    const sprite = [...this.routine.frames].reverse().find(frame => frame.at <= at + 0.001)?.sprite || this.routine.frames[0].sprite;
    if (sprite !== this.sprite) { this.sprite = sprite; this.onSprite(sprite); }
    window.dispatchEvent(new CustomEvent(ROUTINE_PROGRESS, { detail: { id: this.routine.id, at, playing: this.animation.playState === 'running' } }));
  };

  tick = () => {
    this.notify();
    if (this.animation?.playState === 'running') this.frame = requestAnimationFrame(this.tick);
  };

  prepare(routine) {
    const valid = validateLibrary({ version: 1, routines: [routine] }).routines[0];
    this.stop(false);
    this.routine = valid;
    const width = this.node.offsetWidth;
    const height = this.node.offsetHeight;
    // A circular envelope covers every interpolated rotation, including overshooting eases.
    const padding = Math.ceil(Math.max(...valid.frames.map(frame => Math.max(Math.abs(frame.x), Math.abs(frame.y)) + Math.hypot(width, height) * frame.scale + (frame.blur + frame.glow) * 3)) * 1.25);
    this.onPadding(padding);
    this.onBusy(true);
    this.animation = this.node.animate(valid.frames.map(frame => ({ ...frameCSS(frame), offset: frame.at / 100, easing: frame.easing })), {
      duration: valid.duration, iterations: valid.iterations || Infinity, direction: valid.direction, fill: 'both',
    });
    this.animation.pause();
    this.animation.currentTime = 0;
    this.animation.onfinish = () => {
      this.notify();
      log('briizy.routine.finished', `“${valid.name}” finished.`, { routineId: valid.id, finish: valid.finish });
      if (valid.finish === 'restore') this.stop(false);
    };
  }

  play(routine, { preview = false, at } = {}) {
    if (!preview && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    this.prepare(routine);
    if (Number.isFinite(at) && at < 99.99) {
      const reverse = ['reverse', 'alternate-reverse'].includes(routine.direction);
      this.animation.currentTime = clampTime(reverse ? 100 - at : at, routine.duration);
    }
    this.animation.play();
    this.tick();
    log('briizy.routine.play', `Playing “${routine.name}”${preview ? ' in the workshop' : ''}.`, { routineId: routine.id, trigger: routine.trigger });
  }

  pause() {
    this.animation?.pause();
    cancelAnimationFrame(this.frame);
    this.notify();
  }

  resume() {
    if (!this.animation) return;
    this.animation.play();
    this.tick();
  }

  seek(routine, at) {
    if (JSON.stringify(this.routine) !== JSON.stringify(routine) || !this.animation) this.prepare(routine);
    this.pause();
    // Scrubbing always addresses the first forward pass, even for a reversed routine.
    const reverse = ['reverse', 'alternate-reverse'].includes(routine.direction);
    this.animation.currentTime = Math.max(0, Math.min(0.999999, (reverse ? 100 - at : at) / 100)) * routine.duration;
    this.notify();
  }

  stop(announce = true) {
    cancelAnimationFrame(this.frame);
    this.animation?.cancel();
    this.animation = null;
    this.sprite = null;
    this.onSprite(null);
    this.onPadding(0);
    this.onBusy(false);
    if (this.routine) window.dispatchEvent(new CustomEvent(ROUTINE_PROGRESS, { detail: { id: this.routine.id, at: 0, playing: false } }));
    if (announce) log('briizy.routine.stopped', 'Routine stopped; Briizy returned to his normal pose.');
  }
}

const clampTime = (at, duration) => Math.max(0, Math.min(0.999999, at / 100)) * duration;
