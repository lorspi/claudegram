#!/usr/bin/env node
'use strict';
// Envía un mensaje de prueba a Telegram sin esperar un evento de Claude Code.
// Uso: node send-test.js [stop|notification]
//   sin argumento: mensaje simple de prueba
//   stop / notification: simula ese evento con datos de ejemplo y la cuota guardada
const lib = require('./lib');
const { buildNotification, buildStop } = require('./hook');

async function main() {
  const kind = String(process.argv[2] || '').toLowerCase();
  const cwd = process.cwd();
  let text;
  if (kind === 'stop') {
    text = await buildStop({ cwd, last_assistant_message: 'Mensaje de prueba de **Claudegram**: así se verá el aviso cuando Claude termine de responder. Admite **negrilla**, *cursiva*, `código` y ~~tachado~~.' });
  } else if (kind === 'notification') {
    text = buildNotification({ cwd, notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
  } else {
    text = `<b>🧪 Claudegram funciona</b>\nMensaje de prueba enviado ${lib.formatBogota(Date.now())} (hora de Bogotá).`;
  }
  if (!lib.loadConfig().ok && process.env.CLAUDEGRAM_DRY_RUN !== '1') {
    console.error(`Falta botToken o chatId. Edita ${lib.CONFIG_FILE}`);
    process.exit(1);
  }
  const res = await lib.sendTelegram(text);
  if (res.ok) {
    console.log(res.dryRun ? 'Dry run: no se envió nada.' : 'Mensaje enviado. Revisa Telegram.');
  } else {
    console.error(`No se pudo enviar: ${res.error}`);
    process.exit(1);
  }
}

main();
