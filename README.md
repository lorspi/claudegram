<div align="center">

# 📨 Claudegram

**Avisos de Claude Code en tu Telegram.**
Entérate cuando Claude necesita tu permiso, te está esperando o terminó de responder, con la cuota que llevas consumida.

![Node 18+](https://img.shields.io/badge/node-%E2%89%A518-339933?logo=node.js&logoColor=white)
![Sin dependencias](https://img.shields.io/badge/dependencias-0-blue)
![Linux | Windows](https://img.shields.io/badge/plataforma-Linux%20%7C%20Windows-lightgrey)
![Licencia MIT](https://img.shields.io/badge/licencia-MIT-green)

</div>

---

## ¿Qué hace?

Deja a Claude Code trabajando, vete por un café y recibe un mensaje cuando te necesite.

| Evento | Cuándo llega | Qué dice |
|---|---|---|
| 🔔 **Necesita tu permiso** | Claude espera que apruebes una acción | Proyecto y motivo |
| 🔔 **Te está esperando** | Claude terminó y lleva un rato sin respuesta tuya | Proyecto y motivo |
| ✅ **Terminó** | Claude acaba de responder | Proyecto, extracto del último mensaje y cuota consumida |

Así se ve un aviso de "terminó":

```text
✅ Mi-proyecto terminó

Listo, agregué las pruebas del parser y todas pasan. También corregí el
caso de fechas vacías que fallaba en Windows…

Cuota 5 h:     23.5%
Cuota semanal: 42%
```

En Telegram, el título va en **negrilla**, el extracto conserva el formato de Claude (negrilla, cursiva, tachado y `código`) y la cuota aparece en un bloque de código, con los porcentajes en columna.

### Características

- **Cero dependencias.** Solo Node 18 o superior.
- **Linux y Windows.** Probado en Windows 11 (Git Bash y PowerShell), pensado también para Linux Mint y otras distribuciones.
- **Nunca bloquea a Claude.** Los hooks corren en segundo plano, con timeouts, y siempre terminan bien aunque Telegram o la red fallen.
- **No toca tu configuración.** El instalador agrega lo suyo a `settings.json`, hace una copia de respaldo y conserva tu statusline si ya tenías una.
- **Nombre del proyecto legible.** Se toma de la carpeta y se muestra con la primera letra en mayúscula (`mi-api` → `Mi-api`).
- **No inventa datos.** Si no hay cuota fiable, dice `cuota no disponible` y explica por qué.
- **Independiente del repo.** Todo se instala en `~/.claude/claudegram/`, así que puedes borrar este repositorio después de instalar.

---

## Instalación

> [!TIP]
> ¿Prefieres que Claude Code lo haga por ti? Crea el bot (paso 1) y usa el prompt de [Instalar o actualizar con Claude Code](#instalar-o-actualizar-con-claude-code).

### 1. Crea tu bot de Telegram

1. En Telegram, abre [@BotFather](https://t.me/BotFather) y envía `/newbot`.
2. Elige un nombre y un usuario para el bot (el usuario debe terminar en `bot`).
3. BotFather te dará un **token** con esta forma: `123456789:AAH...`. Guárdalo y no lo compartas con nadie.
4. Abre el chat con tu bot nuevo y envíale cualquier mensaje, por ejemplo `hola`. Sin este paso el bot no puede escribirte.
5. Consigue tu **chat ID**: abre en el navegador

   ```text
   https://api.telegram.org/bot<TU_TOKEN>/getUpdates
   ```

   y busca `"chat":{"id":` en la respuesta. El número que sigue es tu chat ID.

> [!TIP]
> Si `getUpdates` devuelve `"result":[]`, envíale otro mensaje al bot y recarga la página.

### 2. Instala Claudegram

```bash
git clone https://github.com/lorspi/claudegram.git
cd claudegram
node install.js
```

El instalador:

- copia los scripts a `~/.claude/claudegram/`;
- agrega los hooks `Notification` y `Stop` y la statusline a `~/.claude/settings.json`, sin borrar nada de lo que ya tengas;
- guarda una copia de respaldo: `~/.claude/settings.json.claudegram-backup-<fecha>`;
- crea el archivo de configuración `~/.claude/claudegram/config.json`.

### 3. Configura el token y el chat ID

Abre `~/.claude/claudegram/config.json` con tu editor y completa los datos:

```json
{
  "botToken": "123456789:AAH...",
  "chatId": "123456789",
  "usageApi": false
}
```

> [!IMPORTANT]
> El token se guarda solo en ese archivo, fuera del repositorio. En Linux el instalador le pone permisos `600`. Nunca lo subas a git ni lo pegues en un chat.

### 4. Prueba

```bash
node ~/.claude/claudegram/send-test.js
```

Si te llega `🧪 Claudegram funciona`, está todo listo. Reinicia Claude Code para que cargue los hooks.

### Instalar o actualizar con Claude Code

Crea primero el bot y consigue tu chat ID ([paso 1](#1-crea-tu-bot-de-telegram)). Luego abre Claude Code en cualquier carpeta y pégale este prompt. Sirve tanto para instalar por primera vez como para actualizar a la última versión:

```text
Instala o actualiza Claudegram (avisos de Claude Code por Telegram) desde
https://github.com/lorspi/claudegram siguiendo estos pasos:

1. Si ya existe una copia del repositorio en ~/claudegram, actualízala con
   "git pull". Si no existe, clónalo en ~/claudegram.
2. Verifica que tengo Node 18 o superior.
3. Desde la carpeta del repositorio ejecuta: node install.js --usage-api
   Es seguro repetirlo: actualiza los scripts, conserva mi configuración, hace
   una copia de respaldo de settings.json y no duplica los hooks.
4. Revisa ~/.claude/claudegram/config.json SIN leer ni mostrar su contenido,
   porque el botToken es secreto. Comprueba solo si los campos tienen valor con:
   node -e "const c=require(require('path').join(require('os').homedir(),'.claude','claudegram','config.json'));console.log({botToken:Boolean(c.botToken),chatId:Boolean(c.chatId),usageApi:c.usageApi})"
   - Si botToken o chatId están vacíos, NO me pidas que los pegue en el chat ni
     los escribas tú. Dime la ruta exacta del archivo para que yo lo edite con
     este formato y espera a que te confirme que lo guardé:
     { "botToken": "<token de @BotFather>", "chatId": "<mi chat ID>", "usageApi": true }
   - No cambies botToken ni chatId si ya tienen valor.
5. Ejecuta: node ~/.claude/claudegram/send-test.js
   Dime si el mensaje llegó. Si falla, muéstrame el error y las últimas líneas
   de ~/.claude/claudegram/error.log (ese archivo nunca contiene el token).
6. Al final, recuérdame reiniciar Claude Code para que cargue los hooks.
```

> [!NOTE]
> - `--usage-api` activa el [respaldo de cuota](#2-endpoint-de-uso-opcional-desactivado-por-defecto). Si no lo quieres, cámbialo por `--no-usage-api` en el paso 3 y pon `"usageApi": false` en el formato del paso 4.
> - Si guardas tus repositorios en otra carpeta, cambia `~/claudegram` por esa ruta.
> - Claude Code te pedirá permiso para ejecutar los comandos; revísalos antes de aceptar.

---

## Uso

No hay nada más que hacer: los avisos llegan solos. Estos comandos sirven para probar y mantener la instalación:

| Comando | Para qué sirve |
|---|---|
| `node ~/.claude/claudegram/send-test.js` | Envía un mensaje de prueba |
| `node ~/.claude/claudegram/send-test.js stop` | Simula el aviso de "terminó", con la cuota actual |
| `node ~/.claude/claudegram/send-test.js notification` | Simula un aviso de permiso |
| `node install.js --usage-api` | Activa el respaldo de cuota (ver abajo) |
| `node install.js --no-usage-api` | Desactiva el respaldo de cuota |
| `node ~/.claude/claudegram/uninstall.js` | Desinstala y conserva `config.json` |
| `node ~/.claude/claudegram/uninstall.js --purge` | Desinstala y borra todo |

Volver a ejecutar `node install.js` es seguro: actualiza los scripts sin duplicar hooks y conserva tu configuración.

---

## Cuota

El aviso de "terminó" muestra qué porcentaje llevas consumido de la cuota de 5 horas y de la semanal.

Claudegram busca el dato en dos fuentes, en este orden:

### 1. Statusline (siempre activa)

Claude Code envía el campo `rate_limits` al script de la statusline, y Claudegram lo guarda en `~/.claude/claudegram/rate_limits.json` para que el hook lo lea.

Este dato tiene limitaciones:
- solo llega a suscriptores de los planes Pro, Max y Ultra;
- solo llega después de la primera respuesta de cada sesión;
- solo llega si Claude Code ejecuta la statusline, lo que pasa en la terminal y puede no pasar en otras interfaces.

### 2. Endpoint de uso (opcional, desactivado por defecto)

Si la statusline no tiene un dato válido, Claudegram puede consultar el mismo endpoint que usa el comando `/usage` de Claude Code, con el token de tu sesión de `~/.claude/.credentials.json`.

```bash
node install.js --usage-api
```

> [!WARNING]
> - Este endpoint **no es una API pública documentada** y puede cambiar sin aviso. Si cambia, el aviso dirá `cuota no disponible`.
> - El token de Claude Code se lee en cada aviso y se envía **solo** a `api.anthropic.com`. No se copia ni se guarda en otro lugar.
> - Si tus credenciales están en otra ruta, indícala con `"credentialsPath"` en `config.json`. En macOS el token está en el Llavero y este respaldo no lo lee.

### ¿Por qué dice "cuota no disponible"?

Cuando ninguna fuente da un dato válido, el aviso explica el motivo entre paréntesis:

| Motivo | Qué hacer |
|---|---|
| `la statusline no ha recibido rate_limits` | Tu plan no envía el dato o la statusline aún no se ha ejecutado. Activa el endpoint de uso. |
| `el dato de la statusline venció` | La ventana se reinició desde el último dato guardado. Se corrige solo con la próxima respuesta. |
| `sesión vencida: abre Claude Code para renovarla` | El token expiró. Claude Code lo renueva cuando lo usas. |
| `sin credenciales de Claude Code` | No existe `.credentials.json`. Inicia sesión con `claude`. |
| `endpoint de uso: sin dato` | El endpoint respondió, pero sin esa ventana. |
| `error …` o `no respondió a tiempo` | Fallo de red o del endpoint (la consulta corta a los 5 s). |

---

## Cómo funciona

```mermaid
flowchart LR
    CC[Claude Code] -- JSON con rate_limits --> SL[statusline.js]
    SL -- guarda --> RL[(rate_limits.json)]
    SL -- mismo JSON --> PREV[tu statusline anterior]
    CC -- Notification --> H[hook.js]
    CC -- Stop --> H
    RL --> H
    H -. respaldo opcional .-> API[api.anthropic.com<br>/api/oauth/usage]
    H -- sendMessage --> TG[Telegram]
```

- **`hook.js`** recibe los eventos `Notification` (tipos `permission_prompt` e `idle_prompt`) y `Stop`, arma el mensaje y lo envía. Corre en segundo plano (`async`), corta la consulta de cuota a los 5 s y el envío a Telegram a los 8 s, y siempre sale con código 0.
- **`statusline.js`** guarda `rate_limits` y, si ya tenías statusline, le pasa el mismo JSON y muestra su salida. Si no tenías, muestra una línea propia con el proyecto y la cuota.

### Archivos instalados

```text
~/.claude/claudegram/
├── config.json        # token, chat ID y opciones (privado)
├── rate_limits.json   # última cuota que vio la statusline
├── state.json         # statusline anterior, para restaurarla al desinstalar
├── error.log          # errores de red o configuración (máx. 100 KB)
├── hook.js, statusline.js, send-test.js, lib.js
└── uninstall.js
```

---

## Solución de problemas

<details>
<summary><b>No me llega ningún aviso</b></summary>

1. Ejecuta `node ~/.claude/claudegram/send-test.js`. Si falla, el error dice qué falta.
2. Revisa `~/.claude/claudegram/error.log`.
3. Confirma que reiniciaste Claude Code después de instalar.
4. Comprueba que los hooks aparecen en `~/.claude/settings.json`.

</details>

<details>
<summary><b>"node" no se encuentra</b></summary>

`node` debe estar en el `PATH` del entorno donde corre Claude Code. Si usas nvm en Linux y Claude Code no lo ve, reemplaza `node` por su ruta absoluta (`which node`) en los comandos de `~/.claude/settings.json`.

</details>

<details>
<summary><b>Windows</b></summary>

Claude Code ejecuta los hooks y la statusline con Git Bash, o con PowerShell si Git Bash no está instalado. Los comandos que crea el instalador funcionan en ambos.

</details>

<details>
<summary><b>Uso un proxy</b></summary>

Claudegram no tiene soporte para proxy HTTP: las peticiones salen directo a `api.telegram.org` y `api.anthropic.com`.

</details>

---

## Privacidad y seguridad

- El token del bot y el chat ID viven solo en `~/.claude/claudegram/config.json`. El repositorio no contiene ni pide credenciales.
- Los mensajes se envían solo a la API de Telegram, al chat que configuraste.
- Con el respaldo de cuota activo, el token de Claude Code se envía solo a `api.anthropic.com`.
- `error.log` nunca registra tokens.
- El extracto del último mensaje de Claude viaja a Telegram. Si trabajas con información sensible, ten en cuenta que quedará en tu chat.

## Desarrollo

```bash
npm test
```

Las pruebas usan JSON simulado y servidores locales: no envían nada a Telegram ni a Anthropic, y no tocan tu `~/.claude` (trabajan en una carpeta temporal).

```text
src/        hook.js, statusline.js, send-test.js, lib.js
scripts/    utilidades del instalador
test/       pruebas
install.js  uninstall.js
```

## Aviso

Proyecto independiente, sin relación con Anthropic ni con Telegram. "Claude" y "Claude Code" son marcas de Anthropic.

## Licencia

[MIT](LICENSE)
