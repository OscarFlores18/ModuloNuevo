import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { periodoLegible, periodoLegibleDe, tamanoLegible } from '../../core/fechas';
import { Advertencia, ArchivoGenerado, ClienteEjecucion, Corregido, FilaFaltanteExcel, PasoEjecucion, ResumenEjecucion, Subido, estaActiva, mensajeDeError } from '../../core/models';
import { descargarBlob, guardarEnCarpeta, nombreCarpeta, puedeElegirCarpeta } from '../../core/descargar';
import { escribirTexto, leerTexto } from '../../core/almacen';
import { Reintento, reintentoDe } from '../../core/reintento';
import { ApiService } from '../../core/services/api.service';
import { EjecucionStore } from '../../core/services/ejecucion.store';
import { PerspectivaService } from '../../core/services/perspectiva.service';
import { auxDe } from '../../core/services/subida-xubio.service';
import { Alerta } from '../../core/ui/alerta';
import { AlertasService } from '../../core/ui/alertas.service';
import { ToastService } from '../../core/ui/toast';
<<<<<<< HEAD
import { VistaArchivo, VistaDeArchivo } from '../../core/ui/vista-archivo';
=======
import { VistaPrevia, VistaPreviaArchivo } from '../../core/ui/vista-previa';
>>>>>>> cfaa59e81d49f89dd106f48c556d989b6c79ff75
import {
  ContextoVentana,
  FaltantesDelExcel,
  HojasExcel,
  FilaFaltante,
  CambioPar,
  cambiosDisponibles,
  claveExcel,
  contarErrores,
  esPrioridad,
  faltanteDesdeExcel,
  faltantesParaCargar,
  filasDelExcel,
  destildarLiquidaciones,
  mostrarVentanaDeErrores,
  registroDeHallazgos,
} from './ventana-errores';
import { CorreccionElegida, elegirParaAplicar, estaIncluida, excluidasDe, guardarPrecarga, incluir, paraAplicar } from './seleccion';
import { GRUPOS, Tarea, tareasDe } from './tareas';
import { HistorialPorMes, normalizarBusqueda } from './historial-por-mes';
import { RegistroControl } from './registro-control';
import { ClientesStore } from '../../core/services/clientes.store';
import { ETIQUETA_ARCHIVO, Etapa, EstadoEtapa, INSIGNIA_CLIENTE, INSIGNIA_EJECUCION, Insignia, TEXTO_ETAPA, avanceDe, etapasDe } from './ejecucion.reglas';

/** Un paso que terminó mal o con avisos: lo único que se muestra del detalle si algo falló. */
interface Problema {
  nivel: 'error' | 'aviso';
  /** El paso («ARCA · Compras»): para encontrar su tarea. */
  etiqueta: string;
  titulo: string;
  mensaje: string;
}

/** Lo que pinta cada acordeón: el cliente ya resumido en etapas, avance y problemas. */
interface ClienteVista {
  indice: number;
  nombre: string;
  insignia: Insignia;
  etapas: Etapa[];
  avance: number;
  /** El paso que corre ahora en este cliente («ARCA · Compras»). */
  pasoActual: string | null;
  conError: boolean;
  problemas: Problema[];
  /** Tareas sin tildar de este cliente (se hacen en la pestaña «Qué hay que hacer»). */
  pendientes: number;
  carpeta: string;
  archivos: ArchivoGenerado[];
  /** Los archivos en bloques: Excel, CSV y el resto (cada uno con su título). */
  gruposArchivos: GrupoArchivos[];
  origen: ClienteEjecucion;
}

function problemasDe(pasos: readonly PasoEjecucion[]): Problema[] {
  return pasos
    .filter((p) => p.estado === 'error' || (p.estado === 'aviso' && !!p.mensaje))
    .map((p) => ({
      nivel: p.estado === 'error' ? ('error' as const) : ('aviso' as const),
      etiqueta: p.etiqueta,
      titulo: `${p.etiqueta} ${p.estado === 'error' ? 'falló' : 'terminó con avisos'}`,
      mensaje: p.mensaje || 'El bot no informó el motivo.',
    }));
}

const CLAVE_VISTA_HISTORIAL = 'cf-historial-vista';

/**
 * El monitoreo de un control: estado global, un acordeón por cliente con su
 * línea de tiempo (ARCA -> Xubio -> Auditoría).
 * El registro técnico de los bots no se muestra: queda en debug_log.txt.
 *
 * Los datos llegan del `EjecucionStore`, que consulta al backend cada poco más
 * de un segundo mientras el control está activo. Sin id en la dirección se
 * muestra la ejecución en curso o, si no hay, la última.
 */
@Component({
  selector: 'app-ejecucion',
<<<<<<< HEAD
  imports: [RouterLink, Alerta, VistaArchivo, HistorialPorMes, RegistroControl],
=======
  imports: [RouterLink, Alerta, Ayuda, VistaPrevia],
>>>>>>> cfaa59e81d49f89dd106f48c556d989b6c79ff75
  templateUrl: './ejecucion.html',
})
export class EjecucionPantalla {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly alertas = inject(AlertasService);
  protected readonly store = inject(EjecucionStore);
  private readonly clientesStore = inject(ClientesStore);
  /** Empleado: sin nada de Nuevo control (reintentar, «Volver a correr»); cancelar y responder bloqueados; descargar sí. */
  protected readonly perspectiva = inject(PerspectivaService);

  /** De la ruta /ejecuciones/:id. */
  readonly id = input<string>();

  protected readonly insigniaEjecucion = INSIGNIA_EJECUCION;
  protected readonly etiquetaArchivo = ETIQUETA_ARCHIVO;
  protected readonly textoEtapa = TEXTO_ETAPA;
  /** Verde terminado, azul (con latido) procesando, gris pendiente. */
  protected readonly claseEtapa: Record<EstadoEtapa, string> = {
    ok: 'mf-badge mf-badge-ok',
    procesando: 'mf-badge mf-badge-acento',
    pendiente: 'mf-badge mf-badge-tenue',
    omitido: 'mf-badge mf-badge-tenue',
    aviso: 'mf-badge mf-badge-aviso',
    error: 'mf-badge mf-badge-error',
  };
  protected readonly tamanoLegible = tamanoLegible;

  protected readonly descargando = signal<string | null>(null);
  protected readonly errorDescarga = signal<string | null>(null);
  /** Clientes con la carpeta de archivos plegada (por nombre): de entrada, todas abiertas. */
  private readonly carpetasPlegadas = signal<ReadonlySet<string>>(new Set());

  protected readonly ej = this.store.actual;
  protected readonly activa = computed(() => estaActiva(this.ej()?.estado));

  // --- Pestañas: «Qué hay que hacer» y «Clientes y archivos» ----------------------------

