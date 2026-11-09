// Shared by the workshop, desktop player, and development save route.
export const SPRITES = ['idle', 'working', 'error', 'thinking', 'sleeping', 'speaking'];
export const TRIGGERS = [
  ['manual', 'Only when I press Play'], ['hover', 'Pointer enters Briizy'], ['leave', 'Pointer leaves Briizy'],
  ['click', 'Click Briizy'], ['doubleclick', 'Double-click Briizy'], ['rightclick', 'Right-click Briizy'],
  ['idle', 'No interaction for a while'], ['suggestion', 'A suggestion arrives'],
  ['chat-open', 'Chat opens'], ['reply', 'A chat reply finishes'], ['chat-error', 'A chat error occurs'],
  ...SPRITES.map(sprite => [`sprite:${sprite}`, `Briizy becomes ${sprite}`]),
];
export const EASINGS = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end', 'steps(4, end)', 'cubic-bezier(0.34, 1.56, 0.64, 1)'];
export const FIELDS = [
  { key: 'x', label: 'Move right', unit: 'px', min: -1000, max: 1000, step: 1, initial: 0, group: 'Position' },
  { key: 'y', label: 'Move down', unit: 'px', min: -1000, max: 1000, step: 1, initial: 0, group: 'Position' },
  { key: 'scale', label: 'Size', unit: '×', min: 0.05, max: 6, step: 0.05, initial: 1, group: 'Position' },
  { key: 'rotate', label: 'Spin', unit: '°', min: -1080, max: 1080, step: 1, initial: 0, group: 'Position' },
  { key: 'rotateX', label: 'Tilt forward', unit: '°', min: -360, max: 360, step: 1, initial: 0, group: 'Position' },
  { key: 'rotateY', label: 'Turn sideways', unit: '°', min: -360, max: 360, step: 1, initial: 0, group: 'Position' },
  { key: 'opacity', label: 'Opacity', unit: '', min: 0, max: 1, step: 0.01, initial: 1, group: 'Appearance' },
  { key: 'hue', label: 'Hue shift', unit: '°', min: -360, max: 360, step: 1, initial: 0, group: 'Appearance' },
  { key: 'saturate', label: 'Saturation', unit: '%', min: 0, max: 400, step: 1, initial: 100, group: 'Appearance' },
  { key: 'brightness', label: 'Brightness', unit: '%', min: 0, max: 300, step: 1, initial: 100, group: 'Appearance' },
  { key: 'contrast', label: 'Contrast', unit: '%', min: 0, max: 300, step: 1, initial: 100, group: 'Appearance' },
  { key: 'blur', label: 'Blur', unit: 'px', min: 0, max: 30, step: 0.1, initial: 0, group: 'Appearance' },
  { key: 'grayscale', label: 'Grayscale', unit: '%', min: 0, max: 100, step: 1, initial: 0, group: 'Appearance' },
  { key: 'invert', label: 'Invert', unit: '%', min: 0, max: 100, step: 1, initial: 0, group: 'Appearance' },
  { key: 'glow', label: 'Glow', unit: 'px', min: 0, max: 60, step: 1, initial: 0, group: 'Appearance' },
];
export const NEUTRAL = Object.fromEntries(FIELDS.map(field => [field.key, field.initial]));
export const makeFrame = (at, values = {}) => ({ ...NEUTRAL, flip: false, sprite: 'idle', easing: 'ease-in-out', glowColor: '#78e6d0', at, ...values });
export function makeRoutine(name = 'Untitled routine') {
  return { id: `routine_${crypto.randomUUID()}`, name, enabled: false, trigger: 'manual', delay: 0, idle: 10000, cooldown: 1000, duration: 2400, iterations: 1, direction: 'normal', finish: 'restore', frames: [makeFrame(0), makeFrame(50, { y: -24, sprite: 'thinking' }), makeFrame(100)] };
}

