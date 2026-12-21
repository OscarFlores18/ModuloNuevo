"""Bot de Xubio - Libro IVA Ventas / Compras.

Reglas del bot:
- No escribe en consola: reporta con `log(mensaje)`.
- No devuelve `None`: devuelve un `BotResult`.
- Ventas y Compras son independientes: si una falla, la otra sigue y el
  error queda informado en `BotResult.errores` (resultado parcial).
- Nunca deja el navegador abierto: el `finally` cierra el browser.

La sesión se abre una sola vez por job y se reutiliza para todos los clientes:
solo se cambia de empresa antes de bajar cada libro.
"""

import os
import re
import time
from collections.abc import Callable
from urllib.parse import urljoin

from playwright.sync_api import Page, sync_playwright

from ..core import config
from ..core.errors import TimeoutDescarga
from ..core.models import BotResult
from .explorador import elegir_archivo
from .navegador import como_fuente, lanzar, nuevo_contexto, oculto
from .xubio_common import (
    cambiar_empresa,
    crear_matar_popup,
    enlace_empresa,
    login_xubio,
)


def procesar_informe_individual(
    page,
    tipo_reporte,
    url_menu,
    selector_iframe,
    nombre_cliente,
    fecha_desde,
    fecha_hasta,
    f_desde_limpia,
    f_hasta_limpia,
    ruta_descarga,
    log: Callable[[str], None] = print,
):
    """Descarga un libro IVA. Devuelve la ruta del Excel o `None` si no hay datos.

    Si Xubio no responde en 3 minutos se lanza `TimeoutDescarga`: eso no es
    "sin datos", es un fallo que el job debe informar.
    """
    log(f"   -> Navegando al Libro {tipo_reporte}...")
    try:
        page.locator('a', has_text='Impuestos').first.hover(timeout=5000)
        page.click(f'a[href="{url_menu}"]', timeout=5000)
    except Exception:
        # El menú no se desplegó (popup encima, ventana chica): se va directo.
        log("      [INFO]: Menú de Impuestos no disponible, se abre el libro por URL.")
        page.goto(urljoin(page.url, url_menu))
    page.mouse.move(0, 0)

    def abrir_formulario(recargar: bool):
        """El iframe del libro con el formulario ya visible. A veces el iframe
        aparece pero su formulario no se carga (pasaba sobre todo al ir de Ventas a
        Compras): se recarga el libro por URL una vez antes de rendirse."""
        if recargar:
            page.goto(urljoin(page.url, url_menu))
        page.wait_for_selector(f"{selector_iframe} iframe", timeout=config.PLAYWRIGHT_ESPERA_MS)
        marco = page.frame_locator(f"{selector_iframe} iframe")
        try:
            marco.locator("input[formcontrolname='fechaDesdeControl']").wait_for(
                state="visible", timeout=config.PLAYWRIGHT_ESPERA_MS
            )
        except Exception:
            if recargar:
                raise
            log(f"      [INFO]: El formulario del Libro {tipo_reporte} no cargó; se recarga la página.")
            return abrir_formulario(True)
        return marco

    def escribir_fecha(input_locator, valor):
        input_locator.click()
        input_locator.evaluate(
            "(nodo, valor) => { nodo.value = ''; nodo.value = valor; "
            "nodo.dispatchEvent(new Event('input', { bubbles: true })); "
            "nodo.dispatchEvent(new Event('change', { bubbles: true })); }",
            valor,
        )
        page.wait_for_timeout(100)

    def consultar(iframe) -> str:
        """Completa el filtro, aprieta «Aplicar» y espera: «datos», «vacio» o «timeout»."""
        escribir_fecha(iframe.locator("input[formcontrolname='fechaDesdeControl']"), fecha_desde)
        escribir_fecha(iframe.locator("input[formcontrolname='fechaHastaControl']"), fecha_hasta)

        # Combobox "Default"
        try:
            iframe.locator("mat-select[formcontrolname='selectorControl']").click(timeout=5000)
            iframe.locator("mat-option").first.wait_for(timeout=5000)
            cantidad_opciones = iframe.locator("mat-option").count()
            for i in range(cantidad_opciones):
                opcion = iframe.locator("mat-option").nth(i)
                texto = opcion.inner_text().strip()
                if not texto or "Buscar" in texto or "Seleccionar todos" in texto:
                    continue

                esta_tildado = opcion.get_attribute("aria-selected") == "true"
                if texto == "default":
                    if not esta_tildado:
                        opcion.evaluate("nodo => nodo.click()")
                        page.wait_for_timeout(100)
                else:
                    if esta_tildado:
                        opcion.evaluate("nodo => nodo.click()")
                        page.wait_for_timeout(100)

            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
        except Exception as e:
            log(f"      [AVISO]: Falló configuración del filtro default. Detalle: {e}")

        # Checkbox por DOM
        try:
            iframe.locator("mat-checkbox input[type='checkbox']").first.uncheck(
                force=True, timeout=2000
            )
        except Exception:
            pass

        iframe.locator("button:has-text('Aplicar')").click()

        boton = iframe.locator('[id="exportar aut_exportar"]')
        texto_vacio = iframe.locator('text="No hay registros para mostrar"')
        # Se revisa cada 0,25 s hasta 3 min. `count()` primero: `is_enabled()` sobre un
        # botón que todavía no existe se queda esperando 30 s antes de contestar.
        limite = time.monotonic() + 180
        while time.monotonic() < limite:
            if boton.count() and boton.is_enabled():
                return "datos"
            if texto_vacio.count() and texto_vacio.is_visible():
                return "vacio"
            page.wait_for_timeout(250)
        return "timeout"

    iframe = abrir_formulario(False)
    log(f"   -> Esperando respuesta de Xubio para {tipo_reporte}...")
    respuesta = consultar(iframe)
    if respuesta == "vacio":
        # «No hay registros» no se cree a la primera: recién cambiada la empresa,
        # Xubio lo mostraba al instante (antes de traer los datos de la empresa
        # nueva) y el control salía lleno de «no está subido a Xubio»; el segundo
        # control del mismo mes ya traía todo (controles del 20 y 27/11/2026).
        log(f"      [INFO]: Xubio dice que no hay registros en {tipo_reporte}; se confirma recargando el libro...")
        page.wait_for_timeout(3000)
        iframe = abrir_formulario(True)
        respuesta = consultar(iframe)
    boton_exportar = iframe.locator('[id="exportar aut_exportar"]')
    hay_datos = respuesta == "datos"
    esta_vacio = respuesta == "vacio"

    if hay_datos:
        log(f"      [INFO]: Datos encontrados. Descargando Excel de {tipo_reporte}...")
        with page.expect_download(timeout=config.PLAYWRIGHT_DESCARGA_MS) as download_info:
            boton_exportar.click()

        download = download_info.value
        nombre_empresa_seguro = "".join(
            c for c in nombre_cliente if c.isalnum() or c in "._- "
        ).strip()
        nombre_final_archivo = (
            f"IVA {tipo_reporte.upper()} - {nombre_empresa_seguro} - "
            f"{f_desde_limpia} al {f_hasta_limpia}.xlsx"
        )
        ruta_final = os.path.join(ruta_descarga, nombre_final_archivo)

        download.save_as(ruta_final)
        log(f"      [OK]: Guardado: {nombre_final_archivo}")
        return ruta_final

    if esta_vacio:
        log(f"      [INFO]: Sin registros en {tipo_reporte}. Omitiendo.")
        return None

    raise TimeoutDescarga(
        f"Tiempo excedido (3 min) esperando el reporte de {tipo_reporte} en Xubio.",
        detalle={"tipo": tipo_reporte, "cliente": nombre_cliente},
    )


