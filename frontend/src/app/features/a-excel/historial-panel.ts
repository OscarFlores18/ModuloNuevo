import { Component, HostListener, computed, inject, output, signal } from '@angular/core';
import { aTexto } from './logica';
import { EstadoHistorial, HistorialConversor, RegistroHistorial, fechaCorta, textoEstados } from './historial';

/**
 * El historial del Conversor en un panel que se abre desde la derecha, encima de la
 * pantalla (no le quita lugar al editor). Se cierra con la ×, con Esc o tocando afuera.
 */
@Component({
  selector: 'app-historial-panel',
  styles: `
    :host { --h-borde: var(--color-borde); --h-tenue: var(--color-tenue); --h-suave: #475569; --h-acento: var(--color-acento); --h-acento-suave: #eff6ff; --h-ok: var(--color-ok); }
    .fondo { position: fixed; inset: 0; z-index: 60; background: rgba(15, 23, 42, .28); animation: aparece .15s ease-out; }
    .panel { position: fixed; top: 0; right: 0; bottom: 0; z-index: 61; display: flex; flex-direction: column; width: min(440px, 100vw); background: #fff; border-left: 1px solid var(--h-borde); box-shadow: -12px 0 32px rgba(15, 23, 42, .14); animation: entra .18s ease-out; font-size: .92rem; color: var(--color-texto); }
    @keyframes aparece { from { opacity: 0; } }
    @keyframes entra { from { transform: translateX(24px); opacity: 0; } }
    .cab { display: flex; flex-direction: column; gap: 10px; padding: 16px 16px 12px; border-bottom: 1px solid var(--h-borde); }
    .titulo { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .titulo h2 { margin: 0; font-size: 1.05rem; font-weight: 700; }
    .x { display: inline-grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 6px; background: transparent; color: #94a3b8; cursor: pointer; }
    .x:hover { background: #f1f5f9; color: var(--color-texto); }
    .x svg { width: 14px; height: 14px; }
    .buscar { width: 100%; height: 36px; padding: 0 10px; border: 1px solid #c3cfe4; border-radius: 8px; font: inherit; font-size: .9rem; }
    .buscar:focus { outline: 2px solid var(--h-acento); outline-offset: -1px; border-color: var(--h-acento); }
    .pills { display: flex; flex-wrap: wrap; gap: 6px; }
    .pill { padding: 4px 12px; border: 1px solid var(--h-borde); border-radius: 999px; background: #fff; color: var(--h-suave); font: inherit; font-size: .8rem; font-weight: 600; cursor: pointer; }
    .pill:hover { border-color: #c3cfe4; color: var(--color-texto); }
    .pill[aria-pressed='true'] { border-color: var(--h-acento); background: var(--h-acento-suave); color: var(--h-acento); }
    ul { flex: 1; overflow-y: auto; margin: 0; padding: 0; list-style: none; }
    li.item { display: flex; flex-direction: column; gap: 4px; padding: 10px 16px; border-bottom: 1px solid #f1f5f9; }
    li.item:hover { background: var(--color-panel-alt); }
    .l1 { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: .9rem; }
    .total { font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .l2 { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: .8rem; color: var(--h-tenue); }
    .razon { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--h-suave); }
    .fecha { flex: none; font-variant-numeric: tabular-nums; }
    .badge { flex: none; padding: 1px 8px; border-radius: 999px; background: var(--h-acento-suave); color: var(--h-acento); font-size: .72rem; font-weight: 600; white-space: nowrap; }
    .badge.xubio { background: var(--color-ok-suave); color: var(--h-ok); }
    .reabrir { flex: none; border: 0; background: none; padding: 0; color: var(--h-acento); font: inherit; font-size: .8rem; font-weight: 600; cursor: pointer; }
    .reabrir:hover { text-decoration: underline; }
    li.vacio { padding: 24px 16px; color: var(--h-tenue); font-size: .86rem; text-align: center; }
    :is(button, input):focus-visible { outline: 2px solid var(--h-acento); outline-offset: 2px; }
  `,
  template: `
    <div class="fondo" (click)="cerrar.emit()" aria-hidden="true"></div>
    <aside class="panel" role="dialog" aria-modal="true" aria-labelledby="hist-t">
      <header class="cab">
        <div class="titulo">
          <h2 id="hist-t">Historial de comprobantes</h2>
          <button type="button" class="x" (click)="cerrar.emit()" aria-label="Cerrar el historial">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <input class="buscar" type="search" placeholder="Buscar proveedor, CUIT o número…" aria-label="Buscar en el historial" [value]="buscar()" (input)="buscar.set($any($event.target).value)" />
        <div class="pills" role="group" aria-label="Filtrar el historial">
          @for (p of filtros; track p.id) {
            <button type="button" class="pill" [attr.aria-pressed]="filtro() === p.id" (click)="filtro.set(p.id)">{{ p.texto }}</button>
          }
        </div>
      </header>
      <ul>
        @for (h of visibles(); track h.clave) {
          <li class="item">
            <div class="l1">
              <strong>{{ h.tipo }} · {{ h.numero }}</strong>
              <span class="total">{{ h.total === null ? '—' : '$ ' + importe(h.total) }}</span>
            </div>
            <div class="l2">
              <span class="razon" [title]="h.razonSocial">{{ h.razonSocial || 'Sin razón social' }}</span>
              <span class="fecha">{{ fecha(h.fecha) }}</span>
              @let xubio = h.estados.includes('xubio');
              <span class="badge" [class.xubio]="xubio" [title]="estados(h.estados)">{{ xubio ? 'Subido a Xubio' : 'Excel descargado' }}</span>
              <button type="button" class="reabrir" (click)="reabrir.emit(h)" [attr.aria-label]="'Reabrir ' + h.tipo + ' ' + h.numero">Reabrir</button>
            </div>
          </li>
        } @empty {
          <li class="vacio">{{ historial.cantidad() ? 'Nada coincide con la búsqueda.' : 'Todavía no exportaste comprobantes: aparecen acá cuando los bajás a Excel o los subís a Xubio.' }}</li>
        }
      </ul>
    </aside>
  `,
})
export class HistorialPanel {
  protected readonly historial = inject(HistorialConversor);
  readonly cerrar = output<void>();
  readonly reabrir = output<RegistroHistorial>();

  protected readonly filtros = [
    { id: 'todos', texto: 'Todos' },
    { id: 'xubio', texto: 'Subidos a Xubio' },
    { id: 'excel', texto: 'Excel descargado' },
  ] as const;
  protected readonly buscar = signal('');
  protected readonly filtro = signal<'todos' | EstadoHistorial>('todos');
  protected readonly visibles = computed(() => {
    const q = this.buscar().trim().toLowerCase();
    const digitos = q.replace(/\D/g, '');
    const filtro = this.filtro();
    return this.historial.registros().filter((h) => {
      if (filtro !== 'todos' && !h.estados.includes(filtro)) return false;
      if (!q) return true;
      return h.razonSocial.toLowerCase().includes(q) || h.tipo.toLowerCase().includes(q)
        || (digitos.length >= 3 && (h.cuit.includes(digitos) || h.numero.replace(/\D/g, '').includes(digitos)));
    });
  });

  protected readonly fecha = fechaCorta;
  protected readonly estados = textoEstados;
  protected importe(n: number): string {
    return aTexto(n);
  }

  @HostListener('document:keydown.escape')
  protected alEscape(): void {
    this.cerrar.emit();
  }
}
