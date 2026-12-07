"""API que consume el frontend Angular.

Mantiene el contrato del módulo web (clientes sin clave, ajustes, ejecuciones con
pasos por cliente y pausa, descarga por archivo) sobre nuestro backend: los bots
y las sesiones son los mismos de `backend/app`, y los datos siguen en
`config.json` / `xubio_credenciales.json`.

Las rutas `/api/jobs` siguen existiendo para uso programático.
"""

from __future__ import annotations

import base64
import binascii
import io
import re
import time
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, ConfigDict, Field

from ...auditor.csv_arca import (
    PREFIJO_CSV,
    convertir_auxiliares,
    datos_del_nombre,
    excel_de,
    filas_para_mostrar,
    leer_faltantes_de_control,
    libro_sin_arca,
)
from ...bots.navegador import chrome_disponible
from ...core import acceso_clientes, config, dialogos, ingreso, pegado
from ...core.controles import resumen_controles
from ...core.storage import ClientesRepository, CredencialesXubioRepository
from ...core.usuarios import Usuario, usuario_actual, usuario_por_defecto
from ...extraccion import a_excel
from ...extraccion import servicio as extraccion_srv
from ...extraccion.modelo import Comprobante
from ...services import actualizacion as actualizacion_srv
from ...services import ejecuciones as ejecuciones_srv
from ...services import importacion_xubio as importacion_srv
from ...services import libros_propios as libros_propios_srv
from ...services import precarga as precarga_srv
from ...version import COMPILADO, VERSION, instalacion
from ..deps import exigir_acceso_clientes, get_clientes, get_credenciales_xubio

router = APIRouter(tags=["web"])


# --- Clientes -----------------------------------------------------------------


class DatosArca(BaseModel):
    model_config = ConfigDict(extra="allow")

    cuit_login: str = ""
    clave: str = ""
    cuit_representado: str = ""


class ClienteEntrada(BaseModel):
    model_config = ConfigDict(extra="allow")

    nombre: str = ""
    arca: DatosArca = Field(default_factory=DatosArca)


class RenombrarCliente(BaseModel):
    nuevo: str = ""


def _solo_digitos(texto: str) -> str:
    return re.sub(r"\D", "", texto or "")


def _faltantes(datos: dict) -> list[str]:
    arca = datos.get("arca") or {}
    falta = []
    if not str(arca.get("cuit_login") or "").strip():
        falta.append("CUIT de ingreso a ARCA")
    if not arca.get("tiene_clave"):
        falta.append("Clave fiscal")
    if not str(arca.get("cuit_representado") or "").strip():
        falta.append("CUIT representado")
    return falta


def _publico(nombre: str, datos: dict) -> dict:
    """Lo que ve el front: nunca la clave fiscal, solo el indicador."""
    arca = datos.get("arca") or {}
    salida = {
        "nombre": nombre,
        "arca": {
            "cuit_login": str(arca.get("cuit_login") or "").strip(),
            "cuit_representado": str(arca.get("cuit_representado") or "").strip(),
            "tiene_clave": bool(arca.get("tiene_clave")),
        },
        "faltantes": _faltantes(datos),
    }
    # Se conservan claves extra (AGIP, ARBA, categoría...) para la app de escritorio.
    for clave, valor in datos.items():
        if clave not in ("arca", "xubio", "nombre"):
            salida[clave] = valor
    return salida


def _combinar(previo: dict, body: ClienteEntrada) -> dict:
    arca_previo = previo.get("arca") or {}

    arca = {
        # `previo` es la vista pública: no trae `clave` ni `tiene_clave`.
        **{k: v for k, v in arca_previo.items() if k != "tiene_clave"},
        "cuit_login": _solo_digitos(body.arca.cuit_login)
        or str(arca_previo.get("cuit_login") or ""),
        "cuit_representado": _solo_digitos(body.arca.cuit_representado)
        or str(arca_previo.get("cuit_representado") or ""),
        # Una clave vacía al editar deja la que había (lo resuelve el repositorio).
        "clave": (body.arca.clave or "").strip(),
    }
    # Xubio no necesita datos por cliente: la empresa se elige por el nombre. Si hay
    # una dirección vieja en config.json (app de escritorio, DRLiqui) se deja como está.
    datos = dict(previo)
    datos.pop("nombre", None)
    datos.pop("faltantes", None)
    datos["arca"] = arca
    for clave, valor in (body.model_extra or {}).items():
        if clave != "xubio":
            datos[clave] = valor
    return datos


def _validar_nombre(nombre: str) -> str:
    nombre = (nombre or "").strip()
    if not nombre:
        raise HTTPException(
            status_code=422, detail={"mensaje": "Poné el nombre del cliente."}
        )
    if re.search(r'[\\/*?:"<>|]', nombre):
        raise HTTPException(
            status_code=422,
            detail={
                "mensaje": 'El nombre no puede tener \\ / * ? : " < > | '
                "(se usa como nombre de carpeta)."
            },
        )
    return nombre


# --- Contraseña de la sección Clientes ---------------------------------------------


class EntrarClientes(BaseModel):
    clave: str = ""


@router.get("/clientes/acceso")
def estado_acceso_clientes(
    x_clientes_token: str | None = Header(default=None),
) -> dict:
    return {
        "configurada": config.LOGIN or acceso_clientes.configurada(),
        "desbloqueado": acceso_clientes.autorizado(x_clientes_token),
    }


@router.post("/clientes/acceso")
def entrar_clientes(body: EntrarClientes) -> dict:
    try:
        token, vence, creada = acceso_clientes.entrar(body.clave)
    except acceso_clientes.AccesoDenegado as exc:
        raise HTTPException(
            status_code=exc.estado, detail={"mensaje": exc.mensaje}
        ) from None
    return {"token": token, "expira": int(vence), "creada": creada}


@router.delete("/clientes/acceso", status_code=status.HTTP_204_NO_CONTENT)
def salir_clientes(x_clientes_token: str | None = Header(default=None)) -> None:
    acceso_clientes.salir(x_clientes_token)


