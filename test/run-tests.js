#!/usr/bin/env node
'use strict';
// Pruebas con JSON simulado. No envían nada a Telegram (dry run o servidor
// local) y no tocan tu ~/.claude: usan una carpeta temporal.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'claudegram-test-'));
const claudeDir = path.join(tmp, '.claude');
const installDir = path.join(claudeDir, 'claudegram');
const settingsFile = path.join(claudeDir, 'settings.json');
const baseEnv = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir };
delete baseEnv.CLAUDEGRAM_HOME;
delete baseEnv.CLAUDE_PROJECT_DIR;

let passed = 0;
const results = [];
async function test(name, fn) {
  try { await fn(); passed++; results.push(`  ok   ${name}`); }
  catch (e) { results.push(`  FAIL ${name}\n       ${e.message.split('\n').join('\n       ')}`); }
}
const run = (args, { input = '', env = {} } = {}) =>
  spawnSync(process.execPath, args, { input, encoding: 'utf8', env: { ...baseEnv, ...env }, timeout: 30000 });
const nowS = () => Math.floor(Date.now() / 1000);
const readSettings = () => JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
const hook = (event, payload, env) =>
  run([path.join(installDir, 'hook.js'), event], { input: JSON.stringify(payload), env: { CLAUDEGRAM_DRY_RUN: '1', ...env } });
const statusline = (payload) => run([path.join(installDir, 'statusline.js')], { input: JSON.stringify(payload) });

