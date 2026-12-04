"""Punto de entrada del backend.

    uvicorn backend.app.main:app --reload --port 8000
"""

from __future__ import annotations

import base64
import os
import re
import secrets
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from .api.router import api_router
from .core import acceso_clientes, config
from .core.errors import BotError
from .core.logging import configure_logging, get_logger
from .core.storage import ClientesRepository, CredencialesXubioRepository
from .services.credenciales import ServicioCredenciales
from .services.jobs import JobManager
from .version import VERSION


def _servir_front(app: FastAPI, carpeta: Path) -> None:
    """Sirve el build de Angular en el mismo dominio que la API (sin CORS).

    El front usa `apiUrl: '/api'` en producción, así que alcanza con montar el
    `dist` del frontend. Si no hay build, la API sigue funcionando sola.
    """
    raiz = carpeta.resolve()
    indice = raiz / "index.html"
    if not indice.is_file():
        get_logger().warning(
            "No hay build del frontend en %s: se sirve solo la API.", raiz
        )
        return

    @app.get("/{ruta:path}", include_in_schema=False)
    def front(ruta: str) -> FileResponse:
        if ruta == "api" or ruta.startswith("api/"):
            raise HTTPException(status_code=404)
        archivo = (raiz / ruta).resolve()
        if ruta and archivo.is_file() and archivo.is_relative_to(raiz):
            return FileResponse(archivo)
        return FileResponse(indice, headers={"Cache-Control": "no-cache"})


def _proteger(app: FastAPI) -> None:
    """Autenticación básica opcional (`MODULONUEVO_BASIC_AUTH=usuario:clave`).

    En modo local no hay autenticación. Para un despliegue público conviene
    definirla: el frontend y la API piden usuario y clave una sola vez.
    """

    if not config.BASIC_AUTH:
        return

    @app.middleware("http")
    async def _auth(request: Request, call_next):
        # El health check de Render tiene que quedar abierto.
        if request.url.path == "/health":
            return await call_next(request)
        cabecera = request.headers.get("authorization", "")
        if cabecera.startswith("Basic "):
            try:
                credenciales = base64.b64decode(cabecera[6:], validate=True).decode(
                    "utf-8"
                )
            except Exception:
                credenciales = ""
            if secrets.compare_digest(credenciales, config.BASIC_AUTH):
                return await call_next(request)
        return Response(
            status_code=401,
            content="Autenticación requerida",
            headers={"WWW-Authenticate": 'Basic realm="Control de Facturas"'},
        )


_HOSTS_LOCALES = frozenset({"127.0.0.1", "localhost", "[::1]"})
_HOST = re.compile(r"^(\[[^\]]*\]|[^:]+)(?::\d+)?$")
_ORIGEN_LOCAL = re.compile(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$", re.IGNORECASE)
_METODOS_SEGUROS = frozenset({"GET", "HEAD", "OPTIONS"})


def _host_de(cabecera: str) -> str:
    m = _HOST.match(cabecera.strip().lower())
    return m.group(1) if m else ""


def _solo_esta_pc(app: FastAPI) -> None:
    """Con el backend en la PC (`config.SOLO_LOCAL`), rechaza pedidos dirigidos a
    otro nombre de host (DNS rebinding) y los que cambian algo desde una página
    de otro origen (un formulario de internet que hace POST a 127.0.0.1)."""

    @app.middleware("http")
    async def _local(request: Request, call_next):
        if not config.SOLO_LOCAL:
            return await call_next(request)
        host = _host_de(request.headers.get("host", ""))
        if host not in _HOSTS_LOCALES and host not in config.HOSTS_EXTRA:
            return Response("Host no permitido", status_code=400, media_type="text/plain")
        origen = request.headers.get("origin")
        if (
            request.method not in _METODOS_SEGUROS
            and origen is not None
            and not _ORIGEN_LOCAL.match(origen)
            and origen not in config.cors_origins()
        ):
            return Response("Origen no permitido", status_code=403, media_type="text/plain")
        return await call_next(request)


def create_app() -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        config.ensure_dirs()
        configure_logging(config.LOG_DIR)
        logger = get_logger()
        logger.info("Iniciando backend. data=%s output=%s", config.DATA_DIR, config.OUTPUT_DIR)
        clave_clientes = os.getenv("MODULONUEVO_CLIENTES_CLAVE", "")
        if clave_clientes and len(clave_clientes) < acceso_clientes.MIN_LARGO:
            logger.warning(
                "MODULONUEVO_CLIENTES_CLAVE es muy corta (mínimo %s caracteres): "
                "se puede adivinar probando.",
                acceso_clientes.MIN_LARGO,
            )

        clientes = ClientesRepository(config.CONFIG_PATH, config.XUBIO_CRED_PATH)
        credenciales_xubio = CredencialesXubioRepository(config.XUBIO_CRED_PATH)
        servicio_credenciales = ServicioCredenciales(clientes, credenciales_xubio)
        migradas = servicio_credenciales.migrar()
        if migradas:
            logger.info(
                "Se cifraron %s credenciales que estaban en texto plano.", migradas
            )
        manager = JobManager(
            clientes,
            credenciales_xubio,
            base_salida=config.OUTPUT_DIR,
            servicio=servicio_credenciales,
        )

        app.state.clientes = clientes
        app.state.credenciales_xubio = credenciales_xubio
        app.state.jobs = manager
        manager.start()

        try:
            yield
        finally:
            logger.info("Deteniendo backend...")
            manager.stop()

    app = FastAPI(
        title="Control de Facturas - Backend",
        description="Migración a web del motor de bots y auditoría.",
        version=VERSION,
        lifespan=lifespan,
        docs_url=None,     # Desactiva /docs (Swagger)
        redoc_url=None,    # Desactiva /redoc
        openapi_url=None,  # Desactiva /openapi.json
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.cors_origins(),
        # Cualquier puerto de localhost en desarrollo (ng serve elige uno libre).
        allow_origin_regex=r"http://(localhost|127\.0\.0\.1)(:\d+)?",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(BotError)
    async def _bot_error(_: Request, exc: BotError) -> JSONResponse:
        return JSONResponse(status_code=400, content=exc.to_dict())

    @app.exception_handler(Exception)
    async def _error_no_previsto(request: Request, exc: Exception) -> Response:
        # En la app instalada uvicorn escribe a nul (--noconsole): sin esto, un 500
        # no deja rastro. Se anota con el traceback en backend.log.
        get_logger().exception("Error no previsto en %s %s", request.method, request.url.path)
        return Response("Internal Server Error", status_code=500, media_type="text/plain")

    _proteger(app)
    _solo_esta_pc(app)
    app.include_router(api_router)
    _servir_front(app, config.FRONT_DIST)
    return app


app = create_app()