@router.post("/clientes/precargar", dependencies=[Depends(exigir_acceso_clientes)])
def precargar_clientes(
    repo: ClientesRepository = Depends(get_clientes),
) -> dict:
    """Agrega los clientes del estudio que falten (ver services/precarga.py)."""
    resultado = precarga_srv.precargar(repo).a_dict()
    resultado["clientes"] = [
        _publico(nombre, datos) for nombre, datos in repo.listar_publico().items()
    ]
    return resultado


@router.get("/clientes")
def listar_clientes(
    repo: ClientesRepository = Depends(get_clientes),
) -> list[dict]:
    return [
        _publico(nombre, datos)
        for nombre, datos in repo.listar_publico().items()
    ]


@router.post(
    "/clientes",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(exigir_acceso_clientes)],
)
def crear_cliente(
    body: ClienteEntrada,
    repo: ClientesRepository = Depends(get_clientes),
) -> dict:
    nombre = _validar_nombre(body.nombre)
    if repo.obtener_publico(nombre) is not None:
        raise HTTPException(
            status_code=409, detail={"mensaje": f"Ya hay un cliente llamado «{nombre}»."}
        )
    datos = _combinar({}, body)
    repo.guardar(nombre, datos)
    return _publico(nombre, repo.obtener_publico(nombre) or {})


@router.get("/clientes/{nombre}")
def obtener_cliente(
    nombre: str, repo: ClientesRepository = Depends(get_clientes)
) -> dict:
    datos = repo.obtener_publico(nombre)
    if datos is None:
        raise HTTPException(
            status_code=404, detail={"mensaje": f"No existe el cliente «{nombre}»."}
        )
    return _publico(nombre, datos)


@router.put("/clientes/{nombre}", dependencies=[Depends(exigir_acceso_clientes)])
def editar_cliente(
    nombre: str,
    body: ClienteEntrada,
    repo: ClientesRepository = Depends(get_clientes),
) -> dict:
    previo = repo.obtener_publico(nombre)
    if previo is None:
        raise HTTPException(
            status_code=404, detail={"mensaje": f"No existe el cliente «{nombre}»."}
        )
    nuevo = _validar_nombre(body.nombre or nombre)
    datos = _combinar(previo, body)
    if nuevo != nombre:
        if repo.obtener_publico(nuevo) is not None:
            raise HTTPException(
                status_code=409,
                detail={"mensaje": f"Ya hay un cliente llamado «{nuevo}»."},
            )
        repo.renombrar(nombre, nuevo)
    repo.guardar(nuevo, datos)
    return _publico(nuevo, repo.obtener_publico(nuevo) or {})


@router.post(
    "/clientes/{nombre}/renombrar", dependencies=[Depends(exigir_acceso_clientes)]
)
def renombrar_cliente(
    nombre: str,
    body: RenombrarCliente,
    repo: ClientesRepository = Depends(get_clientes),
) -> dict:
    nuevo = _validar_nombre(body.nuevo)
    if nuevo != nombre and repo.obtener_publico(nuevo) is not None:
        raise HTTPException(
            status_code=409, detail={"mensaje": f"Ya hay un cliente llamado «{nuevo}»."}
        )
    try:
        repo.renombrar(nombre, nuevo)
    except Exception as exc:
        raise HTTPException(status_code=404, detail={"mensaje": str(exc)}) from exc
    return _publico(nuevo, repo.obtener_publico(nuevo) or {})


@router.delete(
    "/clientes/{nombre}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(exigir_acceso_clientes)],
)
def borrar_cliente(
    nombre: str, repo: ClientesRepository = Depends(get_clientes)
) -> None:
    if not repo.eliminar(nombre):
        raise HTTPException(
            status_code=404, detail={"mensaje": f"No existe el cliente «{nombre}»."}
        )


# --- Controles (1er / 2do control) ------------------------------------------------


class ControlesRequest(BaseModel):
    clientes: list[str] = Field(default_factory=list)
    desde: str = ""  # DD/MM/AAAA


@router.post("/controles")
def controles(
    body: ControlesRequest,
    clientes: ClientesRepository = Depends(get_clientes),
) -> dict:
    """Por cliente y operación: cuántos controles hubo en el período y cuál sigue."""
    try:
        datetime.strptime(body.desde, "%d/%m/%Y")
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail={"mensaje": "Fecha «desde» inválida (DD/MM/AAAA)."}
        ) from exc
    existentes = clientes.listar_publico()
    salida: dict[str, dict] = {}
    for nombre in dict.fromkeys(body.clientes):
        if nombre not in existentes:
            continue
        salida[nombre] = {
            op.lower(): resumen_controles(config.OUTPUT_DIR, nombre, body.desde, op)
            for op in ("Ventas", "Compras")
        }
    return salida


# --- Convertir AUX ------------------------------------------------------------
#
# Pestaña aparte de los controles: se suben los AUX y vuelve, por cliente y
# período, un .zip con los CSV de Mis Comprobantes. No se guarda nada en disco.

MAX_AUX = 60
MAX_BYTES_AUX = 25 * 1024 * 1024


class ArchivoSubido(BaseModel):
    nombre: str = Field(min_length=1, max_length=260)
    contenido: str  # base64
    # Claves «CUIT|comprobante» que no se suben (destildadas en la pantalla del control).
    excluir: list[str] = Field(default_factory=list, max_length=5000)


class ConvertirAuxRequest(BaseModel):
    archivos: list[ArchivoSubido] = Field(min_length=1, max_length=MAX_AUX)


