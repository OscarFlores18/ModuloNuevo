import { Component, ElementRef, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { escribirTexto, leerTexto } from '../../core/almacen';
import { periodoLegibleDe } from '../../core/fechas';
import { ResumenEjecucion, mensajeDeError } from '../../core/models';
import { ClientesStore } from '../../core/services/clientes.store';
import { EjecucionStore } from '../../core/services/ejecucion.store';
import { PerspectivaService } from '../../core/services/perspectiva.service';
import { AlertasService } from '../../core/ui/alertas.service';
import { ToastService } from '../../core/ui/toast';
import { HistorialPorMes, normalizarBusqueda } from './historial-por-mes';

type Vista = 'mes' | 'dia';
const CLAVE_VISTA = 'cf-historial-vista';

const DIA_SEMANA = new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: '2-digit', month: '2-digit' });
const FECHA = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** «Hoy», «Ayer» o «Lunes 17/11»: el encabezado de cada día. */
function diaDe(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const dias = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (dias === 0) return 'Hoy';
  if (dias === 1) return 'Ayer';
  return mayuscula(DIA_SEMANA.format(d).replace(',', ''));
}

/**
 * El historial de controles, en un panel que se abre desde el encabezado de Ejecuciones:
 * la pantalla queda entera para el control que se está mirando. «Por mes» dice en qué
 * quedó cada cliente; «Por día», todos los controles en orden (y deja borrarlos).
 */