export function validateLibrary(input) {
  if (!input || input.version !== 1 || !Array.isArray(input.routines) || input.routines.length > 64) throw new Error('Use a Briizy routine library with up to 64 routines.');
  const ids = new Set();
  const number = (value, min, max, label) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${label} must be between ${min} and ${max}.`);
    return value;
  };
  return { version: 1, routines: input.routines.map(routine => {
    if (!routine || typeof routine.id !== 'string' || !/^[\w-]{1,100}$/.test(routine.id) || ids.has(routine.id)) throw new Error('Each routine needs a different, valid ID.');
    ids.add(routine.id);
    if (typeof routine.name !== 'string' || !routine.name.trim() || routine.name.length > 80) throw new Error('Give each routine a name of 1–80 characters.');
    if (!TRIGGERS.some(([id]) => id === routine.trigger)) throw new Error(`Choose a trigger for ${routine.name}.`);
    if (!['normal', 'reverse', 'alternate', 'alternate-reverse'].includes(routine.direction)) throw new Error('Choose a playback direction.');
    if (!['restore', 'hold'].includes(routine.finish)) throw new Error('Choose whether to restore or hold the last pose.');
    if (!Array.isArray(routine.frames) || routine.frames.length < 2 || routine.frames.length > 100) throw new Error('A routine needs 2–100 moments.');
    let previous = -1;
    const frames = routine.frames.map(frame => {
      if (!frame || typeof frame !== 'object') throw new Error('Each moment needs a pose and a position on the timeline.');
      const at = number(frame.at, 0, 100, 'Moment position');
      if (at <= previous) throw new Error('Moments must have different positions in increasing order.');
      previous = at;
      if (!SPRITES.includes(frame.sprite) || !EASINGS.includes(frame.easing)) throw new Error('Choose a supported sprite and transition.');
      if (!/^#[a-f\d]{6}$/i.test(frame.glowColor)) throw new Error('Choose a glow color.');
      return { at, ...Object.fromEntries(FIELDS.map(field => [field.key, number(frame[field.key], field.min, field.max, field.label)])), flip: frame.flip === true, sprite: frame.sprite, easing: frame.easing, glowColor: frame.glowColor };
    });
    if (frames[0].at !== 0 || frames.at(-1).at !== 100) throw new Error('Keep a first moment at 0% and a last moment at 100%.');
    return {
      id: routine.id, name: routine.name.trim(), enabled: routine.enabled === true, trigger: routine.trigger,
      delay: number(routine.delay, 0, 60000, 'Trigger delay'), idle: number(routine.idle, 1000, 600000, 'Idle wait'),
      cooldown: number(routine.cooldown, 0, 60000, 'Cooldown'), duration: number(routine.duration, 100, 120000, 'Duration'),
      iterations: number(routine.iterations, 0, 100, 'Repetitions'), direction: routine.direction, finish: routine.finish, frames,
    };
  }) };
}

export function frameCSS(frame) {
  return {
    transform: `translate(${frame.x}px, ${frame.y}px) rotate(${frame.rotate}deg) rotateX(${frame.rotateX}deg) rotateY(${frame.rotateY}deg) scale(${frame.flip ? -frame.scale : frame.scale}, ${frame.scale})`,
    opacity: frame.opacity,
    filter: `hue-rotate(${frame.hue}deg) saturate(${frame.saturate}%) brightness(${frame.brightness}%) contrast(${frame.contrast}%) blur(${frame.blur}px) grayscale(${frame.grayscale}%) invert(${frame.invert}%) drop-shadow(0 0 ${frame.glow}px ${frame.glowColor})`,
  };
}

export function routineCSS(routine) {
  const name = routine.id.replace(/[^\w-]/g, '_');
  return `/* ${routine.name.replace(/\*\//g, '')} · trigger: ${routine.trigger} */\n@keyframes ${name} {\n${routine.frames.map(frame => {
    const css = frameCSS(frame);
    return `  ${frame.at}% {\n    transform: ${css.transform};\n    opacity: ${css.opacity};\n    filter: ${css.filter};\n    animation-timing-function: ${frame.easing};\n    /* sprite: ${frame.sprite} */\n  }`;
  }).join('\n')}\n}\n\n.briizy-avatar {\n  animation: ${name} ${routine.duration}ms linear ${routine.iterations || 'infinite'} ${routine.direction} ${routine.finish === 'hold' ? 'forwards' : 'none'};\n}\n/* Sprite changes and trigger conditions are applied by Briizy’s JavaScript player. */`;
}

export function frameAt(routine, at) {
  const right = routine.frames.find(frame => frame.at >= at) || routine.frames.at(-1);
  const left = [...routine.frames].reverse().find(frame => frame.at <= at) || routine.frames[0];
  const fraction = right.at === left.at ? 0 : (at - left.at) / (right.at - left.at);
  return { ...left, ...Object.fromEntries(FIELDS.map(field => [field.key, Math.round((left[field.key] + (right[field.key] - left[field.key]) * fraction) * 100) / 100])), at };
}
