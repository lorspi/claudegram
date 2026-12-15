'use strict';
// Utilidades compartidas por el instalador y el desinstalador.
const fs = require('fs');
const os = require('os');
const path = require('path');

const MARKER = 'claudegram/';
const claudeDir = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
const installDir = path.join(claudeDir, 'claudegram');
const settingsFile = path.join(claudeDir, 'settings.json');

// Rutas con "/" y entre comillas: funcionan en sh, Git Bash y PowerShell.
const fwd = (p) => p.replace(/\\/g, '/');
const nodeCmd = (script, ...args) => ['node', `"${fwd(path.join(installDir, script))}"`, ...args].join(' ');

const isOurs = (cmd) => typeof cmd === 'string' && fwd(cmd).includes(MARKER) &&
  /(hook|statusline)\.js/.test(cmd);

function readSettings() {
  if (!fs.existsSync(settingsFile)) return {};
  const text = fs.readFileSync(settingsFile, 'utf8');
  if (!text.trim()) return {};
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('no es un objeto JSON');
    return data;
  } catch (e) {
    throw new Error(`No pude leer ${settingsFile} (${e.message}). No se modificó nada.`);
  }
}

function backupSettings() {
  if (!fs.existsSync(settingsFile)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = `${settingsFile}.claudegram-backup-${stamp}`;
  fs.copyFileSync(settingsFile, dest);
  return dest;
}

function writeSettings(data) {
  fs.mkdirSync(claudeDir, { recursive: true });
  const tmp = `${settingsFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, settingsFile);
}

// Quita nuestros handlers de un evento, conservando todo lo demás.
function removeOurHooks(settings) {
  if (!settings.hooks || typeof settings.hooks !== 'object') return;
  for (const event of Object.keys(settings.hooks)) {
    const groups = settings.hooks[event];
    if (!Array.isArray(groups)) continue;
    const kept = [];
    for (const g of groups) {
      if (!g || !Array.isArray(g.hooks)) { kept.push(g); continue; }
      const hooks = g.hooks.filter((h) => !(h && isOurs(h.command)));
      if (hooks.length) kept.push({ ...g, hooks });
    }
    if (kept.length) settings.hooks[event] = kept;
    else delete settings.hooks[event];
  }
  if (!Object.keys(settings.hooks).length) delete settings.hooks;
}

module.exports = {
  claudeDir, installDir, settingsFile, fwd, nodeCmd, isOurs,
  readSettings, backupSettings, writeSettings, removeOurHooks,
};
