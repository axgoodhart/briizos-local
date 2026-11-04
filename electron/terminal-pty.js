/**
 * Live terminals: one real shell per session id, kept open until the card or
 * tray that owns it closes it. Shared by the Widgetbar and Island terminal cards.
 */
const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const { execFile } = require('child_process');
const pty = require('node-pty');
const { Terminal: Mirror } = require('@xterm/headless');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { logger } = require('./logger');

// ==== LIMITS ====
const SCROLLBACK = 10000;         // lines the mirror keeps, matches the view
const DATA_FLUSH_MS = 8;          // output batching window
const BUSY_POLL_MS = 800;         // foreground program check
const WRITE_MAX = 1000000;        // largest single paste
const ID_MAX = 200;
const DEFAULT_COLS = 100;
const DEFAULT_ROWS = 30;

const CATEGORY = { widgetbar: 'widgetbar.terminal', island: 'island.terminal' };

const sessions = new Map(); // id → session

function category(session) {
  return CATEGORY[session.kind] || 'terminal';
}

function userShell() {
  return process.env.SHELL && process.env.SHELL.startsWith('/') ? process.env.SHELL : '/bin/zsh';
}

function programName(value) {
  return path.basename(String(value || '')).replace(/^-/, '');
}

function homeShort(dir) {
  return String(dir || '').replace(os.homedir(), '~');
}

function cleanId(id) {
  const value = String(id || '').trim();
  if (!value || value.length > ID_MAX) throw new Error('A terminal needs a short id.');
  return value;
}

function cleanSize(value, fallback) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(1000, Math.max(2, n)) : fallback;
}

async function resolveCwd(cwd) {
  const candidate = cwd ? path.resolve(String(cwd).replace(/^~(?=$|\/)/, os.homedir())) : os.homedir();
  try {
    const stat = await fs.stat(candidate);
    return stat.isDirectory() ? candidate : os.homedir();
  } catch {
    return os.homedir();
  }
}

function readCwd(pid) {
  return new Promise((resolve) => {
    execFile('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { timeout: 2000 }, (error, stdout) => {
      if (error) return resolve(null);
      const line = String(stdout).split('\n').find((l) => l.startsWith('n'));
      resolve(line ? line.slice(1) : null);
    });
  });
}

function emit(session, channel, payload) {
  const sender = session.sender;
  if (sender && !sender.isDestroyed()) sender.send(channel, payload);
}

function stateOf(session) {
  return {
    id: session.id,
    alive: session.alive,
    busy: session.busy,
    program: session.program,
    cwd: session.cwd,
    exitCode: session.exitCode ?? null,
  };
}

function emitState(session) {
  emit(session, 'terminal-state', stateOf(session));
}

function flush(session) {
  session.flushTimer = null;
  const data = session.pending;
  session.pending = '';
  if (data) emit(session, 'terminal-data', { id: session.id, data, total: session.total });
}

function makeMirror(cols, rows) {
  const term = new Mirror({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true });
  const serializer = new SerializeAddon();
  term.loadAddon(serializer);
  return { term, serializer };
}

function resizeMirror(session, cols, rows) {
  if (session.mirror && (session.mirror.term.cols !== cols || session.mirror.term.rows !== rows)) session.mirror.term.resize(cols, rows);
}

// A finished picture of the screen + scrollback, so a new view never replays old cursor moves.
function picture(session) {
  const at = session.total;
  return new Promise((resolve) => {
    session.mirror.term.write('', () => {
      try {
        resolve({ buffer: session.mirror.serializer.serialize({ scrollback: SCROLLBACK }), total: at });
      } catch (error) {
        logger.warn(category(session), `“${session.label}” could not copy its screen for a new view, so the view starts blank and picks up from new output.`, { problem: error.message });
        resolve({ buffer: '', total: at });
      }
    });
  });
}

// `total` counts every character ever sent, so a view can join mid-stream without repeating output.
function append(session, text) {
  session.total += text.length;
  session.mirror.term.write(text);
  session.pending += text;
  if (!session.flushTimer) session.flushTimer = setTimeout(() => flush(session), DATA_FLUSH_MS);
}

