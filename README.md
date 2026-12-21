# Control de Facturas

Automatización de la descarga de comprobantes desde **ARCA (ex AFIP)** y
**Xubio**, y cruce de ambos Libros IVA para detectar partidas faltantes.

Se usa como **app de Windows** instalada en cada PC del estudio (ver
[App de Windows](#app-de-windows-un-solo-ícono)); el mismo código también puede
correr como sitio web en Docker/Render.

- `backend/` — motor (bots + auditoría) expuesto como API HTTP con **FastAPI**.
- `frontend/` — Angular 22: Nuevo control, Ejecuciones (con la ventana de
  hallazgos), Subir a Xubio, Conversor de facturas y Clientes.
- `desktop.py` — la app de Windows: levanta el backend en `127.0.0.1` y abre la
  web en una ventana propia.

> Guía técnica del backend: [`backend/README.md`](backend/README.md)

---

## Qué hace

Para cada cliente seleccionado ejecuta tres pasos encadenados:

1. **ARCA** — entra a `auth.afip.gob.ar`, abre "Mis Comprobantes" y descarga el
   Excel de **Emitidos** (ventas) y/o **Recibidos** (compras).
2. **Xubio** — entra por `connect.visma.com`, cambia a la empresa del cliente y
   descarga el **Libro IVA Ventas** y/o **Compras**.
3. **Auditoría** — cruza los dos Excel y genera un libro de trabajo con:
   - hoja **Mis Comprobantes** (ARCA) con IVA/Total ajustados,
   - hoja **Libro Iva** (Xubio) con totales, diferencias y conciliación,
   - hoja **Faltantes en Libro IVA**,
   - fórmulas `VLOOKUP`, detección de duplicados, notas de crédito con signo,
     conversión de comprobantes en USD por tipo de cambio y formato condicional.

La clave de conciliación es `LETRA-PTOVTA-NUMERO` (ej. `A-00012-00000123`).

---

## Requisitos

| Requisito | Detalle |
|---|---|
| Sistema | Windows 10/11 en local; Linux en Docker/Render |
| Python | 3.11 o superior (verificado con **3.13.17**) |
| Google Chrome | Instalado en local. Los bots abren Chrome real (`channel="chrome"`). En Docker/Render usan el Chromium de Playwright en modo headless |

Dependencias:

- backend: `fastapi`, `uvicorn`, `pydantic`, `cryptography`, `playwright`, `openpyxl`, `pandas`, `numpy`
- app de Windows: además `pywebview` (`backend/requirements-desktop.txt`)

---

## Instalación

```powershell
cd ModuloNuevo

# 1. Entorno virtual (recomendado)
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

En Linux/macOS:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

> Si PowerShell bloquea la activación:
> `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass`

```powershell
# 2. Backend
pip install -r backend/requirements-dev.txt
```

En Windows no hace falta `playwright install`: los bots usan el Chrome del
sistema (`channel="chrome"`). En un servidor sin pantalla hay que instalar el
Chromium de Playwright y configurar `MODULONUEVO_HEADLESS=1` con
`MODULONUEVO_CHROME_CHANNEL` vacío (el `Dockerfile` ya lo hace).

---

## Ejecutar el backend

Desde la raíz del repositorio:

```powershell
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

- API: <http://127.0.0.1:8000>
- Health: <http://127.0.0.1:8000/health>
- La documentación interactiva (`/docs`) está desactivada en `main.py`.

En un servidor (Render y similares) tiene que escuchar en todas las interfaces
y usar el puerto que da la plataforma:

```bash
uvicorn backend.app.main:app --host 0.0.0.0 --port "${PORT:-8000}"
```

El backend usa **un único hilo de trabajo** porque los scrapers abren Chrome
visible y no son seguros en paralelo. Los jobs se encolan y se cancelan de
forma cooperativa entre pasos.

### Frontend

Para que el backend sirva la web en `/`, hay que compilar Angular una vez:

```powershell
cd frontend
npm ci
npm run build
cd ..
```

El resultado queda en `frontend/dist/control-fct-frontend/browser` y el backend
lo detecta al arrancar (si no existe, sigue sirviendo solo la API).

Para desarrollar el front con recarga en caliente, en otra terminal:

```powershell
cd frontend
npm start
```

Queda en <http://localhost:4210> y consume la API de `http://localhost:8000/api`
(definido en `src/environments/environment.ts`). El build de producción usa
`apiUrl: '/api'`, porque backend y front comparten dominio.

### Variables de entorno

| Variable | Default | Uso |
|---|---|---|
| `MODULONUEVO_DATA_DIR` | `backend/data` | `config.json` y `xubio_credenciales.json` |
| `MODULONUEVO_OUTPUT_DIR` | `backend/salidas` | carpeta raíz de las salidas |
| `MODULONUEVO_LOG_DIR` | `backend/logs` | `backend.log` |
| `MODULONUEVO_FRONT_DIST` | `frontend/dist/control-fct-frontend/browser` | build de Angular que sirve el backend |
| `MODULONUEVO_CORS` | `http://localhost:4200,4210,...` | orígenes permitidos (Angular) |
| `MODULONUEVO_PAUSA_S` | `3` | pausa entre clientes (para cancelar o seguir) |
| `MODULONUEVO_ARCA_PING_MIN` | `9` | cada cuántos minutos se consulta ARCA para no perder la sesión |
| `MODULONUEVO_ARCA_RENOVAR_MIN` | `50` | a los cuántos minutos se renueva el login de ARCA |
| `MODULONUEVO_HEADLESS` | `1` | los bots corren ocultos; `0` muestra la ventana de Chrome con su recorrido (para ver qué hace un bot o completar un captcha). «Cargar en Xubio» la abre si hay que apretar «Importar» |
| `MODULONUEVO_XUBIO_CHROME_ABIERTO` | igual que `SOLO_LOCAL` | «Subir a Xubio» usa la pestaña de Xubio que la persona tiene abierta en su Chrome (una vez: `chrome://inspect/#remote-debugging` > «Allow remote debugging for this browser instance»). `0`: el bot abre su propia ventana e inicia sesión |
| `MODULONUEVO_XUBIO_IMPORTAR` | Mis Comprobantes (ARCA): `1`. Excel del Conversor: `0` en la PC, `1` en el servidor | `0`: el bot carga el archivo y frena antes de «Importar», que lo aprieta la persona. `1`: lo aprieta el bot. Si se define, vale para los dos |
| `MODULONUEVO_VIEWPORT` | `1366x768` | resolución fija de la página de los bots |
| `MODULONUEVO_ESPERA_S` | `30` | cuánto esperan los bots a que ARCA o Xubio carguen una página o abran una pestaña (las descargas, hasta 90 s) |
| `MODULONUEVO_CHROME_CHANNEL` | `chrome` | canal de Chromium; vacío usa el que instala Playwright |
| `MODULONUEVO_BASIC_AUTH` | vacío | `usuario:clave` para proteger un despliegue público |
| `MODULONUEVO_DIALOGOS` | `1` en Windows local; `0` con `HEADLESS` o `BASIC_AUTH` | `1`: «Descargar» abre ventanas de Windows en la PC del backend. `0` (servidor): se baja por el navegador y «Descargar todos» da un `.zip` con `<Cliente>/<MMAAAA>/(Ventas\|Compras)` |
| `MODULONUEVO_SOLO_LOCAL` | `1` en Windows sin `BASIC_AUTH` | el backend solo atiende pedidos a `127.0.0.1`/`localhost` y rechaza los que cambian algo desde páginas de otro sitio |
| `MODULONUEVO_HOSTS` | vacío | nombres de host extra aceptados con `SOLO_LOCAL` (separados por coma) |
| `MODULONUEVO_LOGIN` | `0` (`1` en el `Dockerfile`) | pide ingresar con usuario y contraseña; necesita `DATABASE_URL` |
| `DATABASE_URL` | vacío | PostgreSQL donde quedan los controles, los usuarios y los datos; vacío, en archivos |
| `MODULONUEVO_MASTER_KEY` | vacío | cifra lo que se guarda en la base (32 caracteres o más) |
| `PORT` | `8000` | puerto que usa el comando de arranque en Render |

### API (resumen)

Contrato del frontend web:

| Método | Ruta | Descripción |
|---|---|---|
| `GET/POST` | `/api/clientes` | listar / crear (la clave fiscal nunca se devuelve) |
| `GET/PUT/DELETE` | `/api/clientes/{nombre}` | detalle / editar / borrar |
| `POST` | `/api/clientes/{nombre}/renombrar` | renombrar cliente |
| `GET` | `/api/ajustes` | carpeta de salida, pausa y credencial de Xubio |
| `DELETE` | `/api/ajustes/xubio` | olvidar la credencial guardada de Xubio |
| `GET/DELETE` | `/api/ajustes/gmail` | casilla de Gmail donde quedan los borradores / desconectarla (modo local) |
| `POST` | `/api/ajustes/gmail/conectar` | abrir Google para dar el permiso; vuelve a `/api/gmail/callback` |
| `PUT` | `/api/ajustes/gmail/remitente`, `/credenciales` | «Enviar como» / cliente OAuth de Google |
| `POST` | `/api/mail/borrador` | guardar un mail en Borradores (modo local) |
| `GET/POST` | `/api/ejecuciones` | historial / iniciar un control |
| `GET` | `/api/ejecuciones/activa` | la ejecución en curso (o `null`) |
| `GET` | `/api/ejecuciones/{id}` | detalle, pasos, archivos y log (`?log_desde=N`) |
| `POST` | `/api/ejecuciones/{id}/respuesta` | responder la pausa (`continuar`, `cancelar`, `no_preguntar`) |
| `POST` | `/api/ejecuciones/{id}/cancelar` | cancelar |
| `GET` | `/api/ejecuciones/{id}/clientes/{i}/archivos/{nombre}` | descargar un resultado |
| `GET` | `/api/yo` | identidad del usuario (encabezados `X-Usuario-*`) |
| `POST` | `/api/sesion/entrar` | canje del pase de ContadorWeb (modo local) |

Rutas de uso programático (se mantienen):

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/health` | estado del backend |
| `GET/PUT` | `/api/xubio/credenciales` | credenciales del operador |
| `POST` | `/api/jobs` | encolar control de facturas |
| `GET` | `/api/jobs[/{id}]` | listar / detallar jobs |
| `GET` | `/api/jobs/{id}/logs` | logs (soporta `?desde=N`) |
| `GET` | `/api/jobs/{id}/files[/{nombre}]` | listar / descargar resultados |
| `POST` | `/api/jobs/{id}/cancel` | cancelar |
| `DELETE` | `/api/jobs/{id}` | borrar job terminado |

Ejemplo:

```powershell
$body = @{
  clientes      = @("Cliente Ejemplo SRL")
  fecha_desde   = "01/03/2025"
  fecha_hasta   = "31/03/2025"
  ventas        = $true
  compras       = $false
  pasos         = @("arca", "xubio", "auditoria")
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8000/api/jobs `
  -ContentType "application/json" -Body $body
```

Estados: `queued` → `running` → `succeeded` | `partial` | `failed` | `cancelled`.
`partial` significa que se generaron archivos pero algún paso falló; el detalle
queda en `errores`.

---

## Ejecutar la web (Angular + backend)

En desarrollo, dos terminales:

```powershell
# 1. API
python -m uvicorn backend.app.main:app --port 8000

# 2. Frontend (http://localhost:4210)
cd frontend
npm ci
npm start
```

El front en desarrollo apunta a `http://localhost:8000/api`
(`src/environments/environment.ts`).

En producción el backend sirve el build del front en el mismo dominio:

```powershell
cd frontend
npm run build
cd ..
python -m uvicorn backend.app.main:app --port 8000
```

Abrí <http://127.0.0.1:8000>: la API queda en `/api` y el `dist` de Angular se
sirve desde la raíz (`MODULONUEVO_FRONT_DIST`).

### Docker (mismo entorno que Render)

El `Dockerfile` compila Angular en una etapa Node y lo sirve desde FastAPI. Necesita una
base de datos: los comandos para probarlo en la PC están al final de
[`docs/PUBLICAR.md`](docs/PUBLICAR.md).

---

## Publicar (Render)

Con inicio de sesión, perfiles y base de datos: los pasos, los planes y cómo conectar
ContadorWeb están en [`docs/PUBLICAR.md`](docs/PUBLICAR.md).

### Cómo corre un control

- Un solo control a la vez. Los bots abren Chrome visible en la máquina del
  servidor (doble factor de ARCA, captcha de Xubio).
- **Un login por credencial**: la sesión de ARCA se comparte entre clientes y
  entre Emitidos/Recibidos; la de Xubio se comparte entre clientes (solo cambia
  de empresa). Antes se hacía login por cada paso.
- ARCA cierra la sesión por inactividad (~15 min). Antes de cada operación se
  consulta el portal con las cookies de la sesión (`context.request.get`) y, si
  venció, se vuelve a entrar sin cerrar el navegador y se reintenta el paso.
- Entre clientes hay una pausa (`MODULONUEVO_PAUSA_S`) con cuenta regresiva:
  «Continuar», «Cancelar todo» o «No preguntar más».
- **Mails al cliente**: con Gmail conectado (en «Clientes» o en la ventana de
  hallazgos) quedan en **Borradores**, con la firma, y no se envían solos. Se
  conecta una vez: «Conectar Gmail», elegir la casilla en Google y «Permitir»
  (mismo sistema y mismo cliente OAuth que «Reporte de monotributo»). El permiso
  solo alcanza para crear borradores y leer la firma, y queda cifrado en la PC.
  «Enviar como» sirve para que salgan de un grupo. Sin conectar, se abre Gmail
  para pegarlos.
- El cliente OAuth «App de escritorio» de Google va en
  `backend/data/gmail-credenciales.json` (no se sube a git): `build_app.ps1` lo
  mete en la app. Si falta, la ventana de Gmail pide cargar el archivo.
- **IVA distinto**: un comprobante con el mismo total pero otro IVA que en ARCA
  sale como hallazgo y con fondo azul, en la pantalla y en los Excel.
- Cada control terminado queda en el **historial** de «Ejecuciones»
  (`MODULONUEVO_DATA_DIR/ejecuciones/<id>.json`, los últimos 100): sobrevive a
  un reinicio del backend. Desde un control con clientes que fallaron,
  «Reintentar los que fallaron» abre «Nuevo control» con esos clientes, el
  mismo período y las mismas operaciones.

---

## App de Windows (un solo ícono)

> **¿Solo querés instalarla?** Bajá el instalador de la carpeta
> [`instalador/`](instalador/) y seguí su [README](instalador/README.md).

La web empaquetada como programa: `desktop.py` levanta el backend y abre una
ventana propia (WebView2, ya viene en Windows 10/11). No hace falta Python ni
Node en la PC donde se usa; sí **Google Chrome** (los bots lo abren).

```powershell
.\build_app.ps1 -Instalar
```

- Arma `dist\ControlFCT\` (PyInstaller) y la instala en
  `%LOCALAPPDATA%\Programs\ControlFCT`, con ícono en el Escritorio y en el menú
  Inicio. **Ctrl+Alt+F** la abre desde cualquier lado o la trae al frente.
- Si está [Inno Setup 6](https://jrsoftware.org/isdl.php), arma además
  `dist\ControlFCT-Setup.exe`: un solo archivo para otra PC, sin pedir
  administrador y con desinstalador en «Aplicaciones instaladas».
- Sin Inno Setup, para otra PC: copiar `dist\ControlFCT` y `instalar_app.ps1`
  y correr `powershell -ExecutionPolicy Bypass -File .\instalar_app.ps1`.
- Desinstalar: `.\instalar_app.ps1 -Desinstalar`. Los datos
  (`Documentos\ControlFCT`) no se borran nunca.

El `.exe` no está firmado: si llega por internet (mail, Drive), SmartScreen
puede mostrar «Windows protegió su PC» → «Más información» → «Ejecutar de
todas formas». Con un certificado de firma de código deja de pasar.

---

## Configuración

Todo vive en la carpeta de datos (`MODULONUEVO_DATA_DIR`; en la app instalada,
`Documentos\ControlFCT\data`). Las claves se guardan cifradas.

### `config.json`

```json
{
  "clientes": {
    "Cliente Ejemplo SRL": {
      "arca": {
        "cuit_login": "20111111112",
        "clave": "clave_fiscal",
        "cuit_representado": "20222222223"
      },
      "xubio": {
        "url": "/NXV/ruta/interna/de/xubio"
      }
    }
  }
}
```

- `cuit_login`: CUIT con el que se entra a ARCA.
- `cuit_representado`: CUIT del cliente que se administra.
- `xubio.url`: se conserva por compatibilidad; el cambio de empresa se hace
  **por nombre**.
- Claves heredadas (`agip`, `arba`, `categoria`, `jurisdicciones`) se preservan.

### `xubio_credenciales.json`

Credenciales del operador (no del cliente):

```json
{
  "user": "usuario@ejemplo.com",
  "pass": "********",
  "recordar": true
}
```

> Ambos archivos guardan credenciales **en texto plano**. No los subas al repo
> (ya están en `.gitignore`).

---

## Salida

```
<base>/
└── <Cliente>/
    └── <MMAAAA>/
        ├── Mis comprobantes - Emitidos - <Cliente> - <MM-AA> al <MM-AA>.xlsx
        ├── Mis comprobantes - Recibidos - <Cliente> - <MM-AA> al <MM-AA>.xlsx
        ├── IVA VENTAS - <Cliente> - <DD-MM-AAAA> al <DD-MM-AAAA>.xlsx
        ├── IVA COMPRAS - <Cliente> - <DD-MM-AAAA> al <DD-MM-AAAA>.xlsx
        └── AUX - Control de facturas <Ventas|Compras> con AFIP - <MM-AA> - <Cliente>.xlsx
```

- En el backend, `<base>` es `MODULONUEVO_OUTPUT_DIR` o `carpeta_salida` del job.
- Los logs del backend van a `MODULONUEVO_LOG_DIR/backend.log`; cada control
  además escribe `debug_log.txt` en la carpeta de salida.

---

## Tests

```powershell
# dentro del entorno virtual, con las dependencias de desarrollo
python -m pytest
```

Los tests no abren Chrome: cubren rutas, storage, modelos, API (con un job
simulado), el contrato web (con sesiones simuladas) y el auditor con Excel
sintéticos de ARCA y Xubio. Resultado esperado: **208 passed** (sin la variable
`MODULONUEVO_CLIENTES_CLAVE` definida).

---

## Problemas comunes

| Síntoma | Causa probable | Solución |
|---|---|---|
| `No se encontró la empresa 'X'...` | El nombre en `config.json` no coincide con Xubio | Corregir el nombre del cliente |
| `No se encontró el archivo de ARCA/Xubio esperado` | Falló el paso anterior (login, descarga o sin datos) | Revisar `backend/logs/backend.log` o los logs del job |
| ARCA dice "congestionado" y segmenta fechas | AFIP limita el rango de consulta | Es automático; si falla a 15 días, reintentar más tarde |
| El bot queda "colgado" en ARCA | Diálogo nativo del navegador | Ya se cierra solo (`manejar_dialogo`) |
| `ModuleNotFoundError: fastapi` | Faltan dependencias del backend | `pip install -r backend/requirements-dev.txt` |
| La app instalada no abre | Falta WebView2 | Instalar «Microsoft Edge WebView2 Runtime» (viene con Windows 10/11 actualizado) |
| Chrome no encontrado | No está instalado en la ruta estándar | Instalar Chrome |

---

## Estructura

```
ModuloNuevo/
├── backend/
│   ├── app/
│   │   ├── api/            # endpoints HTTP (routes/web_*.py: uno por tema)
│   │   ├── auditor/        # cruce FO 04-01
│   │   ├── bots/           # ARCA, Xubio, login compartido
│   │   ├── core/           # config, modelos, errores, storage, logging
│   │   ├── services/       # orquestación + cola de jobs
│   │   └── main.py         # FastAPI
│   ├── tests/
│   ├── requirements.txt
│   └── README.md
├── frontend/               # Angular 22
├── desktop.py              # app de Windows (ventana propia + backend local)
├── build_app.ps1           # arma la app y el instalador
├── installer/              # Inno Setup
├── instalador/             # el instalador listo para bajar
├── Dockerfile              # Angular + FastAPI en una imagen (Render)
├── render.yaml             # blueprint de Render
├── .dockerignore
└── README.md
```

### Contrato de los bots

- Reciben `log: Callable[[str], None]`; no escriben en consola.
- Devuelven `BotResult` (`archivos`, `sin_datos`, `errores`, `detalle`).
- Fallan con errores tipados (`LoginError`, `EmpresaNoEncontrada`,
  `TimeoutDescarga`, `ArchivoNoEncontrado`, `Cancelado`...).
- Cierran el navegador en un `finally`.
- Sin emojis en logs.