@Component({
  selector: 'app-historial-controles',
  imports: [RouterLink, HistorialPorMes],
  template: `
    <dialog #dialogo class="hc" aria-labelledby="t-historial" (close)="abierto.set(false)" (click)="alClicFuera($event)">
      <div class="hc-caja">
        <header class="hc-cab">
          <div>
            <h2 id="t-historial">Historial de controles</h2>
            <p>{{ store.historial().length }} {{ store.historial().length === 1 ? 'control guardado' : 'controles guardados' }}</p>
          </div>
          <button type="button" class="hc-cerrar" (click)="abierto.set(false)" aria-label="Cerrar el historial">✕</button>
        </header>

        <div class="hc-filtros">
          <input type="search" class="mf-input" placeholder="Buscar por cliente o mes…" aria-label="Buscar en el historial" [value]="busqueda()" (input)="busqueda.set($any($event.target).value)" />
          <div class="hc-vistas" role="group" aria-label="Cómo ver el historial">
            <button type="button" [attr.aria-pressed]="vista() === 'mes'" (click)="ver('mes')">Por mes</button>
            <button type="button" [attr.aria-pressed]="vista() === 'dia'" (click)="ver('dia')">Por día</button>
          </div>
          @if (vista() === 'mes') {
            <label class="hc-solo"><input type="checkbox" [checked]="soloPendientes()" (change)="soloPendientes.set($any($event.target).checked)" /> Solo lo que falta resolver</label>
          }
        </div>

        <div class="hc-lista">
          @if (vista() === 'mes') {
            <app-historial-por-mes [historial]="store.historial()" [clientes]="nombresClientes()" [busqueda]="busqueda()" [soloPendientes]="soloPendientes()" [actual]="actual()" (elegido)="abierto.set(false)" />
          } @else {
            @for (g of porDia(); track g.dia) {
              <h3 class="hc-dia">{{ g.dia }}</h3>
              <ul>
                @for (h of g.items; track h.id) {
                  <li>
                    <a class="hc-item" [class.activo]="h.id === actual()" [attr.aria-current]="h.id === actual() ? 'page' : null" [routerLink]="['/ejecuciones', h.id]" (click)="abierto.set(false)" [title]="(h.nombres ?? []).join(', ')">
                      <span class="hc-hora">{{ horaDe(h.creada) }}</span>
                      <span class="hc-texto"><strong>{{ clienteDe(h) }}</strong><span>{{ periodoDe(h) }}</span></span>
                      <span class="hc-estado" [attr.data-estado]="estadoDe(h).tipo">{{ estadoDe(h).texto }}</span>
                    </a>
                    @if (perspectiva.canEdit() && h.estado !== 'en_curso' && h.estado !== 'esperando') {
                      <button type="button" class="hc-borrar" (click)="borrar(h)" [attr.aria-label]="'Borrar del historial el control de ' + clienteDe(h) + ', ' + periodoDe(h)" title="Borrar del historial (los Excel quedan)">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" /></svg>
                      </button>
                    }
                  </li>
                }
              </ul>
            } @empty {
              <p class="hc-vacio">Ningún control coincide con «{{ busqueda() }}».</p>
            }
          }
        </div>
      </div>
    </dialog>
  `,
  styles: `
    .hc { margin: 0 0 0 auto; padding: 0; width: min(560px, calc(100vw / var(--zoom))); max-width: none; height: calc(100vh / var(--zoom)); max-height: none; border: 0; background: var(--color-panel); color: var(--color-texto); box-shadow: -12px 0 40px rgba(15, 23, 42, 0.18); }
    .hc::backdrop { background: rgba(15, 23, 42, 0.35); }
    .hc-caja { display: flex; flex-direction: column; height: 100%; }
    .hc-cab { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 20px 24px 12px; }
    .hc-cab h2 { margin: 0; font-size: 1.3rem; font-weight: 800; }
    .hc-cab p { margin: 2px 0 0; color: var(--color-tenue); font-size: 0.9rem; }
    .hc-cerrar { width: 40px; height: 40px; border: 0; border-radius: 10px; background: var(--color-panel-alt); color: var(--color-suave); font-size: 1rem; cursor: pointer; }
    .hc-cerrar:hover { background: var(--color-borde); }
    .hc-filtros { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 0 24px 14px; border-bottom: 1px solid var(--color-borde); }
    .hc-filtros .mf-input { flex: 1 1 220px; }
    .hc-vistas { display: flex; padding: 3px; border-radius: 10px; background: var(--color-panel-alt); }
    .hc-vistas button { min-height: 38px; padding: 0 16px; border: 0; border-radius: 8px; background: none; color: var(--color-tenue); font: inherit; font-size: 0.92rem; font-weight: 700; cursor: pointer; }
    .hc-vistas button[aria-pressed='true'] { background: var(--color-panel); color: var(--color-acento-texto); box-shadow: 0 1px 4px rgba(15, 23, 42, 0.12); }
    .hc-solo { display: flex; flex-basis: 100%; align-items: center; gap: 8px; color: var(--color-suave); font-size: 0.92rem; cursor: pointer; }
    .hc-solo input { width: 18px; height: 18px; accent-color: var(--color-acento); }
    .hc-lista { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 24px 32px; }
    .hc-lista ul { margin: 0; padding: 0; list-style: none; }
    .hc-lista li { display: flex; align-items: center; border-bottom: 1px solid var(--color-borde); }
    .hc-dia { position: sticky; top: -8px; z-index: 1; margin: 0; padding: 16px 0 6px; background: var(--color-panel); color: var(--color-suave); font-size: 0.95rem; font-weight: 800; }
    .hc-item { display: flex; flex: 1; align-items: center; gap: 14px; min-width: 0; padding: 12px 8px; border-radius: 8px; color: inherit; text-decoration: none; }
    .hc-item:hover { background: var(--color-panel-alt); }
    .hc-item.activo { background: var(--color-acento-fondo); }
    .hc-hora { flex: none; width: 44px; color: var(--color-tenue); font-size: 0.9rem; font-variant-numeric: tabular-nums; }
    .hc-texto { display: flex; flex: 1; flex-direction: column; min-width: 0; }
    .hc-texto strong { overflow: hidden; font-size: 0.97rem; text-overflow: ellipsis; white-space: nowrap; }
    .hc-texto span { color: var(--color-tenue); font-size: 0.88rem; }
    .hc-estado { flex: none; padding: 4px 11px; border-radius: 999px; background: var(--color-panel-alt); color: var(--color-suave); font-size: 0.84rem; font-weight: 700; }
    .hc-estado[data-estado='ok'] { background: var(--color-ok-suave); color: var(--color-ok-texto); }
    .hc-estado[data-estado='mal'] { background: var(--color-aviso-suave); color: var(--color-aviso-texto); }
    .hc-estado[data-estado='error'] { background: var(--color-error-suave); color: var(--color-error-texto); }
    .hc-estado[data-estado='curso'] { background: var(--color-acento-fondo); color: var(--color-acento-texto); }
    .hc-borrar { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 36px; height: 36px; border: 0; border-radius: 8px; background: none; color: var(--color-tenue); cursor: pointer; }
    .hc-borrar:hover { background: var(--color-error-suave); color: var(--color-error); }
    .hc-vacio { margin: 20px 0; color: var(--color-tenue); }
    @media (max-width: 640px) {
      .hc-cab, .hc-filtros, .hc-lista { padding-inline: 16px; }
      .hc-item { flex-wrap: wrap; gap: 4px 12px; }
      .hc-texto { flex-basis: calc(100% - 60px); }
      .hc-estado { margin-left: 56px; }
    }
  `,
})
export class HistorialControles {
  protected readonly store = inject(EjecucionStore);
  protected readonly perspectiva = inject(PerspectivaService);
  private readonly clientesStore = inject(ClientesStore);
  private readonly alertas = inject(AlertasService);
  private readonly toast = inject(ToastService);

