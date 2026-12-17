// Starts Electron for `npm run dev`, dropping known-harmless macOS noise from its stderr.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';

// ==== STDERR NOISE ====
const NOISE = [
  /representedObject is not a WeakPtrToElectronMenuModelAsNSObject/,   // Electron menu bookkeeping while DevTools is open
];

const electron = createRequire(import.meta.url)('electron');            // path to the Electron binary
const child = spawn(electron, ['.', ...process.argv.slice(2)], { stdio: ['inherit', 'inherit', 'pipe'], env: process.env });

createInterface({ input: child.stderr }).on('line', (line) => {
  if (NOISE.some((pattern) => pattern.test(line))) return;
  process.stderr.write(`${line}\n`);
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