@router.post("/convertir-aux")
def convertir_aux(body: ConvertirAuxRequest) -> dict:
    """Pasa la hoja «Faltantes en Libro IVA» de cada AUX al CSV de Mis Comprobantes."""
    archivos: list[tuple[str, bytes]] = []
    excluir: dict[str, set[str]] = {}
    for a in body.archivos:
        if a.excluir:
            excluir[Path(a.nombre).name] = set(a.excluir)
        try:
            datos = base64.b64decode(a.contenido, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(status_code=422, detail={"mensaje": f"No se pudo leer «{a.nombre}»."}) from exc
        if len(datos) > MAX_BYTES_AUX:
            raise HTTPException(status_code=413, detail={"mensaje": f"«{a.nombre}» es demasiado grande."})
        archivos.append((a.nombre, datos))
    return {"resultados": _resultados_b64(convertir_auxiliares(archivos, excluir))}


def _resultados_b64(resultados: list[dict]) -> list[dict]:
    """Los .zip y el Excel de cada resultado, en base64 para el JSON."""
    def b64(archivo: dict) -> dict:
        return {"nombre": archivo["nombre"], "contenido": base64.b64encode(archivo["contenido"]).decode("ascii")}

    for r in resultados:
        r["zips"] = {op: b64(z) for op, z in r["zips"].items()}
        if r.get("excel"):
            r["excel"] = b64(r["excel"])
    return resultados


# --- Comprobantes desde PDF, fotos, CSV y planillas -----------------------------
#
# Mismo paso a Xubio que «Convertir AUX»: se extraen, la persona los revisa en la
# pantalla y /preparar devuelve el mismo ResultadoConversion (el .zip con el CSV
# de Mis Comprobantes) que después carga /convertir-aux/xubio.


class ArchivoComprobantes(BaseModel):
    nombre: str = Field(min_length=1, max_length=260)
    contenido: str  # base64


class ExtraerRequest(BaseModel):
    archivos: list[ArchivoComprobantes] = Field(min_length=1, max_length=MAX_AUX)


@router.post("/comprobantes/extraer")
def extraer_comprobantes(body: ExtraerRequest, clientes: ClientesRepository = Depends(get_clientes)) -> dict:
    """Lee los comprobantes de cada archivo y los devuelve normalizados para revisar.
    Los AUX del control vuelven marcados («aux») para que vayan por /convertir-aux."""
    archivos: list[tuple[str, bytes]] = []
    for a in body.archivos:
        if Path(a.nombre).suffix.lower() not in extraccion_srv.FORMATOS:
            raise HTTPException(status_code=422, detail={"mensaje": f"«{a.nombre}»: {extraccion_srv.NO_SOPORTADO}"})
        try:
            datos = base64.b64decode(a.contenido, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(status_code=422, detail={"mensaje": f"No se pudo leer «{a.nombre}»."}) from exc
        if len(datos) > MAX_BYTES_AUX:
            raise HTTPException(status_code=413, detail={"mensaje": f"«{a.nombre}» es demasiado grande."})
        archivos.append((a.nombre, datos))
    return extraccion_srv.extraer(archivos, clientes.listar_publico())


# --- Pasar a Excel: cualquier archivo a .xlsx, verificando lo leído ---------------


class LeerAExcelRequest(BaseModel):
    archivos: list[ArchivoComprobantes] = Field(min_length=1, max_length=20)
    # Para probar un motor solo con las imágenes (si no, OCR_MODE / FORCE_TESSERACT).
    motor: Literal["auto", "gemini", "paddle", "tesseract"] | None = None


@router.post("/a-excel/leer")
def leer_a_excel(body: LeerAExcelRequest) -> dict:
    """Lo leído de cada archivo (foto, captura, PDF, CSV, Excel), con la
    verificación, para revisarlo antes de armar el Excel."""
    lecturas: list[dict] = []
    for a in body.archivos:
        nombre = Path(a.nombre).name
        try:
            datos = base64.b64decode(a.contenido, validate=True)
        except (binascii.Error, ValueError):
            lecturas.append({"archivo": nombre, "error": f"No se pudo leer «{nombre}»."})
            continue
        if len(datos) > MAX_BYTES_AUX:
            lecturas.append({"archivo": nombre, "error": f"«{nombre}» es demasiado grande (más de 25 MB)."})
            continue
        try:
            lecturas.append(a_excel.leer(nombre, datos, body.motor).model_dump())
        except ValueError as exc:
            lecturas.append({"archivo": nombre, "error": str(exc)})
        except Exception as exc:  # que un archivo raro no corte los demás
            lecturas.append({"archivo": nombre, "error": f"No se pudo leer «{nombre}»: {exc}"})
    return {"lecturas": lecturas}


class LecturaRequest(BaseModel):
    lectura: a_excel.Lectura


@router.post("/a-excel/verificar")
def verificar_a_excel(body: LecturaRequest) -> dict:
    """La verificación otra vez, con lo que se corrigió en la pantalla."""
    return {"verificaciones": [v.model_dump() for v in a_excel.verificar(body.lectura)]}


class GenerarAExcelRequest(LecturaRequest):
    # Del panel «Para el estudio»: con esto la factura sale con las columnas de Xubio.
    operacion: Literal["Compras", "Ventas"] | None = None
    empresa: str = Field(default="", max_length=200)
    extras: a_excel.Extras | None = None


@router.post("/a-excel/generar")
def generar_a_excel(body: GenerarAExcelRequest, clientes: ClientesRepository = Depends(get_clientes)) -> dict:
    lectura = body.lectura
    lectura.verificaciones = a_excel.verificar(lectura)
    proveedor, conceptos = "", []
    if body.operacion and body.empresa:
        # Del maestro de Xubio del cliente: el proveedor con su nombre en Xubio (por CUIT)
        # y sus conceptos de percepción (para respetar los personalizados).
        from ...extraccion.conversor.revision_xubio import (
            catalogo_de,
            proveedor_de_xubio,
        )
        from ...services import productos_xubio as productos_srv

        maestro = productos_srv.guardados(body.empresa, clientes)
        conceptos = catalogo_de(maestro)
        if body.operacion == "Compras":
            proveedor = proveedor_de_xubio(lectura, maestro)
    contenido = a_excel.generar(lectura, body.operacion, body.extras, proveedor, conceptos)
    return {
        "nombre": a_excel.nombre_excel(lectura, body.operacion, body.empresa),
        "contenido": base64.b64encode(contenido).decode("ascii"),
    }


class ComprobanteParaXubio(BaseModel):
    lectura: a_excel.Lectura
    extras: a_excel.Extras | None = None


class GenerarVariosRequest(BaseModel):
    comprobantes: list[ComprobanteParaXubio] = Field(min_length=1, max_length=50)
    operacion: Literal["Compras", "Ventas"]
    empresa: str = Field(min_length=1, max_length=200)


@router.post("/a-excel/generar-varios")
def generar_varios_a_excel(body: GenerarVariosRequest, clientes: ClientesRepository = Depends(get_clientes)) -> dict:
    """Los comprobantes de una foto con varios tiques en un solo .xls de Xubio: una
    factura por cada uno (NUMERODECONTROL 1, 2, 3...), para subirlos de una vez."""
    from ...extraccion.conversor.revision_xubio import catalogo_de, proveedor_de_xubio
    from ...services import productos_xubio as productos_srv

    maestro = productos_srv.guardados(body.empresa, clientes)
    conceptos = catalogo_de(maestro)
    comprobantes = []
    for c in body.comprobantes:
        if c.lectura.tipo != "comprobante":
            raise HTTPException(status_code=422, detail={"mensaje": f"«{c.lectura.archivo}» no es un comprobante."})
        proveedor = proveedor_de_xubio(c.lectura, maestro) if body.operacion == "Compras" else ""
        comprobantes.append((c.lectura, c.extras, proveedor))
    contenido = a_excel.excel_importacion_varios(comprobantes, body.operacion, conceptos)
    return {
        "nombre": a_excel.nombre_excel_varios([c.lectura for c in body.comprobantes], body.operacion, body.empresa),
        "contenido": base64.b64encode(contenido).decode("ascii"),
    }


class VistaExcelRequest(BaseModel):
    nombre: str = Field(min_length=1, max_length=260)
    contenido: str = Field(min_length=1, max_length=40_000_000)  # base64 de lo que devolvió /a-excel/generar


@router.post("/a-excel/vista")
def ver_excel_armado(body: VistaExcelRequest) -> dict:
    """El Excel recién armado como tabla, para mirarlo antes de descargarlo."""
    from ...core import vista_archivo

    try:
        datos = base64.b64decode(body.contenido, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail={"mensaje": "No se pudo leer el Excel."}) from exc
    try:
        return vista_archivo.vista_de_datos(body.nombre, lambda: datos)
    except vista_archivo.SinVista as exc:
        raise HTTPException(status_code=415, detail={"mensaje": str(exc)}) from exc


class RevisarXubioRequest(LecturaRequest):
    operacion: Literal["Compras", "Ventas"]
    empresa: str = Field(min_length=1, max_length=200)
    extras: a_excel.Extras | None = None


@router.post("/a-excel/xubio/revisar")
def revisar_para_xubio(body: RevisarXubioRequest, clientes: ClientesRepository = Depends(get_clientes)) -> dict:
    """Dry-run antes de descargar o subir el .xls: número y tipo, y los nombres
    (proveedor por CUIT, productos y percepciones) contra lo que se trajo de Xubio."""
    from ...extraccion.conversor.revision_xubio import revisar
    from ...services import productos_xubio as productos_srv

    r = revisar(body.lectura, body.operacion, body.extras, productos_srv.guardados(body.empresa, clientes))
    return {"proveedor": r["proveedor"], "verificaciones": [v.model_dump() for v in r["verificaciones"]]}


class XubioAExcelRequest(LecturaRequest):
    operacion: Literal["Compras", "Ventas"]
    empresa: str = Field(min_length=1, max_length=200)


@router.post("/a-excel/xubio/preparar")
def preparar_xubio_a_excel(body: XubioAExcelRequest) -> dict:
    """El .zip para «Importar desde Mis Comprobantes (ARCA)» de Xubio. Solo lo arma:
    no abre Xubio (eso lo hace /convertir-aux/xubio con este .zip)."""
    from ...extraccion.conversor import xubio

    r = xubio.preparar(body.lectura, body.operacion, body.empresa)
    zip_ = r["zip"]
    return {
        "listo": r["listo"],
        "avisos": r["avisos"],
        "fila": r["fila"],
        "zip": {"nombre": zip_["nombre"], "contenido": base64.b64encode(zip_["contenido"]).decode("ascii")} if zip_ else None,
    }


@router.get("/a-excel/xubio/productos")
def productos_xubio(cliente: str, clientes: ClientesRepository = Depends(get_clientes)) -> dict:
    """Los productos de Xubio de la empresa (Compras y Ventas) que ya se trajeron."""
    from ...services import productos_xubio as productos_srv

    return productos_srv.guardados(cliente, clientes)


@router.get("/xubio/maestros/{cuit}")
def leer_maestro_xubio(cuit: str) -> dict:
    """El maestro de Xubio del cliente (proveedores, productos, percepciones) por su CUIT."""
    from ...services.maestros_xubio import limpiar_cuit
    from ...services.productos_xubio import maestros

    if not limpiar_cuit(cuit):
        raise HTTPException(status_code=422, detail={"mensaje": "El CUIT tiene que tener 11 dígitos."})
    return maestros.obtener(cuit).model_dump()


@router.put("/xubio/maestros/{cuit}", dependencies=[Depends(exigir_acceso_clientes)])
def guardar_maestro_xubio(cuit: str, body: dict) -> dict:
    """Reemplaza el maestro del cliente (para corregirlo a mano o cargarlo sin el bot)."""
    from pydantic import ValidationError

    from ...services.maestros_xubio import MaestroXubio, limpiar_cuit
    from ...services.productos_xubio import maestros

    if not limpiar_cuit(cuit):
        raise HTTPException(status_code=422, detail={"mensaje": "El CUIT tiene que tener 11 dígitos."})
    try:
        return maestros.guardar(cuit, MaestroXubio.model_validate(body)).model_dump()
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail={"mensaje": f"Maestro inválido: {str(exc)[:400]}"}) from exc


class TributosXubioRequest(BaseModel):
    empresa: str = Field(default="", max_length=200)
    descripciones: list[str] = Field(default_factory=list, max_length=200)


@router.post("/a-excel/xubio/tributos")
def tributos_xubio(body: TributosXubioRequest, clientes: ClientesRepository = Depends(get_clientes)) -> dict:
    """El catálogo de tributos de la empresa (fuente única de lo que se muestra y se
    exporta): `opciones` del desplegable y, para cada descripción leída, su concepto
    literal («» si no se reconoce y hay que elegirlo)."""
    from ...extraccion.conversor.percepciones import (
        opciones_tributo,
        resolver_tributo_xubio,
    )
    from ...extraccion.conversor.revision_xubio import catalogo_de
    from ...services import productos_xubio as productos_srv

    catalogo = catalogo_de(productos_srv.guardados(body.empresa, clientes)) if body.empresa else []
    return {
        "opciones": opciones_tributo(catalogo),
        "conceptos": [resolver_tributo_xubio(d[:200], catalogo) for d in body.descripciones],
    }


class ProductoXubioRequest(BaseModel):
    rubro: str = Field(default="", max_length=200)
    descripciones: list[str] = Field(default_factory=list, max_length=200)
    alicuotas: list[float] = Field(default_factory=list, max_length=200)
    lista: list[str] = Field(min_length=1, max_length=2000)


@router.post("/a-excel/xubio/elegir-producto")
def elegir_producto_xubio(body: ProductoXubioRequest) -> dict:
    """De la lista de Xubio de la empresa, el producto que corresponde a la factura
    (según su detalle y el rubro del emisor). Vacío si Gemini no está o no sabe."""
    from ...extraccion.conversor.rubro import elegir_producto

    return {"producto": elegir_producto(body.rubro, [d[:300] for d in body.descripciones], body.alicuotas, [p[:200] for p in body.lista])}


class ClienteXubioRequest(BaseModel):
    cliente: str = Field(min_length=1, max_length=200)


@router.post("/a-excel/xubio/productos")
def traer_productos_xubio(
    body: ClienteXubioRequest,
    clientes: ClientesRepository = Depends(get_clientes),
    creds: CredencialesXubioRepository = Depends(get_credenciales_xubio),
) -> dict:
    """Abre Xubio en la empresa y trae sus listas de Producto/Servicio."""
    from ...services import productos_xubio as productos_srv

    try:
        return productos_srv.traer(body.cliente, clientes, creds)
    except importacion_srv.ErrorImportacion as exc:
        raise HTTPException(status_code=exc.status, detail={"mensaje": exc.mensaje}) from exc


class SubirExcelXubioRequest(BaseModel):
    cliente: str = Field(min_length=1, max_length=200)
    operacion: Literal["Compras", "Ventas"]
    nombre: str = Field(default="", max_length=260)
    contenido: str = Field(min_length=1)  # base64 del .xls que devolvió /a-excel/generar


@router.post("/a-excel/xubio/subir")
def subir_excel_a_xubio(
    body: SubirExcelXubioRequest,
    clientes: ClientesRepository = Depends(get_clientes),
    creds: CredencialesXubioRepository = Depends(get_credenciales_xubio),
) -> dict:
    """Carga el .xls en Compras o Ventas > Acciones > Importar > Desde Excel y
    aprieta «Importar». La persona confirma antes, en la app."""
    try:
        datos = base64.b64decode(body.contenido, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail={"mensaje": "No se pudo leer el Excel."}) from exc
    try:
        return importacion_srv.subir_excel(body.cliente, body.operacion, body.nombre, datos, clientes, creds)
    except importacion_srv.ErrorImportacion as exc:
        raise HTTPException(status_code=exc.status, detail={"mensaje": exc.mensaje}) from exc


class PrepararRequest(BaseModel):
    comprobantes: list[Comprobante] = Field(min_length=1, max_length=5000)


@router.post("/comprobantes/preparar")
def preparar_comprobantes(body: PrepararRequest) -> dict:
    """Los comprobantes revisados, por cliente, como «Convertir AUX»: un .zip por operación."""
    return {"resultados": _resultados_b64(extraccion_srv.preparar(body.comprobantes))}


class CargarEnXubioRequest(BaseModel):
    cliente: str = Field(min_length=1)
    operacion: str
    zip: str  # base64 del .zip que devolvió /convertir-aux o /comprobantes/preparar
    # True: es el .zip que exportó ARCA en el control (csv-xubio): va sin tocar, con `nombre`.
    original: bool = False
    nombre: str | None = Field(default=None, max_length=300)


@router.post("/convertir-aux/xubio")
def cargar_en_xubio(
    body: CargarEnXubioRequest,
    clientes: ClientesRepository = Depends(get_clientes),
    creds: CredencialesXubioRepository = Depends(get_credenciales_xubio),
) -> dict:
    """Abre Xubio, va a «Importar desde Mis Comprobantes (ARCA)» de la operación,
    carga el archivo y aprieta «Importar». Devuelve lo que contestó Xubio."""
    try:
        datos = base64.b64decode(body.zip, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail={"mensaje": "No se pudo leer el .zip."}) from exc
    try:
        if body.original:
            return importacion_srv.subir_original(body.cliente, body.operacion, body.nombre or "", datos, clientes, creds)
        return importacion_srv.preparar(body.cliente, body.operacion, datos, clientes, creds)
    except importacion_srv.ErrorImportacion as exc:
        raise HTTPException(status_code=exc.status, detail={"mensaje": exc.mensaje}) from exc


# --- Mail «Consultar al cliente» -----------------------------------------------


@router.post("/mail/pegar", status_code=status.HTTP_202_ACCEPTED)
def pegar_mail() -> dict:
    """Aprieta Ctrl+V en Gmail cuando se abre (el mail con la tabla ya está copiado).

    Solo con el backend en esta PC: en un servidor no hay teclado que apretar.
    """
    _solo_local()
    if not pegado.pegar_en_gmail():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"mensaje": "El pegado automático solo funciona en Windows."},
        )
    return {"ok": True}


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