  /** El control que se está mirando. */
  readonly actual = input<string>();
  /** Se borró el control que se estaba mirando. */
  readonly borradoActual = output<void>();

  protected readonly abierto = signal(false);
  protected readonly busqueda = signal('');
  protected readonly soloPendientes = signal(false);
  protected readonly vista = signal<Vista>(leerTexto('local', CLAVE_VISTA) === 'dia' ? 'dia' : 'mes');
  protected readonly nombresClientes = computed(() => this.clientesStore.lista().map((c) => c.nombre));

  private readonly dialogo = viewChild.required<ElementRef<HTMLDialogElement>>('dialogo');

  protected readonly porDia = computed(() => {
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

  constructor() {
    effect(() => {
      const d = this.dialogo().nativeElement;
      if (this.abierto() && !d.open) d.showModal();
      if (!this.abierto() && d.open) d.close();
    });
  }

  abrir(): void {
    this.abierto.set(true);
  }

  protected ver(vista: Vista): void {
    this.vista.set(vista);
    escribirTexto('local', CLAVE_VISTA, vista);
  }

  protected alClicFuera(ev: MouseEvent): void {
    if (ev.target === this.dialogo().nativeElement) this.abierto.set(false);
  }

  /** El cliente del control (lo que se busca a ojo); con varios, el primero y cuántos más. */
  protected clienteDe(h: ResumenEjecucion): string {
    const nombres = h.nombres ?? [];
    if (!nombres.length) return h.clientes ? `${h.clientes} ${h.clientes === 1 ? 'cliente' : 'clientes'}` : 'Sin clientes';
    return nombres.length === 1 ? nombres[0] : `${nombres[0]} y ${nombres.length - 1} más`;
  }

  protected periodoDe(h: ResumenEjecucion): string {
    return mayuscula(periodoLegibleDe(h.periodo));
  }

  protected horaDe(iso: string): string {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  /** Cómo terminó, en pocas palabras. */
  protected estadoDe(h: ResumenEjecucion): { tipo: 'ok' | 'mal' | 'error' | 'curso' | 'gris'; texto: string } {
    const { ok, con_errores: mal, pendientes } = h.totales;
    if (h.estado === 'en_curso') return { tipo: 'curso', texto: 'En curso…' };
    if (h.estado === 'esperando') return { tipo: 'curso', texto: 'Esperando respuesta' };
    if (h.estado === 'cancelada') return { tipo: 'gris', texto: 'Cancelado' };
    if (h.estado === 'error') return { tipo: 'error', texto: 'Se cortó' };
    if (h.estado === 'frenada') return { tipo: 'mal', texto: pendientes ? `Frenado, faltan ${pendientes}` : 'Frenado' };
    if (ok + mal + pendientes === 1) return mal ? { tipo: 'mal', texto: 'Con errores' } : pendientes ? { tipo: 'gris', texto: 'Sin hacer' } : { tipo: 'ok', texto: 'Terminado' };
    if (mal) return { tipo: 'mal', texto: `${mal} con errores` };
    if (pendientes) return { tipo: 'gris', texto: `${pendientes} sin hacer` };
    return ok ? { tipo: 'ok', texto: 'Terminado' } : { tipo: 'gris', texto: '—' };
  }

  /** Saca un control del historial. Los Excel y las carpetas del cliente quedan. */
  protected async borrar(h: ResumenEjecucion): Promise<void> {
    // La confirmación se abre en la página: con este panel abierto quedaría tapada.
    this.abierto.set(false);
    const d = new Date(h.creada);
    const cuando = isNaN(d.getTime()) ? '' : ` del ${FECHA.format(d).replace(',', '')}`;
    const ok = await this.alertas.confirmarAccionPeligrosa(
      '¿Borrar este control del historial?',
      `${this.clienteDe(h)} · ${this.periodoDe(h)}, control${cuando}. Solo se saca de esta lista: los Excel que generó quedan en las carpetas.`,
      'Sí, borrar',
    );
    if (ok) {
      try {
        await this.store.eliminar(h.id);
        this.toast.ok('Borrado', 'El control se sacó del historial.');
        if (h.id === this.actual()) {
          this.borradoActual.emit();
          return;
        }
      } catch (e) {
        this.toast.error('No se pudo borrar', mensajeDeError(e));
      }
    }
    this.abierto.set(true);
  }
}