async function pollBusy(session) {
  if (!session.alive || !session.pty) return;
  let program = '';
  try { program = programName(session.pty.process); } catch { program = ''; }
  const busy = !!program && program !== session.shellName;
  if (busy === session.busy && program === session.program) return;
  const wasBusy = session.busy;
  const startedProgram = session.program;
  session.busy = busy;
  session.program = busy ? program : '';
  if (busy) {
    session.programStartedAt = Date.now();
    logger.info(category(session), `“${session.label}” is running ${program}`, { program, folder: session.cwd });
  } else if (wasBusy) {
    const ranFor = Math.round((Date.now() - (session.programStartedAt || Date.now())) / 1000);
    logger.info(category(session), `“${session.label}” finished ${startedProgram} after ${ranFor}s`, { program: startedProgram, folder: session.cwd, ranFor: `${ranFor}s` });
    const cwd = await readCwd(session.pty.pid);
    if (cwd) session.cwd = cwd;
  }
  emitState(session);
}

async function spawnShell(session, { cols, rows, initialCommand }) {
  session.cwd = await resolveCwd(session.cwd);
  const shell = userShell();
  session.shellName = programName(shell);
  try {
    session.pty = pty.spawn(shell, ['-l'], {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: session.cwd,
      env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'briizOS' },
    });
  } catch (error) {
    session.alive = false;
    logger.error(category(session), `“${session.label}” could not open a shell. The terminal stays empty until it can.`, {
      shell, folder: session.cwd, problem: error.message,
      nextStep: 'If this repeats after reinstalling, the terminal engine (node-pty) may need rebuilding for this Electron version.',
    });
    throw error;
  }
  const child = session.pty;
  session.alive = true;
  session.busy = false;
  session.program = '';
  session.exitCode = null;
  session.startedAt = Date.now();
  child.onData((text) => { if (session.pty === child) append(session, text); });
  child.onExit(({ exitCode, signal }) => {
    if (session.pty !== child) return;
    clearInterval(session.pollTimer);
    session.alive = false;
    session.busy = false;
    session.program = '';
    session.exitCode = exitCode;
    session.pty = null;
    append(session, `\r\n\u001b[2m[shell closed${signal ? '' : ` · exit ${exitCode}`}]\u001b[0m\r\n`);
    emitState(session);
    logger.info(category(session), `The shell in “${session.label}” closed`, {
      exitCode, signal: signal || null, folder: session.cwd,
      openFor: `${Math.round((Date.now() - session.startedAt) / 1000)}s`,
    });
  });
  session.pollTimer = setInterval(() => { pollBusy(session); }, BUSY_POLL_MS);
  logger.info(category(session), `Opened a shell for “${session.label}” in ${homeShort(session.cwd)}`, {
    shell, folder: session.cwd, size: `${cols}×${rows}`, startsWith: initialCommand || null,
  });
  if (initialCommand) child.write(`${initialCommand}\r`);
  emitState(session);
}

async function open(sender, input = {}) {
  const id = cleanId(input.id);
  const sized = input.cols != null && input.rows != null; // callers without a view (saved commands) keep the current size
  const cols = cleanSize(input.cols, DEFAULT_COLS);
  const rows = cleanSize(input.rows, DEFAULT_ROWS);
  let session = sessions.get(id);
  if (!session) {
    session = {
      id, kind: input.kind === 'island' ? 'island' : 'widgetbar', label: String(input.label || 'Terminal').slice(0, 120),
      cwd: input.cwd || null, total: 0, pending: '', flushTimer: null, mirror: makeMirror(cols, rows),
      pty: null, alive: false, busy: false, program: '', exitCode: null,
    };
    sessions.set(id, session);
  }
  session.sender = sender;
  if (input.label) session.label = String(input.label).slice(0, 120);
  if (!session.alive) {
    if (input.cwd) session.cwd = input.cwd;
    await spawnShell(session, { cols, rows, initialCommand: input.initialCommand ? String(input.initialCommand) : '' });
  } else if (sized && session.pty && (session.pty.cols !== cols || session.pty.rows !== rows)) {
    session.pty.resize(cols, rows);
  }
  if (sized) resizeMirror(session, cols, rows);
  if (session.flushTimer) { clearTimeout(session.flushTimer); flush(session); }
  return { ok: true, ...(await picture(session)), ...stateOf(session) };
}

