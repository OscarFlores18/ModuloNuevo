"""Botón «Subir a Xubio» de la pestaña Subir a Xubio.

Usa la pestaña de Xubio que la persona tiene abierta en su Chrome (con
``MODULONUEVO_XUBIO_CHROME_ABIERTO=0``, y en el servidor, abre un Chrome propio e
inicia sesión), entra a la empresa del cliente y, en Compras/Ventas >
Comprobantes > Acciones > Importar > Desde Mis Comprobantes (ARCA), carga el .zip con el CSV de esa operación, aprieta «Importar» y lee lo que contesta Xubio. En la PC el archivo se deja en Descargas y se elige
desde ahí en la ventana «Abrir» de Windows, como a mano (`bots/explorador.py`); en
Compras se marca siempre «Producto más usado». El Chrome de la persona nunca se cierra; el propio del bot, sí
cuando la persona lo cierra o a los 15 minutos.

El Excel del Conversor (Importar > Desde Excel) frena antes de «Importar» en la PC. Con
``MODULONUEVO_XUBIO_IMPORTAR=0`` frenan los dos; con ``1`` el bot lo aprieta en los dos.
"""

from __future__ import annotations

import io
import logging
import os
import re
import tempfile
import threading
import zipfile
from pathlib import Path

from ..auditor.csv_arca import PREFIJO_CSV
from ..bots.explorador import guardar_en_descargas
from ..bots.xubio import SesionXubio
from ..bots.xubio_abierto import SesionXubioAbierta
from ..core import config
from ..core.storage import ClientesRepository, CredencialesXubioRepository
from . import ejecuciones as ejecuciones_srv
from .credenciales import ServicioCredenciales

logger = logging.getLogger(__name__)

# Login, empresa, carga del archivo y la importación (hasta 2 minutos).
ESPERA_RESULTADO_S = 360
VENTANA_ABIERTA_S = 15 * 60
# Importó bien: Chrome queda unos segundos con la respuesta de Xubio y se cierra.
VER_RESULTADO_S = 5
_en_curso = threading.Lock()


def importa_solo(accion: str = "importar_arca") -> bool:
    """¿El bot aprieta «Importar»? La variable manda (1 o 0) para todo. Sin ella, en Mis
    Comprobantes (ARCA) sí; el Excel del Conversor frena con el archivo cargado, salvo
    donde nadie ve el Chrome (el servidor)."""
    valor = os.getenv("MODULONUEVO_XUBIO_IMPORTAR", "").strip().lower()
    if valor:
        return valor in ("1", "true", "si", "sí", "yes")
    return accion == "importar_arca" or not (config.XUBIO_CHROME_ABIERTO or os.name == "nt")


class ErrorImportacion(Exception):
    def __init__(self, mensaje: str, status: int = 422):
        super().__init__(mensaje)
        self.mensaje = mensaje
        self.status = status


def csv_de_operacion(zip_bytes: bytes, operacion: str) -> tuple[str, bytes]:
    """Del .zip del cliente (Ventas y/o Compras), el CSV de esa operación."""
    try:
        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as z:
            for nombre in z.namelist():
                if Path(nombre).name.startswith(f"{PREFIJO_CSV} {operacion} "):
                    return Path(nombre).name, z.read(nombre)
    except zipfile.BadZipFile as exc:
        raise ErrorImportacion("El archivo no es un .zip válido.") from exc
    raise ErrorImportacion(f"El .zip no tiene el CSV de {operacion}.")


