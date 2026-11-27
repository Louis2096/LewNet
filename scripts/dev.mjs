#!/usr/bin/env node
/**
 * Entwicklungsmodus: startet API-Server (tsx watch, Port 3000) und Web-Frontend
 * (Vite, Port 5173, leitet /api an den Server weiter) gemeinsam.
 *
 *   npm run dev            → http://localhost:5173
 *
 * Daten liegen standardmäßig im Ordner ./data des Projekts (DATA_DIR überschreibt das).
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';
const env = {
  ...process.env,
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  DATA_DIR: process.env.DATA_DIR ?? path.join(root, 'data'),
  LOG_PRETTY: process.env.LOG_PRETTY ?? 'true',
  FORCE_COLOR: process.env.FORCE_COLOR ?? '1',
};

const tasks = [
  { name: 'server', color: '\x1b[36m', args: ['run', 'dev', '-w', '@lewnet/server'] },
  { name: 'web   ', color: '\x1b[35m', args: ['run', 'dev', '-w', '@lewnet/web'] },
];

const children = [];
let stopping = false;

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null) child.kill(isWindows ? undefined : 'SIGTERM');
  }
  setTimeout(() => process.exit(code), 500).unref();
}

for (const task of tasks) {
  // npm.cmd can only be started through a shell on Windows
  const child = spawn(npm, task.args, { cwd: root, env, shell: isWindows, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const prefix = `${task.color}[${task.name}]\x1b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) process.stdout.write(`${prefix}${line}\n`);
    });
    stream.on('end', () => buffer && process.stdout.write(`${prefix}${buffer}\n`));
  }
  child.on('exit', (code) => {
    if (!stopping) {
      console.log(`${prefix}beendet (Code ${code ?? 0}) – stoppe alle Prozesse`);
      stopAll(code ?? 0);
    }
  });
}

console.log('\x1b[1mLewNet Entwicklungsmodus\x1b[0m – Weboberfläche: http://localhost:5173  (API: http://localhost:3000)\n');
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