# --- Importación «Desde Mis Comprobantes (ARCA)» ----------------------------------
#
# Camino, igual que a mano: <Compras|Ventas> > Comprobantes de <Compra|Venta> >
# Acciones > Importar > Desde Mis Comprobantes (ARCA). La pantalla trae un iframe
# (app.xubio.com/.../importacion-csv-afip/...) con «Seleccionar archivo» (.zip).
#
# `preparar_importacion_arca` sube el .zip y se detiene; `importar_arca` además
# aprieta «Importar» y lee lo que contesta Xubio.

_IMPORTACION = {
    "Compras": ("Compras", "Comprobantes de Compra", "/NXV/compras/importacion-mis-comprobantes"),
    "Ventas": ("Ventas", "Comprobantes de Venta", "/NXV/ventas/importacion-mis-comprobantes"),
}


# La pantalla (Angular Material, vista el 2026-12-21) abre el formulario vacío y
# enseguida lo cambia por el resultado de la última importación, con «Nueva
# Importación». Lo que se cargue antes de ese cambio se pierde.
_IFRAME_ARCA = "iframe[src*='importacion-csv-afip']"
_MAS_USADO = re.compile(r"^\s*Producto m[aá]s usado\s*$", re.IGNORECASE)
_ASIGNACION = re.compile(r"Asignaci[oó]n de producto", re.IGNORECASE)
ESPERA_ASIGNACION_S = 10
ESPERA_ULTIMA_S = 8


def _ruta_del_marco(page: Page) -> str:
    return next((f.url.split("?")[0].rstrip("/") for f in page.frames if "importacion-csv-afip" in (f.url or "")), "")


def _boton_nueva(marco):
    return marco.locator("button:visible", has_text=re.compile(r"Nueva Importaci[oó]n", re.IGNORECASE)).first


def _abrir_formulario_nuevo(page: Page, marco, log: Callable[[str], None]):
    """Espera a que la pantalla quede quieta y deja el formulario vacío. Devuelve el campo del archivo."""
    entrada = marco.locator("input[type='file']").first
    entrada.or_(_boton_nueva(marco)).first.wait_for(state="attached", timeout=config.PLAYWRIGHT_ESPERA_MS)
    limite = time.monotonic() + ESPERA_ULTIMA_S
    # «/-1» es el formulario nuevo; sin importaciones anteriores no cambia nada y se sigue.
    while time.monotonic() < limite and not _ruta_del_marco(page).endswith("/-1"):
        if _boton_nueva(marco).count():
            log("      [INFO]: Xubio mostró la importación anterior: se abre «Nueva Importación».")
            _boton_nueva(marco).click(timeout=10000)
            _boton_nueva(marco).wait_for(state="hidden", timeout=10000)
            break
        page.wait_for_timeout(250)
    entrada.wait_for(state="attached", timeout=config.PLAYWRIGHT_ESPERA_MS)
    return entrada