# --- Ejecuciones ---------------------------------------------------------------


class Pasos(BaseModel):
    arca: bool = True
    xubio: bool = True
    auditoria: bool = True


class CredencialXubio(BaseModel):
    usuario: str = ""
    clave: str = ""
    recordar: bool = False


class PedidoEjecucion(BaseModel):
    clientes: list[str]
    desde: str
    hasta: str
    ventas: bool = True
    compras: bool = False
    pasos: Pasos = Field(default_factory=Pasos)
    carpeta: str = ""
    xubio: CredencialXubio = Field(default_factory=CredencialXubio)
    # Clientes sin Xubio (MATERIALES SAN FERNANDO): {cliente: {"Compras": id, "Ventas": id}}
    # con los Libros IVA que se cargaron a mano en /libros-propios.
    libros: dict[str, dict[str, str]] = Field(default_factory=dict)
    # Período u operaciones distintos para algunos clientes: {cliente: {"desde",
    # "hasta", "ventas", "compras"}}; lo que no viene sale del pedido general.
    por_cliente: dict[str, dict[str, str | bool]] = Field(default_factory=dict)


class LibroPropioRequest(BaseModel):
    nombre: str = Field(min_length=1)
    contenido: str = Field(min_length=1)  # base64 del Excel o CSV


