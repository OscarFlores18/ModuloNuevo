"""El auxiliar en blanco: el FO 04-01 del estudio, para hacer (o revisar) el control a mano.

Sale de la plantilla original (`plantillas/auxiliar-en-blanco.xlsx`), con su formato y
sus fórmulas en amarillo. Dos hojas: «Mis comprobantes» (datos desde la fila 7) y
«Xubio» (desde la fila 6). Lo único que cambia entre Ventas y Compras son los títulos.
"""

from __future__ import annotations

from pathlib import Path

from openpyxl import load_workbook

from ..core.archivos_excel import guardar_excel
from ..core.controles import limpiar_nombre, mes_anio

PREFIJO = "Auxiliar en blanco - "
PLANTILLA = Path(__file__).with_name("plantillas") / "auxiliar-en-blanco.xlsx"

# La plantilla es la de Compras: en Ventas la otra parte es el cliente.
_TITULOS_VENTAS = {
    "Mis comprobantes": {
        "A5": "Mis Comprobantes Emitidos - CUIT ",
        "G6": "Tipo Doc. Receptor", "H6": "Nro. Doc. Receptor", "I6": "Denominación Receptor",
    },
    "Xubio": {"D5": "Cliente"},
}


def nombre_auxiliar_blanco(operacion: str, fecha_desde: str, cliente: str) -> str:
    return f"{PREFIJO}{operacion} - {mes_anio(fecha_desde)} - {limpiar_nombre(cliente).rstrip('. ')}.xlsx"


def crear_auxiliar_blanco(ruta: Path | str, operacion: str) -> Path:
    """Deja en `ruta` el auxiliar en blanco de «Compras» o «Ventas»."""
    wb = load_workbook(PLANTILLA)
    if operacion == "Ventas":
        for hoja, titulos in _TITULOS_VENTAS.items():
            for celda, titulo in titulos.items():
                wb[hoja][celda] = titulo
    return guardar_excel(wb, ruta)