def elegir_producto_mas_usado(page: Page, marco, log: Callable[[str], None] = print) -> bool:
    """En «Asignación de producto» deja siempre «Producto más usado». False si no se pudo."""
    lista = marco.get_by_role("combobox", name=_ASIGNACION).first
    limite = time.monotonic() + ESPERA_ASIGNACION_S
    while True:
        try:
            if _MAS_USADO.match(lista.inner_text(timeout=2000)):
                log("      [OK]: Asignación de producto: «Producto más usado».")
                return True
            if lista.get_attribute("aria-expanded") != "true":
                lista.click(timeout=3000)
            marco.get_by_role("option", name=_MAS_USADO).locator("visible=true").first.click(timeout=3000)
        except Exception:
            pass  # La pantalla se estaba redibujando: se prueba de nuevo.
        if time.monotonic() > limite:
            log("      [AVISO]: No se pudo elegir «Producto más usado» en la asignación de producto.")
            return False
        page.wait_for_timeout(300)


def _resultado_importacion(marco) -> tuple[bool | None, str] | None:
    """La tabla de «Importación finalizada»: (True, …) si todos salieron «Exitosa»,
    (False, …) si ninguno, (None, …) si algunos. None mientras no terminó."""
    if not marco.get_by_text(re.compile(r"Importaci[oó]n finalizada", re.IGNORECASE)).count():
        return None
    filas = marco.locator("body").evaluate(
        """b => [...b.querySelectorAll('.ag-row')].map(f => ['numerodocumento', 'estado'].map(
          c => (f.querySelector(`[col-id="${c}"]`)?.innerText || '').split('\\n')[0].trim())).filter(f => f[1])"""
    )
    if not filas:
        return None  # la tabla todavía está cargando
    progreso = re.search(r"/\s*(\d+)", marco.locator(".nroProgreso").first.inner_text(timeout=2000))
    total = max(int(progreso[1]) if progreso else 0, len(filas))
    mal = [f"{numero}: {estado}" for numero, estado in filas if not re.match(r"exitos", estado, re.IGNORECASE)]
    if not mal and total == len(filas):
        return True, f"Importación finalizada: {total} de {total} con estado «Exitosa»."
    if len(mal) == total:
        return False, "Importación finalizada sin importar ninguno. " + "; ".join(mal)
    if mal:
        return None, "Importación finalizada con problemas en: " + "; ".join(mal)
    return None, f"Importación finalizada. Los primeros {len(filas)} de {total} salieron «Exitosa»: revisá el resto en Xubio."


def _poner_archivo(page: Page, entrada, ruta: str, a_mano: bool, log: Callable[[str], None]) -> None:
    """`a_mano`: por la ventana «Abrir» de Windows. Si no (Chrome oculto), directo al campo."""
    if a_mano:
        elegir_archivo(page, entrada, ruta, log=log)
    else:
        entrada.set_input_files(ruta)


def _tiene_archivo(entrada) -> bool:
    try:
        return bool(entrada.evaluate("el => el.files.length", timeout=1000))
    except Exception:
        return False


def preparar_importacion_arca(
    page: Page,
    operacion: str,
    ruta_zip: str,
    log: Callable[[str], None] = print,
    captura: str | None = None,
    a_mano: bool = False,
) -> dict:
    """Abre la importación de Mis Comprobantes de la operación, carga el .zip y, en
    Compras, elige «Producto más usado», sin confirmar. Devuelve {"archivo_cargado",
    "boton_importar_habilitado", "producto_asignado"}."""
    if operacion not in _IMPORTACION:
        raise ValueError(f"Operación desconocida: {operacion}")
    menu, listado, _ = _IMPORTACION[operacion]

    log(f"   -> Xubio: {menu} > {listado} > Acciones > Importar > Desde Mis Comprobantes (ARCA)...")
    try:
        page.get_by_role("button", name="Rechazarlas todas").click(timeout=1500)
    except Exception:
        pass
    page.locator("a:visible", has_text=re.compile(rf"^\s*{menu}\s*$")).first.click(timeout=10000)
    page.locator("a:visible", has_text=re.compile(rf"^\s*{listado}\s*$", re.IGNORECASE)).first.click(timeout=10000)
    page.mouse.move(0, 0)

    acciones = page.locator("button:visible, a:visible", has_text=re.compile(r"^\s*Acciones\s*$"))
    acciones.first.wait_for(timeout=config.PLAYWRIGHT_ESPERA_MS)
    acciones.first.click()
    page.locator("a:visible", has_text=re.compile(r"^\s*Importar\s*$")).first.click(timeout=10000)
    page.locator("li:visible", has_text=re.compile(r"Desde Mis Comprobantes", re.IGNORECASE)).first.click(timeout=10000)

    # El formulario vive en un iframe de app.xubio.com.
    page.wait_for_selector(_IFRAME_ARCA, timeout=config.PLAYWRIGHT_ESPERA_MS)
    marco = page.frame_locator(_IFRAME_ARCA)
    entrada = _abrir_formulario_nuevo(page, marco, log)
    _poner_archivo(page, entrada, ruta_zip, a_mano, log)

    nombre = os.path.basename(ruta_zip)
    cargado = False
    limite = time.monotonic() + 15
    while time.monotonic() < limite:
        if marco.get_by_text(nombre, exact=False).count() or _tiene_archivo(entrada):
            cargado = True
            break
        page.wait_for_timeout(250)
    if cargado:
        log(f"      [OK]: Archivo cargado: {nombre}")
    else:
        log(f"      [AVISO]: Xubio no muestra el archivo {nombre} como cargado.")
    producto = operacion != "Compras" or elegir_producto_mas_usado(page, marco, log)
    boton = marco.locator("button", has_text=re.compile(r"^\s*Importar\s*$")).first
    limite = time.monotonic() + 5
    while not (habilitado := bool(boton.count()) and boton.is_enabled()) and time.monotonic() < limite:
        page.wait_for_timeout(250)
    if captura:
        try:
            page.screenshot(path=captura)
        except Exception:
            pass
    if not habilitado:
        log("      [AVISO]: El botón «Importar» no se habilitó: revisá el archivo en la pantalla.")
    return {"archivo_cargado": cargado, "boton_importar_habilitado": habilitado, "producto_asignado": producto}