def zip_para_xubio(nombre_csv: str, contenido: bytes) -> bytes:
    """Como el .zip de ARCA: un solo CSV en la raíz (lo que pide Xubio)."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(nombre_csv, contenido)
    return buffer.getvalue()


def preparar(
    cliente: str,
    operacion: str,
    zip_bytes: bytes,
    clientes: ClientesRepository,
    credenciales: CredencialesXubioRepository,
    log=logger.info,
) -> dict:
    """Corre el bot hasta importar en Xubio. Devuelve el resultado o lanza
    ErrorImportacion. Si no quedó claro que importó, la ventana de Chrome queda
    abierta en otro hilo para que la persona revise."""
    _validar(cliente, operacion, clientes)
    nombre_csv, contenido = csv_de_operacion(zip_bytes, operacion)
    return _correr(cliente, operacion, f"{Path(nombre_csv).stem}.zip", zip_para_xubio(nombre_csv, contenido),
                   "importar_arca", clientes, credenciales, log)


def nombre_original(nombre: str, contenido: bytes) -> str:
    """El nombre con que se sube lo que exportó ARCA: el mismo que le puso ARCA. Solo
    los controles viejos lo guardaban renombrado («Mis comprobantes - … .csv»): ahí
    se recupera el de ARCA, que es el del CSV de adentro con .zip."""
    nombre = Path(nombre).name
    if nombre.lower().startswith("comprobantes_consulta_csv_"):
        return nombre
    try:
        with zipfile.ZipFile(io.BytesIO(contenido)) as z:
            adentro = [n for n in z.namelist() if n.lower().endswith(".csv")]
    except zipfile.BadZipFile as exc:
        raise ErrorImportacion("El archivo de ARCA no es un .zip válido: volvé a correr el control.") from exc
    if len(adentro) != 1:
        raise ErrorImportacion("El .zip de ARCA tiene que traer un solo CSV: volvé a correr el control.")
    return f"{Path(adentro[0]).stem}.zip"


def subir_original(
    cliente: str,
    operacion: str,
    nombre: str,
    contenido: bytes,
    clientes: ClientesRepository,
    credenciales: CredencialesXubioRepository,
    log=logger.info,
) -> dict:
    """El .zip que exportó ARCA en el control, sin abrirlo ni rearmarlo (Xubio no
    acepta otro), en «Importar desde Mis Comprobantes (ARCA)»."""
    _validar(cliente, operacion, clientes)
    return _correr(cliente, operacion, nombre_original(nombre, contenido), contenido,
                   "importar_arca", clientes, credenciales, log)


def subir_excel(
    cliente: str,
    operacion: str,
    nombre: str,
    xls: bytes,
    clientes: ClientesRepository,
    credenciales: CredencialesXubioRepository,
    log=logger.info,
) -> dict:
    """El .xls del Conversor (modelo de Xubio) en Compras o Ventas > Importar >
    Desde Excel, en la empresa del cliente. Como la carga de ARCA: frena antes
    de «Importar» (ver `importa_solo`)."""
    _validar(cliente, operacion, clientes)
    if not xls.startswith(bytes.fromhex("D0CF11E0")):
        raise ErrorImportacion("Xubio pide el Excel en formato 2003 (.xls): generalo de nuevo desde el Conversor.")
    nombre = Path(nombre).name or f"{operacion}.xls"
    if not nombre.lower().endswith(".xls"):
        nombre = f"{Path(nombre).stem}.xls"
    return _correr(cliente, operacion, nombre, xls, "importar_excel", clientes, credenciales, log)


def _validar(cliente: str, operacion: str, clientes: ClientesRepository) -> None:
    if operacion not in ("Ventas", "Compras"):
        raise ErrorImportacion("Operación inválida: Ventas o Compras.")
    if cliente not in clientes.listar_publico():
        raise ErrorImportacion(f"«{cliente}» no está en Clientes.", 404)
    if ejecuciones_srv.activa() is not None:
        raise ErrorImportacion("Hay un control en curso: esperá a que termine para usar Xubio.", 409)


def _correr(
    cliente: str,
    operacion: str,
    nombre_archivo: str,
    contenido: bytes,
    accion: str,
    clientes: ClientesRepository,
    credenciales: CredencialesXubioRepository,
    log,
) -> dict:
    # En el Chrome de la persona la sesión ya está iniciada: no hacen falta las credenciales.
    abierto = config.XUBIO_CHROME_ABIERTO
    cred = None if abierto else ServicioCredenciales(clientes, credenciales).xubio()

    # Se suelta el mismo objeto que se tomó (aunque después se reemplace el global).
    bloqueo = _en_curso
    if not bloqueo.acquire(blocking=False):
        raise ErrorImportacion("Ya hay una carga en Xubio en curso: esperá a que termine (o cerrá la ventana de Chrome que abrió el bot).", 409)

    try:
        en_descargas = os.name == "nt"
        if en_descargas:
            ruta_zip = guardar_en_descargas(nombre_archivo, contenido)
        else:
            ruta_zip = Path(tempfile.mkdtemp(prefix="xubio-importar-")) / nombre_archivo
            ruta_zip.write_bytes(contenido)
    except OSError as exc:
        # Sin esto el bloqueo quedaba tomado y ninguna carga más andaba hasta reiniciar.
        bloqueo.release()
        raise ErrorImportacion(f"No se pudo preparar el archivo para Xubio: {exc}", 500) from exc

    listo = threading.Event()
    salida: dict = {}
    registro: list[str] = []

    def anotar(m: str) -> None:
        registro.append(m)
        log(m)

    importar = importa_solo(accion)

    def nueva_sesion() -> SesionXubio:
        if abierto:
            return SesionXubioAbierta(log=anotar)
        # En la PC la ventana de Chrome siempre se ve: la persona mira cómo el bot
        # sube a Xubio. En el servidor de la página no hay pantalla: va oculto.
        return SesionXubio(cred.usuario, cred.clave, log=anotar, visible=True if os.name == "nt" else None)

    def borrar_archivo() -> None:
        if en_descargas:
            return  # queda en Descargas, como cualquier archivo que baja la persona
        try:
            ruta_zip.unlink(missing_ok=True)
            ruta_zip.parent.rmdir()
        except OSError:
            pass

    def trabajar() -> None:
        try:
            with nueva_sesion() as sesion:
                sesion.cambiar_empresa(cliente)
                if importar:
                    salida.update(getattr(sesion, accion)(operacion, str(ruta_zip)))
                else:
                    # Freno: el archivo queda cargado y «Importar» lo aprieta la persona.
                    preparar_accion = {"importar_arca": "preparar_importacion_arca", "importar_excel": "preparar_importacion_excel"}[accion]
                    salida.update(getattr(sesion, preparar_accion)(operacion, str(ruta_zip)))
                    salida.update(importado=None, frenado=True, mensaje=(
                        "Archivo cargado en Xubio. Revisalo en la ventana de Chrome y apretá «Importar»."
                        if salida.get("boton_importar_habilitado")
                        else "NO se subió: Xubio no habilitó «Importar». " + (
                            "El archivo quedó elegido en la pantalla, pero no se importó nada."
                            if salida.get("archivo_cargado")
                            else "El archivo tampoco quedó elegido en la pantalla."
                        )
                    ))
                    if not salida.get("producto_asignado", True):
                        salida["mensaje"] += " Falta elegir «Producto más usado» en la asignación de producto: el bot no lo encontró."
                    anotar(f"      [INFO]: {salida['mensaje']}")
                if abierto:
                    return  # el bot se desconecta y la pestaña queda como está
                listo.set()
                if salida.get("importado") is True:
                    # Que se alcance a ver lo que contestó Xubio antes de cerrar.
                    try:
                        sesion._page.wait_for_timeout(VER_RESULTADO_S * 1000)
                    except Exception:
                        pass
                else:
                    # Freno, error o respuesta dudosa: la ventana queda para que la persona mire.
                    try:
                        sesion._page.wait_for_event("close", timeout=VENTANA_ABIERTA_S * 1000)
                    except Exception:
                        pass
        except Exception as exc:
            salida["error"] = str(exc) or exc.__class__.__name__
        finally:
            if abierto and salida.get("frenado"):
                # Chrome lee el archivo recién cuando la persona aprieta «Importar».
                espera = threading.Timer(VENTANA_ABIERTA_S, borrar_archivo)
                espera.daemon = True
                espera.start()
            else:
                borrar_archivo()
            bloqueo.release()
            listo.set()

    try:
        threading.Thread(target=trabajar, name="xubio-importar", daemon=True).start()
    except RuntimeError:
        bloqueo.release()
        raise
    if not listo.wait(ESPERA_RESULTADO_S):
        raise ErrorImportacion("Xubio tardó demasiado en importar: revisá en Xubio si se importó antes de volver a subirlo.", 504)
    if "error" in salida:
        logger.warning("Subir a Xubio: %s", salida["error"])
        # Los textos son los del control; acá lo que toca es mirar Xubio y reintentar la subida.
        motivo = ejecuciones_srv._mensaje_de_error(salida["error"], "Xubio")
        motivo = re.sub("(v|V)olvé a correr el control", lambda m: "fijate en Xubio si se importó y volvé a intentar" if m[1] == "v" else "Fijate en Xubio si se importó y volvé a intentar", motivo)
        raise ErrorImportacion(f"No se pudo cargar en Xubio: {motivo}", 502)
    return {
        "cliente": cliente,
        "operacion": operacion,
        "archivo": ruta_zip.name,
        "archivo_cargado": bool(salida.get("archivo_cargado")),
        "boton_importar_habilitado": bool(salida.get("boton_importar_habilitado")),
        # True: Xubio dijo que importó · False: no importó · None: no se sabe (mirar en Xubio).
        "importado": salida.get("importado"),
        # True: el bot cargó el archivo y frenó antes de «Importar».
        "frenado": bool(salida.get("frenado")),
        "mensaje": salida.get("mensaje") or "",
        "log": registro[-8:],
    }