function write({ id, data } = {}) {
  const session = sessions.get(String(id || ''));
  if (!session?.alive || typeof data !== 'string' || !data || data.length > WRITE_MAX) return;
  session.pty.write(data);
}

function resize({ id, cols, rows } = {}) {
  const session = sessions.get(String(id || ''));
  if (!session?.alive) return;
  const c = cleanSize(cols, session.pty.cols);
  const r = cleanSize(rows, session.pty.rows);
  if (c !== session.pty.cols || r !== session.pty.rows) session.pty.resize(c, r);
  resizeMirror(session, c, r);
}

async function run(sender, input = {}) {
  const command = String(input.command || '').trim();
  if (!command) return { ok: false, error: 'Nothing to run' };
  const opened = await open(sender, { ...input, initialCommand: undefined });
  const session = sessions.get(cleanId(input.id));
  session.pty.write(`${command}\r`);
  logger.info(category(session), `Typed a saved command into “${session.label}”`, { command, folder: session.cwd });
  return { ok: true, cwd: opened.cwd };
}

function interrupt({ id } = {}) {
  const session = sessions.get(String(id || ''));
  if (!session?.alive) return { ok: true, alive: false };
  session.pty.write('\u0003');
  logger.info(category(session), `Sent Stop (Control-C) to “${session.label}”`, { program: session.program || null });
  return { ok: true };
}

function close({ id } = {}) {
  const session = sessions.get(String(id || ''));
  if (!session) return { ok: true };
  clearInterval(session.pollTimer);
  clearTimeout(session.flushTimer);
  sessions.delete(session.id);
  session.mirror?.term.dispose();
  const child = session.pty;
  session.pty = null;
  session.alive = false;
  if (child) {
    try { child.kill(); } catch { /* already gone */ }
  }
  logger.info(category(session), `Closed the terminal “${session.label}”`, { folder: session.cwd, wasRunning: session.program || null });
  return { ok: true };
}

async function snapshot({ id, cols, rows } = {}) {
  const session = sessions.get(String(id || ''));
  if (!session) return { buffer: '', total: 0, alive: false, busy: false, program: '', cwd: null };
  if (cols != null && rows != null) resize({ id: session.id, cols, rows });
  return { ...(await picture(session)), ...stateOf(session) };
}

function clear({ id } = {}) {
  const session = sessions.get(String(id || ''));
  session?.mirror.term.write('\u001b[3J\u001b[2J\u001b[H'); // wipe scrollback + screen, cursor home
  return { ok: true, total: session?.total || 0 };
}

function closeAllTerminals() {
  sessions.forEach((session) => {
    clearInterval(session.pollTimer);
    session.mirror?.term.dispose();
    const child = session.pty;
    session.pty = null;
    if (child) {
      try { child.kill(); } catch { /* already gone */ }
    }
  });
  sessions.clear();
}

function registerTerminals({ ipcMain }) {
  ipcMain.handle('terminal-open', async (event, input) => open(event.sender, input || {}));
  ipcMain.handle('terminal-run', async (event, input) => run(event.sender, input || {}));
  ipcMain.handle('terminal-interrupt', async (_event, input) => interrupt(input || {}));
  ipcMain.handle('terminal-close', async (_event, input) => close(input || {}));
  ipcMain.handle('terminal-snapshot', async (_event, input) => snapshot(input || {}));
  ipcMain.handle('terminal-clear', async (_event, input) => clear(input || {}));
  ipcMain.on('terminal-write', (_event, input) => write(input || {}));
  ipcMain.on('terminal-resize', (_event, input) => resize(input || {}));
}

module.exports = { registerTerminals, closeAllTerminals };