  /** Lo que eligió el usuario; null = la que conviene (las tareas, si hay). */
  protected readonly pestana = signal<'tareas' | 'clientes' | null>(null);
  /** Lo que eligió el usuario en las píldoras: un cliente o «Todos» (null); undefined = todavía nada. */
  private readonly eleccionCliente = signal<string | null | undefined>(undefined);
  /**
   * Las tareas de un solo cliente (null = todos). Sin elección, la lista arranca en
   * el primer cliente con pendientes (o el primero): no se mezclan empresas.
   */
  protected readonly filtroCliente = computed<string | null>(() => {
    const clientes = this.clientesConTareas();
    if (clientes.length < 2) return null;
    const e = this.eleccionCliente();
    if (e === null || (e !== undefined && clientes.includes(e))) return e;
    return clientes.find((c) => this.pendientesDe(c) > 0) ?? clientes[0];
  });
  protected elegirCliente(cliente: string | null): void {
    this.eleccionCliente.set(cliente);
  }
  /** Las tareas que se ven (las del cliente elegido) y cuántas faltan: para «quedan X de Y». */
  protected readonly tareasVista = computed(() => {
    const solo = this.filtroCliente();
    return solo ? this.tareas().filter((t) => t.cliente === solo) : this.tareas();
  });
  protected readonly pendientesVista = computed(() => this.tareasVista().length);

  /** Terminado y con algo para hacer o ya corregido: hay pestañas. */
  protected readonly hayTareas = computed(() => !this.activa() && (this.tareas().length > 0 || this.corregidos().length > 0));
  protected readonly vista = computed(() => (this.hayTareas() ? (this.pestana() ?? 'tareas') : 'clientes'));

  /** «Ver sus tareas» desde un cliente: la pestaña de tareas con solo las de él. */
  protected verTareasDe(cliente: string): void {
    this.eleccionCliente.set(cliente);
    this.pestana.set('tareas');
    this.alInicio();
  }

  protected pendientesDe(cliente: string): number {
    return this.tareas().filter((t) => t.cliente === cliente).length;
  }

  /** El cliente que se está procesando ahora (mientras corre). */
  protected readonly clienteEnCurso = computed(() => this.ej()?.detalle_clientes.find((c) => c.estado === 'en_curso')?.nombre ?? null);

  /** El paso que corre ahora («ARCA · Compras»), para saber qué está haciendo el bot. */
  protected readonly pasoEnCurso = computed(
    () => this.ej()?.detalle_clientes.find((c) => c.estado === 'en_curso')?.pasos.find((p) => p.estado === 'en_curso')?.etiqueta ?? null,
  );

  // --- Encabezado ---------------------------------------------------------------------

  /** «Control de octubre 2026». */
  protected readonly titulo = computed(() => {
    const p = this.ej()?.parametros;
    return p ? `Control de ${periodoLegible(p.desde, p.hasta)}` : '';
  });

  /** «Iniciado el 17/11/26 18:05 · Ventas y Compras · 3 clientes · 43 comprobantes controlados». */
  protected readonly bajada = computed(() => {
    const e = this.ej();
    if (!e) return '';
    const ops = [e.parametros.ventas && 'Ventas', e.parametros.compras && 'Compras'].filter(Boolean).join(' y ');
    const n = this.comprobantesControlados();
    return [
      `Iniciado el ${this.fechaCorta(e.creada)}`,
      ops,
      `${e.clientes} ${e.clientes === 1 ? 'cliente' : 'clientes'}`,
      n && `${n} ${n === 1 ? 'comprobante controlado' : 'comprobantes controlados'}`,
    ]
      .filter(Boolean)
      .join(' · ');
  });

  /** Comprobantes de ARCA que pasaron por el control (todas las operaciones de todos los clientes). */
  protected readonly comprobantesControlados = computed(() => (this.ej()?.resumenes ?? []).reduce((n, r) => n + r.arca, 0));

  protected readonly periodoLegibleDe = periodoLegibleDe;

  // --- Qué hay que hacer: los hallazgos como tareas para tildar --------------------------

  /** Los hallazgos y, si la hoja del Excel tiene faltantes sin hallazgo, uno armado desde la hoja. */
  protected readonly tareas = computed(() =>
    this.activa() ? [] : tareasDe([...(this.ej()?.advertencias ?? []), ...this.faltantesSoloEnHoja()], this.esPropio),
  );

  // --- Clientes sin Xubio (MATERIALES SAN FERNANDO) -----------------------------------

  /** Los que se controlaron contra el Libro IVA de su sistema: en pantalla no hay Xubio. */
  private readonly propios = computed(() => new Set(this.ej()?.parametros?.libro_propio ?? []));
  protected readonly esPropio = (cliente: string): boolean => this.propios().has(cliente);
  /** Todo el control es de clientes sin Xubio. */
  protected readonly todoPropio = computed(() => {
    const c = this.ej()?.detalle_clientes ?? [];
    return c.length > 0 && c.every((x) => this.esPropio(x.nombre));
  });
  /** Etiqueta del archivo: lo que la auditoría copió como libro es «Libro IVA», no «Xubio». */
  protected etiquetaDe(cliente: string, tipo: string): string {
    return tipo === 'xubio' && this.esPropio(cliente) ? 'Libro IVA' : (this.etiquetaArchivo[tipo] ?? tipo);
  }
  /** Las tareas no se tildan a mano: desaparecen cuando el control vuelve a correr y ya no aparecen. */
  protected readonly pendientes = computed(() => this.tareas().length);
  protected readonly gruposTareas = computed(() => {
    const visibles = this.tareasVista();
    let desde = 0;
    return GRUPOS.map((g) => ({ ...g, tareas: visibles.filter((t) => t.grupo === g.id) }))
      .filter((g) => g.tareas.length)
      .map((g) => {
        const conNumero = { ...g, desde };  // el número de orden sigue de un grupo al otro
        desde += g.tareas.length;
        return conNumero;
      });
  });
  /** Para el filtro: los clientes que tienen tareas. */
  protected readonly clientesConTareas = computed(() => [...new Set(this.tareas().map((t) => t.cliente))]);

  // --- Aplicar cambios: solo si se pide (elegir con checkbox, corregir con el botón) --

  /** Los pares de «Error» que se pueden corregir con el dato de ARCA. */
  protected readonly cambios = computed(() => (this.activa() ? [] : cambiosDisponibles(this.ej()?.advertencias ?? [])));
  /** Los tildados (se guardan en este navegador, por control). */
  protected readonly seleccionados = computed(() => {
    const id = this.ej()?.id;
    return this.cambios().filter((c) => paraAplicar(id, c.clave));
  });
  /** Esperando al servidor: los checkboxes y el botón quedan bloqueados. */
  protected readonly aplicando = signal(false);

  protected cambiosDe(a: Advertencia): CambioPar[] {
    return this.cambios().filter((c) => c.datos.cliente === a.cliente && c.datos.operacion === a.operacion && TIPO_CAMPO[a.tipo] === c.datos.campo);
  }

  protected elegidos(a: Advertencia): number {
    const id = this.ej()?.id;
    return this.cambiosDe(a).filter((c) => paraAplicar(id, c.clave)).length;
  }

