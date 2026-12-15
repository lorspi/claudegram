#!/usr/bin/env node
'use strict';
// Instala Claudegram: copia los scripts a ~/.claude/claudegram/ y agrega los
// hooks y la statusline a ~/.claude/settings.json (con copia de respaldo).
const fs = require('fs');
const path = require('path');
const u = require('./scripts/settings-util');

const major = Number(process.versions.node.split('.')[0]);
if (major < 18) {
  console.error(`Se requiere Node 18 o superior (tienes ${process.versions.node}).`);
  process.exit(1);
}

const FILES = ['lib.js', 'hook.js', 'statusline.js', 'send-test.js'];
const configFile = path.join(u.installDir, 'config.json');
const stateFile = path.join(u.installDir, 'state.json');

function main() {
  const settings = u.readSettings(); // falla antes de tocar nada si el JSON es inválido

  // 1. Copiar scripts.
  fs.mkdirSync(u.installDir, { recursive: true });
  for (const f of FILES) fs.copyFileSync(path.join(__dirname, 'src', f), path.join(u.installDir, f));
  // El desinstalador también se copia, para poder usarlo aunque borres el repo.
  fs.mkdirSync(path.join(u.installDir, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'uninstall.js'), path.join(u.installDir, 'uninstall.js'));
  fs.copyFileSync(path.join(__dirname, 'scripts', 'settings-util.js'), path.join(u.installDir, 'scripts', 'settings-util.js'));

  // 2. Archivo de configuración con token y chat ID (solo si no existe).
  // --usage-api activa el respaldo de cuota; --no-usage-api lo desactiva.
  const usageFlag = process.argv.includes('--usage-api') ? true
    : process.argv.includes('--no-usage-api') ? false : undefined;
  let configCreated = false;
  if (!fs.existsSync(configFile)) {
    const cfg = { botToken: '', chatId: '', usageApi: usageFlag === true };
    fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
    configCreated = true;
  } else {
    // Solo agrega o cambia usageApi; el token y el chat ID quedan igual.
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch {
      throw new Error(`${configFile} no es JSON válido. Corrígelo y vuelve a instalar.`);
    }
    if (usageFlag !== undefined || typeof cfg.usageApi !== 'boolean') {
      cfg.usageApi = usageFlag !== undefined ? usageFlag : false;
      fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
    }
  }
  const usageApiOn = JSON.parse(fs.readFileSync(configFile, 'utf8')).usageApi === true;
  try { fs.chmodSync(configFile, 0o600); } catch { /* Windows ignora los permisos POSIX */ }

  // 3. Conservar la statusline existente (si no es la nuestra).
  const state = (() => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } })();
  const current = settings.statusLine;
  if (current && !u.isOurs(current.command)) state.previousStatusLine = current;
  else if (!current) state.previousStatusLine = null;
  state.installedAt = new Date().toISOString();

  // 4. Hooks (se quitan versiones anteriores nuestras para no duplicar).
  u.removeOurHooks(settings);
  settings.hooks = settings.hooks || {};
  const handler = (event) => ({ type: 'command', command: u.nodeCmd('hook.js', event), timeout: 20, async: true });
  settings.hooks.Notification = [
    ...(settings.hooks.Notification || []),
    { matcher: 'permission_prompt|idle_prompt', hooks: [handler('notification')] },
  ];
  settings.hooks.Stop = [...(settings.hooks.Stop || []), { hooks: [handler('stop')] }];

  // 5. Statusline: conservamos padding/refreshInterval y demás campos del usuario.
  const base = state.previousStatusLine && typeof state.previousStatusLine === 'object' ? state.previousStatusLine : {};
  settings.statusLine = { ...base, type: 'command', command: u.nodeCmd('statusline.js') };

  const backup = u.backupSettings();
  state.lastBackup = backup;
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n');
  u.writeSettings(settings);

  console.log('Claudegram instalado.');
  console.log(`  Scripts:        ${u.installDir}`);
  console.log(`  Settings:       ${u.settingsFile}`);
  console.log(`  Respaldo:       ${backup || '(no existía settings.json)'}`);
  if (state.previousStatusLine) console.log(`  Statusline previa conservada: ${state.previousStatusLine.command}`);
  console.log(`  Respaldo de cuota (endpoint de uso): ${usageApiOn ? 'activado' : 'desactivado (actívalo con --usage-api)'}`);
  console.log('');
  console.log(configCreated
    ? `Siguiente paso: abre ${configFile} y escribe tu botToken y chatId.`
    : `Configuración existente conservada: ${configFile}`);
  console.log(`Luego prueba con: node "${u.fwd(path.join(u.installDir, 'send-test.js'))}"`);
  console.log(`Para desinstalar: node "${u.fwd(path.join(u.installDir, 'uninstall.js'))}"`);
  console.log('Reinicia Claude Code para que cargue los cambios.');
}

try { main(); } catch (e) { console.error(e.message); process.exit(1); }
