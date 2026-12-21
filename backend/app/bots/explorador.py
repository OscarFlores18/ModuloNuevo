"""Elegir un archivo como lo hace una persona: Descargas y la ventana «Abrir» de Windows.

Conectado al Chrome de la persona, `set_input_files` de Playwright no elige el archivo
del disco: arma una copia en memoria dentro de la página. Acá se abre la ventana real
de Windows, se entra a Descargas y se elige el archivo, igual que a mano.

La ventana se maneja con mensajes de Windows (no con el teclado ni el mouse): anda
aunque la persona esté usando otra ventana, y en cualquier idioma.
"""

from __future__ import annotations

import os
import time
from collections.abc import Callable
from pathlib import Path

ESPERA_VENTANA_S = 15
_ID_NOMBRE = 1148  # «Nombre:» en la ventana «Abrir» de Windows
_ID_ABRIR = 1
_ID_CANCELAR = 2
_WM_SETTEXT, _WM_GETTEXTLENGTH, _WM_COMMAND, _BM_CLICK = 0x000C, 0x000E, 0x0111, 0x00F5


class ExploradorError(Exception):
    """No se pudo elegir el archivo en la ventana «Abrir»."""


def carpeta_descargas() -> Path:
    """La carpeta Descargas de Windows, aunque la hayan mudado de lugar."""
    try:
        import winreg

        clave = r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, clave) as k:
            valor, _ = winreg.QueryValueEx(k, "{374DE290-123F-4565-9164-39C4925E467B}")
        carpeta = Path(os.path.expandvars(valor))
        if carpeta.is_dir():
            return carpeta
    except (ImportError, OSError):
        pass
    return Path.home() / "Downloads"


def guardar_en_descargas(nombre: str, contenido: bytes) -> Path:
    """Deja el archivo en Descargas sin pisar otro: si ya está el mismo, se usa ese;
    si hay uno distinto con ese nombre, va como «nombre (1).zip»."""
    carpeta = carpeta_descargas()
    carpeta.mkdir(parents=True, exist_ok=True)
    base, n = Path(nombre), 0
    while True:
        ruta = carpeta / (f"{base.stem} ({n}){base.suffix}" if n else base.name)
        try:
            with ruta.open("xb") as f:
                f.write(contenido)
            return ruta
        except FileExistsError:
            if ruta.is_file() and ruta.read_bytes() == contenido:
                return ruta
            n += 1


def _user32():
    import ctypes
    from ctypes import wintypes as w

    u = ctypes.WinDLL("user32", use_last_error=True)
    u.GetWindow.argtypes, u.GetWindow.restype = [w.HWND, w.UINT], w.HWND
    u.GetDlgItem.argtypes, u.GetDlgItem.restype = [w.HWND, ctypes.c_int], w.HWND
    u.FindWindowExW.argtypes = [w.HWND, w.HWND, w.LPCWSTR, w.LPCWSTR]
    u.FindWindowExW.restype = w.HWND
    u.GetClassNameW.argtypes = [w.HWND, w.LPWSTR, ctypes.c_int]
    u.IsWindow.argtypes = u.IsWindowVisible.argtypes = [w.HWND]
    u.PostMessageW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM]
    u.SendMessageTimeoutW.argtypes = [
        w.HWND, w.UINT, w.WPARAM, ctypes.c_void_p, w.UINT, w.UINT, ctypes.POINTER(ctypes.c_size_t),
    ]
    return u


def _clase(u, hwnd) -> str:
    import ctypes

    texto = ctypes.create_unicode_buffer(64)
    u.GetClassNameW(hwnd, texto, 64)
    return texto.value


def _enviar(u, hwnd, mensaje: int, texto: str | None = None) -> int:
    import ctypes

    salida = ctypes.c_size_t(0)
    puntero = ctypes.cast(ctypes.c_wchar_p(texto), ctypes.c_void_p) if texto is not None else None
    if not u.SendMessageTimeoutW(hwnd, mensaje, 0, puntero, 0x0002, 5000, ctypes.byref(salida)):
        raise ExploradorError("la ventana «Abrir» de Windows no respondió.")
    return salida.value


def _campo_nombre(u, ventana):
    """El campo «Nombre:» (un Edit adentro de ComboBoxEx32 > ComboBox)."""
    control = u.GetDlgItem(ventana, _ID_NOMBRE)
    for clase in ("ComboBox", "Edit"):
        if not control or _clase(u, control) == "Edit":
            break
        control = u.FindWindowExW(control, None, clase, None)
    return control


def _ventanas_abrir(u) -> set[int]:
    """Las ventanas «Abrir» que están a la vista y son de un Chrome."""
    ventanas, hwnd = set(), None
    while hwnd := u.FindWindowExW(None, hwnd, "#32770", None):
        duena = u.GetWindow(hwnd, 4)  # GW_OWNER
        if u.IsWindowVisible(hwnd) and duena and _clase(u, duena).startswith("Chrome_WidgetWin") and _campo_nombre(u, hwnd):
            ventanas.add(hwnd)
    return ventanas


def elegir_archivo(page, entrada, ruta: str, log: Callable[[str], None] = print) -> None:
    """Abre «Seleccionar archivo» y elige `ruta` en la ventana de Windows."""
    archivo = Path(ruta).resolve()
    if not archivo.is_file():
        raise ExploradorError(f"no está el archivo «{archivo.name}» en {archivo.parent}.")
    u = _user32()

    def esperar(condicion, segundos: float):
        limite = time.monotonic() + segundos
        while not (valor := condicion()) and time.monotonic() < limite:
            page.wait_for_timeout(150)
        return valor

    antes = _ventanas_abrir(u)
    page.bring_to_front()
    # Mismo efecto que el botón «Seleccionar archivo», aunque el campo esté oculto detrás.
    entrada.evaluate("el => { el.click(); }")
    nuevas = esperar(lambda: _ventanas_abrir(u) - antes, ESPERA_VENTANA_S)
    if not nuevas:
        raise ExploradorError("no se abrió la ventana de Windows para elegir el archivo.")
    ventana = next(iter(nuevas))
    try:
        page.wait_for_timeout(500)  # termina de dibujarse
        campo, abrir = _campo_nombre(u, ventana), u.GetDlgItem(ventana, _ID_ABRIR)
        log(f"      [INFO]: Buscando «{archivo.name}» en {archivo.parent}...")
        _enviar(u, campo, _WM_SETTEXT, str(archivo.parent))
        u.PostMessageW(abrir, _BM_CLICK, 0, 0)
        # Al entrar a la carpeta Windows vacía el nombre. Si no llegó a entrar no
        # importa: abajo va la ruta completa.
        esperar(lambda: _enviar(u, campo, _WM_GETTEXTLENGTH) == 0, 3)
        page.wait_for_timeout(500)
        _enviar(u, campo, _WM_SETTEXT, str(archivo))
        u.PostMessageW(abrir, _BM_CLICK, 0, 0)
        if not esperar(lambda: not u.IsWindow(ventana), 10):
            raise ExploradorError(f"Windows no dejó abrir «{archivo.name}».")
    except Exception:
        if u.IsWindow(ventana):
            u.PostMessageW(ventana, _WM_COMMAND, _ID_CANCELAR, 0)
        raise