  protected alternarCambios(a: Advertencia, ev: Event): void {
    if (!this.perspectiva.canEdit() || this.aplicando()) return;
    elegirParaAplicar(this.ej()?.id, this.cambiosDe(a).map((c) => c.clave), (ev.target as HTMLInputElement).checked);
  }

  /** Lo que ya dejó «Aplicar cambios» en el Libro IVA y su AUX, por cliente y operación. */
  protected readonly corregidos = computed(() =>
    (this.ej()?.detalle_clientes ?? []).flatMap((c, indice) =>
      (['Compras', 'Ventas'] as const)
        .map((op) => ({ indice, cliente: c.nombre, operacion: op, dato: c.corregidos?.[op] }))
        .filter((x): x is { indice: number; cliente: string; operacion: 'Compras' | 'Ventas'; dato: Corregido } => !!x.dato?.cambios.length)
        .map((x) => ({ ...x, cambios: x.dato.cambios.map(textoArreglo) })),
    ),
  );

  /**
   * Manda los tildados al servidor: corrige el Libro IVA, vuelve a cruzar y devuelve el
   * control nuevo. Recién con esa respuesta cambia la pantalla.
   */
  protected async aplicarCambios(): Promise<void> {
    const e = this.ej();
    const elegidos = this.seleccionados();
    if (!e || !elegidos.length || this.aplicando() || !this.perspectiva.canEdit()) return;
    this.aplicando.set(true);
    try {
      const r = await this.api.aplicarCambios(e.id, elegidos.map((c) => c.datos));
      const conError = r.resultados.filter((x) => x.error);
      // Los de una operación que falló (por ejemplo, Excel abierto) quedan tildados
      // para reintentar; los demás ya se aplicaron.
      const fallaron = new Set(conError.map((x) => `${x.cliente}|${x.operacion}`));
      elegirParaAplicar(
        e.id,
        elegidos.filter((c) => !fallaron.has(`${c.datos.cliente}|${c.datos.operacion}`)).map((c) => c.clave),
        false,
      );
      this.store.reemplazar(r.ejecucion);
      void this.cargarHojas(e.id);
      const aplicados = r.resultados.reduce((n, x) => n + x.aplicados, 0);
      const fallidos = r.resultados.flatMap((x) => x.no_aplicados);
      if (aplicados) {
        this.toast.ok(
          'Excel actualizado',
          `Se ${aplicados === 1 ? 'actualizó 1 comprobante' : `actualizaron ${aplicados} comprobantes`} en el Libro IVA y se re-chequeó el control.`,
        );
      } else {
        this.toast.aviso('No se aplicó ningún cambio', 'Ningún comprobante elegido se pudo corregir: mirá el motivo de cada uno.');
      }
      for (const x of conError) this.toast.aviso(`${x.cliente} · ${x.operacion}: no se aplicó`, x.error ?? '');
      if (fallidos.length) {
        this.toast.aviso(
          `${fallidos.length} ${fallidos.length === 1 ? 'cambio no se aplicó' : 'cambios no se aplicaron'}`,
          fallidos.map((f) => `${f.comprobante || f.numero}: ${f.motivo}`).join(' '),
        );
      }
    } catch (err) {
      void this.alertas.mostrarErrorHumano('No se pudieron aplicar los cambios', '', mensajeDeError(err));
    } finally {
      this.aplicando.set(false);
    }
  }

  /** Para la ventana de hallazgos: cuántos hay tildados y el botón. */
  private readonly aplicarDesdeVentana = {
    contar: () => this.seleccionados().length,
    alAplicar: () => void this.aplicarCambios(),
  };

  /** El destino del botón de la tarea; el empleado no ve los que arman un control nuevo. */
  protected destinoVisible(t: Tarea): Tarea['destino'] {
    const d = t.destino;
    return d && ('ruta' in d || this.perspectiva.canEdit()) ? d : undefined;
  }

  /** El botón de la tarea: una pantalla de la app o un control nuevo solo con ese cliente. */
  protected irA(t: Tarea): void {
    const d = this.destinoVisible(t);
    if (!d) return;
    if ('ruta' in d) {
      void this.router.navigate([d.ruta]);
      return;
    }
    const e = this.ej();
    if (!e) return;
    const p = e.parametros;
    const reintento = { clientes: [t.cliente], desde: p.desde, hasta: p.hasta, ventas: p.ventas, compras: p.compras, creada: e.creada };
    void this.router.navigate(['/control'], { state: { reintento } });
  }

  // --- «Ya los subí»: lo que se cargó, hasta que otro control lo confirme --------------

  protected subidoDe(a: Advertencia): Subido | null {
    const c = this.ej()?.detalle_clientes.find((x) => x.nombre === a.cliente);
    return (a.operacion && c?.subidos?.[a.operacion]) || null;
  }

  protected textoSubido(a: Advertencia, s: Subido): string {
    return `${this.esPropio(a.cliente) ? 'Cargado en el sistema del cliente' : 'Subido a Xubio'} el ${this.fechaCorta(s.fecha)}`;
  }

  protected readonly marcando = signal(false);

  protected async marcarSubido(a: Advertencia, si: boolean): Promise<void> {
    const e = this.ej();
    const indice = e?.detalle_clientes.findIndex((c) => c.nombre === a.cliente) ?? -1;
    if (!e || indice < 0 || !a.operacion || this.marcando() || !this.perspectiva.canEdit()) return;
    this.marcando.set(true);
    try {
      await this.store.marcarSubido(e.id, indice, a.operacion, si ? 'manual' : null);
    } catch (err) {
      this.toast.error('No se pudo anotar', mensajeDeError(err));
    } finally {
      this.marcando.set(false);
    }
  }

  /** Nuevo control ya armado con ese cliente, período y operación, para confirmar lo subido. */
  protected volverAControlar(a: Advertencia): void {
    const e = this.ej();
    if (!e || !this.perspectiva.canEdit()) return;
    // El período que tuvo ese cliente (puede ser propio), no el general del control.
    const suyo = this.store.historial().find((h) => h.id === e.id)?.operaciones?.find((o) => o.cliente === a.cliente && o.operacion === a.operacion);
    const reintento: Reintento = {
      clientes: [a.cliente],
      desde: suyo?.desde ?? e.parametros.desde,
      hasta: suyo?.hasta ?? e.parametros.hasta,
      ventas: a.operacion === 'Ventas',
      compras: a.operacion === 'Compras',
      creada: e.creada,
      trasSubir: true,
    };
    void this.router.navigate(['/control'], { state: { reintento } });
  }

  /** Se muestra «Subir a Xubio»: control terminado y está el AUX (deshabilitado si no hay partidas o es Empleado). */
  protected puedeSubir(a: Advertencia): boolean {
    const c = this.clientes().find((x) => x.nombre === a.cliente);
    // Los que no usan Xubio (MATERIALES SAN FERNANDO) cargan los faltantes en su sistema.
    if (this.ej()?.parametros?.libro_propio?.includes(a.cliente)) return false;
    return a.tipo === 'faltante_en_xubio' && !!a.operacion && !this.activa() && !!c && !!auxDe(c.origen, a.operacion);
  }

