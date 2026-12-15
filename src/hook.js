#!/usr/bin/env node
'use strict';
// Hook de Claude Code para eventos Notification y Stop.
// Uso: node hook.js notification | node hook.js stop  (JSON del evento por stdin)
// Siempre termina con código 0 y sin salida: nunca bloquea a Claude.
const fs = require('fs');
const lib = require('./lib');

const REASONS = {
  permission_prompt: 'Necesita tu permiso',
  idle_prompt: 'Está esperando tu respuesta',
};

function buildNotification(input) {
  const project = lib.displayProjectName(input);
  const type = input.notification_type || '';
  const reason = REASONS[type] || 'Necesita tu atención';
  const detail = lib.excerpt(input.message || '', 300);
  let html = `<b>🔔 ${lib.escapeHtml(project)}</b>\n${reason}`;
  if (detail && detail !== reason) html += `\n${lib.escapeHtml(detail)}`;
  return html;
}

// Respaldo por si una versión de Claude Code no envía last_assistant_message:
// busca el último texto del asistente al final del transcript (JSONL).
function lastMessageFromTranscript(file) {
  try {
    if (!file) return '';
    const stat = fs.statSync(file);
    const size = Math.min(stat.size, 512 * 1024);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, stat.size - size);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n').reverse();
    for (const line of lines) {
      const entry = lib.parseJson(line);
      const msg = entry.message;
      if (entry.type !== 'assistant' || !msg) continue;
      const content = Array.isArray(msg.content) ? msg.content : [msg.content];
      const text = content
        .map((c) => (typeof c === 'string' ? c : c && c.type === 'text' ? c.text : ''))
        .filter(Boolean).join('\n');
      if (text.trim()) return text;
    }
  } catch (e) {
    lib.logError('transcript', e);
  }
  return '';
}

// Línea de cuota (texto plano; va dentro de un bloque de código). Las
// etiquetas se alinean para que los porcentajes queden en columna.
function quotaLine(label, win, now, reason) {
  const st = lib.windowStatus(win, now);
  const head = `${label}:`.padEnd('Cuota semanal:'.length + 1);
  if (!st) return `${head}cuota no disponible${reason ? ` (${reason})` : ''}`;
  return `${head}${lib.formatPercent(st.used)}`;
}

// Elige la cuota de cada ventana: primero el dato de la statusline; si no
// sirve y usageApi está activo, el endpoint de uso. Devuelve { win, reason }.
async function resolveQuota(now) {
  const cache = lib.readJson(lib.RATE_FILE, {}) || {};
  const fromStatusline = cache.rate_limits || {};
  const keys = ['five_hour', 'seven_day'];
  const out = {};
  for (const k of keys) {
    const problem = lib.windowProblem(fromStatusline[k], now);
    out[k] = problem
      ? { win: null, reason: problem === 'sin dato' ? 'la statusline no ha recibido rate_limits' : 'el dato de la statusline venció' }
      : { win: fromStatusline[k] };
  }
  if (keys.every((k) => out[k].win) || !lib.loadConfig().usageApi) return out;

  const api = await lib.fetchUsageApi();
  if (!api.ok && api.error) lib.logError('endpoint de uso', api.error);
  for (const k of keys) {
    if (out[k].win) continue;
    if (!api.ok) { out[k].reason = api.reason; continue; }
    const problem = lib.windowProblem(api.rate_limits[k], now);
    out[k] = problem ? { win: null, reason: `endpoint de uso: ${problem}` } : { win: api.rate_limits[k] };
  }
  return out;
}

async function buildStop(input, now = Date.now()) {
  const project = lib.displayProjectName(input);
  const last = input.last_assistant_message || lastMessageFromTranscript(input.transcript_path);
  const q = await resolveQuota(now);
  const parts = [`<b>✅ ${lib.escapeHtml(project)} terminó</b>`];
  const ex = lib.markdownExcerptHtml(last);
  if (ex) parts.push(ex);
  const quota = [
    quotaLine('Cuota 5 h', q.five_hour.win, now, q.five_hour.reason),
    quotaLine('Cuota semanal', q.seven_day.win, now, q.seven_day.reason),
  ].join('\n');
  parts.push(`<pre>${lib.escapeHtml(quota)}</pre>`);
  return parts.join('\n\n');
}

async function main() {
  const event = String(process.argv[2] || '').toLowerCase();
  const input = lib.parseJson(await lib.readStdin());
  let text;
  if (event === 'notification') text = buildNotification(input);
  else if (event === 'stop') text = await buildStop(input);
  else return lib.logError('hook', `evento desconocido: ${event}`);
  const res = await lib.sendTelegram(text);
  if (!res.ok) lib.logError(`telegram (${event})`, res.error);
}

if (require.main === module) {
  // Límite duro por si algo se cuelga.
  setTimeout(() => process.exit(0), 16000).unref();
  main().catch((e) => lib.logError('hook', e)).finally(() => process.exit(0));
}

module.exports = { buildNotification, buildStop };
