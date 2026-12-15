'use strict';
// Utilidades compartidas. Sin dependencias externas (Node 18+).
const fs = require('fs');
const path = require('path');
const https = require('https');

// Todos los archivos de datos viven junto a los scripts instalados
// (~/.claude/claudegram/). Si se ejecuta desde el repo, se usa esa misma
// carpeta instalada. CLAUDEGRAM_HOME permite sobrescribirlo en pruebas.
const os = require('os');
const HOME_DIR = process.env.CLAUDEGRAM_HOME ||
  (fs.existsSync(path.join(__dirname, 'state.json'))
    ? __dirname
    : path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'claudegram'));
const CONFIG_FILE = path.join(HOME_DIR, 'config.json');
const STATE_FILE = path.join(HOME_DIR, 'state.json');
const RATE_FILE = path.join(HOME_DIR, 'rate_limits.json');
const LOG_FILE = path.join(HOME_DIR, 'error.log');
const TZ = 'America/Bogota';
const EXCERPT_MAX = 300;

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

function logError(context, err) {
  try {
    try {
      if (fs.statSync(LOG_FILE).size > 100 * 1024) fs.truncateSync(LOG_FILE, 0);
    } catch { /* el log aún no existe */ }
    const msg = err && err.stack ? err.stack : String(err);
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${context}: ${msg}\n`);
  } catch { /* nunca fallar por el log */ }
}

// Lee todo stdin; si no llega nada en `ms`, devuelve lo que haya.
function readStdin(ms = 3000) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve('');
    let data = '';
    const done = () => { clearTimeout(t); resolve(data); };
    const t = setTimeout(() => { process.stdin.pause(); resolve(data); }, ms);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { data += c; });
    process.stdin.on('end', done);
    process.stdin.on('error', done);
  });
}

function parseJson(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function loadConfig() {
  const cfg = readJson(CONFIG_FILE, {}) || {};
  const botToken = String(cfg.botToken || '').trim();
  const chatId = String(cfg.chatId || '').trim();
  return {
    botToken, chatId, ok: Boolean(botToken && chatId),
    usageApi: cfg.usageApi === true,
    credentialsPath: typeof cfg.credentialsPath === 'string' ? cfg.credentialsPath : '',
  };
}

// --- Respaldo de cuota: endpoint de uso de Claude Code (/usage) ---------------
// No es una API pública documentada; puede cambiar sin aviso. El token se lee
// en cada consulta (Claude Code lo renueva) y solo se envía a api.anthropic.com.
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';

function credentialsFile(cfg) {
  return cfg.credentialsPath ||
    path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), '.credentials.json');
}

// Devuelve { ok, rate_limits } o { ok: false, reason } con un motivo legible.
function fetchUsageApi({ timeoutMs = 5000 } = {}) {
  return new Promise((resolve) => {
    const cfg = loadConfig();
    let token;
    try {
      const creds = JSON.parse(fs.readFileSync(credentialsFile(cfg), 'utf8'));
      token = creds && creds.claudeAiOauth && creds.claudeAiOauth.accessToken;
    } catch {
      return resolve({ ok: false, reason: 'sin credenciales de Claude Code' });
    }
    if (!token) return resolve({ ok: false, reason: 'sin credenciales de Claude Code' });

    // CLAUDEGRAM_USAGE_URL solo para pruebas (permite un servidor http local).
    const url = new URL(process.env.CLAUDEGRAM_USAGE_URL || USAGE_URL);
    const mod = url.protocol === 'http:' ? require('http') : https;
    let settled = false;
    const finish = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
    const req = mod.request(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', Accept: 'application/json' },
      timeout: timeoutMs,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        if (res.statusCode === 401) return finish({ ok: false, reason: 'sesión vencida: abre Claude Code para renovarla' });
        if (res.statusCode !== 200) return finish({ ok: false, reason: `error ${res.statusCode} del endpoint de uso` });
        const body = parseJson(data);
        const rate_limits = {};
        for (const key of ['five_hour', 'seven_day']) {
          const w = body[key];
          if (w && typeof w === 'object') rate_limits[key] = { used_percentage: w.utilization, resets_at: w.resets_at };
        }
        finish({ ok: true, rate_limits });
      });
      res.on('error', () => finish({ ok: false, reason: 'error de red con el endpoint de uso' }));
    });
    const timer = setTimeout(() => req.destroy(new Error('timeout')), timeoutMs);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => finish({
      ok: false,
      reason: e.message === 'timeout' ? 'el endpoint de uso no respondió a tiempo' : 'error de red con el endpoint de uso',
      error: e.message,
    }));
    req.end();
  });
}

// Envía un mensaje con formato HTML de Telegram. Nunca lanza: resuelve
// { ok, error }. Si Telegram rechaza el HTML, reintenta como texto plano.
// CLAUDEGRAM_DRY_RUN=1 imprime el mensaje en stdout en vez de enviarlo.
async function sendTelegram(html, { timeoutMs = 8000 } = {}) {
  if (process.env.CLAUDEGRAM_DRY_RUN === '1') {
    process.stdout.write(`--- MENSAJE (dry run) ---\n${html}\n--- FIN ---\n`);
    return { ok: true, dryRun: true };
  }
  const cfg = loadConfig();
  if (!cfg.ok) return { ok: false, error: `Falta botToken o chatId en ${CONFIG_FILE}` };
  const started = Date.now();
  const first = await postMessage(cfg, { text: html, parse_mode: 'HTML' }, timeoutMs);
  const left = timeoutMs - (Date.now() - started);
  if (!first.ok && first.status === 400 && /parse entities/i.test(first.error) && left > 500) {
    logError('telegram', `HTML rechazado, se envía como texto plano: ${first.error}`);
    return postMessage(cfg, { text: htmlToPlain(html) }, left);
  }
  return first;
}

function postMessage(cfg, fields, timeoutMs) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ chat_id: cfg.chatId, disable_web_page_preview: true, ...fields });
    let settled = false;
    const finish = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };

    const req = https.request({
      // Variables solo para pruebas de fallos de red.
      hostname: process.env.CLAUDEGRAM_API_HOST || 'api.telegram.org',
      port: Number(process.env.CLAUDEGRAM_API_PORT) || 443,
      path: `/bot${cfg.botToken}/sendMessage`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: timeoutMs,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        const parsed = parseJson(data);
        if (res.statusCode === 200 && parsed.ok) finish({ ok: true });
        else finish({ ok: false, status: res.statusCode, error: `HTTP ${res.statusCode}: ${parsed.description || data.slice(0, 200)}` });
      });
      res.on('error', (e) => finish({ ok: false, error: e.message }));
    });
    // Límite duro: cubre DNS lento y conexiones colgadas.
    const timer = setTimeout(() => { req.destroy(new Error(`timeout de ${timeoutMs} ms`)); }, timeoutMs);
    req.on('timeout', () => req.destroy(new Error(`timeout de ${timeoutMs} ms`)));
    req.on('error', (e) => finish({ ok: false, error: e.message }));
    req.end(body);
  });
}

function projectName(input) {
  const dir = process.env.CLAUDE_PROJECT_DIR || (input && input.cwd) || process.cwd();
  return path.basename(String(dir).replace(/[\\/]+$/, '')) || String(dir);
}

// Nombre para los avisos: primera letra en mayúscula ("mi-api" → "Mi-api").
function displayProjectName(input) {
  const [first = '', ...rest] = Array.from(projectName(input));
  return first.toLocaleUpperCase('es') + rest.join('');
}

// Extracto de hasta `max` caracteres (contando puntos suspensivos), sin
// partir pares sustitutos.
function excerpt(text, max = EXCERPT_MAX) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  return chars.slice(0, max - 1).join('').trimEnd() + '…';
}

// --- Formato HTML de Telegram ----------------------------------------------
function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function htmlToPlain(html) {
  return String(html).replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// Convierte el Markdown habitual de Claude en segmentos con estilo:
// **negrilla** / __negrilla__, *cursiva*, ~~tachado~~, `código`,
// [texto](url) → texto, y títulos "# ..." → negrilla. Lo que no cierra
// se deja tal cual. Devuelve [{ text, b, i, s, code }].
function markdownSegments(md) {
  let src = String(md || '')
    .replace(/^\s*```[^\n]*$/gm, '')               // vallas de bloques de código
    .replace(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm, '**$1**') // títulos
    .replace(/\[([^\]\n]+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, '$1') // enlaces
    .replace(/\s+/g, ' ').trim();
  const segs = [];
  const st = { b: false, i: false, s: false };
  let buf = '';
  const flush = () => { if (buf) { segs.push({ text: buf, ...st, code: false }); buf = ''; } };
  const closes = (tok, from) => src.indexOf(tok, from) !== -1;
  for (let k = 0; k < src.length;) {
    const rest = src.slice(k);
    if (rest[0] === '`') {
      const close = src.indexOf('`', k + 1);
      if (close > k + 1) {
        flush();
        segs.push({ text: src.slice(k + 1, close), b: st.b, i: st.i, s: st.s, code: true });
        k = close + 1; continue;
      }
    }
    let tok = null; let key = null;
    if (rest.startsWith('**') || rest.startsWith('__')) { tok = rest.slice(0, 2); key = 'b'; }
    else if (rest.startsWith('~~')) { tok = '~~'; key = 's'; }
    else if (rest[0] === '*') { tok = '*'; key = 'i'; }
    if (tok) {
      const next = src[k + tok.length] || '';
      const prev = src[k - 1] || ' ';
      // Abre solo si lo que sigue no es espacio y hay cierre más adelante;
      // cierra solo si lo anterior no es espacio.
      const canOpen = !st[key] && next && next !== ' ' && closes(tok, k + tok.length + 1);
      const canClose = st[key] && prev !== ' ';
      if (canOpen || canClose) { flush(); st[key] = !st[key]; k += tok.length; continue; }
    }
    buf += src[k]; k++;
  }
  flush();
  return segs;
}

// Extracto en HTML: como excerpt(), pero interpretando el Markdown y
// contando solo el texto visible. Las etiquetas siempre quedan cerradas.
function markdownExcerptHtml(md, max = EXCERPT_MAX) {
  const segs = markdownSegments(md);
  const total = segs.reduce((n, sg) => n + Array.from(sg.text).length, 0);
  let budget = total <= max ? Infinity : max - 1;
  const out = [];
  for (const sg of segs) {
    if (budget <= 0) break;
    let chars = Array.from(sg.text);
    if (chars.length > budget) chars = chars.slice(0, budget);
    budget -= chars.length;
    let text = chars.join('');
    if (budget <= 0) text = text.trimEnd();
    if (!text) continue;
    let h = escapeHtml(text);
    if (sg.code) h = `<code>${h}</code>`;
    if (sg.s) h = `<s>${h}</s>`;
    if (sg.i) h = `<i>${h}</i>`;
    if (sg.b) h = `<b>${h}</b>`;
    out.push(h);
  }
  return out.join('') + (total > max ? '…' : '');
}

// resets_at puede venir como epoch (segundos o milisegundos, número o texto)
// o como fecha ISO. Devuelve milisegundos o null.
function parseResetsAt(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' || /^\s*\d+(\.\d+)?\s*$/.test(String(value))) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n > 1e12 ? n : n * 1000;
  }
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? ms : null;
}

