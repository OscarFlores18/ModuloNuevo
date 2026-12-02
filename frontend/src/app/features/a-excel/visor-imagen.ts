import { Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, signal, viewChild } from '@angular/core';

const ZOOM_MAX = 4;
const PASO = 1.25;

/** Dónde va el centro de la foto en un sentido: centrada si entra, si no, sin pasarse de sus bordes. */
function dentro(centro: number, foto: number, marco: number): number {
  if (foto <= marco) return marco / 2;
  return Math.min(foto / 2, Math.max(marco - foto / 2, centro));
}

/**
 * La imagen del comprobante con zoom (botones, rueda del mouse o + / −), arrastre
 * para moverla, rotación de 90° y «100%» para volver al principio. Pensado para
 * mirar de cerca números borrosos (el 0 tachado y el 8 de las ticketeadoras). Los botones
 * están en la barra del panel (app-vista-archivo), que llama a estos métodos.
 *
 * La imagen arranca a todo el ancho y arriba; el zoom con la rueda se hace hacia
 * donde está el mouse. Con el teclado (el visor enfocado): + y − acercan y alejan,
 * las flechas mueven, 0 restablece y R rota.
 *
 * Con límites: se aleja hasta ver la foto entera y se mueve hasta sus bordes; si en un
 * sentido entra entera, queda centrada.
 */
@Component({
  selector: 'app-visor-imagen',
  styles: `
    :host { display: block; position: relative; height: 100%; background: #f1f5f9; }
    .vi-marco { position: relative; height: 100%; overflow: hidden; touch-action: none; cursor: grab; outline: none; }
    .vi-marco:focus-visible { box-shadow: inset 0 0 0 2px #1d4ed8; }
    .vi-marco.arrastrando { cursor: grabbing; }
    .vi-marco img { display: block; width: 100%; height: auto; transform-origin: center center; user-select: none; -webkit-user-drag: none; will-change: transform; }
  `,
  template: `
    <div
      #marco
      class="vi-marco"
      [class.arrastrando]="arrastrando()"
      tabindex="0"
      role="img"
      [attr.aria-label]="alt() + '. Rueda del mouse o + y − para el zoom; arrastrá o usá las flechas para moverla.'"
      (wheel)="rueda($event)"
      (pointerdown)="empezar($event)"
      (pointermove)="mover($event)"
      (pointerup)="soltar($event)"
      (pointercancel)="soltar($event)"
      (keydown)="tecla($event)"
      (dblclick)="restablecer()"
    >
      <img #imagen [src]="src()" (load)="restablecer()" alt="" draggable="false" [style.transform]="transformacion()" />
    </div>
  `,
})
export class VisorImagen {
  readonly src = input.required<string>();
  readonly alt = input('Imagen del comprobante');

  /** Con este zoom la foto entra entera en el marco (depende de su forma, del giro y del panel). */
  readonly zoomMin = signal(1);
  readonly zoomMax = ZOOM_MAX;
  readonly zoom = signal(1);
  protected readonly giro = signal(0);
  private readonly x = signal(0);
  private readonly y = signal(0);
  protected readonly arrastrando = signal(false);
  private inicio: { px: number; py: number; x: number; y: number; id: number } | null = null;

  private readonly marco = viewChild.required<ElementRef<HTMLDivElement>>('marco');
  private readonly imagen = viewChild.required<ElementRef<HTMLImageElement>>('imagen');

  readonly porcentaje = computed(() => `${Math.round(this.zoom() * 100)}%`);
  protected readonly transformacion = computed(
    () => `translate(${this.x()}px, ${this.y()}px) scale(${this.zoom()}) rotate(${this.giro()}deg)`,
  );

  constructor() {
    // Otra imagen: vuelve al principio.
    effect(() => {
      this.src();
      this.restablecer();
    });
    // El panel cambia de tamaño (pantalla completa, ventana): se vuelve a encuadrar.
    const destruir = inject(DestroyRef);
    afterNextRender(() => {
      const obs = new ResizeObserver(() => this.limitar());
      obs.observe(this.marco().nativeElement);
      destruir.onDestroy(() => obs.disconnect());
    });
  }

  acercar(): void {
    this.zoomHacia(this.zoom() * PASO);
  }

