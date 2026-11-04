// Terminal colors and type come from theme tokens, so every theme and every Theme Studio edit reaches the terminal.
const COLOR_TOKENS = {
  background: '--ui-terminal-bg',
  foreground: '--ui-terminal-fg',
  cursor: '--ui-terminal-cursor',
  cursorAccent: '--ui-terminal-cursor-text',
  selectionBackground: '--ui-terminal-selection',
  black: '--ui-terminal-ansi-0',
  red: '--ui-terminal-ansi-1',
  green: '--ui-terminal-ansi-2',
  yellow: '--ui-terminal-ansi-3',
  blue: '--ui-terminal-ansi-4',
  magenta: '--ui-terminal-ansi-5',
  cyan: '--ui-terminal-ansi-6',
  white: '--ui-terminal-ansi-7',
  brightBlack: '--ui-terminal-ansi-8',
  brightRed: '--ui-terminal-ansi-9',
  brightGreen: '--ui-terminal-ansi-10',
  brightYellow: '--ui-terminal-ansi-11',
  brightBlue: '--ui-terminal-ansi-12',
  brightMagenta: '--ui-terminal-ansi-13',
  brightCyan: '--ui-terminal-ansi-14',
  brightWhite: '--ui-terminal-ansi-15',
};

// Resolved inside `host`, so a container can override any token for its own terminals.
export function readTerminalTheme(host) {
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;';
  host.appendChild(probe);
  const theme = {};
  Object.entries(COLOR_TOKENS).forEach(([key, token]) => {
    probe.style.color = `var(${token})`;
    theme[key] = getComputedStyle(probe).color;
  });
  probe.style.fontFamily = 'var(--ui-terminal-font)';
  probe.style.fontSize = 'var(--ui-terminal-font-size)';
  const computed = getComputedStyle(probe);
  const look = {
    theme,
    fontFamily: computed.fontFamily || 'monospace',
    fontSize: Math.max(8, Math.min(32, parseFloat(computed.fontSize) || 12)),
  };
  probe.remove();
  return look;
}

// Calls `onChange` when the resolved terminal look changes (theme switch, custom theme, Theme Studio edit).
export function watchTerminalTheme(host, onChange) {
  let last = JSON.stringify(readTerminalTheme(host));
  let timer = null;
  const check = () => {
    timer = null;
    if (!host.isConnected) return;
    const next = JSON.stringify(readTerminalTheme(host));
    if (next === last) return;
    last = next;
    onChange();
  };
  const schedule = () => {
    if (!timer) timer = requestAnimationFrame(check);
  };
  const rootObserver = new MutationObserver(schedule);
  rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-mode', 'data-custom-theme', 'style'] });
  const headObserver = new MutationObserver(schedule);
  headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => {
    cancelAnimationFrame(timer);
    rootObserver.disconnect();
    headObserver.disconnect();
  };
}
