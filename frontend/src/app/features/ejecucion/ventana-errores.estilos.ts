/** Estilos de la ventana de hallazgos (va dentro del HTML de SweetAlert). */
export const ESTILOS = `
  <style>
    /* El popup es una grilla: título, contenido y pie. El contenido toma el alto que
       queda (minmax(0, 1fr)) y scrollea; «Cerrar» nunca se va de la pantalla. */
    .ve-popup { max-height: calc(94vh / var(--zoom)); grid-template-rows: auto minmax(0, 1fr) auto; padding: 0; border-radius: 16px; overflow: hidden; }
    .ve-popup .swal2-title { padding: 20px 72px 14px 32px; font-size: 1.4em; font-weight: 800; text-align: left; color: var(--color-texto); border-bottom: 1px solid var(--color-borde); }
    .ve-popup .swal2-close { position: absolute; top: 14px; right: 14px; width: 44px; height: 44px; margin: 0; border-radius: 10px; font-size: 2rem; color: var(--color-tenue); }
    .ve-popup .swal2-close:hover { background: var(--color-panel-alt); color: var(--color-texto); }
    .ve-popup .swal2-close:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; box-shadow: none; }
    .ve-popup .swal2-html-container { margin: 0; padding: 18px 32px 22px; min-height: 0; max-height: none; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; background: var(--color-panel-alt); }
    .ve-popup .swal2-actions { margin: 0; padding: 12px 32px; width: 100%; justify-content: flex-end; border-top: 1px solid var(--color-borde); background: var(--color-panel); box-sizing: border-box; }
    .ve-popup .swal2-confirm { min-height: 44px; min-width: 140px; margin: 0; padding: 10px 28px; border-radius: 10px; font-size: 1rem; font-weight: 700; }
    .ve { text-align: left; color: var(--color-texto); font-size: 14px; }

    /* Debajo del título: cliente y período. */
    .ve-cabeza { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin: 0 0 14px; }
    .ve-cabeza .ve-sub { margin: 0; }
    .ve-descargar:disabled { opacity: .6; cursor: progress; }
    .ve-sub { margin: 0 0 14px; color: var(--color-tenue); font-size: 14.5px; font-weight: 600; }

    /* Solo si hay errores graves: el resultado no es confiable. */
    .ve-grave-aviso { display: flex; align-items: center; gap: 12px; margin: 0 0 14px; padding: 12px 16px; border: 1px solid var(--color-error-borde); border-radius: 12px; background: var(--color-error-suave); color: var(--color-error-texto); font-size: 14.5px; line-height: 1.4; }
    .ve-grave-icono { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 999px; background: var(--color-panel); border: 1.5px solid var(--color-error-borde); color: var(--color-error); font-weight: 900; }

    /* Resumen: una tarjeta por cliente, con Ventas y Compras adentro. */
    .ve-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 12px; margin: 0 0 18px; padding: 0; list-style: none; }
    .ve-kpi { display: flex; flex-direction: column; gap: 14px; padding: 18px 20px; border: 1px solid var(--color-borde); border-radius: 14px; background: var(--color-panel); box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05); }
    .ve-kpi-cab { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .ve-kpi-nombre { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 17px; font-weight: 800; color: var(--color-texto); }
    .ve-kpi-mods { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 12px; }
    /* Cada operación: etiqueta y el número grande. La raya: verde sin pendientes, ámbar con. */
    .ve-kpi-mod { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; border: 1px solid var(--color-ok-borde); border-radius: 10px; background: var(--color-ok-suave); }
    .ve-kpi-mod-cab { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .ve-kpi-mod-estado { font-size: 12.5px; font-weight: 700; color: var(--color-ok-texto); white-space: nowrap; }
    .ve-kpi-mod-mal .ve-kpi-mod-estado { color: var(--color-aviso-texto); }
    .ve-kpi-mod-mal { border-color: var(--color-aviso-borde); background: var(--color-aviso-suave); }
    .ve-kpi-op { font-size: 12.5px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; color: var(--color-suave); }
    .ve-kpi-num { font-size: 14px; color: var(--color-suave); line-height: 1.4; }
    .ve-kpi-num b { display: block; margin-bottom: 2px; font-size: 30px; line-height: 1.1; font-weight: 800; color: var(--color-texto); font-variant-numeric: tabular-nums; }
    .ve-kpi-cant { display: block; margin-top: 4px; font-size: 13px; color: var(--color-suave); line-height: 1.4; font-variant-numeric: tabular-nums; }
    .ve-kpi-cant b { font-weight: 700; color: var(--color-texto); }
    .ve-kpi-estado { flex: none; display: inline-flex; align-items: center; gap: 5px; padding: 4px 14px; border-radius: 999px; font-size: 13.5px; font-weight: 700; white-space: nowrap; }
    .ve-kpi-ok .ve-kpi-estado { background: var(--color-ok-suave); color: var(--color-ok-texto); }
    .ve-kpi-mal { border-color: var(--color-aviso-borde); }
    .ve-kpi-mal .ve-kpi-estado { background: var(--color-aviso-suave); color: var(--color-aviso-texto); }
    /* Tarjeta como filtro: clic para ver solo ese cliente, otro clic para ver todos. */
    .ve-kpi[data-tarjeta] { cursor: pointer; transition: border-color .15s, box-shadow .15s, background-color .15s, opacity .15s; }
    /* Al pasar el mouse: solo una sombra (sin azul: azul es «elegida»). */
    .ve-kpi[data-tarjeta]:hover { box-shadow: 0 4px 14px rgba(15, 23, 42, 0.1); }
    .ve-kpi[data-tarjeta]:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
    .ve-kpi[aria-pressed='true'] { border: 2px solid #2563eb; padding: 17px 19px; background: var(--color-acento-fondo); box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12); }
    /* Con una elegida, las demás quedan iguales: atenuadas, borde neutro, sin azul. */
    .ve-kpis[data-filtrando] .ve-kpi:not([aria-pressed='true']),
    .ve-kpis[data-filtrando] .ve-kpi:not([aria-pressed='true']):hover { opacity: .65; border-color: var(--color-borde); background: var(--color-panel); box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05); }
    .ve-kpis[data-filtrando] .ve-kpi:not([aria-pressed='true']):hover { opacity: .85; }
    .ve-error[hidden] { display: none; }
    .ve-filtro-tarjeta { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; font-size: 13.5px; font-weight: 600; color: var(--color-acento-texto); }
    .ve-filtro-tarjeta[hidden] { display: none; }
    .ve-barra[hidden], .ve-guia[hidden] { display: none; }
    /* Sin cliente elegido: en lugar de la lista, cómo seguir. */
    .ve-guia { margin: 4px 0 0; padding: 28px 16px; border: 1px dashed var(--color-borde); border-radius: 12px; background: var(--color-panel); color: var(--color-tenue); font-size: 15px; font-weight: 600; text-align: center; }
    .ve-limpiar { min-height: 34px; border: 1px solid var(--color-info-borde); background: var(--color-panel); color: var(--color-acento-texto); font: inherit; font-size: 13.5px; font-weight: 700; padding: 4px 14px; border-radius: 999px; cursor: pointer; }
    .ve-limpiar:hover { background: var(--color-acento-fondo); border-color: #2563eb; }
    .ve-limpiar:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }

    /* Filtros (Todos | Error | Subir a Xubio | A revisar): pestañas grandes, una por tipo. */
    /* top negativo = el relleno de arriba del contenedor: sin eso la barra se pega 16 px
       más abajo del borde y por ese hueco se ve pasar la lista. */
    .ve-barra { position: sticky; top: -16px; z-index: 3; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 0 -28px 14px; padding: 10px 28px; background: color-mix(in srgb, var(--color-panel-alt) 96%, transparent); border-bottom: 1px solid var(--color-borde); backdrop-filter: blur(4px); }
    .ve-empresa { margin: 0; font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .05em; color: var(--color-suave); }
    .ve-filtros, .ve-pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .ve-pills { margin: 0 0 12px; }
    .ve-chip, .ve-pill { display: inline-flex; align-items: center; gap: 6px; min-height: 40px; border: 1px solid var(--color-borde); background: var(--color-panel); color: var(--color-suave); font: inherit; font-size: 14px; font-weight: 700; padding: 6px 16px; border-radius: 999px; cursor: pointer; white-space: nowrap; transition: background-color .15s, border-color .15s; }
    .ve-pill { min-height: 36px; font-size: 13.5px; padding: 5px 14px; }
    .ve-chip:hover:not(:disabled), .ve-pill:hover { border-color: #2563eb; background: var(--color-acento-fondo); }
    .ve-chip:focus-visible, .ve-pill:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
    .ve-chip[aria-pressed='true'], .ve-pill[aria-pressed='true'] { background: #1d4ed8; border-color: #1d4ed8; color: #fff; }
    .ve-chip:disabled { opacity: .45; cursor: not-allowed; }
    .ve-chip[hidden] { display: none; }
    /* «Error» solo aparece si hay: en rojo, para resolverlo primero. */
    .ve-chip-error { border-color: var(--color-error-borde); background: var(--color-error-suave); color: var(--color-error-texto); }
    .ve-chip-error:hover:not(:disabled) { border-color: var(--color-error); background: var(--color-error-suave); }
    .ve-chip-error .ve-chip-num { background: var(--color-error-suave); color: var(--color-error-texto); }
    .ve-chip-error[aria-pressed='true'] { background: var(--color-error); border-color: var(--color-error); color: #fff; }
    .ve-chip-num { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; background: var(--color-panel-alt); color: var(--color-suave); font-size: 12.5px; font-weight: 800; }
    .ve-chip[aria-pressed='true'] .ve-chip-num { background: rgba(255, 255, 255, 0.22); color: #fff; }

    .ve-grupo + .ve-grupo { margin-top: 24px; }
    .ve-grupo[hidden], .ve-bloque[hidden] { display: none; }
    .ve-cliente { margin: 0 0 10px; font-size: 14px; font-weight: 800; text-transform: uppercase; letter-spacing: .05em; color: var(--color-suave); }

    /* Tarjetas / bloques: título, qué hacer y acciones a la derecha. */
    .ve-error { background: var(--color-panel); border: 1px solid var(--color-borde); border-radius: 12px; margin-bottom: 12px; overflow: hidden; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04); }
    .ve-error summary { cursor: pointer; display: flex; align-items: flex-start; gap: 12px; padding: 14px 16px; list-style: none; }
    .ve-error summary:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; }
    .ve-error summary::-webkit-details-marker { display: none; }
    .ve-insignias { flex: none; display: flex; flex-direction: column; align-items: flex-start; gap: 4px; margin-top: 2px; }
    .ve-insignia { font-size: 10.5px; font-weight: 800; padding: 3px 8px; border-radius: 999px; text-transform: uppercase; letter-spacing: .05em; white-space: nowrap; }
    .ve-cab { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
    .ve-titulo { font-weight: 700; font-size: 15.5px; line-height: 1.35; color: var(--color-texto); }
    .ve-cantidad { font-weight: 600; color: var(--color-tenue); }
    .ve-que-hacer { display: block; padding: 0 0 0 10px; border-left: 2px solid var(--color-acento); color: var(--color-suave); font-size: 13.5px; font-weight: 500; line-height: 1.5; }
    .ve-que-hacer::before { content: 'Qué hacer: '; font-weight: 700; color: var(--color-texto); }
    .ve-etiquetas { display: flex; flex-wrap: wrap; gap: 6px; }
    .ve-etiqueta { display: inline-flex; align-items: center; font-size: 12px; font-weight: 600; padding: 2px 10px; border-radius: 999px; border: 1px solid var(--color-borde); color: var(--color-tenue); }
    .ve-sin-accion { display: inline-flex; align-items: center; font-size: 13px; font-weight: 700; padding: 3px 12px; border-radius: 999px; background: var(--color-info-suave); color: var(--color-acento-texto); }
    .ve-derecha { flex: none; display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 8px; max-width: 46%; }
    .ve-meta { font-size: 12px; font-weight: 600; padding: 2px 9px; border-radius: 999px; background: var(--color-panel-alt); color: var(--color-tenue); white-space: nowrap; }
    .ve-acciones { display: inline-flex; flex-wrap: wrap; gap: 8px; }
    /* Los botones de mail de una operación (dos en «Subir a Xubio»): separados igual. */
    .ve-acciones > [data-op-mail] { display: inline-flex; flex-wrap: wrap; gap: 8px; }
    .ve-acciones > [data-op-mail][hidden] { display: none; }
    /* «Subir a Xubio»: arriba lo que cuenta; abajo «Subir» a todo el ancho y, debajo,
       los dos mails al cliente lado a lado y del mismo ancho. */
    .ve-metas { display: flex; justify-content: flex-end; gap: 10px; }
    /* «Subir a Xubio»: las acciones en una barra a todo el ancho, una fila compacta por
       operación (antes iban apiladas a la derecha y no entraban). */
    .ve-barra-subir { display: flex; flex-direction: column; gap: 8px; margin: 0 0 12px; padding: 10px 12px; border: 1px solid var(--color-borde); border-radius: 10px; background: var(--color-panel); }
    .ve-op-acciones { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .ve-op-acciones > [data-op-mail] { display: contents; }
    .ve-op-nombre { min-width: 68px; font-size: 12.5px; font-weight: 700; letter-spacing: .02em; text-transform: uppercase; color: var(--color-suave); }
    .ve-barra-subir .ve-boton { min-height: 32px; padding: 5px 12px; border-radius: 8px; font-size: 13.5px; font-weight: 600; box-shadow: none; }
    /* Los botones de Gmail (cada mail y «Subir todos a Gmail»): iguales en todos lados y
       del mismo tamaño que «⬆ Subir a Xubio»; azules para distinguirlos del verde de Xubio. */
    .ve-boton.ve-boton-gmail { min-height: 40px; padding: 8px 16px; border-radius: 10px; font-size: 14.5px; font-weight: 600; box-shadow: none; background: var(--color-panel); border: 1px solid var(--color-borde-input); color: var(--color-acento-texto) !important; }
    .ve-boton.ve-boton-gmail:hover:not(:disabled) { background: var(--color-acento-fondo); border-color: #2563eb; }
    .ve-mail-todos { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px 12px; margin: 0 0 12px; }
    .ve-mail-todos[hidden] { display: none; }
    .ve-gmail { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 14px; margin: 0 0 12px; padding: 8px 12px; border: 1px solid var(--color-info-borde); border-radius: 10px; background: var(--color-info-suave); color: var(--color-suave); font-size: 13.5px; }
    .ve-boton.ve-boton-guardado { background: var(--color-ok-suave); border-color: var(--color-ok-borde); color: var(--color-ok-texto) !important; }
    .ve-boton[aria-busy='true'] { opacity: .7; cursor: progress; }
    .ve-mail-con-pista { display: inline-flex; align-items: stretch; }
    .ve-mail-con-pista > .ve-boton-gmail { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .ve-mail-pista { font-size: 12.5px; font-weight: 500; color: var(--color-tenue); }
    .ve-barra-subir .ve-boton:not(.ve-boton-chico) { background: var(--color-panel); border: 1px solid var(--color-borde-input); color: var(--color-acento-texto) !important; }
    .ve-barra-subir .ve-boton:not(.ve-boton-chico):hover:not(:disabled) { background: var(--color-acento-fondo); border-color: #1d4ed8; }
    .ve-barra-subir .ve-boton:not(.ve-boton-chico):disabled { background: var(--color-panel-alt); color: var(--color-tenue) !important; }
    .ve-mail-manual { display: inline-flex; align-items: center; min-height: 40px; padding: 0 14px; border: 1px solid var(--color-borde-input); border-left: 0; border-radius: 0 10px 10px 0; background: var(--color-panel); font: 600 13px/1 inherit; color: var(--color-tenue); cursor: pointer; white-space: nowrap; }
    .ve-mail-manual:hover { background: var(--color-panel-alt); color: var(--color-acento-texto); }
    .ve-mail-manual:focus-visible { outline: 2px solid #1d4ed8; outline-offset: 2px; border-radius: 3px; }
    .ve-mail-pista kbd { padding: 0 5px; border: 1px solid var(--color-borde); border-radius: 4px; background: var(--color-panel-alt); font: 700 11px/1.5 inherit; color: var(--color-texto); }
    .ve-boton { border: 0; cursor: pointer; font-family: inherit; display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 40px; font-size: 14.5px; font-weight: 700; padding: 8px 18px; border-radius: 10px; background: #2563eb; color: #fff !important; text-decoration: none; white-space: nowrap; box-shadow: 0 2px 8px rgba(37, 99, 235, 0.25); }
    .ve-boton:hover:not(:disabled) { background: #1d4ed8; }
    .ve-boton:focus-visible { outline: 2px solid #1d4ed8; outline-offset: 2px; }
    .ve-boton-chico { background: var(--color-ok); box-shadow: 0 2px 8px rgba(21, 128, 61, 0.25); }
    .ve-boton-chico:hover:not(:disabled) { background: var(--color-ok-texto); }
    .ve-boton:disabled { background: var(--color-borde-input); color: #f8fafc !important; cursor: not-allowed; box-shadow: none; }
    .ve-plegar { display: inline-flex; align-items: center; min-height: 32px; padding: 4px 8px; border-radius: 8px; font-size: 12.5px; font-weight: 600; color: var(--color-tenue); white-space: nowrap; }
    .ve-error summary:hover .ve-plegar { color: var(--color-acento-texto); background: var(--color-panel-alt); }
    .ve-plegar::after { content: attr(data-cerrado); }
    details[open] > summary .ve-plegar::after { content: attr(data-abierto); }
    .ve-cuerpo { padding: 0 16px 16px; }

    /* Jerarquía: color solo en lo que pide acción; lo informativo, neutro. */
    /* Línea fina de color a la izquierda y etiquetas tenues: avisan sin gritar. */
    .ve-grave { border-left: 3px solid var(--color-error); }
    .ve-mal { border-left: 3px solid var(--color-error); }
    .ve-aviso { border-left: 3px solid var(--color-aviso); }
    .ve-subir { border-left: 3px solid var(--color-acento); }
    .ve-subir .ve-insignia { background: var(--color-info-suave); color: var(--color-acento-texto); }
    .ve-info { border-left: 3px solid var(--color-borde); background: var(--color-panel-alt); }
    .ve-info .ve-titulo { color: var(--color-suave); font-weight: 600; }
    .ve-grave .ve-insignia { background: var(--color-error-suave); color: var(--color-error-texto); box-shadow: inset 0 0 0 1px var(--color-error-borde); }
    .ve-mal .ve-insignia { background: var(--color-error-suave); color: var(--color-error-texto); }
    .ve-aviso .ve-insignia { background: var(--color-aviso-suave); color: var(--color-aviso-texto); }
    .ve-info .ve-insignia { background: var(--color-panel-alt); color: var(--color-suave); }
    .ve-grave .ve-que-hacer, .ve-mal .ve-que-hacer { border-left-color: var(--color-error); }
    .ve-aviso .ve-que-hacer { border-left-color: var(--color-aviso); }
    /* Partidas de ARCA que hay que cargar: arriba y siempre abierta (no se pliega). */
    .ve-prioridad > summary { cursor: default; }

    .ve-vacio { margin: 0; padding: 12px 14px; border-radius: 10px; background: var(--color-panel); color: var(--color-suave); }
    .ve-resumen-info { margin: 0 0 10px; color: var(--color-suave); font-weight: 600; }

    .ve-aviso-liq { margin: 0 0 12px; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--color-aviso-borde); background: var(--color-aviso-suave); color: var(--color-aviso-texto); font-size: 14px; line-height: 1.5; }
    .ve-detalle { margin: 0 0 12px; max-width: 110ch; color: var(--color-suave); font-size: 14px; line-height: 1.55; }
    .ve-mas { margin: 8px 0 0; font-size: 13px; color: var(--color-tenue); }

    /* Grilla de ancho fijo: entra en la ventana, la razón social se corta con «…». */
    .ve-grilla { border: 1px solid var(--color-borde); border-radius: 10px; overflow: hidden; background: var(--color-panel); }
    .ve-grilla tbody:not(.ve-par) tr:hover td { background: var(--color-panel-alt); }
    .ve-grilla table { border-collapse: collapse; width: 100%; table-layout: fixed; font: 13.5px 'Segoe UI', Arial, sans-serif; }
    .ve-grilla col.c-hecho { width: 42px; }
    .ve-grilla th.h-hecho, .ve-grilla td.hecho { text-align: center; padding-left: 0; padding-right: 0; vertical-align: middle; }
    .ve-grilla td.hecho input { width: 18px; height: 18px; margin: 0; cursor: pointer; accent-color: var(--color-ok); }
    .ve-grilla td.hecho input:disabled { cursor: not-allowed; }
    /* Lo ya cargado / resuelto queda apagado (sigue a la vista). */
    .ve-grilla tbody.ve-hecha td:not(.hecho) { opacity: .45; text-decoration: line-through; text-decoration-color: #94a3b8; }
    /* Destildada: no va a Xubio (sigue a la vista, apagada). */
    .ve-grilla tbody.ve-excluida td:not(.hecho) { opacity: .4; }
    .ve-grilla th.h-hecho input { width: 18px; height: 18px; margin: 0; cursor: pointer; accent-color: #2563eb; vertical-align: middle; }
    .ve-subir .ve-grilla td.hecho input { accent-color: #2563eb; }
    /* «Usar dato ARCA» / «Mantener Xubio», debajo de la corrección. */
    .ve-grilla tbody.ve-elegido td { background: var(--color-ok-suave); }
    .ve-mal .ve-grilla td.hecho input { accent-color: var(--color-ok); }
    .ve-aplicar { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px 14px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--color-error-borde); }
    .ve-aplicar-estado { font-size: 14px; font-weight: 600; color: var(--color-suave); }
    .ve-boton-aplicar { min-height: 42px; border: 0; border-radius: 10px; background: var(--color-ok); color: #fff; font: inherit; font-size: 15px; font-weight: 700; padding: 8px 22px; cursor: pointer; box-shadow: 0 2px 8px rgba(21, 128, 61, 0.25); }
    .ve-boton-aplicar:hover:not(:disabled) { background: var(--color-ok-texto); }
    .ve-boton-aplicar:disabled { background: #94a3b8; cursor: not-allowed; }
    .ve-grilla td.copiable { cursor: copy; }
    .ve-grilla td.copiable:hover { text-decoration: underline dotted; }
    .ve-grilla td.ve-copiado { background: var(--color-ok-suave) !important; }
    .ve-grilla col.c-origen { width: 56px; }
    .ve-grilla col.c-op { width: 68px; }
    .ve-grilla col.c-fecha { width: 94px; }
    .ve-grilla col.c-tipo { width: 70px; }
    .ve-grilla col.c-comp { width: 160px; }
    .ve-grilla col.c-cuit { width: 122px; }
    .ve-grilla col.c-nota { width: 162px; }
    .ve-grilla col.c-total { width: 118px; }
    .ve-grilla td.ve-con-desglose { cursor: help; text-decoration: underline dotted #94a3b8; text-underline-offset: 3px; }
    .ve-grilla td.ve-negativo { color: var(--color-error-texto); }
    .ve-totales-nota { font-weight: 500; color: var(--color-tenue); }
    /* Tooltip del IVA: aparece al instante (sin la demora del «title» del navegador). */
    .ve-tip { position: fixed; z-index: 3000; max-width: 360px; padding: 6px 10px; border-radius: 6px; background: #0f172a; color: #fff; font: 600 12.5px 'Segoe UI', Arial, sans-serif; white-space: nowrap; pointer-events: none; box-shadow: 0 4px 14px rgba(15, 23, 42, .25); }
    .ve-tip[hidden] { display: none; }
    .ve-grilla tfoot td { padding: 9px 10px; border-top: 2px solid var(--color-borde); background: var(--color-panel-alt); font-weight: 700; color: var(--color-texto); white-space: nowrap; }
    .ve-grilla tfoot td.ve-totales-etiqueta { text-align: right; color: var(--color-suave); }
    .ve-grilla col.c-corr { width: 200px; }
    .ve-grilla col.c-corr-ancha { width: 312px; }
    .ve-grilla th { background: var(--color-panel-alt); color: var(--color-suave); font-size: 12.5px; font-weight: 700; text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--color-borde); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ve-grilla th.num { text-align: right; }
    /* «Columnas no suman»: los títulos de ARCA van enteros (en dos renglones si hace falta). */
    .ve-grilla table.ve-suma th { white-space: normal; vertical-align: bottom; line-height: 1.25; }
    /* Diferencias de IVA: fondo azul, el mismo color que tienen en el Excel. */
    .ve-grilla tbody.ve-par[data-clase='iva'] td { background: var(--color-iva); }
    .ve-grilla tbody.ve-par[data-clase='iva'] td.marca { box-shadow: inset 0 0 0 1.5px #2b7ab8; }
    .ve-grilla tbody.ve-par[data-clase='iva'] .ve-valor-error { background: #2b6cb0; }
    .ve-grilla th.h-corr { color: var(--color-error-texto); border-left: 1px solid var(--color-borde); }
    .ve-grilla td { padding: 8px 10px; border-bottom: 1px solid var(--color-borde); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ve-grilla tbody:last-child tr:last-child td { border-bottom: 0; }
    /* Cada par ARCA/Xubio es un mini-bloque: línea fina punteada adentro y
       borde marcado (con aire debajo de Xubio) entre un par y el siguiente. */
    .ve-grilla tbody.ve-par td { border-bottom: 0; }
    .ve-grilla tbody.ve-par tr + tr td { border-top: 1px dashed var(--color-borde); }
    .ve-grilla tbody.ve-par tr:last-child td { padding-bottom: 9px; }
    .ve-grilla tbody.ve-par tr:first-child td { padding-top: 7px; }
    .ve-grilla tbody.ve-par + tbody.ve-par tr:first-child td { border-top: 2px solid var(--color-borde); }
    .ve-grilla tbody[hidden] { display: none; }
    .ve-grilla td.num { text-align: right; font-variant-numeric: tabular-nums; }
    .ve-grilla td.cuit, .ve-grilla td.comp { font-family: Consolas, 'Cascadia Mono', monospace; font-size: 13px; font-variant-numeric: tabular-nums; }
    .ve-grilla td.origen, .ve-grilla td.op { font-size: 11px; font-weight: 700; }
    .ve-grilla td.op { color: var(--color-tenue); }
    .ve-grilla td.origen-arca { color: #1b2f57; }
    .ve-grilla td.origen-xubio { color: #217346; }
    .ve-grilla td.marca.error { background: var(--color-error-suave); box-shadow: inset 0 0 0 1.5px #c53030; }
    .ve-grilla td.marca.ok { background: var(--color-ok-suave); box-shadow: inset 0 0 0 1.5px var(--color-ok); }
    .ve-grilla td.marca.aviso { background: var(--color-aviso-suave); }
    /* La corrección en una sola línea (el importe con su diferencia incluido). */
    .ve-grilla td.corr { white-space: nowrap; text-overflow: clip; vertical-align: middle; background: var(--color-error-suave); border-left: 1px solid var(--color-borde); font-size: 12.5px; font-weight: 600; line-height: 1.9; }
    .ve-corr-et { color: var(--color-suave); }
    .ve-valor { display: inline-block; padding: 0 6px; border-radius: 4px; color: #fff; font-weight: 700; font-size: 12px; line-height: 1.6; white-space: nowrap; }
    .ve-valor-error { background: #c53030; }
    .ve-valor-ok { background: var(--color-ok); }
    .ve-flecha { font-weight: 800; color: var(--color-suave); }
    .ve-diferencia { color: var(--color-tenue); font-weight: 600; white-space: nowrap; }
    .ve-nota { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; vertical-align: middle; font-size: 12.5px; font-weight: 700; padding: 2px 10px; border-radius: 999px; }
    .ve-nota-neutro { background: var(--color-panel-alt); color: var(--color-suave); }
    .ve-nota-azul { background: var(--color-info-suave); color: var(--color-acento-texto); }
    .letra { display: inline-block; min-width: 16px; text-align: center; border-radius: 3px; color: #fff; font-weight: 700; padding: 0 3px; }
    .letra-error { background: #c53030; }
    .letra-ok { background: var(--color-ok); }

    /* Ventanas medianas: en la tabla de errores (con «Corrección en Xubio») la CUIT
       cede su lugar a la razón social (está en el Excel). */
    @media (max-width: 1100px) {
      .ve-grilla table.con-corr col.c-cuit { width: 0; }
      .ve-grilla table.con-corr td.cuit, .ve-grilla table.con-corr th.h-cuit { padding: 0; }
    }

    @media (max-width: 720px) {
      .ve-popup .swal2-html-container { padding: 12px 12px 14px; }
      .ve-popup .swal2-title { padding: 18px 64px 12px 16px; font-size: 1.25em; }
      .ve-popup .swal2-actions { padding: 12px 16px; }
      .ve-popup .swal2-confirm { width: 100%; }
      .ve-barra { top: -12px; margin: 0 -12px 12px; padding: 8px 12px; }
      .ve-chip { min-height: 44px; }
      .ve-derecha { max-width: none; }
      .ve-error summary { flex-wrap: wrap; }
      .ve-insignias { flex-direction: row; }
      .ve-cab { flex-basis: 100%; }
      .ve-derecha { width: 100%; justify-content: flex-start; }
      .ve-metas { justify-content: flex-start; }
      /* En pantallas angostas la CUIT cede su lugar (está en el Excel de la auditoría). */
      .ve-grilla col.c-cuit { width: 0; }
      .ve-grilla td.cuit, .ve-grilla th.h-cuit { padding: 0; }
      /* En el celular no entra en una línea: ahí sí se parte. */
      .ve-grilla col.c-corr, .ve-grilla col.c-corr-ancha { width: 150px; }
      .ve-grilla td.corr { white-space: normal; }
    }
  </style>`;