  alejar(): void {
    this.zoomHacia(this.zoom() / PASO);
  }

  restablecer(): void {
    this.zoom.set(1);
    this.giro.set(0);
    this.x.set(0);
    this.y.set(0);
    this.limitar();
  }

  rotar(): void {
    this.giro.update((g) => (g + 90) % 360);
    this.limitar();
  }

  /** Lleva el zoom y la posición a lo permitido. */
  private limitar(): void {
    const img = this.imagen().nativeElement;
    const marco = this.marco().nativeElement;
    const [w, h, ancho, alto] = [img.offsetWidth, img.offsetHeight, marco.clientWidth, marco.clientHeight];
    if (!w || !h || !ancho || !alto) return; // Todavía no cargó o el panel está cerrado.
    const [fotoAncho, fotoAlto] = this.giro() % 180 ? [h, w] : [w, h];
    this.zoomMin.set(Math.min(1, ancho / fotoAncho, alto / fotoAlto));
    const z = Math.min(ZOOM_MAX, Math.max(this.zoomMin(), this.zoom()));
    this.zoom.set(z);
    this.x.update((x) => dentro(img.offsetLeft + w / 2 + x, fotoAncho * z, ancho) - img.offsetLeft - w / 2);
    this.y.update((y) => dentro(img.offsetTop + h / 2 + y, fotoAlto * z, alto) - img.offsetTop - h / 2);
  }

  /**
   * Cambia el zoom dejando quieto el punto (px, py) del marco (por defecto, el
   * centro de lo que se ve). La imagen escala y rota alrededor de su centro.
   */
  private zoomHacia(nuevo: number, px?: number, py?: number): void {
    const z = this.zoom();
    const z2 = Math.min(ZOOM_MAX, Math.max(this.zoomMin(), nuevo));
    if (z2 === z) return;
    const img = this.imagen().nativeElement;
    const marco = this.marco().nativeElement;
    // Centro de la imagen sin transformar (en coordenadas del marco).
    const cx = img.offsetLeft + img.offsetWidth / 2;
    const cy = img.offsetTop + img.offsetHeight / 2;
    const ax = (px ?? marco.clientWidth / 2) - cx;
    const ay = (py ?? marco.clientHeight / 2) - cy;
    this.x.set(ax - ((ax - this.x()) * z2) / z);
    this.y.set(ay - ((ay - this.y()) * z2) / z);
    this.zoom.set(z2);
    this.limitar();
  }

  protected rueda(e: WheelEvent): void {
    e.preventDefault();
    const r = this.marco().nativeElement.getBoundingClientRect();
    const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
    this.zoomHacia(this.zoom() * factor, e.clientX - r.left, e.clientY - r.top);
  }

  protected empezar(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.inicio = { px: e.clientX, py: e.clientY, x: this.x(), y: this.y(), id: e.pointerId };
    this.marco().nativeElement.setPointerCapture(e.pointerId);
    this.arrastrando.set(true);
  }

  protected mover(e: PointerEvent): void {
    if (!this.inicio || e.pointerId !== this.inicio.id) return;
    this.x.set(this.inicio.x + e.clientX - this.inicio.px);
    this.y.set(this.inicio.y + e.clientY - this.inicio.py);
    this.limitar();
  }

  protected soltar(e: PointerEvent): void {
    if (!this.inicio || e.pointerId !== this.inicio.id) return;
    this.marco().nativeElement.releasePointerCapture(e.pointerId);
    this.inicio = null;
    this.arrastrando.set(false);
  }

  protected tecla(e: KeyboardEvent): void {
    const paso = e.shiftKey ? 120 : 40;
    const acciones: Record<string, () => void> = {
      '+': () => this.acercar(),
      '=': () => this.acercar(),
      '-': () => this.alejar(),
      '0': () => this.restablecer(),
      r: () => this.rotar(),
      R: () => this.rotar(),
      ArrowLeft: () => this.x.update((v) => v + paso),
      ArrowRight: () => this.x.update((v) => v - paso),
      ArrowUp: () => this.y.update((v) => v + paso),
      ArrowDown: () => this.y.update((v) => v - paso),
    };
    const accion = acciones[e.key];
    if (!accion || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    accion();
    this.limitar();
  }
}