  /**
   * Lleva a «Faltantes a Xubio» con el paso 2 ya armado: el AUX del control sin las
   * filas destildadas y las correcciones elegidas en «Error». Sin arrastrar archivos.
   */
  protected subirAXubio(a: Advertencia): void {
    const e = this.ej();
    const c = this.clientes().find((x) => x.nombre === a.cliente);
    if (!this.perspectiva.canEdit() || !e || !c || !a.operacion) return;
    const aux = auxDe(c.origen, a.operacion);
    if (!aux) {
      this.toast.error('No se encontró el AUX de este control.', `${c.nombre} · ${a.operacion}: usá «Subir a Xubio» con el archivo.`);
      return;
    }
    destildarLiquidaciones([a], e.id);
    const filas = this.faltantesDe(a);
    const partidas = filas.filter((f) => this.incluida(a, f));
    if (!partidas.length) {
      this.toast.aviso('No hay comprobantes tildados.', 'Tildá al menos uno para subirlo a Xubio.');
      return;
    }
    guardarPrecarga({
      ejecucionId: e.id,
      indice: c.indice,
      cliente: c.nombre,
      operacion: a.operacion,
      aux,
      excluir: excluidasDe(e.id, c.nombre, a.operacion),
      partidas: partidas.map(({ fecha, tipo, comprobante, cuit, razon, total }) => ({ fecha, tipo, comprobante, cuit, razon, total })),
      total: filas.length,
      correcciones: correccionesHechas(c.origen.corregidos?.[a.operacion]),
    });
    void this.router.navigate(['/convertir-aux'], { queryParams: { desde: 'control' } });
  }

  // --- Qué se sube: checkbox por comprobante (la misma elección que en la ventana) -----

  protected incluida(a: Advertencia, f: FilaFaltante): boolean {
    return estaIncluida(this.ej()?.id, a.cliente, a.operacion ?? '', f.clave);
  }

  protected tildadas(a: Advertencia, filas: readonly FilaFaltante[]): number {
    return filas.filter((f) => this.incluida(a, f)).length;
  }

  protected alternarFila(a: Advertencia, f: FilaFaltante, ev: Event): void {
    if (!this.perspectiva.canEdit()) return;
    incluir(this.ej()?.id, a.cliente, a.operacion ?? '', f.clave, (ev.target as HTMLInputElement).checked);
  }

  protected alternarTodas(a: Advertencia, filas: readonly FilaFaltante[], ev: Event): void {
    if (!this.perspectiva.canEdit()) return;
    const si = (ev.target as HTMLInputElement).checked;
    for (const f of filas) incluir(this.ej()?.id, a.cliente, a.operacion ?? '', f.clave, si);
  }

  /** Para la ventana de hallazgos (función suelta: se pasa como callback). */
  private readonly alSubir = (a: Advertencia) => this.subirAXubio(a);

  /** La ventana de hallazgos solo con esa tarea: los comprobantes tal cual están en el Excel. */
  protected async verDetalle(t: Tarea): Promise<void> {
    await this.asegurarHojas();
    const a = t.advertencia;
    // El armado desde la hoja no trae comprobantes: la ventana los toma del Excel.
    const reales = a.comprobantes.length || a.tipo !== 'faltante_en_xubio' ? [a] : [];
    void mostrarVentanaDeErrores(reales, [],this.perspectiva.canEdit(), this.alSubir, this.ej()?.id, this.hojaDe(t.advertencia), this.aplicarDesdeVentana, this.contextoVentana());
  }

  // --- Lo que no cruzó, tal como está en los AUX ---------------------------------------

  /** Por «cliente|operación»: partidas de ARCA sin Libro IVA y del Libro IVA sin ARCA, leídas del Excel. */
  private readonly hojas = signal<HojasExcel>({ sinLibro: new Map(), sinArca: new Map() });

  /** Solo la parte del Excel de esa advertencia (para abrir la ventana con un solo hallazgo). */
  private hojaDe(a: Advertencia): HojasExcel | undefined {
    if (!a.operacion || (a.tipo !== 'faltante_en_xubio' && a.tipo !== 'faltante_en_arca')) return undefined;
    const clave = claveExcel(a.cliente, a.operacion);
    const lado = a.tipo === 'faltante_en_xubio' ? 'sinLibro' : 'sinArca';
    const filas = this.hojas()[lado].get(clave);
    if (!filas) return undefined;
    const vacio: FaltantesDelExcel = new Map();
    return { sinLibro: vacio, sinArca: vacio, [lado]: new Map([[clave, filas]]) };
  }

  /** Para «Qué hay que hacer» y el acordeón: la hoja del Excel o, si no se pudo leer, lo del hallazgo. */
  protected faltantesDe(a: Advertencia): FilaFaltante[] {
    const filas = a.operacion ? this.hojas().sinLibro.get(claveExcel(a.cliente, a.operacion)) : undefined;
    return filas && a.operacion ? filasDelExcel(filas, this.ej()?.advertencias ?? [], a.cliente, a.operacion) : faltantesParaCargar(a);
  }

  /** Lee las hojas cuando el control terminó (una vez por control). */
  private readonly claveHojas = computed(() => {
    const e = this.ej();
    return e && !estaActiva(e.estado) ? e.id : null;
  });

  private async cargarHojas(id: string): Promise<void> {
    const e = this.ej();
    if (!e) return;
    const sinLibro = new Map<string, FilaFaltanteExcel[]>();
    const sinArca = new Map<string, FilaFaltanteExcel[]>();
    await Promise.all(
      e.detalle_clientes.map(async (c, indice) => {
        if (!c.archivos.some((a) => /^(?:AUX - )?Control de facturas/i.test(a.nombre))) return;
        try {
          const leido = await this.api.faltantes(id, indice);
          for (const op of ['Ventas', 'Compras'] as const) {
            if (leido.sin_libro?.[op]) sinLibro.set(claveExcel(c.nombre, op), leido.sin_libro[op]);
            if (leido.sin_arca?.[op]) sinArca.set(claveExcel(c.nombre, op), leido.sin_arca[op]);
          }
        } catch {
          // Sin el Excel se muestra lo del hallazgo.
        }
      }),
    );
    if (this.claveHojas() === id) this.hojas.set({ sinLibro, sinArca });
  }

