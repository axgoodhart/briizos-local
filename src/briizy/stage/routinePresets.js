import { makeFrame } from '../routineModel.js';

const routine = (id, name, duration, trigger, frames) => ({ id, name, duration, trigger, enabled: false, delay: 0, idle: 15000, cooldown: 2000, iterations: 1, direction: 'normal', finish: 'restore', frames });
export function starterLibrary() {
  return { version: 1, routines: [
    routine('flutter', 'Butterfree', 12000, 'manual', [
      makeFrame(0, { flip: true }),
      makeFrame(10, { flip: true, y: 20 }),
      makeFrame(11, { flip: true, y: 40, scale: 3, hue: 120, sprite: 'speaking' }),
      makeFrame(25, { flip: true, x: -23, y: 13, scale: 1.7, rotate: 360, sprite: 'working' }),
      makeFrame(31, { flip: true, x: 12, y: 25, scale: 0.5, rotate: 360, brightness: 170, sprite: 'thinking' }),
      makeFrame(45, { flip: true, x: -60, y: 3, scale: 0.6, rotate: 360, hue: 230, sprite: 'thinking' }),
      makeFrame(46, { flip: true, x: 15, y: 14, scale: 0.8, rotate: 360, grayscale: 100 }),
      makeFrame(75, { flip: true, x: -98, y: 4, scale: 1.7, rotate: 10.5, hue: 180, sprite: 'speaking' }),
      makeFrame(90, { flip: true, x: -2, y: 3, scale: 1.3, rotate: -20.3, hue: 70 }),
      makeFrame(100, { flip: true, rotate: 360, opacity: 0 }),
    ]),
    routine('curious', 'Oh, hello', 1800, 'hover', [
      makeFrame(0), makeFrame(20, { y: -12, rotate: -12, scale: 1.15, sprite: 'thinking' }),
      makeFrame(65, { x: 8, y: -8, rotate: 8, glow: 10, sprite: 'speaking' }), makeFrame(100),
    ]),
    routine('sleepy', 'Getting sleepy', 4000, 'idle', [
      makeFrame(0), makeFrame(35, { y: 8, rotate: -7, saturate: 60, sprite: 'sleeping' }),
      makeFrame(75, { y: 12, rotate: 7, opacity: 0.65, blur: 0.5, sprite: 'sleeping' }), makeFrame(100),
    ]),
  ] };
}