@router.post("/libros-propios")
def subir_libro_propio(body: LibroPropioRequest) -> dict:
    """El Libro IVA del sistema del cliente (los que no usan Xubio), para el
    próximo control. Devuelve el id que va en ``libros`` del pedido."""
    try:
        datos = base64.b64decode(body.contenido, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=422, detail={"mensaje": "No se pudo leer el archivo."}) from exc
    try:
        return libros_propios_srv.guardar(body.nombre, datos)
    except libros_propios_srv.LibroPropioInvalido as exc:
        raise HTTPException(status_code=422, detail={"mensaje": exc.mensaje}) from exc


class Respuesta(BaseModel):
    accion: str


def _http_error(exc: ejecuciones_srv.ErrorEjecucion) -> HTTPException:
    return HTTPException(status_code=exc.estado, detail={"mensaje": exc.mensaje})


@router.get("/ejecuciones")
def listar_ejecuciones() -> list[dict]:
    return ejecuciones_srv.listar()


@router.get("/ejecuciones/activa")
def ejecucion_activa() -> dict | None:
    ej = ejecuciones_srv.activa()
    return ej.resumen() if ej else None


@router.post("/ejecuciones", status_code=status.HTTP_201_CREATED)
def iniciar_ejecucion(
    pedido: PedidoEjecucion,
    usuario: Usuario = Depends(usuario_actual),
    clientes: ClientesRepository = Depends(get_clientes),
    creds: CredencialesXubioRepository = Depends(get_credenciales_xubio),
) -> dict:
    datos = pedido.model_dump()
    if config.LOGIN:
        datos["carpeta"] = ""  # en el servidor no se elige dónde escribir
    try:
        ej = ejecuciones_srv.iniciar(usuario.nombre, datos, clientes, creds)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    return ej.detalle()