# Lo que dice Xubio después de «Importar». Nunca se vio la pantalla de resultado
# (no se puede probar sin importar de verdad), así que se reconoce por palabras,
# con cuidado: un «Archivo cargado correctamente» o «0 comprobantes importados» no
# es una importación, y si dice que importó algunos y rechazó otros hay que mirar.
_RESULTADO_OK = re.compile(
    r"import(?:aron|ó|ado|ados|ada|adas)\b|se (?:generaron|crearon|registraron)|importaci[oó]n (?:exitosa|finalizada|completa)",
    re.IGNORECASE,
)
_EXITO_SUELTO = re.compile(r"correctamente|con [ée]xito|exitos[ao]", re.IGNORECASE)
_HABLA_DE_IMPORTAR = re.compile(r"import|comprobante|registro|factura", re.IGNORECASE)
_SOLO_CARGA = re.compile(r"archivo\b.*\b(?:cargad|subid|seleccionad|adjuntad)", re.IGNORECASE)
_CERO = re.compile(
    r"\b0\s+(?:comprobantes?|registros?|facturas?)\b|import\w*\W{0,3}0\b|ning[uú]n (?:comprobante|registro)",
    re.IGNORECASE,
)
_ALGUNO = re.compile(
    r"\b[1-9]\d*\s+(?:comprobantes?|registros?|facturas?)\b|import\w*\W{0,3}[1-9]|\b[1-9]\d*\s+import",
    re.IGNORECASE,
)
_MAL_EN_CERO = re.compile(
    r"\b0\s+(?:con\s+)?(?:rechaz\w*|errore?s?|duplicad\w*|fallid\w*)|(?:rechaz\w*|errore?s?|duplicad\w*|fallid\w*)\W{0,3}0\b",
    re.IGNORECASE,
)
_RESULTADO_MAL = re.compile(
    r"\berror|no se pudo|no se pudieron|inv[aá]lid|rechaz|fall[oó]|ya (?:existe|fue|est[aá])|duplicad", re.IGNORECASE
)


def clasificar_respuesta(textos: list[str]) -> tuple[bool | None, str] | None:
    """De los carteles nuevos después de «Importar»: (True, texto) si importó,
    (False, texto) si no, (None, texto) si importó en parte o no queda claro, y
    None si todavía no hay nada que diga cómo terminó (se sigue esperando)."""
    for t in textos:
        ok = bool(_RESULTADO_OK.search(t)) or bool(_EXITO_SUELTO.search(t) and _HABLA_DE_IMPORTAR.search(t))
        # «0 rechazados» / «errores: 0» no es un problema.
        mal = bool(_RESULTADO_MAL.search(_MAL_EN_CERO.sub("", t)))
        if _SOLO_CARGA.search(t) and not re.search(r"import", t, re.IGNORECASE) and not mal:
            continue  # el aviso de que se cargó el archivo, no el resultado
        # «0 importados» es que no entró nada; «4 importados, 0 rechazados» no.
        if _CERO.search(t) and not _ALGUNO.search(t):
            return False, t
        if ok and mal:
            return None, t
        if mal:
            return False, t
        if ok:
            return True, t
    return None
# Si Xubio pide confirmar («¿Desea importar…?»), estos botones siguen adelante.
_CONFIRMAR = re.compile(r"^\s*(Aceptar|Confirmar|S[ií]|Continuar|Importar)\s*$", re.IGNORECASE)
ESPERA_RESULTADO_MS = 120_000

_JS_TEXTO_VISIBLE = r"""() => {
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const sel = '[role=alert], [role=dialog], mat-snack-bar-container, .modal, .alert, .toast, .notification, .swal2-popup, '
    + '[class*=mensaje], [class*=message], [class*=result], [class*=resultado], [class*=error], [class*=success], [class*=exito]';
  const textos = [];
  for (const el of document.querySelectorAll(sel)) {
    if (!visible(el)) continue;
    const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
    if (t && t.length < 600 && !textos.includes(t)) textos.push(t);
  }
  return textos;
}"""


def _textos_visibles(page: Page) -> list[str]:
    """Carteles visibles en la página y en sus iframes (el de la importación)."""
    textos: list[str] = []
    for marco in page.frames:
        try:
            for t in marco.evaluate(_JS_TEXTO_VISIBLE) or []:
                if t not in textos:
                    textos.append(t)
        except Exception:
            continue
    return textos