function formatBogota(ms) {
  const parts = new Intl.DateTimeFormat('es-CO', {
    timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const wd = String(p.weekday || '').replace('.', '');
  return `${wd} ${p.day}/${p.month} ${p.hour}:${p.minute}`;
}

// Devuelve { used, resetsAtMs } o null si el dato no existe, es
// inválido o su ventana ya se reinició.
function windowStatus(win, now = Date.now()) {
  if (!win || typeof win !== 'object') return null;
  const used = Number(win.used_percentage);
  if (win.used_percentage === null || win.used_percentage === undefined || !Number.isFinite(used)) return null;
  const resetsAtMs = parseResetsAt(win.resets_at);
  if (resetsAtMs === null || resetsAtMs <= now) return null;
  return { used: Math.min(100, Math.max(0, used)), resetsAtMs };
}

// Motivo por el que una ventana no sirve, o null si es válida.
function windowProblem(win, now = Date.now()) {
  if (windowStatus(win, now)) return null;
  const ms = win && typeof win === 'object' ? parseResetsAt(win.resets_at) : null;
  if (ms !== null && ms <= now) return 'la ventana ya se reinició';
  return 'sin dato';
}

function formatPercent(n) {
  return `${Math.round(n * 10) / 10}%`;
}

module.exports = {
  HOME_DIR, CONFIG_FILE, STATE_FILE, RATE_FILE, LOG_FILE, TZ, EXCERPT_MAX,
  readJson, writeJsonAtomic, logError, readStdin, parseJson, loadConfig,
  sendTelegram, escapeHtml, htmlToPlain, markdownSegments, markdownExcerptHtml, projectName, displayProjectName, excerpt, parseResetsAt, formatBogota,
  windowStatus, windowProblem, formatPercent, fetchUsageApi, credentialsFile,
};
