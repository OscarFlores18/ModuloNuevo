"""«Subir a Xubio» en el Chrome que la persona ya tiene abierto.

El bot no abre su navegador ni inicia sesión: se conecta al Chrome de la PC
(depuración remota, que la persona habilita una vez en
``chrome://inspect/#remote-debugging``; Chrome pide permiso en cada conexión),
busca la pestaña de Xubio y hace ahí el mismo recorrido que `SesionXubio`.

Como es el navegador de la persona:
- no se instala el filtro de salida ni se cambian sus opciones (`no_defaults`),
- al terminar el bot se desconecta: la pestaña y Chrome quedan abiertos.
"""

from __future__ import annotations

from collections.abc import Callable

from playwright.sync_api import Page, sync_playwright

from ..core import config
from .xubio import SesionXubio
from .xubio_common import (
    _coincide,
    _empresa_activa,
    crear_matar_popup,
    enlace_empresa,
    es_url_de_xubio,
)

# La persona tiene que tocar «Permitir» en el cartel de Chrome.
ESPERA_PERMISO_MS = 60_000
PAGINA_PERMISO = "chrome://inspect/#remote-debugging"


class XubioAbiertoError(Exception):
    """No se pudo usar el Xubio de la persona. El mensaje dice qué hacer."""


def _mensaje_conexion(exc: Exception) -> str:
    texto = str(exc).lower()
    if "devtoolsactiveport" in texto or "econnrefused" in texto:
        return (
            "el bot no pudo entrar a tu Chrome. Fijate que Chrome esté abierto y que tenga el permiso "
            f"activado: en Chrome entrá a {PAGINA_PERMISO}, tildá «Allow remote debugging for this "
            "browser instance» y volvé a subirlo."
        )
    if "timeout" in texto or "403" in texto:
        return "Chrome no le dio permiso al bot. Volvé a subirlo y tocá «Permitir» en el cartel que muestra Chrome."
    primero = str(exc).splitlines()[0][:200] if str(exc) else type(exc).__name__
    return f"el bot no pudo conectarse a tu Chrome ({primero})."


def _adentro(page: Page) -> bool:
    """La pestaña es de Xubio y tiene la sesión iniciada (se ve la empresa)."""
    try:
        return es_url_de_xubio(page.url) and page.locator("#resaltarCompania").count() > 0
    except Exception:
        return False


def _a_la_vista(page: Page) -> bool:
    try:
        return page.evaluate("document.visibilityState") == "visible"
    except Exception:
        return False


def elegir_pestana(paginas: list[Page]) -> Page:
    """La pestaña de Xubio con la sesión iniciada; si hay varias, la que está a la vista."""
    de_xubio = [p for p in paginas if _adentro(p)]
    if not de_xubio:
        raise XubioAbiertoError(
            "no hay ninguna pestaña de Xubio con la sesión iniciada en tu Chrome. "
            "Abrí Xubio, ingresá con tu usuario y volvé a subirlo."
        )
    return next((p for p in de_xubio if _a_la_vista(p)), de_xubio[0])


class SesionXubioAbierta(SesionXubio):
    """La misma interfaz que `SesionXubio`, sobre la pestaña de Xubio de la persona."""

    def __init__(self, log: Callable[[str], None] = print, destino: str = "chrome") -> None:
        super().__init__("", "", log=log, visible=True)
        self._destino = destino

    def abrir(self) -> "SesionXubioAbierta":
        if self._browser is not None:
            return self
        self._pw = sync_playwright().start()
        try:
            self.log("   -> Conectando con tu Chrome (si pide permiso, tocá «Permitir»)...")
            try:
                self._browser = self._pw.chromium.connect_over_cdp(
                    self._destino, no_defaults=True, timeout=ESPERA_PERMISO_MS
                )
            except Exception as exc:
                raise XubioAbiertoError(_mensaje_conexion(exc)) from exc
            for contexto in self._browser.contexts:
                # Sin esto Playwright cierra solo los carteles de las demás pestañas.
                contexto.on("dialog", lambda _d: None)
            page = elegir_pestana([p for c in self._browser.contexts for p in c.pages])
            page.set_default_timeout(config.PLAYWRIGHT_ESPERA_MS)
            page.set_default_navigation_timeout(config.PLAYWRIGHT_ESPERA_MS)
            self._context, self._page = page.context, page
            self._mostrar(page)
            self._matar_popup = crear_matar_popup(page)
            self.log("      [OK]: Usando la pestaña de Xubio que tenés abierta.")
        except Exception:
            self.cerrar()
            raise
        return self

    def cerrar(self) -> None:
        """Se desconecta; no cierra ninguna pestaña. Si falla no importa: lo que
        contestó Xubio ya se leyó y no tiene que parecer que la carga salió mal."""
        try:
            super().cerrar()
        except Exception as exc:
            self.log(f"      [INFO]: Al desconectarse de Chrome: {exc}")

    def _mostrar(self, page: Page) -> None:
        """Trae la pestaña al frente. Además la mantiene activa aunque otra ventana
        la tape: tapada, Chrome deja de dibujarla y los clicks no avanzan."""
        page.bring_to_front()
        try:
            cdp = page.context.new_cdp_session(page)
            ventana = cdp.send("Browser.getWindowForTarget")
            if ventana["bounds"].get("windowState") == "minimized":
                cdp.send(
                    "Browser.setWindowBounds",
                    {"windowId": ventana["windowId"], "bounds": {"windowState": "normal"}},
                )
            cdp.send("Emulation.setFocusEmulationEnabled", {"enabled": True})
        except Exception as exc:
            self.log(f"      [INFO]: No se pudo traer Xubio al frente: {exc}")

    def cambiar_empresa(self, nombre_cliente: str) -> str | None:
        """Entra a la empresa por su link, aunque ya sea la activa: la pestaña puede
        estar en cualquier pantalla (o con la sesión vencida) y así arranca del inicio."""
        page = self._page
        if page is None:
            raise RuntimeError("La sesión de Xubio no está abierta.")
        if destino := enlace_empresa(page, nombre_cliente):
            page.goto(destino)
            try:
                page.wait_for_selector("#resaltarCompania", state="visible")
            except Exception as exc:
                raise XubioAbiertoError(
                    "se venció la sesión de Xubio en tu Chrome. Volvé a ingresar y subilo de nuevo."
                ) from exc
        url = super().cambiar_empresa(nombre_cliente)
        activa = _empresa_activa(page)
        if not _coincide(nombre_cliente, activa):
            raise XubioAbiertoError(
                f"Xubio quedó en la empresa «{activa or '?'}» y no en «{nombre_cliente}»: no se subió nada."
            )
        return url
