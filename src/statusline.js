#!/usr/bin/env node
'use strict';
// Statusline de Claude Code: guarda rate_limits en rate_limits.json y, si el
// usuario ya tenía una statusline, le pasa el mismo JSON y muestra su salida.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require('./lib');

function saveRateLimits(input) {
  const rl = input.rate_limits;
  if (!rl || typeof rl !== 'object') return; // sin dato: no tocar lo guardado
  const cache = lib.readJson(lib.RATE_FILE, {}) || {};
  const stored = cache.rate_limits || {};
  for (const key of ['five_hour', 'seven_day']) {
    // Claude Code quita una ventana cuando su resets_at pasa: si falta, se borra.
    if (rl[key] && typeof rl[key] === 'object') stored[key] = rl[key];
    else delete stored[key];
  }
  lib.writeJsonAtomic(lib.RATE_FILE, { updated_at: new Date().toISOString(), rate_limits: stored });
}

function findGitBash() {
  const candidates = [
    process.env.CLAUDE_CODE_GIT_BASH_PATH,
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Git', 'bin', 'bash.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

// Ejecuta el comando anterior con el mismo shell que usaría Claude Code:
// sh en Linux; Git Bash en Windows o PowerShell si no hay Git Bash.
function runPrevious(command, raw) {
  let file; let args;
  if (process.platform === 'win32') {
    const bash = findGitBash();
    if (bash) { file = bash; args = ['-c', command]; }
    else { file = 'powershell.exe'; args = ['-NoProfile', '-Command', command]; }
  } else {
    file = '/bin/sh'; args = ['-c', command];
  }
  const r = spawnSync(file, args, {
    input: raw, encoding: 'utf8', timeout: 10000, windowsHide: true,
    maxBuffer: 1024 * 1024, env: process.env,
  });
  if (r.error) lib.logError('statusline anterior', r.error);
  else if (r.status !== 0 && r.stderr) lib.logError('statusline anterior', r.stderr.slice(0, 500));
  return { ok: !r.error && r.status === 0, stdout: r.stdout || '' };
}

function defaultLine(input) {
  const project = lib.projectName(input);
  const rl = input.rate_limits || {};
  const fmt = (label, w) => {
    const st = lib.windowStatus(w);
    return st ? `${label} ${lib.formatPercent(st.remaining)}` : `${label} --`;
  };
  return `${project} | ${fmt('5h', rl.five_hour)} | ${fmt('7d', rl.seven_day)}`;
}

async function main() {
  const raw = await lib.readStdin();
  const input = lib.parseJson(raw);
  try { saveRateLimits(input); } catch (e) { lib.logError('guardar rate_limits', e); }

  const state = lib.readJson(lib.STATE_FILE, {}) || {};
  const prev = state.previousStatusLine;
  if (prev && typeof prev.command === 'string' && prev.command.trim()) {
    const r = runPrevious(prev.command, raw);
    if (r.stdout.trim()) { process.stdout.write(r.stdout); return; }
  }
  process.stdout.write(defaultLine(input) + '\n');
}

main().catch((e) => { lib.logError('statusline', e); }).finally(() => process.exit(0));
