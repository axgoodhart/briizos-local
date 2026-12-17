// Glow color: swatch, saturation/brightness square, hue bar. Emits lowercase #rrggbb.
import { useRef } from 'react';

const hex2 = n => Math.round(n).toString(16).padStart(2, '0');
const clamp01 = n => Math.min(1, Math.max(0, n));

export function hexToHsv(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max };
}
export function hsvToHex({ h, s, v }) {
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return `#${hex2(f(5) * 255)}${hex2(f(3) * 255)}${hex2(f(1) * 255)}`;
}

function useSurface(onPoint) {
  const ref = useRef(null);
  const point = event => { const r = ref.current.getBoundingClientRect(); onPoint(clamp01((event.clientX - r.left) / r.width), clamp01((event.clientY - r.top) / r.height)); };
  return {
    ref,
    onPointerDown: event => { if (event.button !== 0) return; event.preventDefault(); ref.current.setPointerCapture(event.pointerId); point(event); },
    onPointerMove: event => { if (event.buttons & 1) point(event); },
  };
}

export function ColorPicker({ value, onChange, onBegin, onEnd }) {
  const hsv = useRef(hexToHsv(value)); // keeps the hue while saturation or brightness sit at zero
  if (hsvToHex(hsv.current) !== value.toLowerCase()) hsv.current = hexToHsv(value);
  const set = next => { hsv.current = { ...hsv.current, ...next }; onChange(hsvToHex(hsv.current)); };
  const area = useSurface((x, y) => set({ s: x, v: 1 - y }));
  const hue = useSurface(x => set({ h: x * 359.99 }));
  const { h, s, v } = hsv.current;
  return <div className="rw-color" onPointerDownCapture={onBegin} onPointerUp={onEnd} onPointerCancel={onEnd}>
    <div className="rw-color-swatch" style={{ background: value }}><input type="color" value={value} onChange={event => onChange(event.target.value)} aria-label="Glow color" /></div>
    <div className="rw-color-area" {...area} style={{ backgroundColor: `hsl(${h} 100% 50%)` }} role="slider" aria-label="Saturation and brightness" aria-valuetext={`${Math.round(s * 100)}% saturation, ${Math.round(v * 100)}% brightness`} tabIndex={0}>
      <i style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%` }} />
    </div>
    <div className="rw-color-hue" {...hue} role="slider" aria-label="Hue" aria-valuenow={Math.round(h)} aria-valuemin={0} aria-valuemax={360} tabIndex={0}><i style={{ left: `${h / 3.6}%` }} /></div>
  </div>;
}
