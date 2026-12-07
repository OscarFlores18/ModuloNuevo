"""Ajustes (Xubio, Gemini), actualización de la app, inicio de sesión y usuarios."""

from __future__ import annotations

import re
import time

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from ...bots.navegador import chrome_disponible
from ...core import config, ingreso
from ...core.storage import CredencialesXubioRepository
from ...core.usuarios import Usuario, usuario_actual, usuario_por_defecto
from ...services import actualizacion as actualizacion_srv
from ...services import ejecuciones as ejecuciones_srv
from ...version import COMPILADO, VERSION, instalacion
from ..deps import exigir_acceso_clientes, get_credenciales_xubio

router = APIRouter(tags=["web"])


# --- Ajustes -------------------------------------------------------------------


@router.get("/ajustes")
def ajustes(
    creds: CredencialesXubioRepository = Depends(get_credenciales_xubio),
) -> dict:
    datos = creds.obtener()
    return {
        "carpeta_salida": str(config.OUTPUT_DIR),
        "pausa_segundos": config.PAUSA_ENTRE_CLIENTES_S,
        "dialogos_locales": config.DIALOGOS_LOCALES,
        "chrome_instalado": chrome_disponible(),
        "version": VERSION,
        "compilado": COMPILADO,
        # Cambia en cada instalación o reinstalación: la ayuda se muestra una vez por cada una.
        "instalacion": instalacion(),
        "xubio": {
            "usuario": datos["user"],
            "tiene_clave": datos["tiene_pass"],
            "recordar": datos["recordar"],
            "del_servidor": False,
        },
    }


@router.delete(
    "/ajustes/xubio",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(exigir_acceso_clientes)],
)
def olvidar_xubio(
    creds: CredencialesXubioRepository = Depends(get_credenciales_xubio),
) -> None:
    creds.guardar("", "", False)


class ClaveGeminiEntrada(BaseModel):
    clave: str = Field(min_length=1)


def _estado_gemini() -> dict:
    """Si hay clave y de dónde sale; de la clave, solo los últimos 4 caracteres."""
    from ...extraccion import entorno, gemini

    actual = gemini.clave()
    return {
        "configurada": bool(actual),
        "final": actual[-4:] if len(actual) >= 8 else "",
        # «entorno»: viene de una variable de entorno, que manda sobre lo que se guarde acá.
        "origen": entorno.origen("GEMINI_API_KEY"),
    }


@router.get("/ajustes/gemini")
def estado_gemini() -> dict:
    return _estado_gemini()


@router.put("/ajustes/gemini", dependencies=[Depends(exigir_acceso_clientes)])
def guardar_gemini(body: ClaveGeminiEntrada) -> dict:
    """Prueba la clave con Google y la guarda en el .env de la carpeta de datos.
    Si no se pudo probar (sin internet), la guarda igual y lo avisa."""
    from ...extraccion import entorno, gemini

    nueva = body.clave.strip().strip("'\"")
    # Formato nuevo de AI Studio («AQ.…», con punto) y el viejo («AIza…»).
    if not re.fullmatch(r"[A-Za-z0-9_.\-]{20,300}", nueva):
        raise HTTPException(status_code=400, detail={"mensaje": "Eso no parece una clave de Gemini: copiala entera desde AI Studio."})
    aviso = ""
    try:
        gemini.probar_clave(nueva)
    except gemini.ClaveInvalida as exc:
        raise HTTPException(status_code=400, detail={"mensaje": str(exc)}) from exc
    except gemini.GeminiNoDisponible as exc:
        aviso = f"{exc} Se guardó igual, sin probar."
    entorno.guardar("GEMINI_API_KEY", nueva)
    return {**_estado_gemini(), "aviso": aviso}


@router.delete("/ajustes/gemini", dependencies=[Depends(exigir_acceso_clientes)])
def borrar_gemini() -> dict:
    from ...extraccion import entorno

    entorno.guardar("GEMINI_API_KEY", "")
    return _estado_gemini()


# --- Actualización de la app ----------------------------------------------------


@router.get("/actualizacion")
def buscar_actualizacion(forzar: bool = False) -> dict:
    """¿Hay una versión nueva en GitHub Releases? (sin internet: no hay)."""
    return actualizacion_srv.buscar(forzar=forzar)


@router.post("/actualizacion/instalar")
def instalar_actualizacion() -> dict:
    """Baja el instalador nuevo, lo ejecuta y cierra la app (se vuelve a abrir sola)."""
    try:
        return actualizacion_srv.instalar(hay_control_corriendo=ejecuciones_srv.activa() is not None)
    except actualizacion_srv.ErrorActualizacion as exc:
        raise HTTPException(status_code=exc.status, detail={"mensaje": exc.mensaje}) from exc


@router.get("/actualizacion/estado")
def estado_actualizacion() -> dict:
    return actualizacion_srv.estado()




# --- Identidad -----------------------------------------------------------------


class EntrarRequest(BaseModel):
    pase: str = Field(default="", max_length=8000)


class IngresarRequest(BaseModel):
    usuario: str = Field(max_length=200)
    clave: str = Field(max_length=200)


class UsuarioEntrada(BaseModel):
    nombre: str = Field(default="", max_length=120)
    perfil: str
    # Vacía: queda la que tenía.
    clave: str = Field(default="", max_length=200)
    activo: bool = True


@router.get("/sesion/modo")
def sesion_modo() -> dict:
    """Qué pantalla mostrar: con login (la web) o directo a la app (en la PC)."""
    return {"login": config.LOGIN, "contadorweb": config.LOGIN and bool(ingreso.secreto_contadorweb())}


@router.post("/sesion/ingresar")
def sesion_ingresar(body: IngresarRequest) -> dict:
    _con_login()
    return ingreso.entrar(body.usuario, body.clave)


@router.post("/sesion/salir", status_code=status.HTTP_204_NO_CONTENT)
def sesion_salir(request: Request) -> None:
    _con_login()
    ingreso.salir(request.headers.get("authorization", "").partition(" ")[2].strip())


def _con_login() -> None:
    if not config.LOGIN:
        raise HTTPException(status_code=404, detail={"mensaje": "Esta instalación no usa inicio de sesión."})


@router.get("/usuarios", dependencies=[Depends(_con_login)])
def listar_usuarios() -> list[dict]:
    return ingreso.listar_usuarios()


@router.put("/usuarios/{usuario}", dependencies=[Depends(_con_login)])
def guardar_usuario(usuario: str, body: UsuarioEntrada) -> list[dict]:
    """Crea o cambia un usuario (solo el administrador: ver ``ingreso.permitido``)."""
    ingreso.guardar_usuario(usuario, body.nombre, body.perfil, body.clave or None, body.activo)
    return ingreso.listar_usuarios()


@router.get("/yo")
def yo(usuario: Usuario = Depends(usuario_actual)) -> Usuario:
    return usuario


@router.post("/sesion/entrar")
def sesion_entrar(body: EntrarRequest) -> dict:
    """Canjea el pase de ContadorWeb por una sesión. En la PC, sin login, lo acepta sin más."""
    if not (body.pase or "").strip():
        raise HTTPException(
            status_code=422, detail={"mensaje": "Falta el pase de ContadorWeb."}
        )
    if config.LOGIN:
        return ingreso.entrar_con_pase(body.pase)
    usuario = usuario_por_defecto()
    return {
        "token": body.pase,
        "expira": int(time.time()) + 12 * 3600,
        "usuario": usuario.model_dump(),
    }
