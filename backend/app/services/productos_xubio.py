"""Los productos/servicios, proveedores y percepciones de Xubio de cada empresa,
para el Conversor y la revisión previa del .xls.

El bot los trae (sin abrir ningún comprobante: los pide al mismo selector que usa
el formulario) y quedan en el maestro del cliente, por su CUIT
(services/maestros_xubio.py → data/xubio_maestros.json), para no abrir Xubio cada vez.
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime

from ..core.storage import ClientesRepository, CredencialesXubioRepository
from . import ejecuciones as ejecuciones_srv
from .credenciales import ServicioCredenciales
from .importacion_xubio import ErrorImportacion
from .maestros_xubio import XubioMaestrosService, como_listas, desde_bot

logger = logging.getLogger(__name__)
_bloqueo = threading.Lock()
maestros = XubioMaestrosService()


def guardados(cliente: str, clientes: ClientesRepository) -> dict:
    """Lo último traído de Xubio para el cliente: {Compras, Ventas, Proveedores,
    Percepciones, actualizado} (las listas que no se trajeron, vacías)."""
    return como_listas(maestros.del_cliente(cliente, clientes))


def traer(
    cliente: str,
    clientes: ClientesRepository,
    credenciales: CredencialesXubioRepository,
    log=logger.info,
) -> dict:
    """Abre Xubio (oculto), entra a la empresa del cliente y trae sus maestros."""
    from ..bots.xubio import SesionXubio

    if cliente not in clientes.listar_publico():
        raise ErrorImportacion(f"«{cliente}» no está en Clientes.", 404)
    if not (cuit := maestros.cuit_del_cliente(cliente, clientes)):
        raise ErrorImportacion(f"«{cliente}» no tiene CUIT en Clientes: cargalo para guardar sus datos de Xubio.", 422)
    if ejecuciones_srv.activa() is not None:
        raise ErrorImportacion("Hay un control en curso: esperá a que termine para usar Xubio.", 409)
    cred = ServicioCredenciales(clientes, credenciales).xubio()
    if not _bloqueo.acquire(blocking=False):
        raise ErrorImportacion("Ya se están trayendo los productos de Xubio: esperá un momento.", 409)
    try:
        with SesionXubio(cred.usuario, cred.clave, log=log, visible=False) as sesion:
            sesion.cambiar_empresa(cliente)
            datos = {op: sesion.productos(op) for op in ("Compras", "Ventas")}
            # Para la revisión previa del .xls; si fallan, quedan vacías (no frenan los productos).
            for clave, traer_lista in (("Proveedores", sesion.proveedores), ("Percepciones", sesion.percepciones)):
                try:
                    datos[clave] = traer_lista()
                except Exception as exc:
                    log(f"No se pudo traer {clave.lower()} de Xubio: {exc}")
                    datos[clave] = []
    except ErrorImportacion:
        raise
    except Exception as exc:
        raise ErrorImportacion(f"No se pudieron traer los productos de Xubio: {str(exc)[:300] or type(exc).__name__}", 502) from exc
    finally:
        _bloqueo.release()
    datos["actualizado"] = datetime.now().isoformat(timespec="seconds")
    nuevo = desde_bot(cliente, datos)
    # Si Xubio no devolvió proveedores o percepciones, quedan los que ya había (no se borran).
    anterior = maestros.obtener(cuit)
    nuevo.proveedores = nuevo.proveedores or anterior.proveedores
    nuevo.percepciones = nuevo.percepciones or anterior.percepciones
    return como_listas(maestros.guardar(cuit, nuevo))