@router.get("/ejecuciones/{ejecucion_id}")
def ver_ejecucion(ejecucion_id: str, log_desde: int = 0) -> dict:
    try:
        return ejecuciones_srv.obtener(ejecucion_id).detalle(log_desde)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc


@router.delete("/ejecuciones/{ejecucion_id}", status_code=status.HTTP_204_NO_CONTENT)
def eliminar_ejecucion(ejecucion_id: str) -> Response:
    """Solo del historial: los archivos que generó quedan en sus carpetas."""
    try:
        ejecuciones_srv.eliminar(ejecucion_id)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/ejecuciones/{ejecucion_id}/respuesta")
def responder_ejecucion(ejecucion_id: str, respuesta: Respuesta) -> dict:
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        ejecuciones_srv.responder_pausa(ej, respuesta.accion)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    return ej.resumen()


@router.post("/ejecuciones/{ejecucion_id}/cancelar")
def cancelar_ejecucion(ejecucion_id: str) -> dict:
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        ejecuciones_srv.cancelar(ej)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    return ej.resumen()


@router.get("/ejecuciones/{ejecucion_id}/clientes/{indice}/archivos/{nombre}")
def descargar_archivo_ejecucion(
    ejecucion_id: str, indice: int, nombre: str
) -> FileResponse:
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        archivo = ejecuciones_srv.ruta_archivo(ej, indice, nombre)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    return FileResponse(archivo, filename=archivo.name)


@router.get("/ejecuciones/{ejecucion_id}/clientes/{indice}/archivos/{nombre}/vista")
def ver_archivo_ejecucion(ejecucion_id: str, indice: int, nombre: str) -> dict:
    """El archivo como tabla (hojas y filas), para mirarlo sin descargarlo."""
    from ...core import vista_archivo

    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        archivo = ejecuciones_srv.ruta_archivo(ej, indice, nombre)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    try:
        return vista_archivo.vista(archivo)
    except vista_archivo.SinVista as exc:
        raise HTTPException(status_code=415, detail={"mensaje": str(exc)}) from exc


_AUX_CONTROL = re.compile(r"^(?:AUX - )?Control de facturas (Ventas|Compras)\b.*\.xlsx?$", re.IGNORECASE)


def _aux_activos(nombres: list[str]) -> dict[str, str]:
    """Por operación, el AUX que vale: el corregido («Aplicar cambios») si lo hay."""
    activos: dict[str, str] = {}
    for nombre in nombres:
        m = _AUX_CONTROL.match(nombre)
        if not m:
            continue
        op = m.group(1).capitalize()
        if op not in activos or ejecuciones_srv.es_corregido(nombre):
            activos[op] = nombre
    return activos


def _sin_total_cero(filas: list[dict]) -> list[dict]:
    """Un comprobante con total 0 no falta en ningún lado: no se muestra (también en
    los AUX armados antes de que el control los descartara)."""
    return [f for f in filas if not (isinstance(f.get("total"), (int, float)) and abs(f["total"]) <= 0.02)]


@router.get("/ejecuciones/{ejecucion_id}/clientes/{indice}/faltantes")
def faltantes_ejecucion(ejecucion_id: str, indice: int) -> dict:
    """Lo que no cruzó, tal como está en cada AUX del cliente:
    - «sin_libro»: partidas de ARCA no encontradas en el Libro IVA (hoja «Faltantes en
      Libro IVA …»; es lo mismo que sube «Subir a Xubio»).
    - «sin_arca»: partidas del Libro IVA no encontradas en ARCA (bloque al pie de la
      primera hoja).
    Cada uno: {«Compras»: [filas], …}."""
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        if not 0 <= indice < len(ej.clientes):
            raise ejecuciones_srv.ErrorEjecucion("Ese cliente no es de esta ejecución.", 404)
        salida: dict[str, dict[str, list[dict]]] = {"sin_libro": {}, "sin_arca": {}}
        for op, nombre in _aux_activos([a["nombre"] for a in ej.clientes[indice].archivos]).items():
            ruta = ejecuciones_srv.ruta_archivo(ej, indice, nombre)
            # Un AUX (o un bloque) ilegible no corta lo demás.
            try:
                salida["sin_libro"][op] = _sin_total_cero(filas_para_mostrar(ruta).get(op, []))
            except Exception:
                pass
            try:
                salida["sin_arca"][op] = _sin_total_cero(libro_sin_arca(ruta, op))
            except Exception:
                pass
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    return salida


