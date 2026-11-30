"""Libros IVA cargados a mano para los clientes sin Xubio (ver ``core.libro_propio``).

Se guardan como .xlsx (aunque lleguen como .xls o .csv) hasta que el control los
copia a su carpeta con el nombre que espera la auditoría.
"""

from __future__ import annotations

import io
import re
import uuid
from pathlib import Path

import pandas as pd

from ..auditor.cruce_fo import columnas_libro_propio, fila_de_titulos_libro_propio
from ..core import config

EXTENSIONES = (".xlsx", ".xls", ".csv")
MAX_BYTES = 20_000_000


class LibroPropioInvalido(Exception):
    def __init__(self, mensaje: str) -> None:
        super().__init__(mensaje)
        self.mensaje = mensaje


def _carpeta() -> Path:
    carpeta = config.DATA_DIR / "libros_propios"
    carpeta.mkdir(parents=True, exist_ok=True)
    return carpeta


def _leer(nombre: str, contenido: bytes) -> pd.DataFrame:
    if nombre.lower().endswith(".csv"):
        for codificacion in ("utf-8-sig", "cp1252"):
            try:
                texto = contenido.decode(codificacion)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise LibroPropioInvalido(f"No se pudo leer «{nombre}».")
        separador = ";" if texto[:2000].count(";") > texto[:2000].count(",") else ","
        return pd.read_csv(io.StringIO(texto), header=None, sep=separador, dtype=object)
    return pd.read_excel(io.BytesIO(contenido), header=None)


def periodo_de_nombre(nombre: str) -> dict:
    """Lo que dice el nombre del archivo que exporta el sistema, por ejemplo
    «Libro IVA COMPRAS-msf-202611-al 24112026.xlsx»: operación «Compras» y
    período del 01/11/2026 al 24/11/2026. Lo que no se encuentra no viene."""
    import calendar
    from datetime import date

    base = Path(nombre or "").stem
    salida: dict = {}
    mayus = base.upper()
    if "COMPRA" in mayus and "VENTA" not in mayus:
        salida["operacion"] = "Compras"
    elif "VENTA" in mayus and "COMPRA" not in mayus:
        salida["operacion"] = "Ventas"

    hasta = None
    m_al = re.search(r"al\s*(\d{2})[-/.]?(\d{2})[-/.]?(\d{4})", base, re.IGNORECASE)
    if m_al:
        try:
            hasta = date(int(m_al.group(3)), int(m_al.group(2)), int(m_al.group(1)))
        except ValueError:
            hasta = None
    anio = mes = None
    for m in re.finditer(r"(?<!\d)(20\d{2})(0[1-9]|1[0-2])(?!\d)", base[: m_al.start()] if m_al else base):
        anio, mes = int(m.group(1)), int(m.group(2))
    if anio is None and hasta is not None:
        anio, mes = hasta.year, hasta.month
    if anio is None:
        return salida
    ultimo = date(anio, mes, calendar.monthrange(anio, mes)[1])
    if hasta is None or not (date(anio, mes, 1) <= hasta <= ultimo):
        hasta = ultimo
    salida["desde"] = f"01/{mes:02d}/{anio}"
    salida["hasta"] = hasta.strftime("%d/%m/%Y")
    return salida


def guardar(nombre: str, contenido: bytes) -> dict:
    """Valida que sea el Libro IVA del sistema del cliente y lo guarda.
    Devuelve ``{"id", "nombre", "filas"}`` y, si el nombre lo dice, ``operacion``,
    ``desde`` y ``hasta`` (ver `periodo_de_nombre`)."""
    nombre = Path(nombre or "libro.xlsx").name
    if not nombre.lower().endswith(EXTENSIONES):
        raise LibroPropioInvalido("El Libro IVA tiene que ser un Excel (.xlsx o .xls) o un .csv.")
    if not contenido:
        raise LibroPropioInvalido(f"«{nombre}» está vacío.")
    if len(contenido) > MAX_BYTES:
        raise LibroPropioInvalido(f"«{nombre}» es demasiado grande.")
    try:
        crudo = _leer(nombre, contenido)
    except LibroPropioInvalido:
        raise
    except Exception as exc:
        raise LibroPropioInvalido(f"No se pudo abrir «{nombre}»: ¿es el Excel del Libro IVA?") from exc
    fila = fila_de_titulos_libro_propio(crudo)
    if fila is None:
        raise LibroPropioInvalido(
            f"«{nombre}» no parece el Libro IVA del sistema del cliente: tiene que tener las "
            "columnas «Nro comprobante», «Importe Neto», «Iva 21»… como lo exporta el sistema."
        )
    tabla = crudo.iloc[fila + 1:].copy()
    tabla.columns = crudo.iloc[fila].tolist()
    try:
        columnas_libro_propio(tabla, nombre)
    except Exception as exc:
        raise LibroPropioInvalido(getattr(exc, "mensaje", str(exc))) from exc
    filas = int(tabla.dropna(how="all").shape[0])

    ident = uuid.uuid4().hex[:16]
    crudo.iloc[fila:].to_excel(_carpeta() / f"{ident}.xlsx", header=False, index=False)
    (_carpeta() / f"{ident}.nombre").write_text(nombre, encoding="utf-8")
    return {"id": ident, "nombre": nombre, "filas": filas, **periodo_de_nombre(nombre)}


def ruta(ident: str) -> Path | None:
    if not re.fullmatch(r"[0-9a-f]{16}", str(ident or "")):
        return None
    archivo = _carpeta() / f"{ident}.xlsx"
    return archivo if archivo.is_file() else None


def nombre_original(ident: str) -> str:
    try:
        return (_carpeta() / f"{ident}.nombre").read_text(encoding="utf-8").strip()
    except OSError:
        return ""
