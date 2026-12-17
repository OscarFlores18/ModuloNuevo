import { Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ResumenEjecucion } from '../../core/models';
import { ClienteDelMes, MesDelHistorial, OperacionDelMes, historialPorMes } from './historial-mes';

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
          <li class="hm-titulos" aria-hidden="true"><span>Cliente</span><span>Ventas</span><span>Compras</span></li>
          @for (c of m.clientes; track c.cliente) {
            @let abierta = abiertos().has(m.clave + c.cliente);
            <li>
              <span class="hm-nombre" [title]="c.cliente">{{ c.cliente }}</span>
              @for (op of OPERACIONES; track op) {
                @let o = operacion(c, op);
                @if (o) {
                  <a class="hm-op" [class.activo]="o.id === actual()" [attr.data-estado]="o.tipo" [routerLink]="['/ejecuciones', o.id]" (click)="elegido.emit()" [title]="op + ': abrir el control del ' + fecha(o.creada)">
                    <span class="hm-op-nombre">{{ op }}</span>
                    <span>{{ o.texto }}@if (o.corte) { <small>{{ o.corte }}</small> }</span>
                  </a>
                } @else {
                  <span class="hm-op hm-nada" [attr.aria-label]="op + ': sin controlar'">—</span>
                }
              }
              @if (c.controles.length > 1) {
                <button type="button" class="hm-ver" [attr.aria-expanded]="abierta" (click)="alternar(m.clave + c.cliente)" [title]="(abierta ? 'Ocultar' : 'Ver') + ' los ' + c.controles.length + ' controles de este mes'" [attr.aria-label]="(abierta ? 'Ocultar' : 'Ver') + ' los ' + c.controles.length + ' controles de ' + c.cliente">
                  {{ c.controles.length }}<svg class="hm-flecha" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                </button>
                @if (abierta) {
                  <div class="hm-controles">
                    @for (x of c.controles; track x.id) {
                      <a [class.activo]="x.id === actual()" [routerLink]="['/ejecuciones', x.id]" (click)="elegido.emit()"><strong>{{ fecha(x.creada) }}</strong> {{ x.texto }}</a>
                    }
                  </div>
                }
              }
            </li>
          }
        </ul>
        @if (m.sinControlar.length && !soloPendientes()) {
          <details class="hm-sin">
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
    .hm-mes > summary { position: sticky; top: -4px; z-index: 1; display: flex; align-items: center; gap: 6px; min-height: 42px; background: var(--color-panel); cursor: pointer; list-style: none; }
    .hm-mes > summary::-webkit-details-marker { display: none; }
    .hm-mes > summary strong { font-size: 1rem; font-weight: 800; }
    .hm-mes > summary span { margin-left: auto; color: var(--color-tenue); font-size: 0.86rem; }
    .hm-flecha { flex: none; color: var(--color-tenue); transition: transform 0.15s; }
    .hm-mes[open] > summary .hm-flecha { transform: rotate(90deg); }
    /* Una fila por cliente: nombre, en qué quedó cada operación y, si hay más de un control, cuántos. */
    ul { margin: 0 0 10px; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: minmax(0, 1fr) 190px 190px 40px; align-items: center; column-gap: 4px; border-top: 1px solid var(--color-borde); }
    .hm-titulos { border: 0; color: var(--color-tenue); font-size: 0.78rem; font-weight: 700; }
    .hm-titulos span + span { padding-left: 23px; }
    .hm-nombre { overflow: hidden; font-size: 0.92rem; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    /* El color va solo en el punto: ámbar pide acción, azul espera, verde está listo. */
    .hm-op { display: flex; align-items: baseline; gap: 7px; min-width: 0; min-height: 24px; padding: 7px 8px; border-radius: 7px; color: var(--color-texto); font-size: 0.87rem; line-height: 1.3; text-decoration: none; }
    .hm-op::before { content: ''; flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--color-borde-input); }
    .hm-op[data-estado='pendiente']::before { background: var(--color-aviso); }
    .hm-op[data-estado='subido']::before, .hm-op[data-estado='curso']::before { background: #2563eb; }
    .hm-op[data-estado='al_dia']::before { background: var(--color-ok); }
    .hm-op[data-estado='pendiente'] { font-weight: 700; }
    .hm-op[data-estado='al_dia'], .hm-nada { color: var(--color-tenue); }
    .hm-nada::before { visibility: hidden; }
    .hm-op small { margin-left: 5px; color: var(--color-tenue); font-size: 0.8rem; font-weight: 400; white-space: nowrap; }
    a.hm-op:hover { background: var(--color-panel-alt); }
    a.hm-op.activo { background: var(--color-acento-fondo); }
    .hm-op-nombre { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .hm-ver { display: inline-flex; grid-column: 4; align-items: center; justify-content: center; gap: 3px; min-height: 30px; padding: 0; border: 0; border-radius: 7px; background: none; color: var(--color-tenue); font: inherit; font-size: 0.82rem; font-weight: 700; cursor: pointer; }
    .hm-ver:hover { background: var(--color-panel-alt); color: var(--color-acento-texto); }
    .hm-ver[aria-expanded='true'] .hm-flecha { transform: rotate(180deg); }
    .hm-controles { grid-column: 1 / -1; padding: 0 0 8px 12px; }
    .hm-controles a { display: block; padding: 4px 8px; border-radius: 6px; color: var(--color-suave); font-size: 0.85rem; text-decoration: none; }
    .hm-controles strong { margin-right: 6px; color: var(--color-texto); font-variant-numeric: tabular-nums; }
    .hm-controles a:hover { background: var(--color-panel-alt); }
    .hm-controles a.activo { background: var(--color-acento-fondo); }
    .hm-sin { margin: 0 0 10px; color: var(--color-tenue); font-size: 0.85rem; }
    .hm-sin summary { width: fit-content; padding: 4px 0; cursor: pointer; }
    .hm-sin summary:hover { color: var(--color-acento-texto); }
    .hm-sin p { margin: 0; line-height: 1.5; }
    .hm-vacio { margin: 20px 0; color: var(--color-tenue); }
    @media (max-width: 640px) {
      .hm-titulos { display: none; }
      li { grid-template-columns: 1fr 1fr 40px; padding: 6px 0 4px; }
      .hm-nombre { grid-column: 1 / 3; }
      .hm-ver { grid-column: 3; grid-row: 1; }
      .hm-op { flex-wrap: wrap; padding-left: 0; column-gap: 6px; }
      .hm-op-nombre { position: static; width: auto; height: auto; clip-path: none; color: var(--color-tenue); font-weight: 400; }
      .hm-op > span:last-child { flex-basis: 100%; padding-left: 14px; }
      .hm-nada { visibility: hidden; }
    }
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

  protected readonly OPERACIONES = ['Ventas', 'Compras'] as const;
  /** Los clientes con sus controles anteriores desplegados. */
  protected readonly abiertos = signal<ReadonlySet<string>>(new Set());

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

  protected operacion(c: ClienteDelMes, op: OperacionDelMes['operacion']): OperacionDelMes | undefined {
    return c.operaciones.find((o) => o.operacion === op);
  }

  protected alternar(clave: string): void {
    const abiertos = new Set(this.abiertos());
    if (!abiertos.delete(clave)) abiertos.add(clave);
    this.abiertos.set(abiertos);
  }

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
