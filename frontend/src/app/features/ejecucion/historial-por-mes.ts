import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ResumenEjecucion } from '../../core/models';
import { MesDelHistorial, historialPorMes } from './historial-mes';

const FECHA = new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

/** Sin mayúsculas ni tildes: «piccinini» encuentra «PICCININI», «noviembre» a «Noviembre». */
export function normalizarBusqueda(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** El historial de Ejecuciones por mes y cliente: qué está al día, qué falta cargar y qué no se controló. */
@Component({
  selector: 'app-historial-por-mes',
  imports: [RouterLink],
  template: `
    @for (m of meses(); track m.clave; let primero = $first) {
      <details class="hm-mes" [open]="primero || !!busqueda() || soloPendientes() || tieneActual(m)">
        <summary>
          <svg class="hm-flecha" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          <strong>{{ m.titulo }}</strong>
          <span>{{ resumen(m) }}</span>
        </summary>
        <ul>
          @for (c of m.clientes; track c.cliente) {
            <li>
              <span class="hm-nombre" [title]="c.cliente">{{ c.cliente }}</span>
              <div class="hm-ops">
                @for (o of c.operaciones; track o.operacion) {
                  <a [class.activo]="o.id === actual()" [attr.data-estado]="o.tipo" [routerLink]="['/ejecuciones', o.id]" (click)="elegido.emit()" [title]="'Abrir el control del ' + fecha(o.creada)">
                    <span>{{ o.operacion }}@if (o.corte) { <small>{{ o.corte }}</small> }</span>
                    <strong>{{ o.texto }}</strong>
                  </a>
                }
              </div>
              @if (c.controles.length > 1) {
                <details class="hm-mas">
                  <summary>Ver los {{ c.controles.length }} controles</summary>
                  @for (x of c.controles; track x.id) {
                    <a [class.activo]="x.id === actual()" [routerLink]="['/ejecuciones', x.id]" (click)="elegido.emit()"><strong>{{ fecha(x.creada) }}</strong> {{ x.texto }}</a>
                  }
                </details>
              }
            </li>
          }
        </ul>
        @if (m.sinControlar.length && !soloPendientes()) {
          <details class="hm-mas hm-sin">
            <summary>{{ m.sinControlar.length }} {{ m.sinControlar.length === 1 ? 'cliente sin controlar' : 'clientes sin controlar' }}</summary>
            <p>{{ m.sinControlar.join(', ') }}</p>
          </details>
        }
      </details>
    } @empty {
      <p class="hm-vacio">{{ busqueda() ? 'Nada coincide con «' + busqueda() + '».' : soloPendientes() ? 'No queda nada por resolver.' : 'Todavía no hay controles con auditoría.' }}</p>
    }
  `,
  styles: `
    .hm-mes { border-bottom: 1px solid var(--color-borde); }
    .hm-mes > summary { position: sticky; top: -8px; z-index: 1; display: flex; align-items: center; gap: 8px; min-height: 52px; background: var(--color-panel); cursor: pointer; list-style: none; }
    .hm-mes > summary::-webkit-details-marker { display: none; }
    .hm-mes > summary strong { font-size: 1.08rem; font-weight: 800; }
    .hm-mes > summary span { margin-left: auto; color: var(--color-tenue); font-size: 0.9rem; }
    .hm-flecha { color: var(--color-tenue); transition: transform 0.15s; }
    .hm-mes[open] > summary .hm-flecha { transform: rotate(90deg); }
    ul { display: flex; flex-direction: column; gap: 16px; margin: 4px 0 18px; padding: 0 0 0 26px; list-style: none; }
    .hm-nombre { display: block; margin-bottom: 6px; overflow: hidden; font-size: 0.97rem; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
    .hm-ops { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px; }
    .hm-ops a { display: flex; flex-direction: column; gap: 1px; padding: 8px 12px; border: 1px solid transparent; border-radius: 10px; background: var(--color-panel-alt); color: var(--color-suave); text-decoration: none; }
    .hm-ops a:hover, .hm-ops a.activo { border-color: currentColor; }
    .hm-ops a.activo { box-shadow: inset 0 0 0 1px currentColor; }
    .hm-ops span { font-size: 0.85rem; }
    .hm-ops strong { font-size: 0.95rem; }
    .hm-ops small { margin-left: 4px; font-size: 0.82rem; }
    .hm-ops a[data-estado='pendiente'] { background: var(--color-aviso-suave); color: var(--color-aviso-texto); }
    .hm-ops a[data-estado='subido'], .hm-ops a[data-estado='curso'] { background: var(--color-acento-fondo); color: var(--color-acento-texto); }
    .hm-ops a[data-estado='al_dia'] { background: var(--color-ok-suave); color: var(--color-ok-texto); }
    .hm-mas { color: var(--color-tenue); font-size: 0.88rem; }
    .hm-mas summary { width: fit-content; padding: 6px 0; cursor: pointer; }
    .hm-mas summary:hover { color: var(--color-acento-texto); }
    .hm-mas a { display: block; padding: 6px 10px; border-radius: 6px; color: var(--color-texto); text-decoration: none; }
    .hm-mas a:hover { background: var(--color-panel-alt); }
    .hm-mas a.activo { background: var(--color-acento-fondo); }
    .hm-mas p { margin: 0; line-height: 1.5; }
    .hm-sin { margin: 0 0 16px 26px; }
    .hm-vacio { margin: 20px 0; color: var(--color-tenue); }
  `,
})
export class HistorialPorMes {
  readonly historial = input.required<readonly ResumenEjecucion[]>();
  /** Los clientes cargados en la app, para saber cuáles faltan. */
  readonly clientes = input<readonly string[]>([]);
  readonly busqueda = input('');
  /** El control que se está mirando. */
  readonly actual = input<string>();
  /** Deja solo lo que tiene algo pendiente (cargar, corregir, consultar o volver a controlar). */
  readonly soloPendientes = input(false);
  /** Se eligió un control. */
  readonly elegido = output<void>();

  private readonly todos = computed(() => {
    const meses = historialPorMes(this.historial(), this.clientes());
    if (!this.soloPendientes()) return meses;
    return meses
      .map((m) => ({ ...m, clientes: m.clientes.filter((c) => c.operaciones.some((o) => o.tipo !== 'al_dia')) }))
      .filter((m) => m.clientes.length);
  });

  /** Busca por mes (queda entero) o por cliente (quedan solo los que coinciden). */
  protected readonly meses = computed(() => {
    const q = normalizarBusqueda(this.busqueda());
    if (!q) return this.todos();
    const va = (t: string) => normalizarBusqueda(t).includes(q);
    return this.todos().flatMap((m) => {
      if (va(m.titulo)) return [m];
      const clientes = m.clientes.filter((c) => va(c.cliente));
      const sinControlar = m.sinControlar.filter(va);
      return clientes.length || sinControlar.length ? [{ ...m, clientes, sinControlar }] : [];
    });
  });

  protected tieneActual(m: MesDelHistorial): boolean {
    return m.clientes.some((c) => c.controles.some((x) => x.id === this.actual()));
  }

  /** «3 por resolver · 5 al día». */
  protected resumen(m: MesDelHistorial): string {
    const alDia = m.clientes.filter((c) => c.operaciones.every((o) => o.tipo === 'al_dia')).length;
    const faltan = m.clientes.length - alDia;
    return [faltan && `${faltan} por resolver`, alDia && `${alDia} al día`].filter(Boolean).join(' · ');
  }

  protected fecha(iso: string): string {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : FECHA.format(d).replace(',', '');
  }
}
