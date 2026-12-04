import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ResumenEjecucion } from '../../core/models';
import { historialPorMes } from './historial-mes';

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
    @for (m of meses(); track m.clave) {
      <section [attr.aria-label]="m.titulo">
        <h3 class="hm-mes">{{ m.titulo }}</h3>
        <ul class="hm-lista">
          @for (c of m.clientes; track c.cliente) {
            <li class="hm-cliente">
              <strong class="hm-nombre" [title]="c.cliente">{{ c.cliente }}</strong>
              @for (o of c.operaciones; track o.operacion) {
                <a class="hm-op" [class.activo]="o.id === actual()" [routerLink]="['/ejecuciones', o.id]" [title]="'Control del ' + fecha(o.creada)">
                  <span class="hm-op-nombre">{{ o.operacion }}@if (o.corte) { <small>{{ o.corte }}</small> }</span>
                  <span class="hm-estado" [attr.data-estado]="o.tipo">{{ o.texto }}</span>
                </a>
              }
              @if (c.controles.length > 1) {
                <details class="hm-mas">
                  <summary>{{ c.controles.length }} controles</summary>
                  @for (x of c.controles; track x.id) {
                    <a class="hm-control" [class.activo]="x.id === actual()" [routerLink]="['/ejecuciones', x.id]"><strong>{{ fecha(x.creada) }}</strong> {{ x.texto }}</a>
                  }
                </details>
              }
            </li>
          }
        </ul>
        @if (m.sinControlar.length) {
          <details class="hm-mas hm-sin">
            <summary>Sin controlar: {{ m.sinControlar.length }} {{ m.sinControlar.length === 1 ? 'cliente' : 'clientes' }}</summary>
            <p>{{ m.sinControlar.join(', ') }}</p>
          </details>
        }
      </section>
    } @empty {
      <p class="mf-tenue m-1 text-sm">{{ busqueda() ? 'Nada coincide con «' + busqueda() + '».' : 'Todavía no hay controles con auditoría.' }}</p>
    }
  `,
  styles: `
    section + section { margin-top: 14px; }
    .hm-mes { position: sticky; top: 0; z-index: 2; margin: 0 0 4px; padding: 3px 4px; background: var(--color-panel); font-size: 0.95rem; font-weight: 800; }
    .hm-lista { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
    .hm-cliente { padding: 7px 6px 5px; border: 1px solid var(--color-borde); border-radius: 8px; }
    .hm-nombre { display: block; overflow: hidden; padding: 0 4px 2px; font-size: 0.8rem; text-overflow: ellipsis; white-space: nowrap; }
    .hm-op { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 2px 6px; padding: 4px; border-radius: 6px; color: inherit; font-size: 0.8rem; text-decoration: none; }
    .hm-op:hover, .hm-control:hover { background: var(--color-panel-alt); }
    .hm-op.activo, .hm-control.activo { background: rgba(37, 99, 235, 0.1); }
    .hm-op-nombre small { margin-left: 4px; color: var(--color-tenue); font-size: 0.72rem; }
    .hm-estado { padding: 1px 8px; border-radius: 999px; background: var(--color-panel-alt); color: var(--color-suave); font-size: 0.74rem; font-weight: 700; }
    .hm-estado[data-estado='pendiente'] { background: var(--color-aviso-suave); color: var(--color-aviso-texto); }
    .hm-estado[data-estado='subido'], .hm-estado[data-estado='curso'] { background: var(--color-acento-fondo); color: #1d4ed8; }
    .hm-estado[data-estado='al_dia'] { background: var(--color-ok-suave); color: var(--color-ok-texto); }
    .hm-mas { padding: 0 4px; color: var(--color-tenue); font-size: 0.76rem; }
    .hm-mas summary { padding: 4px 0; cursor: pointer; }
    .hm-mas p { margin: 0 0 4px; line-height: 1.4; }
    .hm-sin { margin-top: 6px; }
    .hm-control { display: block; padding: 4px; border-radius: 6px; color: var(--color-texto); line-height: 1.35; text-decoration: none; }
  `,
})
export class HistorialPorMes {
  readonly historial = input.required<readonly ResumenEjecucion[]>();
  /** Los clientes cargados en la app, para saber cuáles faltan. */
  readonly clientes = input<readonly string[]>([]);
  readonly busqueda = input('');
  /** El control que se está mirando. */
  readonly actual = input<string>();

  private readonly todos = computed(() => historialPorMes(this.historial(), this.clientes()));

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

  protected fecha(iso: string): string {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : FECHA.format(d).replace(',', '');
  }
}
