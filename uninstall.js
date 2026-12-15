#!/usr/bin/env node
'use strict';
// Desinstala Claudegram: quita sus hooks, restaura la statusline previa y
// borra los scripts de ~/.claude/claudegram/. Conserva config.json salvo con --purge.
const fs = require('fs');
const path = require('path');
const u = require('./scripts/settings-util');

const purge = process.argv.includes('--purge');
const stateFile = path.join(u.installDir, 'state.json');

function main() {
  const settings = u.readSettings();
  const state = (() => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } })();

  u.removeOurHooks(settings);
  if (settings.statusLine && u.isOurs(settings.statusLine.command)) {
    if (state.previousStatusLine) settings.statusLine = state.previousStatusLine;
    else delete settings.statusLine;
  }

  const backup = u.backupSettings();
  if (fs.existsSync(u.settingsFile)) u.writeSettings(settings);

  if (fs.existsSync(u.installDir)) {
    for (const f of fs.readdirSync(u.installDir)) {
      if (f === 'config.json' && !purge) continue;
      fs.rmSync(path.join(u.installDir, f), { recursive: true, force: true });
    }
    if (purge) fs.rmSync(u.installDir, { recursive: true, force: true });
  }

  console.log('Claudegram desinstalado.');
  console.log(`  Respaldo de settings: ${backup || '(no existía settings.json)'}`);
  if (state.previousStatusLine) console.log(`  Statusline restaurada: ${state.previousStatusLine.command}`);
  if (!purge && fs.existsSync(path.join(u.installDir, 'config.json'))) {
    console.log(`  Se conservó ${path.join(u.installDir, 'config.json')} (usa --purge para borrarlo).`);
  }
}

try { main(); } catch (e) { console.error(e.message); process.exit(1); }