def _confirmar_si_pide(page: Page, log: Callable[[str], None]) -> bool:
    """Si después de «Importar» aparece un cuadro que pide confirmar, lo acepta (una vez)."""
    for marco in page.frames:
        try:
            dialogo = marco.locator("[role=dialog]:visible, .modal:visible, .swal2-popup:visible").first
            if not dialogo.count():
                continue
            boton = dialogo.locator("button:visible", has_text=_CONFIRMAR).first
            if boton.count() and boton.is_enabled():
                texto = (boton.inner_text(timeout=2000) or "").strip()
                boton.click(timeout=5000)
                log(f"      [INFO]: Xubio pidió confirmar: se apretó «{texto}».")
                return True
        except Exception:
            continue
    # Sin cuadro: un segundo paso dentro de la misma pantalla de importación
    # («Confirmar» debajo de la lista). «Importar» no, para no importar dos veces.
    for marco in page.frames:
        if "importacion" not in (marco.url or ""):
            continue
        try:
            boton = marco.locator("button:visible", has_text=_SEGUIR_EN_PANTALLA).first
            if boton.count() and boton.is_enabled():
                texto = (boton.inner_text(timeout=2000) or "").strip()
                boton.click(timeout=5000)
                log(f"      [INFO]: Xubio pidió un paso más: se apretó «{texto}».")
                return True
        except Exception:
            continue
    return False


_SEGUIR_EN_PANTALLA = re.compile(r"^\s*(Confirmar|Aceptar|Continuar|Finalizar)\s*$", re.IGNORECASE)


def _guardar_resultado(page: Page, log: Callable[[str], None]) -> None:
    """Captura y HTML de lo que mostró Xubio al importar (con capturas habilitadas)."""
    from datetime import datetime
    from pathlib import Path

    from .navegador import capturas_permitidas

    if not capturas_permitidas():
        return
    try:
        carpeta = Path(config.LOG_DIR) / "diagnostico"
        carpeta.mkdir(parents=True, exist_ok=True)
        sello = f"{datetime.now():%Y%m%d-%H%M%S}"
        page.screenshot(path=str(carpeta / f"xubio-importacion-{sello}.png"), full_page=True)
        partes = [page.content()] + [f.content() for f in page.frames[1:] if "importacion" in (f.url or "")]
        (carpeta / f"xubio-importacion-{sello}.html").write_text("\n<!-- iframe -->\n".join(partes), encoding="utf-8")
        log(f"      [INFO]: Captura de la importación guardada en {carpeta}")
    except Exception as exc:
        log(f"      [AVISO]: No se pudo guardar la captura de la importación: {exc}")


def importar_arca(
    page: Page,
    operacion: str,
    ruta_zip: str,
    log: Callable[[str], None] = print,
    espera_ms: int = ESPERA_RESULTADO_MS,
    a_mano: bool = False,
) -> dict:
    """El recorrido completo: carga el .zip, aprieta «Importar» y espera lo que
    contesta Xubio. Devuelve lo de `preparar_importacion_arca` más:

    - ``importado``: True (Xubio dijo que importó), False (dijo que no o dio
      error) o None (no se reconoció la respuesta: hay que mirar en Xubio).
    - ``mensaje``: lo que mostró Xubio.
    """
    salida = preparar_importacion_arca(page, operacion, ruta_zip, log=log, a_mano=a_mano)
    salida.update(importado=None, mensaje="")
    if not salida["boton_importar_habilitado"]:
        salida.update(importado=False, mensaje="Xubio no habilitó el botón «Importar» con este archivo.")
        return salida
    if not salida["producto_asignado"]:
        salida.update(importado=False, mensaje="No se pudo elegir «Producto más usado» en la asignación de producto: no se importó nada.")
        return salida

    marco = page.frame_locator(_IFRAME_ARCA)
    boton = marco.locator("button", has_text=re.compile(r"^\s*Importar\s*$")).first
    antes = set(_textos_visibles(page))
    # Un confirm() nativo también se acepta: la persona ya confirmó en la app.
    page.on("dialog", lambda d: d.accept())
    log("   -> Apretando «Importar» en Xubio...")
    boton.click(timeout=10000)

    confirmado = False
    limite = time.monotonic() + espera_ms / 1000
    nuevos: list[str] = []
    while time.monotonic() < limite:
        page.wait_for_timeout(700)
        nuevos = [t for t in _textos_visibles(page) if t not in antes]
        try:
            decision = _resultado_importacion(marco)
        except Exception:
            decision = None  # la pantalla se estaba redibujando
        decision = decision or clasificar_respuesta(nuevos)
        if decision is not None:
            salida.update(importado=decision[0], mensaje=decision[1])
            break
        if not confirmado and _confirmar_si_pide(page, log):
            confirmado = True
            antes |= set(nuevos)
    if salida["importado"] is None and not salida["mensaje"]:
        salida["mensaje"] = nuevos[0] if nuevos else "Xubio no mostró ningún mensaje después de «Importar»."
    _guardar_resultado(page, log)
    if salida["importado"]:
        log(f"      [OK]: Xubio importó el archivo: «{salida['mensaje']}»")
    elif salida["importado"] is False:
        log(f"      [ERROR]: Xubio no importó el archivo: «{salida['mensaje']}»")
    else:
        log(f"      [AVISO]: No se reconoció la respuesta de Xubio: «{salida['mensaje']}». Revisá en Xubio si se importó.")
    return salida


# «Acciones > Importar > Desde Excel» del listado de comprobantes: un cuadro de
# Xubio (FAFPopup) con el archivo .xls (formato 2003) y el botón «Importar».
_LISTADOS = {"Compras": "/NXV/compras/comprobantes-de-compra", "Ventas": "/NXV/ventas/comprobantes-de-venta"}
_JS_POPUPS = r"""() => {
  const visible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const textos = [];
  for (const el of document.querySelectorAll('.FAFPopup, #overDiv, [class*=Popup], [class*=popup]')) {
    if (!visible(el)) continue;
    const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
    if (t && t.length < 1500 && !textos.includes(t)) textos.push(t);
  }
  return textos;
}"""