(async () => {
  // Configuración previa del usuario que debe conservarse.
  fs.mkdirSync(claudeDir, { recursive: true });
  const prevScript = path.join(tmp, 'prev-statusline.js');
  fs.writeFileSync(prevScript,
    "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const j=JSON.parse(d);console.log('PREV '+j.model.display_name+' '+j.cwd)})");
  const prevCmd = `node "${prevScript.replace(/\\/g, '/')}"`;
  const userSettings = {
    permissions: { allow: ['Bash(ls)'] },
    model: 'opus',
    statusLine: { type: 'command', command: prevCmd, padding: 1 },
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: 'echo mio' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo pre' }] }],
    },
  };
  fs.writeFileSync(settingsFile, JSON.stringify(userSettings, null, 2));

  await test('instalador copia scripts y fusiona settings sin borrar nada', () => {
    const r = run([path.join(ROOT, 'install.js')]);
    assert.strictEqual(r.status, 0, r.stderr);
    for (const f of ['lib.js', 'hook.js', 'statusline.js', 'send-test.js', 'uninstall.js', 'config.json', 'state.json']) {
      assert.ok(fs.existsSync(path.join(installDir, f)), `falta ${f}`);
    }
    const s = readSettings();
    assert.deepStrictEqual(s.permissions, userSettings.permissions);
    assert.strictEqual(s.model, 'opus');
    assert.strictEqual(s.hooks.PreToolUse[0].hooks[0].command, 'echo pre');
    assert.strictEqual(s.hooks.Stop.length, 2);
    assert.strictEqual(s.hooks.Stop[0].hooks[0].command, 'echo mio');
    assert.match(s.hooks.Stop[1].hooks[0].command, /claudegram\/hook\.js" stop$/);
    assert.strictEqual(s.hooks.Notification[0].matcher, 'permission_prompt|idle_prompt');
    assert.match(s.statusLine.command, /claudegram\/statusline\.js"$/);
    assert.strictEqual(s.statusLine.padding, 1);
    assert.ok(!s.statusLine.command.includes(ROOT.replace(/\\/g, '/')), 'apunta al repo, no a ~/.claude');
    const backups = fs.readdirSync(claudeDir).filter((f) => f.includes('claudegram-backup'));
    assert.strictEqual(backups.length, 1);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(claudeDir, backups[0]), 'utf8')), userSettings);
  });

  await test('reinstalar no duplica hooks ni pierde la statusline previa', () => {
    const r = run([path.join(ROOT, 'install.js')]);
    assert.strictEqual(r.status, 0, r.stderr);
    const s = readSettings();
    assert.strictEqual(s.hooks.Stop.length, 2);
    assert.strictEqual(s.hooks.Notification.length, 1);
    const state = JSON.parse(fs.readFileSync(path.join(installDir, 'state.json'), 'utf8'));
    assert.strictEqual(state.previousStatusLine.command, prevCmd);
  });

  await test('settings.json inválido: el instalador aborta sin modificarlo', () => {
    const good = fs.readFileSync(settingsFile, 'utf8');
    fs.writeFileSync(settingsFile, '{ roto');
    const r = run([path.join(ROOT, 'install.js')]);
    assert.notStrictEqual(r.status, 0);
    assert.strictEqual(fs.readFileSync(settingsFile, 'utf8'), '{ roto');
    fs.writeFileSync(settingsFile, good);
  });

  const reset5 = nowS() + 2 * 3600;
  const reset7 = nowS() + 3 * 86400;
  const slPayload = {
    cwd: '/home/usuario/mi-proyecto', model: { display_name: 'Opus' },
    rate_limits: { five_hour: { used_percentage: 23.5, resets_at: reset5 }, seven_day: { used_percentage: 41.2, resets_at: reset7 } },
  };

  await test('statusline guarda rate_limits y muestra la salida de la statusline previa', () => {
    const r = statusline(slPayload);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.trim(), 'PREV Opus /home/usuario/mi-proyecto');
    const cache = JSON.parse(fs.readFileSync(path.join(installDir, 'rate_limits.json'), 'utf8'));
    assert.strictEqual(cache.rate_limits.five_hour.used_percentage, 23.5);
  });

  await test('statusline sin rate_limits no borra el dato guardado', () => {
    statusline({ cwd: '/x', model: { display_name: 'Opus' } });
    const cache = JSON.parse(fs.readFileSync(path.join(installDir, 'rate_limits.json'), 'utf8'));
    assert.strictEqual(cache.rate_limits.seven_day.used_percentage, 41.2);
  });

  await test('Stop: título en negrilla, extracto ≤300 caracteres y cuota en bloque de código', () => {
    const long = 'Listo. '.repeat(100) + '🎉'.repeat(50);
    const r = hook('stop', { hook_event_name: 'Stop', cwd: '/home/usuario/mi-proyecto', last_assistant_message: long });
    assert.strictEqual(r.status, 0, r.stderr);
    const msg = r.stdout.split('--- MENSAJE (dry run) ---\n')[1].split('\n--- FIN ---')[0];
    const parts = msg.split('\n\n');
    assert.strictEqual(parts[0], '<b>✅ Mi-proyecto terminó</b>');
    assert.ok(Array.from(parts[1]).length <= 300, `extracto de ${Array.from(parts[1]).length}`);
    assert.ok(parts[1].endsWith('…'));
    assert.strictEqual(parts[2], '<pre>Cuota 5 h:     23.5%\nCuota semanal: 41.2%</pre>');
    console.log(`\nEjemplo de mensaje Stop:\n${msg}\n`);
  });

  await test('Markdown del extracto → HTML de Telegram', () => {
    const lib = require(path.join(installDir, 'lib.js'));
    const md = '# Resumen\n**Novedades:** el commit \`e60e9d7\` usa *cursiva*, ~~tachado~~ y [docs](https://x.y/a_(b)).\nsnake_case_var y 2 * 3 * 4 quedan igual; <tag> & más.';
    assert.strictEqual(lib.markdownExcerptHtml(md),
      '<b>Resumen</b> <b>Novedades:</b> el commit <code>e60e9d7</code> usa <i>cursiva</i>, <s>tachado</s> y docs. ' +
      'snake_case_var y 2 * 3 * 4 quedan igual; &lt;tag&gt; &amp; más.');
    // El corte nunca deja etiquetas abiertas y cuenta solo el texto visible.
    const cut = lib.markdownExcerptHtml('**' + 'a'.repeat(400) + '**', 300);
    assert.strictEqual(cut, '<b>' + 'a'.repeat(299) + '</b>…');
    // Sin cierre, los asteriscos se quedan como texto.
    assert.strictEqual(lib.markdownExcerptHtml('**sin cierre'), '**sin cierre');
  });

  const writeCache = (rl) => fs.writeFileSync(path.join(installDir, 'rate_limits.json'), JSON.stringify({ rate_limits: rl }));
  const stopMsg = () => hook('stop', { cwd: '/p/demo', last_assistant_message: 'Hecho.' }).stdout;

  await test('ventana ya reiniciada → "cuota no disponible"', () => {
    writeCache({ five_hour: { used_percentage: 90, resets_at: nowS() - 60 }, seven_day: { used_percentage: 10, resets_at: reset7 } });
    const m = stopMsg();
    assert.match(m, /Cuota 5 h: +cuota no disponible/);
    assert.match(m, /Cuota semanal: +10%/);
  });

  await test('sin archivo de cuota → "cuota no disponible" en ambas', () => {
    fs.rmSync(path.join(installDir, 'rate_limits.json'));
    const m = stopMsg();
    assert.match(m, /Cuota 5 h: +cuota no disponible/);
    assert.match(m, /Cuota semanal: +cuota no disponible/);
  });

  await test('resets_at en ISO, en milisegundos y como texto numérico', () => {
    writeCache({
      five_hour: { used_percentage: 50, resets_at: new Date(Date.now() + 3600e3).toISOString() },
      seven_day: { used_percentage: 20, resets_at: Date.now() + 86400e3 },
    });
    let m = stopMsg();
    assert.match(m, /Cuota 5 h: +50%/);
    assert.match(m, /Cuota semanal: +20%/);
    writeCache({ five_hour: { used_percentage: 5, resets_at: String(reset5) }, seven_day: { used_percentage: null, resets_at: reset7 } });
    m = stopMsg();
    assert.match(m, /Cuota 5 h: +5%/);
    assert.match(m, /Cuota semanal: +cuota no disponible/);
  });

  await test('nombre del proyecto con mayúscula inicial (también con tildes y emoji)', () => {
    assert.match(hook('stop', { cwd: '/p/ñandú-app' }).stdout, /<b>✅ Ñandú-app terminó<\/b>/);
    assert.match(hook('stop', { cwd: '/p/🚀cohete' }).stdout, /✅ 🚀cohete terminó/);
    assert.match(hook('stop', { cwd: '/p/YaMayus' }).stdout, /✅ YaMayus terminó/);
  });

  await test('Notification permission_prompt e idle_prompt', () => {
    let r = hook('notification', { cwd: '/p/demo', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
    assert.match(r.stdout, /<b>🔔 Demo<\/b>\nNecesita tu permiso\nClaude needs your permission to use Bash/);
    r = hook('notification', { cwd: 'C:\\Users\\usuario\\proyecto-win\\', notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
    assert.match(r.stdout, /<b>🔔 Proyecto-win<\/b>\nEstá esperando tu respuesta/);
  });

  await test('JSON vacío o basura en stdin: termina con 0 sin salida', () => {
    const r = run([path.join(installDir, 'hook.js'), 'stop'], { input: 'no es json' });
    assert.strictEqual(r.status, 0);
    assert.strictEqual(r.stdout, '');
  });

  await test('statusline sin statusline previa: línea propia con la cuota', () => {
    const state = path.join(installDir, 'state.json');
    const saved = fs.readFileSync(state, 'utf8');
    fs.writeFileSync(state, JSON.stringify({ previousStatusLine: null }));
    const r = statusline(slPayload);
    assert.strictEqual(r.stdout.trim(), 'mi-proyecto | 5h 23.5% | 7d 41.2%');
    fs.writeFileSync(state, saved);
  });

  // --- Respaldo: endpoint de uso simulado con un servidor http local ---------
  const http = require('http');
  const FAKE_OAUTH = 'sk-ant-oat-FAKE-OAUTH-TOKEN';
  let mode = 'ok'; let hits = 0; let lastAuth = '';
  const usageSrv = http.createServer((req, res) => {
    hits++; lastAuth = req.headers.authorization || '';
    if (mode === 'hang') return; // nunca responde
    if (mode === '401') { res.writeHead(401); return res.end('{}'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      five_hour: { utilization: 12, resets_at: new Date(Date.now() + 3600e3).toISOString() },
      seven_day: { utilization: 30, resets_at: new Date(Date.now() + 2 * 86400e3).toISOString() },
      seven_day_opus: null,
    }));
  });
  await new Promise((r) => usageSrv.listen(0, '127.0.0.1', r));
  const usageEnv = { CLAUDEGRAM_USAGE_URL: `http://127.0.0.1:${usageSrv.address().port}/api/oauth/usage` };
  const configPath = path.join(installDir, 'config.json');
  const credsPath = path.join(claudeDir, '.credentials.json');
  const setConfig = (extra) => fs.writeFileSync(configPath, JSON.stringify({ botToken: '', chatId: '', ...extra }));
  fs.writeFileSync(credsPath, JSON.stringify({ claudeAiOauth: { accessToken: FAKE_OAUTH } }));
  // spawnSync bloquearía el servidor de este mismo proceso: usamos spawn.
  const hookAsync = (payload, env = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(installDir, 'hook.js'), 'stop'],
      { env: { ...baseEnv, CLAUDEGRAM_DRY_RUN: '1', ...usageEnv, ...env } });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.on('exit', (code) => resolve({ code, out }));
    child.stdin.end(JSON.stringify(payload));
  });

  await test('instalador --usage-api activa el respaldo sin tocar token ni chat ID', () => {
    setConfig({ botToken: 'X:Y', chatId: '42' });
    const r = run([path.join(ROOT, 'install.js'), '--usage-api']);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')), { botToken: 'X:Y', chatId: '42', usageApi: true });
    assert.match(r.stdout, /Respaldo de cuota \(endpoint de uso\): activado/);
  });

  await test('usageApi desactivado: no consulta el endpoint y explica el motivo', async () => {
    setConfig({ usageApi: false });
    fs.rmSync(path.join(installDir, 'rate_limits.json'), { force: true });
    hits = 0;
    const { out } = await hookAsync({ cwd: '/p/demo' });
    assert.strictEqual(hits, 0);
    assert.match(out, /Cuota 5 h: +cuota no disponible \(la statusline no ha recibido rate_limits\)/);
  });

  await test('respaldo: sin dato de statusline usa el endpoint (resets_at ISO) con el token', async () => {
    setConfig({ usageApi: true });
    mode = 'ok'; hits = 0;
    const { code, out } = await hookAsync({ cwd: '/p/demo', last_assistant_message: 'ok' });
    assert.strictEqual(code, 0);
    assert.strictEqual(hits, 1);
    assert.strictEqual(lastAuth, `Bearer ${FAKE_OAUTH}`);
    assert.match(out, /Cuota 5 h: +12%/);
    assert.match(out, /Cuota semanal: +30%/);
    assert.ok(!out.includes(FAKE_OAUTH));
  });

  await test('respaldo solo para la ventana que falta; con ambas válidas no consulta', async () => {
    writeCache({ five_hour: { used_percentage: 40, resets_at: reset5 }, seven_day: { used_percentage: 99, resets_at: nowS() - 5 } });
    hits = 0;
    let { out } = await hookAsync({ cwd: '/p/demo' });
    assert.strictEqual(hits, 1);
    assert.match(out, /Cuota 5 h: +40%/);
    assert.match(out, /Cuota semanal: +30%/);
    writeCache({ five_hour: { used_percentage: 40, resets_at: reset5 }, seven_day: { used_percentage: 50, resets_at: reset7 } });
    hits = 0;
    ({ out } = await hookAsync({ cwd: '/p/demo' }));
    assert.strictEqual(hits, 0);
    assert.match(out, /Cuota semanal: +50%/);
    fs.rmSync(path.join(installDir, 'rate_limits.json'));
  });

  await test('token vencido (401) → motivo "sesión vencida"', async () => {
    mode = '401';
    const { out } = await hookAsync({ cwd: '/p/demo' });
    assert.match(out, /Cuota 5 h: +cuota no disponible \(sesión vencida: abre Claude Code para renovarla\)/);
  });

  await test('sin .credentials.json → motivo "sin credenciales"', async () => {
    fs.renameSync(credsPath, credsPath + '.bak');
    hits = 0;
    const { out } = await hookAsync({ cwd: '/p/demo' });
    fs.renameSync(credsPath + '.bak', credsPath);
    assert.strictEqual(hits, 0);
    assert.match(out, /cuota no disponible \(sin credenciales de Claude Code\)/);
  });

  await test('endpoint que no responde: corta a los ~5 s y aun así envía el aviso', async () => {
    mode = 'hang';
    const t = Date.now();
    const { code, out } = await hookAsync({ cwd: '/p/demo' });
    const ms = Date.now() - t;
    assert.strictEqual(code, 0);
    assert.ok(ms >= 4500 && ms < 9000, `tardó ${ms} ms`);
    assert.match(out, /cuota no disponible \(el endpoint de uso no respondió a tiempo\)/);
  });

  await test('el token OAuth no aparece en error.log', () => {
    const log = fs.existsSync(path.join(installDir, 'error.log')) ? fs.readFileSync(path.join(installDir, 'error.log'), 'utf8') : '';
    assert.ok(!log.includes(FAKE_OAUTH));
  });
  usageSrv.closeAllConnections?.();
  usageSrv.close();
  setConfig({ usageApi: false });

  // Fallos de red: config con token falso apuntando a servidores locales.
  fs.writeFileSync(path.join(installDir, 'config.json'), JSON.stringify({ botToken: '123:FAKE', chatId: '1' }));

  await test('red caída (conexión rechazada): termina rápido con 0', () => {
    const srv = net.createServer(); // puerto libre que luego se cierra
    return new Promise((resolve, reject) => srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => {
        const t = Date.now();
        const r = hook('stop', { cwd: '/p' }, { CLAUDEGRAM_DRY_RUN: '', CLAUDEGRAM_API_HOST: '127.0.0.1', CLAUDEGRAM_API_PORT: String(port) });
        try {
          assert.strictEqual(r.status, 0);
          assert.strictEqual(r.stdout, '');
          assert.ok(Date.now() - t < 5000);
          assert.match(fs.readFileSync(path.join(installDir, 'error.log'), 'utf8'), /ECONNREFUSED/);
          resolve();
        } catch (e) { reject(e); }
      });
    }));
  });

  await test('servidor que no responde: corta por timeout (~8 s) y termina con 0', () => {
    const sockets = [];
    const srv = net.createServer((s) => sockets.push(s)); // acepta y nunca contesta
    return new Promise((resolve, reject) => srv.listen(0, '127.0.0.1', () => {
      const t = Date.now();
      const child = spawn(process.execPath, [path.join(installDir, 'hook.js'), 'stop'], {
        env: { ...baseEnv, CLAUDEGRAM_API_HOST: '127.0.0.1', CLAUDEGRAM_API_PORT: String(srv.address().port) },
      });
      child.stdin.end(JSON.stringify({ cwd: '/p' }));
      child.on('exit', (code) => {
        const ms = Date.now() - t;
        sockets.forEach((s) => s.destroy()); srv.close();
        try {
          assert.strictEqual(code, 0);
          assert.ok(ms >= 7000 && ms < 13000, `tardó ${ms} ms`);
          assert.match(fs.readFileSync(path.join(installDir, 'error.log'), 'utf8'), /timeout de 8000 ms/);
          resolve();
        } catch (e) { reject(e); }
      });
    }));
  });

  await test('send-test en dry run', () => {
    const r = run([path.join(installDir, 'send-test.js'), 'stop'], { env: { CLAUDEGRAM_DRY_RUN: '1' } });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /terminó/);
  });

  await test('el token no aparece en error.log', () => {
    assert.ok(!fs.readFileSync(path.join(installDir, 'error.log'), 'utf8').includes('FAKE'));
  });

  await test('desinstalador (copiado en ~/.claude) restaura settings y conserva config.json', () => {
    const r = run([path.join(installDir, 'uninstall.js')]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(readSettings(), userSettings);
    assert.deepStrictEqual(fs.readdirSync(installDir), ['config.json']);
    const r2 = run([path.join(ROOT, 'uninstall.js'), '--purge']);
    assert.strictEqual(r2.status, 0, r2.stderr);
    assert.ok(!fs.existsSync(installDir));
  });

  console.log(results.join('\n'));
  console.log(`\n${passed}/${results.length} pruebas pasaron. Carpeta temporal: ${tmp}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(passed === results.length ? 0 : 1);
})();
