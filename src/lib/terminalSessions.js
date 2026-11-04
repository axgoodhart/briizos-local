// One listener for every live terminal; views and stores subscribe by session id.
const dataListeners = new Map();  // id → Set(fn(data, total))
const stateListeners = new Set(); // fn(state)
let wired = false;

function wire() {
  if (wired || typeof window === 'undefined' || !window.api?.onTerminalData) return;
  wired = true;
  window.api.onTerminalData(({ id, data, total }) => {
    dataListeners.get(id)?.forEach((fn) => fn(data, total));
  });
  window.api.onTerminalState((state) => {
    stateListeners.forEach((fn) => fn(state));
  });
}

export function onTerminalData(id, fn) {
  wire();
  if (!dataListeners.has(id)) dataListeners.set(id, new Set());
  dataListeners.get(id).add(fn);
  return () => {
    const set = dataListeners.get(id);
    set?.delete(fn);
    if (set && !set.size) dataListeners.delete(id);
  };
}

export function onTerminalState(fn) {
  wire();
  stateListeners.add(fn);
  return () => stateListeners.delete(fn);
}

export const terminalAvailable = () => typeof window !== 'undefined' && !!window.api?.terminalOpen;