def _carteles(page: Page) -> list[str]:
    textos = _textos_visibles(page)
    try:
        for t in page.evaluate(_JS_POPUPS) or []:
            if t not in textos:
                textos.append(t)
    except Exception:
        pass
    return textos


def abrir_importacion_excel(page: Page, operacion: str, ruta_xls: str, log: Callable[[str], None] = print, a_mano: bool = False) -> dict:
    """Abre «Importar > Desde Excel» de la operación y carga el .xls, sin importar."""
    if operacion not in _LISTADOS:
        raise ValueError(f"Operación desconocida: {operacion}")
    log(f"   -> Xubio: {operacion} > Comprobantes > Acciones > Importar > Desde Excel...")
    page.goto(urljoin("https://xubio.com", _LISTADOS[operacion]))
    try:
        page.get_by_role("button", name="Rechazarlas todas").click(timeout=1500)
    except Exception:
        pass
    acciones = page.locator("button:visible, a:visible", has_text=re.compile(r"^\s*Acciones\s*$"))
    acciones.first.wait_for(timeout=config.PLAYWRIGHT_ESPERA_MS)
    acciones.first.click()
    page.locator("a:visible", has_text=re.compile(r"^\s*Importar\s*$")).first.click(timeout=10000)
    page.locator("li:visible", has_text=re.compile(r"Desde Excel", re.IGNORECASE)).first.click(timeout=10000)
    entrada = page.locator("input[name='FILE_importar_xlsFile']").first
    entrada.wait_for(state="attached", timeout=config.PLAYWRIGHT_ESPERA_MS)
    _poner_archivo(page, entrada, ruta_xls, a_mano, log)
    log(f"      [OK]: Archivo cargado: {os.path.basename(ruta_xls)}")
    boton = page.locator("a[wdgname='AplicacionImportar']:visible").first
    return {"archivo_cargado": True, "boton_importar_habilitado": bool(boton.count())}


def importar_excel(
    page: Page,
    operacion: str,
    ruta_xls: str,
    log: Callable[[str], None] = print,
    espera_ms: int = ESPERA_RESULTADO_MS,
    a_mano: bool = False,
) -> dict:
    """Carga el .xls en «Importar desde Excel», aprieta «Importar» y lee la
    respuesta. Igual que `importar_arca`: ``importado`` True, False o None."""
    salida = abrir_importacion_excel(page, operacion, ruta_xls, log=log, a_mano=a_mano)
    salida.update(importado=None, mensaje="")
    if not salida["boton_importar_habilitado"]:
        salida.update(importado=False, mensaje="Xubio no mostró el botón «Importar».")
        return salida
    antes = set(_carteles(page))
    page.on("dialog", lambda d: d.accept())
    log("   -> Apretando «Importar» en Xubio...")
    page.locator("a[wdgname='AplicacionImportar']:visible").first.click(timeout=10000)
    limite = time.monotonic() + espera_ms / 1000
    nuevos: list[str] = []
    confirmado = False
    while time.monotonic() < limite:
        page.wait_for_timeout(700)
        nuevos = [t for t in _carteles(page) if t not in antes]
        decision = clasificar_respuesta(nuevos)
        if decision is not None:
            salida.update(importado=decision[0], mensaje=decision[1])
            break
        if not confirmado and _confirmar_si_pide(page, log):
            confirmado = True
            antes |= set(nuevos)
    if salida["importado"] is None and not salida["mensaje"]:
        salida["mensaje"] = nuevos[0] if nuevos else "Xubio no mostró ningún mensaje después de «Importar»."
    _guardar_resultado(page, log)
    if salida["importado"]:
        log(f"      [OK]: Xubio importó el Excel: «{salida['mensaje']}»")
    elif salida["importado"] is False:
        log(f"      [ERROR]: Xubio no importó el Excel: «{salida['mensaje']}»")
    else:
        log(f"      [AVISO]: No se reconoció la respuesta de Xubio: «{salida['mensaje']}». Revisá en Xubio si se importó.")
    return salida


# La lista de «Producto/Servicio» del comprobante nuevo: Xubio la pide a este
# selector, por operación, para la empresa activa (visto el 2026-11-27).
_SELECTOR_PRODUCTOS = (
    "https://core.xubio.com/NXV/selector?widgetID=Producto"
    "&backend=faf.dynamicform.ui.widgets.impl.selector.WidgetSelectorDiccionarioBackend"
    "&getData=1&reportSQL=&diccAlias={alias}"
)
_ALIAS_PRODUCTOS = {"Compras": "PRODUCTOCOMPRA", "Ventas": "PRODUCTOVENTA"}


def leer_productos(xml: str) -> list[dict]:
    """La respuesta del selector → [{"nombre", "codigo"}]. Los datos vienen como
    «id,nombre,código,barras;…» con las comas y los % escapados (%2C, %25)."""
    from urllib.parse import unquote

    m = re.search(r"<data><!\[CDATA\[(.*?)\]\]></data>", xml, re.DOTALL)
    productos: list[dict] = []
    vistos: set[str] = set()
    for fila in (m.group(1).split(";") if m else []):
        partes = fila.split(",")
        if len(partes) < 2:
            continue
        nombre = unquote(partes[1]).strip()
        codigo = unquote(partes[2]).strip() if len(partes) > 2 else ""
        if nombre and nombre.lower() not in vistos:
            vistos.add(nombre.lower())
            productos.append({"nombre": nombre, "codigo": "" if codigo == nombre else codigo})
    return productos