@router.get("/ejecuciones/{ejecucion_id}/clientes/{indice}/faltantes-excel")
def faltantes_excel_ejecucion(ejecucion_id: str, indice: int, operacion: str | None = None) -> dict:
    """Las partidas de ARCA no encontradas en el Libro IVA en un .xlsx (una hoja por
    operación, columnas de «Mis Comprobantes»), para adjuntar al mail que le pide al
    cliente que las cargue. Con ``operacion``, solo esa. {nombre, contenido (base64)}."""
    if operacion is not None and operacion not in ("Ventas", "Compras"):
        raise HTTPException(status_code=422, detail={"mensaje": "Operación desconocida."})
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        if not 0 <= indice < len(ej.clientes):
            raise ejecuciones_srv.ErrorEjecucion("Ese cliente no es de esta ejecución.", 404)
        tablas = {}
        periodo = ""
        for op, nombre in _aux_activos([a["nombre"] for a in ej.clientes[indice].archivos]).items():
            if operacion and op != operacion:
                continue
            tabla = leer_faltantes_de_control(ejecuciones_srv.ruta_archivo(ej, indice, nombre), op)
            if len(tabla):
                tablas[op] = tabla
                periodo = periodo or datos_del_nombre(nombre)[1]
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    if not tablas:
        raise HTTPException(status_code=404, detail={"mensaje": "No hay partidas de ARCA no encontradas en el Libro IVA."})
    cliente = ej.clientes[indice].nombre
    nombre = f"{PREFIJO_CSV} - {cliente}" + (f" - {periodo}" if periodo else "") + ".xlsx"
    return {"nombre": nombre, "contenido": base64.b64encode(excel_de(tablas)).decode("ascii")}


class CsvXubioRequest(BaseModel):
    operacion: Literal["Ventas", "Compras"]
    # Ya no se usa: va el archivo de ARCA entero (queda por compatibilidad).
    excluir: list[str] = Field(default_factory=list, max_length=5000)


@router.post("/ejecuciones/{ejecucion_id}/clientes/{indice}/csv-xubio")
def csv_xubio_ejecucion(ejecucion_id: str, indice: int, body: CsvXubioRequest) -> dict:
    """«Subir a Xubio» desde un control: el .zip que exportó ARCA con «CSV» en ese
    control, tal cual (Xubio no acepta un archivo armado por la app). Devuelve un
    ResultadoConversion, como /convertir-aux, con ``zips[op].original = True``."""
    from ...auditor.csv_arca import filas_de_tabla

    op = body.operacion
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        if not 0 <= indice < len(ej.clientes):
            raise ejecuciones_srv.ErrorEjecucion("Ese cliente no es de esta ejecución.", 404)
        aux = _aux_activos([a["nombre"] for a in ej.clientes[indice].archivos]).get(op)
        rutas = ejecuciones_srv.originales_arca_de(ej, indice, op)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc

    cliente = ej.clientes[indice].nombre
    periodo = datos_del_nombre(aux)[1] if aux else None
    item: dict = {"cliente": cliente, "periodo": periodo, "archivos": [r.name for r in rutas], "partidas": {}, "filas": {}, "zips": {}, "excel": None, "avisos": [], "error": None}
    if len(rutas) > 1:
        item["error"] = (
            f"ARCA entregó el CSV de {op} en {len(rutas)} partes (el período se pidió en tramos). "
            "Subilas a Xubio a mano desde la carpeta del control: " + ", ".join(r.name for r in rutas)
        )
        return {"resultados": [item]}
    ruta = rutas[0]
    try:
        contenido = ruta.read_bytes()
        nombre = importacion_srv.nombre_original(ruta.name, contenido)
        with zipfile.ZipFile(io.BytesIO(contenido)) as z:
            (csv_adentro,) = [n for n in z.namelist() if n.lower().endswith(".csv")]
            comprobantes = sum(1 for linea in z.read(csv_adentro).splitlines()[1:] if linea.strip())
    except (importacion_srv.ErrorImportacion, zipfile.BadZipFile, ValueError, OSError) as exc:
        item["error"] = f"No se pudo leer el archivo de ARCA «{ruta.name}»: {getattr(exc, 'mensaje', exc)}"
        return {"resultados": [item]}

    item["partidas"][op] = comprobantes
    item["zips"][op] = {"nombre": nombre, "contenido": base64.b64encode(contenido).decode("ascii"), "original": True}
    if aux:
        tabla = leer_faltantes_de_control(ejecuciones_srv.ruta_archivo(ej, indice, aux), op)
        item["filas"][op] = filas_de_tabla(tabla, op)
        item["avisos"].append(
            f"{op}: va el archivo de ARCA completo, sin tocar: {comprobantes} comprobante(s) del período "
            f"({len(tabla)} no están en el Libro IVA)."
        )
    return {"resultados": [item]}


class BloqueHallazgo(BaseModel):
    """Un hallazgo tal como se ve en la ventana (lo arma el frontend)."""

    cliente: str = Field(default="", max_length=200)
    operacion: str = Field(default="", max_length=20)
    insignia: str = Field(default="", max_length=40)
    titulo: str = Field(default="", max_length=500)
    que_hacer: str = Field(default="", max_length=1000)
    detalle: str = Field(default="", max_length=5000)
    columnas: list[str] = Field(default_factory=list, max_length=60)
    filas: list[list[str | float | int | None]] = Field(default_factory=list, max_length=5000)


