import { Component, DestroyRef, inject, signal } from '@angular/core';
import { EstadoActualizacion, InfoActualizacion, mensajeDeError } from '../models';
import { ApiService } from '../services/api.service';

/** «Más tarde» se recuerda por versión: el aviso vuelve recién con la siguiente. */
const CLAVE_POSPUESTA = 'cf-actualizacion-pospuesta';

/**
 * «Hay una versión nueva»: al abrir la app se pregunta a GitHub Releases. En la app
 * de escritorio, «Actualizar ahora» baja el instalador, lo ejecuta y la app se cierra
 * y se vuelve a abrir sola con la versión nueva.
 */
@Component({
  selector: 'app-aviso-actualizacion',
  styles: `
    .act { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
    .act-texto { flex: 1; min-width: 240px; }
    .act-acciones { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .act-notas { flex-basis: 100%; margin: 4px 0 0; padding: 8px 10px; border-radius: 6px; background: rgba(255, 255, 255, 0.7); white-space: pre-wrap; font: inherit; font-size: 0.84rem; max-height: 220px; overflow: auto; }
    .act-barra { flex-basis: 100%; height: 8px; border-radius: 999px; background: rgba(15, 23, 42, 0.1); overflow: hidden; }
    .act-barra span { display: block; height: 100%; background: var(--color-acento); transition: width 0.3s; }
  `,
  template: `
    @if (info(); as i) {
      @if (visible()) {
        <div class="mf-aviso mx-auto mt-4 w-full max-w-5xl" [class.mf-aviso-error]="estado()?.estado === 'error'" role="status">
          <div class="act">
            <div class="act-texto">
              @switch (estado()?.estado) {
                @case ('bajando') {
                  <strong>Bajando la versión {{ i.ultima }}… {{ estado()!.porcentaje }}%</strong>
                  <p>Podés seguir usando la app. Cuando termine se cierra, se instala y se vuelve a abrir sola.</p>
                }
                @case ('instalando') {
                  <strong>Instalando la versión {{ i.ultima }}</strong>
                  <p>La app se cierra y se vuelve a abrir sola en unos segundos.</p>
                }
                @case ('error') {
                  <strong>No se pudo actualizar</strong>
                  <p>{{ estado()!.mensaje }}</p>
                }
                @default {
                  <strong>Hay una versión nueva: {{ i.ultima }}</strong>
                  <p>
                    Tenés la {{ i.actual }}.
                    @if (i.puede_instalar) {
                      Se baja e instala sola{{ i.tamano ? ' (' + megas(i.tamano) + ')' : '' }}; tus clientes, controles y Excel no se tocan.
                    } @else {
                      Bajá el instalador nuevo desde GitHub e instalalo encima.
                    }
                  </p>
                }
              }
            </div>
            @if (estado()?.estado !== 'bajando' && estado()?.estado !== 'instalando') {
              <div class="act-acciones">
                @if (i.notas) {
                  <button type="button" class="mf-btn mf-btn-suave mf-btn-chico" (click)="verNotas.set(!verNotas())" [attr.aria-expanded]="verNotas()">
                    {{ verNotas() ? 'Ocultar cambios' : 'Qué cambió' }}
                  </button>
                }
                @if (i.puede_instalar) {
                  <button type="button" class="mf-btn mf-btn-ok mf-btn-chico" (click)="actualizar()" [disabled]="pidiendo()">
                    {{ estado()?.estado === 'error' ? 'Probar de nuevo' : 'Actualizar ahora' }}
                  </button>
                } @else if (i.pagina) {
                  <a class="mf-btn mf-btn-ok mf-btn-chico" [href]="i.pagina" target="_blank" rel="noopener">Ir a la descarga</a>
                }
                <button type="button" class="mf-btn-link text-xs" (click)="posponer(i)">Más tarde</button>
              </div>
            }
            @if (estado()?.estado === 'bajando' || estado()?.estado === 'instalando') {
              <div class="act-barra" role="progressbar" [attr.aria-valuenow]="estado()!.porcentaje" aria-valuemin="0" aria-valuemax="100" aria-label="Avance de la actualización">
                <span [style.width.%]="estado()!.porcentaje"></span>
              </div>
            }
            @if (verNotas() && i.notas) {
              <pre class="act-notas">{{ i.notas }}</pre>
            }
          </div>
        </div>
      }
    }
  `,
})
export class AvisoActualizacion {
  private readonly api = inject(ApiService);
  protected readonly info = signal<InfoActualizacion | null>(null);
  protected readonly estado = signal<EstadoActualizacion | null>(null);
  protected readonly verNotas = signal(false);
  protected readonly pidiendo = signal(false);
  protected readonly visible = signal(false);
  private espera: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.espera && clearTimeout(this.espera));
    void this.buscar();
  }

  private async buscar(): Promise<void> {
    try {
      const i = await this.api.actualizacion();
      this.info.set(i);
      this.visible.set(i.hay_nueva && leerPospuesta() !== i.ultima);
      // Si ya se estaba bajando (la pantalla se recargó), se sigue mostrando el avance.
      const e = await this.api.estadoActualizacion();
      if (e.estado === 'bajando' || e.estado === 'instalando') {
        this.estado.set(e);
        this.visible.set(true);
        this.seguir();
      }
    } catch {
      // Sin respuesta: no se avisa nada.
    }
  }

  protected async actualizar(): Promise<void> {
    this.pidiendo.set(true);
    try {
      this.estado.set(await this.api.instalarActualizacion());
      this.seguir();
    } catch (e) {
      this.estado.set({ estado: 'error', porcentaje: 0, mensaje: mensajeDeError(e) });
    } finally {
      this.pidiendo.set(false);
    }
  }

  /** Mientras baja, pregunta el avance cada segundo. */
  private seguir(): void {
    this.espera = setTimeout(async () => {
      try {
        const e = await this.api.estadoActualizacion();
        this.estado.set(e);
        if (e.estado === 'bajando' || e.estado === 'instalando') this.seguir();
      } catch {
        // La app se cerró para instalar: no hay más que mostrar.
      }
    }, 1000);
  }

  protected posponer(i: InfoActualizacion): void {
    try {
      localStorage.setItem(CLAVE_POSPUESTA, i.ultima ?? '');
    } catch {
      /* sin almacenamiento: solo se oculta ahora */
    }
    this.visible.set(false);
  }

  protected megas(bytes: number): string {
    return `${Math.round(bytes / 1_000_000)} MB`;
  }
}

function leerPospuesta(): string | null {
  try {
    return localStorage.getItem(CLAVE_POSPUESTA);
  } catch {
    return null;
  }
}