def productos_de_xubio(page: Page, operacion: str) -> list[dict]:
    """Los productos que Xubio ofrece en el comprobante de la operación, en la empresa activa."""
    if operacion not in _ALIAS_PRODUCTOS:
        raise ValueError(f"Operación desconocida: {operacion}")
    respuesta = page.request.post(
        _SELECTOR_PRODUCTOS.format(alias=_ALIAS_PRODUCTOS[operacion]),
        data="<root><userDataValues/></root>",
        headers={"Content-Type": "text/xml; charset=UTF-8"},
        timeout=30000,
    )
    if not respuesta.ok:
        raise RuntimeError(f"Xubio no devolvió los productos de {operacion} (HTTP {respuesta.status}).")
    return leer_productos(respuesta.text())


# Proveedores y percepciones: el mismo selector, con otro diccionario. SIN CONFIRMAR
# contra Xubio (los alias de productos se vieron el 2026-11-27; estos no): se prueban
# en orden y, si ninguno contesta, la lista queda vacía y la revisión avisa que no se
# pudo revisar, en vez de dar los nombres por buenos.
_ALIAS_PROVEEDORES = ("PROVEEDOR",)
_ALIAS_PERCEPCIONES = ("PERCEPCIONCOMPRA", "PERCEPCION", "IMPUESTOPERCEPCION")


def _filas_selector(page: Page, widget: str, alias: str) -> list[list[str]]:
    from urllib.parse import unquote

    url = _SELECTOR_PRODUCTOS.replace("widgetID=Producto", f"widgetID={widget}").format(alias=alias)
    respuesta = page.request.post(url, data="<root><userDataValues/></root>",
                                  headers={"Content-Type": "text/xml; charset=UTF-8"}, timeout=30000)
    if not respuesta.ok:
        return []
    m = re.search(r"<data><!\[CDATA\[(.*?)\]\]></data>", respuesta.text(), re.DOTALL)
    return [[unquote(p).strip() for p in fila.split(",")] for fila in (m.group(1).split(";") if m else []) if fila]


def leer_proveedores(filas: list[list[str]]) -> list[dict]:
    """[id, nombre, …, CUIT, …] → [{"nombre", "cuit"}]: el CUIT es el campo de 11 dígitos."""
    salida, vistos = [], set()
    for partes in filas:
        if len(partes) < 2 or not partes[1]:
            continue
        cuit = next((re.sub(r"\D", "", p) for p in partes[2:] if len(re.sub(r"\D", "", p)) == 11), "")
        if (partes[1], cuit) not in vistos:
            vistos.add((partes[1], cuit))
            salida.append({"nombre": partes[1], "cuit": cuit})
    return salida


def proveedores_de_xubio(page: Page, log: Callable[[str], None] = print) -> list[dict]:
    for alias in _ALIAS_PROVEEDORES:
        if proveedores := leer_proveedores(_filas_selector(page, "Proveedor", alias)):
            return proveedores
    log("      [AVISO]: Xubio no devolvió la lista de proveedores.")
    return []


def percepciones_de_xubio(page: Page, log: Callable[[str], None] = print) -> list[dict]:
    for alias in _ALIAS_PERCEPCIONES:
        filas = _filas_selector(page, "Percepcion", alias)
        if nombres := list(dict.fromkeys(p[1] for p in filas if len(p) > 1 and p[1])):
            return [{"nombre": n} for n in nombres]
    log("      [AVISO]: Xubio no devolvió la lista de percepciones.")
    return []