  /** Lleva la vista al principio del control (al cambiar de pestaña desde abajo). */
  private alInicio(): void {
    document.getElementById('t-ejecucion')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // --- Reintentar e historial ----------------------------------------------------------

  /** Terminado y con clientes que fallaron o no llegaron a correr: se pueden reintentar. */
  protected readonly reintento = computed(() => {
    const e = this.ej();
    return e && !this.activa() && e.estado !== 'frenada' ? reintentoDe(e) : null;
  });

  // --- Frenar y reanudar ----------------------------------------------------------------

  /** Los clientes que quedaron por hacer en un control frenado. */
  protected readonly porHacer = computed(() => {
    const e = this.ej();
    return e?.estado === 'frenada' ? e.detalle_clientes.filter((c) => c.estado === 'pendiente').map((c) => c.nombre) : [];
  });
  protected readonly reanudando = signal(false);

  protected async frenar(): Promise<void> {
    if (!this.perspectiva.canEdit()) return;
    try {
      await this.store.frenar();
      this.toast.info('Frenando el control', 'Termina el paso en curso y se frena. Después lo podés reanudar.');
    } catch (e) {
      this.toast.error('No se pudo frenar el control', mensajeDeError(e));
    }
  }

  protected async reanudar(): Promise<void> {
    const e = this.ej();
    if (!e || !this.perspectiva.canEdit() || this.reanudando()) return;
    this.reanudando.set(true);
    try {
      await this.store.reanudar();
    } catch (err) {
      // 422: se cerró la app y la clave de Xubio no estaba guardada. Nuevo control la pide.
      const r = (err as { status?: number })?.status === 422 ? reintentoDe(e) : null;
      if (!r) this.toast.error('No se pudo reanudar', mensajeDeError(err));
      else if (
        await this.alertas.confirmar(
          'Falta la clave de Xubio',
          `${mensajeDeError(err)} Se puede armar un control nuevo con lo que falta (${r.clientes.join(', ')}) y escribirla ahí.`,
          'Armar control nuevo',
        )
      )
        void this.router.navigate(['/control'], { state: { reintento: r } });
    } finally {
      this.reanudando.set(false);
    }
  }

  /** Abre Nuevo control con esos clientes, el mismo período y las mismas operaciones. */
  protected reintentar(): void {
    if (!this.perspectiva.canEdit()) return;
    const r = this.reintento();
    if (r) void this.router.navigate(['/control'], { state: { reintento: r } });
  }

  private readonly formatoFecha = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

  /** «17/11/26 18:05». */
  /** Saca un control del historial. Los Excel y las carpetas del cliente quedan. */
  protected async borrarDelHistorial(h: ResumenEjecucion): Promise<void> {
    const periodo = this.periodoLegibleDe(h.periodo);
    const ok = await this.alertas.confirmarAccionPeligrosa(
      '¿Borrar este control del historial?',
      `${periodo.charAt(0).toUpperCase() + periodo.slice(1)} ·${this.fechaCorta(h.creada)} · ${h.clientes} ${h.clientes === 1 ? 'cliente' : 'clientes'}. Solo se saca de esta lista: los Excel que generó quedan en las carpetas del cliente.`,
      'Sí, borrar',
    );
    if (!ok) return;
    const mirando = this.ej()?.id === h.id;
    try {
      await this.store.eliminar(h.id);
      this.toast.ok('Borrado', 'El control se sacó del historial.');
      if (mirando) void this.router.navigate(['/ejecuciones'], { replaceUrl: true });
    } catch (e) {
      this.toast.error('No se pudo borrar', mensajeDeError(e));
    }
  }

  protected fechaCorta(iso: string): string {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? iso : this.formatoFecha.format(d).replace(',', '');
  }

  /** La etiqueta de cada control en el historial: cómo terminó, en pocas palabras. */
  protected textoResultado(h: ResumenEjecucion): string {
    if (h.estado === 'en_curso') return 'En curso…';
    if (h.estado === 'esperando') return 'Esperando tu respuesta';
    if (h.estado === 'cancelada') return 'Cancelado';
    if (h.estado === 'frenada') return h.totales.pendientes ? `Frenado · ${h.totales.pendientes} sin hacer` : 'Frenado';
    if (h.estado === 'error') return 'Se cortó';
    const t = h.totales;
    const partes = [t.con_errores && `${t.con_errores} con errores`, t.ok && `${t.ok} OK`, t.pendientes && `${t.pendientes} sin hacer`].filter(Boolean);
    return partes.join(' · ') || '—';
  }

  protected claseResultado(h: ResumenEjecucion): string {
    if (h.estado === 'en_curso' || h.estado === 'esperando') return 'ej-hist-res-curso';
    if (h.estado === 'cancelada') return 'ej-hist-res-gris';
    if (h.estado === 'error') return 'ej-hist-res-error';
    if (h.estado === 'frenada') return 'ej-hist-res-mal';
    return h.totales.con_errores > 0 ? 'ej-hist-res-mal' : 'ej-hist-res-ok';
  }

  /** El resultado en la tarjeta del historial: con un solo cliente, sin el «1». */
  protected resultadoCorto(h: ResumenEjecucion): string {
    const t = h.totales;
    if (h.estado !== 'finalizada' || (h.nombres?.length || h.clientes) !== 1) return textoCorto(this.textoResultado(h));
    if (t.con_errores) return 'Con errores';
    if (t.pendientes) return 'Sin hacer';
    return t.ok ? '✓ OK' : '—';
  }

  /** El cliente del control (lo que se busca a ojo); con varios, el primero y cuántos más. */
  protected clienteHist(h: ResumenEjecucion): string {
    const nombres = h.nombres ?? [];
    if (!nombres.length) return h.clientes ? `${h.clientes} ${h.clientes === 1 ? 'cliente' : 'clientes'}` : 'Sin clientes';
    return nombres.length === 1 ? nombres[0] : `${nombres[0]} y ${nombres.length - 1} más`;
  }

  // --- Reloj (cuenta regresiva de la pausa entre clientes) ---------------------------

  /** Avanza una vez por segundo solo mientras el control está activo. */
  private readonly ahora = signal(Date.now());


  // --- KPIs --------------------------------------------------------------------------

  /** Los que llegaron al final (los cancelados no cuentan). */
  protected readonly procesados = computed(() => this.ej()?.detalle_clientes.filter((c) => c.estado === 'ok' || c.estado === 'con_errores').length ?? 0);

  /** Pasos que fallaron, sumando todos los clientes. */
  protected readonly errores = computed(
    () => this.ej()?.detalle_clientes.reduce((n, c) => n + c.pasos.filter((p) => p.estado === 'error').length, 0) ?? 0,
  );

  protected readonly progreso = computed(() => avanceDe(this.ej()?.detalle_clientes.flatMap((c) => this.pasosVisibles(c)) ?? []));

  /** Sin Xubio (MATERIALES), copiar el Libro IVA cargado es instantáneo: no cuenta en el avance. */
  private pasosVisibles(c: ClienteEjecucion): PasoEjecucion[] {
    return this.esPropio(c.nombre) ? c.pasos.filter((p) => p.id !== 'xubio' && !p.id.startsWith('xubio_')) : c.pasos;
  }

  protected readonly clientes = computed<ClienteVista[]>(() =>
    (this.ej()?.detalle_clientes ?? []).map((c, indice) => {
      const archivos = ordenarArchivos(c.archivos);
      return {
        indice,
        nombre: c.nombre,
        insignia: INSIGNIA_CLIENTE[c.estado],
        etapas: etapasDe(c.pasos, this.esPropio(c.nombre), this.activa()),
        avance: avanceDe(this.pasosVisibles(c)),
        pasoActual: c.pasos.find((p) => p.estado === 'en_curso')?.etiqueta ?? null,
        conError: c.estado === 'con_errores',
        problemas: problemasDe(c.pasos),
        pendientes: this.pendientesDe(c.nombre),
        carpeta: c.carpeta,
        archivos,
        gruposArchivos: agruparArchivos(archivos),
        origen: c,
      };
    }),
  );

  /**
   * Faltantes en IVA que están en la hoja del Excel pero sin hallazgo (el control las
   * pasó a «Error»): uno armado desde la hoja, para que también sean una tarea.
   */
  private readonly faltantesSoloEnHoja = computed<Advertencia[]>(() => {
    const reales = (this.ej()?.advertencias ?? []).filter(esPrioridad);
    return (this.ej()?.detalle_clientes ?? []).flatMap((c) =>
      (['Ventas', 'Compras'] as const)
        .filter((op) => !reales.some((a) => a.cliente === c.nombre && a.operacion === op))
        .map((op) => [op, this.hojas().sinLibro.get(claveExcel(c.nombre, op))?.length ?? 0] as const)
        .filter(([, n]) => n > 0)
        .map(([op, n]) => faltanteDesdeExcel(c.nombre, op, n)),
    );
  });

  // --- Historial: por mes y cliente, o por día con los clientes de cada control ---------

  protected readonly vistaHistorial = signal<'mes' | 'dia'>(leerTexto('local', CLAVE_VISTA_HISTORIAL) === 'dia' ? 'dia' : 'mes');
  protected readonly nombresClientes = computed(() => this.clientesStore.lista().map((c) => c.nombre));

  protected verHistorial(vista: 'mes' | 'dia'): void {
    this.vistaHistorial.set(vista);
    escribirTexto('local', CLAVE_VISTA_HISTORIAL, vista);
  }

  protected readonly busqueda = signal('');

  protected readonly historialAgrupado = computed(() => {
    const q = normalizarBusqueda(this.busqueda());
    const grupos: { dia: string; items: ResumenEjecucion[] }[] = [];
    for (const h of this.store.historial()) {
      if (q && !normalizarBusqueda([...(h.nombres ?? []), periodoLegibleDe(h.periodo)].join(' ')).includes(q)) continue;
      const dia = diaDe(h.creada);
      const ultimo = grupos.at(-1);
      if (ultimo?.dia === dia) ultimo.items.push(h);
      else grupos.push({ dia, items: [h] });
    }
    return grupos;
  });

  /**
   * El historial es de EJECUCIONES: el título es el período del control
   * («Septiembre 2026»), no uno de sus clientes. Los clientes van abajo, todos, en chico.
   */
  protected tituloHist(h: ResumenEjecucion): string {
    const p = periodoLegibleDe(h.periodo);
    return p.charAt(0).toUpperCase() + p.slice(1);
  }

  /** Los clientes del control, separados por coma (la línea se corta con «…»; el título del ítem los tiene todos). */
  protected clientesHist(h: ResumenEjecucion): string {
    return (h.nombres ?? []).join(', ');
  }

  protected horaDe(iso: string): string {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  // --- Pausa entre clientes ----------------------------------------------------------

  protected readonly segundosPausa = computed(() => {
    const p = this.ej()?.pausa;
    return p ? Math.max(0, Math.ceil(p.vence - this.ahora() / 1000)) : 0;
  });
  // --- Ventana de errores (lo que encontró la auditoría y los pasos que fallaron) -----

  protected readonly conteoErrores = computed(() => contarErrores(this.ej()?.advertencias ?? []));

  /**
   * Mails de los clientes, período y cuenta de Gmail para «Consultar al
   * cliente». La cuenta es el usuario de Xubio con el que se corrió el control
   * (la de la empresa): Gmail redacta con ella (`authuser`).
   */
  private contextoVentana(): ContextoVentana {
    const emails: Record<string, string> = {};
    for (const c of this.clientesStore.lista()) if (c.email) emails[c.nombre] = c.email;
    // Controles viejos sin usuario en los parámetros: el de Xubio guardado en Ajustes.
    const cuenta = this.ej()?.parametros?.xubio_usuario?.trim() || this.cuentaXubio();
    // Backend en esta PC: aprieta Ctrl+V en Gmail por nosotros.
    const pegarEnGmail = this.enEstaPc() ? () => this.api.pegarMail() : undefined;
    return { emails, periodo: this.ej()?.periodo ?? '', cuenta, pegarEnGmail, descargarExcelFaltantes: (c, op) => this.descargarExcelFaltantes(c, op),
      descargarHallazgos: (c) => this.descargarHallazgos(c),
      libroPropio: this.esPropio,
    };
  }

  /** «Descargar hallazgos»: los avisos del control en un Excel, como registro. */
  private async descargarHallazgos(cliente: string | null): Promise<void> {
    const e = this.ej();
    if (!e) throw new Error('Sin control');
    const bloques = registroDeHallazgos(e.advertencias ?? [], cliente);
    if (!bloques.length) throw new Error('Sin hallazgos');
    const { nombre, contenido } = await this.api.hallazgosExcel(e.id, cliente, bloques);
    const bytes = Uint8Array.from(atob(contenido), (c) => c.charCodeAt(0));
    descargarBlob(nombre, new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  }

  /** «Pedir que las carguen»: baja el Excel de las partidas de ARCA no encontradas para adjuntarlo. */
  private async descargarExcelFaltantes(cliente: string, operacion: string | null): Promise<void> {
    const e = this.ej();
    const indice = e?.detalle_clientes.findIndex((c) => c.nombre === cliente) ?? -1;
    if (!e || indice < 0) throw new Error('Cliente no encontrado');
    const { nombre, contenido } = await this.api.faltantesExcel(e.id, indice, operacion);
    const bytes = Uint8Array.from(atob(contenido), (c) => c.charCodeAt(0));
    descargarBlob(nombre, new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  }

  /** Usuario de Xubio guardado en Ajustes (la cuenta de la empresa), de respaldo para `authuser`. */
  private readonly cuentaXubio = signal('');
  /** El backend corre en esta PC (puede apretar teclas en Gmail). */
  private readonly enEstaPc = signal(false);

  /** Cuántas filas de faltantes se muestran en la tarjeta (el resto, en «Ver comprobantes»). */
  protected readonly maxFaltantes = 8;

  /**
   * Antes de abrir la ventana: si algún cliente con su Excel de control todavía no tiene
   * leídas sus hojas (se abrió mientras terminaba o falló la lectura), se vuelven a pedir.
   * Sin ellas el mail de «A revisar» sale sin neto ni IVA.
   */
  private async asegurarHojas(): Promise<void> {
    const id = this.claveHojas();
    const e = this.ej();
    if (!id || !e) return;
    const { sinLibro, sinArca } = this.hojas();
    const leido = (cliente: string) => [...sinLibro.keys(), ...sinArca.keys()].some((k) => k.startsWith(`${cliente}|`));
    const falta = e.detalle_clientes.some((c) => c.archivos.some((a) => /^(?:AUX - )?Control de facturas/i.test(a.nombre)) && !leido(c.nombre));
    if (falta) await this.cargarHojas(id);
  }

  protected async verErrores(): Promise<void> {
    await this.asegurarHojas();
    const a = this.ej()?.advertencias;
    if (a?.length || this.hojas().sinLibro.size || this.hojas().sinArca.size)
      void mostrarVentanaDeErrores(a ?? [], this.ej()?.resumenes ?? [], this.perspectiva.canEdit(), this.todoPropio() ? undefined : this.alSubir, this.ej()?.id, this.hojas(), this.aplicarDesdeVentana, this.contextoVentana(), this.filtroCliente() ?? undefined);
  }

  protected readonly siguienteCliente = computed(() => {
    const e = this.ej();
    if (!e?.pausa) return null;
    const i = e.detalle_clientes.findIndex((c) => c.nombre === e.pausa!.cliente);
    return e.detalle_clientes[i + 1]?.nombre ?? null;
  });

  constructor() {
    void this.store.cargarHistorial();
    void this.clientesStore.cargar();
    this.api.ajustes().then(
      (a) => {
        this.cuentaXubio.set(a.xubio?.usuario?.trim() ?? '');
        this.enEstaPc.set(!!a.dialogos_locales);
      },
      () => undefined,
    );

    // El reloj corre solo con el control activo.
    effect((alLimpiar) => {
      if (!this.activa()) return;
      this.ahora.set(Date.now());
      const reloj = setInterval(() => this.ahora.set(Date.now()), 1000);
      alLimpiar(() => clearInterval(reloj));
    });

    effect(() => {
      const id = this.id();
      untracked(() => void this.abrir(id));
    });

    // Al terminar (o al abrir uno terminado), se leen las hojas «Faltantes en Libro IVA».
    effect(() => {
      const id = this.claveHojas();
      untracked(() => {
        this.hojas.set({ sinLibro: new Map(), sinArca: new Map() });
        if (id) void this.cargarHojas(id);
      });
    });

    // Las liquidaciones bancarias (ya están en Xubio en el extracto) arrancan destildadas.
    effect(() => {
      const e = this.ej();
      const advertencias = e?.advertencias;
      if (e && advertencias?.length) untracked(() => destildarLiquidaciones(advertencias, e.id));
    });
  }

  private async abrir(id: string | undefined): Promise<void> {
    this.carpetasPlegadas.set(new Set());
    this.pestana.set(null);
    this.eleccionCliente.set(undefined);
    this.errorDescarga.set(null);
    if (id) {
      this.store.seguir(id);
      return;
    }
    // Sin id: la que está corriendo o, si no, la última.
    try {
      const activa = await this.api.activa();
      const elegida = activa?.id ?? (await this.api.ejecuciones())[0]?.id;
      if (elegida) void this.router.navigate(['/ejecuciones', elegida], { replaceUrl: true });
      else this.store.actual.set(null);
    } catch (e) {
      this.store.error.set(mensajeDeError(e));
    }
  }

  // --- Detener ----------------------------------------------------------------------

  /** Pide confirmación (SweetAlert2) y, si se confirma, frena el control. */
  protected async detener(): Promise<void> {
    if (!this.perspectiva.canEdit()) return;
    const ok = await this.alertas.confirmarAccionPeligrosa(
      '¿Cancelar el control?',
      'El paso que se está haciendo termina igual y los clientes que faltan quedan sin hacer. Para seguirlo más tarde, usá «Frenar».',
    );
    if (ok) await this.cancelar();
  }

  private async cancelar(): Promise<void> {
    await this.store.cancelar();
    if (this.ej()?.cancelar_pedido) {
      this.toast.aviso('Cancelación pedida', 'El paso en curso termina y después el control se frena.');
    } else {
      this.toast.error('No se pudo cancelar el control', this.store.error() ?? '');
    }
  }

  // --- Archivos ----------------------------------------------------------------------

  protected carpetaAbierta(nombre: string): boolean {
    return !this.carpetasPlegadas().has(nombre);
  }

  protected alternarCarpeta(nombre: string): void {
    this.carpetasPlegadas.update((plegadas) => {
      const s = new Set(plegadas);
      if (!s.delete(nombre)) s.add(nombre);
      return s;
    });
  }

<<<<<<< HEAD
  /** El ojo: el archivo como tabla, sin descargar nada. */
  protected readonly vistaAbierta = signal(false);
  protected readonly vistaNombre = signal('');
  protected readonly vistaDatos = signal<VistaDeArchivo | null>(null);
  protected readonly vistaCargando = signal(false);

  protected async ver(c: ClienteVista, archivo: ArchivoGenerado): Promise<void> {
    const e = this.ej();
    if (!e) return;
    this.vistaNombre.set(archivo.nombre);
    this.vistaDatos.set(null);
    this.vistaCargando.set(true);
    this.vistaAbierta.set(true);
    try {
      const v = await this.api.vistaArchivo(e.id, c.indice, archivo.nombre);
      // Si mientras tanto se abrió otro, este ya no va.
      if (this.vistaNombre() === archivo.nombre) this.vistaDatos.set(v);
    } catch (err) {
      this.vistaAbierta.set(false);
      this.toast.error('No se pudo ver el archivo', mensajeDeError(err, `No se pudo abrir «${archivo.nombre}».`));
    } finally {
      this.vistaCargando.set(false);
    }
  }

  protected sePuedeVer(nombre: string): boolean {
    return /\.(xlsx|xlsm|xls|csv|txt)$/i.test(nombre);
  }

=======
  /** «Vista previa»: el archivo como tablas, en una ventana, sin descargarlo. */
  protected readonly previa = signal<{ nombre: string; vista: VistaPreviaArchivo | null; cargando: boolean; error: string | null } | null>(null);

  protected async verPrevia(c: ClienteVista, archivo: ArchivoGenerado): Promise<void> {
    const e = this.ej();
    if (!e) return;
    const nombre = archivo.nombre;
    this.previa.set({ nombre, vista: null, cargando: true, error: null });
    try {
      const vista = await this.api.vistaPrevia(e.id, c.indice, nombre);
      if (this.previa()?.nombre === nombre) this.previa.set({ nombre, vista, cargando: false, error: null });
    } catch (err) {
      if (this.previa()?.nombre === nombre) this.previa.set({ nombre, vista: null, cargando: false, error: mensajeDeError(err, `No se pudo abrir «${nombre}».`) });
    }
  }

>>>>>>> cfaa59e81d49f89dd106f48c556d989b6c79ff75
  /**
   * Descarga del navegador, igual que en «Subir a Xubio»: en la app de escritorio
   * pregunta dónde guardarlo; en el navegador va a Descargas.
   */
  protected async descargar(c: ClienteVista, archivo: ArchivoGenerado): Promise<void> {
    const e = this.ej();
    if (!e) return;
    this.descargando.set(`${c.indice}/${archivo.nombre}`);
    this.errorDescarga.set(null);
    try {
      descargarBlob(archivo.nombre, await this.api.archivo(e.id, c.indice, archivo.nombre));
    } catch (err) {
      const msg = mensajeDeError(err, `No se pudo descargar «${archivo.nombre}».`);
      this.errorDescarga.set(msg);
      this.toast.error('No se pudo descargar', msg);
    } finally {
      this.descargando.set(null);
    }
  }

  /**
   * Sin .zip y siempre preguntando dónde. En esta PC (app de escritorio): la ventana
   * de Windows para elegir carpeta; van a <elegida>/mmaaaa/Control de facturas/N° control.
   * En el navegador: su explorador de carpetas, si lo tiene; si no, sueltos a Descargas.
   * Cerrar sin elegir no guarda nada.
   */
  protected async descargarTodos(c: ClienteVista): Promise<void> {
    const e = this.ej();
    if (!e) return;
    this.descargando.set(`${c.indice}/*`);
    this.errorDescarga.set(null);
    try {
      if (this.enEstaPc()) {
        // Abre la ventana de Windows para elegir la carpeta; cerrada sin elegir, no se guarda nada.
        const r = await this.api.exportar(e.id, c.indice);
        if (r.cancelado) return;
        if (r.fallas.length) {
          this.errorDescarga.set(r.fallas.map((f) => `No se pudo guardar «${f.nombre}»: ${f.motivo}`).join(' '));
          this.toast.error(`${r.fallas.length} ${r.fallas.length === 1 ? 'archivo no se pudo guardar' : 'archivos no se pudieron guardar'}`, r.fallas[0].motivo);
        }
        if (r.copiados.length) this.toast.ok('Archivos guardados', r.carpeta);
        return;
      }
      // En el navegador: si deja elegir carpeta, se pide y van a <elegida>/<Cliente>/<mmaaaa>/Control de facturas.
      if (puedeElegirCarpeta()) {
        const [, mes, anio] = (e.parametros?.desde ?? '').split('/');
        const subcarpetas = [nombreCarpeta(c.nombre), ...(mes && anio ? [`${mes}${anio}`] : []), 'Control de facturas'];
        const carpeta = await guardarEnCarpeta(
          c.archivos.map((a) => ({ nombre: a.nombre, obtener: () => this.api.archivo(e.id, c.indice, a.nombre) })),
          subcarpetas,
        );
        if (carpeta !== null) this.toast.ok('Archivos guardados', carpeta);
        return;
      }
      for (const [i, archivo] of c.archivos.entries()) {
        // Una pausa corta entre descargas para que el navegador no las corte.
        if (i) await new Promise((r) => setTimeout(r, 400));
        descargarBlob(archivo.nombre, await this.api.archivo(e.id, c.indice, archivo.nombre));
      }
    } catch (err) {
      const msg = mensajeDeError(err, `No se pudieron descargar los archivos de ${c.nombre}.`);
      this.errorDescarga.set(msg);
      this.toast.error('No se pudo descargar', msg);
    } finally {
      this.descargando.set(null);
    }
  }
}

const ORDEN_ARCHIVO: Record<string, number> = { auditoria: 0, arca: 1, xubio: 2, otro: 3 };


const DIA_SEMANA = new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: '2-digit', month: '2-digit' });

/** «Esperando tu respuesta» no entra al lado del cliente: en la tarjeta va más corto. */
function textoCorto(texto: string): string {
  return texto === 'Esperando tu respuesta' ? 'Esperando' : texto;
}

/** «Hoy», «Ayer» o «lunes 17/11»: el encabezado de cada día del historial. */
function diaDe(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const dias = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (dias === 0) return 'Hoy';
  if (dias === 1) return 'Ayer';
  return DIA_SEMANA.format(d).replace(',', '');
}

/** Qué campo corrige cada tipo de error (para encontrar los pares de una tarea). */
const TIPO_CAMPO: Partial<Record<Advertencia['tipo'], string>> = {
  letra_distinta: 'letra',
  tipo_distinto: 'tipo',
  importe_distinto: 'importe',
  cuit_distinto: 'cuit',
};

const NOMBRE_CAMPO: Record<string, string> = { letra: 'Letra', tipo: 'Tipo', importe: 'Importe', cuit: 'CUIT' };
const PESOS = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' });

/** Un cambio ya aplicado en el Excel: «Letra · A-0002-00000006 → C-0002-00000006». */
function textoArreglo(x: Corregido['cambios'][number]): { comprobante: string; campo: string; antes: string; despues: string } {
  const valor = (v: unknown) => (x.campo === 'importe' && typeof v === 'number' ? PESOS.format(v) : v === null || v === undefined || v === '' ? '—' : String(v));
  return {
    comprobante: x.comprobante || `${x.pv}-${x.numero}`,
    campo: NOMBRE_CAMPO[x.campo] ?? x.campo,
    antes: valor(x.antes),
    despues: valor(x.despues ?? x.valor_arca),
  };
}

/** Lo ya corregido en el Excel: falta hacerlo también en Xubio. */
function correccionesHechas(c: Corregido | undefined): CorreccionElegida[] {
  return (c?.cambios ?? []).map((x) => {
    const valor = x.campo === 'importe' && typeof x.valor_arca === 'number' ? PESOS.format(x.valor_arca) : String(x.valor_arca);
    return {
      comprobante: x.comprobante || `${x.pv}-${x.numero}`,
      razon: '',
      texto: `${NOMBRE_CAMPO[x.campo] ?? x.campo}: ${String(x.antes ?? '?')} → ${valor} (ya corregido en el Excel; corregilo también en Xubio)`,
    };
  });
}

/** Primero el AUX (el que se abre para revisar) y después lo que bajaron ARCA y Xubio. */
export interface GrupoArchivos {
  titulo: string;
  archivos: ArchivoGenerado[];
}

/** Excel y CSV por separado: en una lista sola se mezclaban los de ARCA. */
export function agruparArchivos(archivos: ArchivoGenerado[]): GrupoArchivos[] {
  const grupos: GrupoArchivos[] = [
    { titulo: 'Excel', archivos: archivos.filter((a) => /\.(xlsx|xlsm|xls)$/i.test(a.nombre)) },
    { titulo: 'CSV', archivos: archivos.filter((a) => /\.(csv|txt)$/i.test(a.nombre)) },
  ];
  const vistos = new Set(grupos.flatMap((g) => g.archivos));
  grupos.push({ titulo: 'Otros', archivos: archivos.filter((a) => !vistos.has(a)) });
  return grupos.filter((g) => g.archivos.length);
}

function ordenarArchivos(archivos: ArchivoGenerado[]): ArchivoGenerado[] {
  return [...archivos].sort((a, b) => (ORDEN_ARCHIVO[a.tipo] ?? 9) - (ORDEN_ARCHIVO[b.tipo] ?? 9) || a.nombre.localeCompare(b.nombre, 'es'));
}