class HallazgosExcelRequest(BaseModel):
    cliente: str | None = Field(default=None, max_length=200)
    bloques: list[BloqueHallazgo] = Field(min_length=1, max_length=2000)


@router.post("/ejecuciones/{ejecucion_id}/hallazgos-excel")
def hallazgos_excel_ejecucion(ejecucion_id: str, pedido: HallazgosExcelRequest) -> dict:
    """Los hallazgos del control en un .xlsx, para guardarlos como registro: cada uno
    como se ve en la ventana, sin estilos. {nombre, contenido (base64)}."""
    from ...auditor.registro_hallazgos import excel_hallazgos

    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    desde, hasta = str(ej.parametros.get("desde") or ""), str(ej.parametros.get("hasta") or "")
    periodo = f"{desde} al {hasta}" if desde and hasta else desde or hasta
    mes = f"{hasta[3:5]}-{hasta[8:10]}" if len(hasta) == 10 else ""
    cliente = pedido.cliente
    nombre = "Hallazgos" + (f" - {cliente}" if cliente else "") + (f" - {mes}" if mes else "") + ".xlsx"
    contenido = excel_hallazgos([b.model_dump() for b in pedido.bloques], periodo)
    return {"nombre": nombre, "contenido": base64.b64encode(contenido).decode("ascii")}


class CambioElegido(BaseModel):
    """Un dato de ARCA para escribir en el Libro IVA (un par de «Error»)."""

    model_config = ConfigDict(populate_by_name=True)

    cliente: str = Field(min_length=1, max_length=200)
    operacion: str = Field(pattern="^(Ventas|Compras)$")
    campo: str = Field(pattern="^(letra|tipo|importe|cuit)$")
    # La CUIT y el comprobante como están en el Libro IVA (la fila a corregir).
    # Vacía en ventas a consumidor final (Xubio no siempre le pone CUIT).
    cuit: str = Field(default="", max_length=20)
    pv: int = Field(ge=0, le=99999)
    numero: int = Field(ge=0, le=99999999)
    comprobante: str = Field(default="", max_length=40)
    valor_arca: str | float = Field(alias="valorArca")


class AplicarCambiosRequest(BaseModel):
    cambios: list[CambioElegido] = Field(min_length=1, max_length=2000)


@router.post("/ejecuciones/{ejecucion_id}/aplicar-cambios")
def aplicar_cambios_ejecucion(
    ejecucion_id: str,
    pedido: AplicarCambiosRequest,
    _usuario: Usuario = Depends(usuario_actual),
) -> dict:
    """Escribe los datos de ARCA elegidos en el Libro IVA del control,
    vuelve a cruzar con ARCA sobre el mismo AUX y devuelve los hallazgos nuevos."""
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        return ejecuciones_srv.aplicar_cambios(ej, [c.model_dump() for c in pedido.cambios])
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc


class SubidoRequest(BaseModel):
    operacion: str = Field(pattern="^(Ventas|Compras)$")
    # «xubio»: lo importó el bot; «manual»: lo dijo la persona; null: deshacer.
    como: str | None = Field(default=None, pattern="^(xubio|manual)$")


@router.post("/ejecuciones/{ejecucion_id}/clientes/{indice}/subido")
def marcar_subido_ejecucion(
    ejecucion_id: str,
    indice: int,
    pedido: SubidoRequest,
    _usuario: Usuario = Depends(usuario_actual),
) -> dict:
    """Anota que los faltantes de esa operación ya se cargaron (o lo deshace)."""
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        return ejecuciones_srv.marcar_subido(ej, indice, pedido.operacion, pedido.como)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc


def _solo_local() -> None:
    """Las ventanas de Windows abren en la PC del backend: en un servidor no."""
    if not config.DIALOGOS_LOCALES:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"mensaje": "Guardar con ventana de Windows solo funciona con el backend en esta PC."},
        )


@router.get("/ejecuciones/{ejecucion_id}/clientes/{indice}/archivos.zip")
def descargar_zip_ejecucion(ejecucion_id: str, indice: int) -> Response:
    """Todos los archivos del cliente en un .zip con <Cliente>/<mmaaaa>/(Ventas|Compras)/."""
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        nombre, datos = ejecuciones_srv.zip_de_archivos(ej, indice)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc
    return Response(
        content=datos,
        media_type="application/zip",
        headers={"Content-Disposition": f"attachment; filename*=utf-8''{quote(nombre)}"},
    )


@router.post("/ejecuciones/{ejecucion_id}/clientes/{indice}/archivos/{nombre}/guardar")
def guardar_archivo_ejecucion(ejecucion_id: str, indice: int, nombre: str) -> dict:
    """Abre en la PC del servidor «Guardar como» y copia ahí ese archivo."""
    _solo_local()
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        ejecuciones_srv.ruta_archivo(ej, indice, nombre)  # que exista antes de abrir la ventana
        destino = dialogos.guardar_como(nombre)
        if destino is None:
            return {"cancelado": True}
        return ejecuciones_srv.guardar_archivo(ej, indice, nombre, destino)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc


@router.post("/ejecuciones/{ejecucion_id}/clientes/{indice}/exportar")
def exportar_archivos_ejecucion(ejecucion_id: str, indice: int, ventana: bool = True) -> dict:
    """«Descargar todos»: abre en la PC del servidor la ventana para elegir carpeta y
    copia los archivos a `<elegida>/<mmaaaa>/` (si se elige Descargas misma, a
    `<Descargas>/<Cliente>/<mmaaaa>/`). Si se cierra sin elegir, no se copia nada
    (`cancelado`). Con `ventana=false` van directo a Descargas, sin preguntar."""
    _solo_local()
    try:
        ej = ejecuciones_srv.obtener(ejecucion_id)
        ejecuciones_srv.archivos_del_cliente(ej, indice)  # que haya algo antes de abrir la ventana
        destino = None
        if ventana:
            destino = dialogos.elegir_carpeta("Elegí la carpeta donde guardar los archivos del control")
            if destino is None:
                return {"cancelado": True}
        return ejecuciones_srv.exportar_archivos(ej, indice, destino)
    except ejecuciones_srv.ErrorEjecucion as exc:
        raise _http_error(exc) from exc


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