class SesionXubio:
    """Una sesión de Chrome ya logueada en Xubio.

    Se abre una vez por job. Cambiar de empresa no vuelve a loguear: solo usa el
    selector de compañía. Se debe usar desde el hilo que la creó.
    """

    def __init__(
        self,
        usuario: str,
        password: str,
        log: Callable[[str], None] = print,
        playwright=None,
        visible: bool | None = None,
    ) -> None:
        self.usuario = usuario or ""
        # None = lo que diga la configuración (oculto por defecto).
        self._visible = visible
        # Con la ventana a la vista en Windows, el archivo se elige en el explorador.
        self._a_mano = os.name == "nt" and not oculto(visible)
        self._fuente_pass, self._pass_jit = como_fuente(password)
        self.log = log
        # Playwright sync admite uno solo por hilo: si viene de afuera, no es nuestro.
        self._pw_ajeno = playwright
        self._pw = None
        self._browser = None
        self._context = None
        self._page: Page | None = None
        self._matar_popup = None
        self.url_empresa: str | None = None

    def abrir(self) -> "SesionXubio":
        if self._browser is not None:
            return self
        self._pw = self._pw_ajeno or sync_playwright().start()
        try:
            self._browser = lanzar(self._pw, visible=self._visible)
            self._context = nuevo_contexto(self._browser, self.log, accept_downloads=True)
            self._page = self._context.new_page()
            self._matar_popup = crear_matar_popup(self._page)
            login_xubio(
                self._page,
                self.usuario,
                (self._fuente_pass, self._pass_jit),
                self._matar_popup,
                log=self.log,
            )
        except Exception:
            self.cerrar()
            raise
        return self

    def cerrar(self) -> None:
        try:
            if self._browser is not None:
                self._browser.close()
        finally:
            if not self._pass_jit:
                self._fuente_pass().borrar()
            self._browser = None
            self._context = None
            self._page = None
            self._matar_popup = None
            if self._pw is not None and self._pw is not self._pw_ajeno:
                try:
                    self._pw.stop()
                except Exception:
                    pass
                self._pw = None

    def __enter__(self) -> "SesionXubio":
        return self.abrir()

    def __exit__(self, *exc) -> None:
        self.cerrar()

    def cambiar_empresa(self, nombre_cliente: str) -> str | None:
        """Cambia a la empresa y devuelve su link de Xubio (para «Corregir en Xubio»)."""
        if self._page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")
        cambiar_empresa(
            self._page, nombre_cliente, self._matar_popup, log=self.log
        )
        try:
            self.url_empresa = enlace_empresa(self._page, nombre_cliente)
        except Exception:
            self.url_empresa = None
        return self.url_empresa

    def preparar_importacion_arca(self, operacion: str, ruta_zip: str, captura: str | None = None) -> dict:
        """En la empresa activa: abre «Importar desde Mis Comprobantes (ARCA)» y
        carga el .zip, sin confirmar."""
        if self._page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")
        return preparar_importacion_arca(self._page, operacion, ruta_zip, log=self.log, captura=captura, a_mano=self._a_mano)

    def productos(self, operacion: str) -> list[dict]:
        """En la empresa activa: la lista de Producto/Servicio de Compras o Ventas."""
        if self._page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")
        return productos_de_xubio(self._page, operacion)

    def proveedores(self) -> list[dict]:
        """En la empresa activa: los proveedores con su CUIT (vacío si Xubio no los devolvió)."""
        if self._page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")
        return proveedores_de_xubio(self._page, log=self.log)

    def percepciones(self) -> list[dict]:
        """En la empresa activa: las percepciones e impuestos de compras (vacío si no las devolvió)."""
        if self._page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")
        return percepciones_de_xubio(self._page, log=self.log)

    def preparar_importacion_excel(self, operacion: str, ruta_xls: str) -> dict:
        """En la empresa activa: abre «Importar > Desde Excel» y carga el .xls, sin importar."""
        if self._page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")
        return abrir_importacion_excel(self._page, operacion, ruta_xls, log=self.log, a_mano=self._a_mano)

    def importar_excel(self, operacion: str, ruta_xls: str) -> dict:
        """En la empresa activa: «Importar > Desde Excel» con el .xls, aprieta «Importar»."""
        if self._page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")
        return importar_excel(self._page, operacion, ruta_xls, log=self.log, a_mano=self._a_mano)

    def importar_arca(self, operacion: str, ruta_zip: str) -> dict:
        """En la empresa activa: carga el .zip en «Importar desde Mis Comprobantes
        (ARCA)», aprieta «Importar» y devuelve lo que contestó Xubio."""
        if self._page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")
        return importar_arca(self._page, operacion, ruta_zip, log=self.log, a_mano=self._a_mano)

    def descargar(
        self,
        nombre_cliente: str,
        fecha_desde: str,
        fecha_hasta: str,
        hacer_ventas: bool,
        hacer_compras: bool,
        ruta_descarga: str,
    ) -> BotResult:
        resultado = BotResult()
        if self._page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")

        f_desde_limpia = fecha_desde.replace("/", "-")
        f_hasta_limpia = fecha_hasta.replace("/", "-")
        os.makedirs(ruta_descarga, exist_ok=True)

        for tipo, url, selector, hacer in (
            ("Ventas", "/NXV/impuestos/libro-iva-ventas", "#libro-iva-ventas", hacer_ventas),
            ("Compras", "/NXV/impuestos/libro-iva-compras", "#libro-iva-compras", hacer_compras),
        ):
            if not hacer:
                continue
            try:
                ruta = procesar_informe_individual(
                    self._page,
                    tipo,
                    url,
                    selector,
                    nombre_cliente,
                    fecha_desde,
                    fecha_hasta,
                    f_desde_limpia,
                    f_hasta_limpia,
                    ruta_descarga,
                    log=self.log,
                )
            except Exception as e:
                self.log(f"      [ERROR]: Falló extracción Xubio {tipo}: {e}")
                resultado.errores.append(
                    {
                        "code": getattr(e, "code", "bot_error"),
                        "mensaje": str(e),
                        "paso": "xubio",
                        "detalle": {"tipo": tipo, "cliente": nombre_cliente},
                    }
                )
                continue

            if ruta:
                resultado.archivos.append(ruta)

        resultado.sin_datos = not resultado.archivos and not resultado.errores
        return resultado


def ejecutar_extraccion(
    usuario,
    password,
    nombre_cliente,
    cliente_url,
    fecha_desde,
    fecha_hasta,
    hacer_ventas,
    hacer_compras,
    ruta_descarga,
    log: Callable[[str], None] = print,
) -> BotResult:
    """Descarga los libros IVA pedidos en una sesión propia.

    Se mantiene por compatibilidad (app de escritorio y tests). El pipeline web
    reutiliza `SesionXubio` para no repetir el login por cliente.
    """
    with SesionXubio(usuario, password, log=log) as sesion:
        sesion.cambiar_empresa(nombre_cliente)
        return sesion.descargar(
            nombre_cliente,
            fecha_desde,
            fecha_hasta,
            hacer_ventas,
            hacer_compras,
            ruta_descarga,
        )
