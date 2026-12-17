"""«Subir a Xubio» en el Chrome de la persona: sin conectarse a ningún Chrome."""

import pytest

from backend.app.bots import xubio_abierto as ab
from backend.app.services import importacion_xubio as srv


class _Lugar:
    def __init__(self, n):
        self._n = n

    def count(self):
        return self._n


class _Pagina:
    def __init__(self, url, adentro=True, visible=False):
        self.url, self._adentro, self._visible = url, adentro, visible

    def locator(self, _selector):
        return _Lugar(int(self._adentro))

    def evaluate(self, _js):
        return "visible" if self._visible else "hidden"


def test_elige_la_pestana_de_xubio_que_esta_a_la_vista():
    otra = _Pagina("https://xubio.com.trucho.ar/", visible=True)
    tapada = _Pagina("https://xubio.com/NXV/a")
    vista = _Pagina("https://core.xubio.com/NXV/b", visible=True)
    assert ab.elegir_pestana([otra, tapada, vista]) is vista
    assert ab.elegir_pestana([otra, tapada]) is tapada


def test_sin_xubio_con_sesion_iniciada_avisa():
    with pytest.raises(ab.XubioAbiertoError, match="ninguna pestaña de Xubio"):
        ab.elegir_pestana([_Pagina("https://xubio.com/", adentro=False), _Pagina("https://google.com/")])


@pytest.mark.parametrize("error,dice", [
    ("DevToolsActivePort file not found", "chrome://inspect"),
    ("connect ECONNREFUSED 127.0.0.1:9222", "chrome://inspect"),
    ("Timeout 60000ms exceeded", "Permitir"),
])
def test_el_error_de_conexion_dice_que_hacer(error, dice):
    assert dice in ab._mensaje_conexion(Exception(error))


def test_no_pide_credenciales_ni_abre_su_navegador(monkeypatch):
    hechos = []

    class Sesion:
        def __init__(self, log=print):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            hechos.append("desconecta")

        def cambiar_empresa(self, nombre):
            hechos.append(nombre)

        def importar_excel(self, operacion, ruta):
            return {"archivo_cargado": True, "boton_importar_habilitado": True, "importado": True, "mensaje": "ok"}

    class Clientes:
        def listar_publico(self):
            return {"Acme": {}}

    monkeypatch.delenv("MODULONUEVO_XUBIO_IMPORTAR", raising=False)
    monkeypatch.setattr(srv.config, "XUBIO_CHROME_ABIERTO", True)
    monkeypatch.setattr(srv, "SesionXubioAbierta", Sesion)
    monkeypatch.setattr(srv.ServicioCredenciales, "xubio", lambda self: pytest.fail("no hacen falta"))
    monkeypatch.setattr(srv.ejecuciones_srv, "activa", lambda: None)
    r = srv.subir_excel("Acme", "Compras", "x.xls", bytes.fromhex("D0CF11E0"), Clientes(), None)
    assert r["importado"] is True and hechos == ["Acme", "desconecta"]
