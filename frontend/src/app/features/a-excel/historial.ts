import { Injectable, computed, signal } from '@angular/core';
import { LecturaExcel } from '../../core/models';

/**
 * Historial del Conversor: cada comprobante que se bajó a Excel o se subió a Xubio.
 *
 * Por ahora vive en el navegador (localStorage). Para pasarlo al backend alcanza con
 * reemplazar `leer()` / `escribir()` por llamadas a la API: el resto de la pantalla
 * solo usa `registros`, `registrar`, `deLectura` y `cantidad`.
 */

export type EstadoHistorial = 'xubio' | 'excel';

export interface RegistroHistorial {
  /** Emisor + tipo + número: el mismo comprobante, aunque venga de otro archivo. */
  clave: string;
  /** «FC A», «NC B»… */
  tipo: string;
  numero: string;
  total: number | null;
  /** El proveedor (compra) o el cliente (venta); sin estudio elegido, el emisor. */
  razonSocial: string;
  cuit: string;
  archivo: string;
  empresa: string;
  operacion: 'Compras' | 'Ventas' | null;
  /** Lo que se hizo con él (puede ser las dos cosas). */
  estados: EstadoHistorial[];
  /** La última vez que se exportó (ISO). */
  fecha: string;
  /** Lo leído y corregido, para «Reabrir» (sin el texto crudo, que pesa). */
  lectura: LecturaExcel;
}

const CLAVE_STORAGE = 'cf-historial-v1';
const MAXIMO = 200;

/** «1 - Factura A» → «FC A»; «3 - Nota de Crédito B» → «NC B». */
export function tipoCorto(tipo: string | undefined): string {
  const t = (tipo ?? '').replace(/^\s*\d+\s*-\s*/, '').trim();
  return t
    .replace(/^factura de cr[eé]dito electr[oó]nica mipymes \(fce\)/i, 'FCE')
    .replace(/^nota de cr[eé]dito/i, 'NC')
    .replace(/^nota de d[eé]bito/i, 'ND')
    .replace(/^tique factura/i, 'TF')
    .replace(/^factura/i, 'FC');
}

/** «30/11 17:30». */
export function fechaCorta(iso: string): string {
  const d = new Date(iso);
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
}

export function textoEstados(estados: EstadoHistorial[]): string {
  return estados.map((e) => (e === 'xubio' ? 'Subido a Xubio' : 'Excel descargado')).join(' y ');
}

export function claveDe(l: LecturaExcel): string {
  const e = l.encabezado;
  const numero = (e['numero'] ?? '').replace(/\D/g, '');
  if (!numero) return '';
  return [(e['emisor_cuit'] ?? '').replace(/\D/g, ''), tipoCorto(e['tipo']), numero].join('|');
}

@Injectable({ providedIn: 'root' })
export class HistorialConversor {
  private readonly lista = signal<RegistroHistorial[]>(leer());

  /** Del más reciente al más viejo. */
  readonly registros = computed(() => [...this.lista()].sort((a, b) => b.fecha.localeCompare(a.fecha)));
  readonly cantidad = computed(() => this.lista().length);

  /** El registro de ese comprobante, si ya se exportó. */
  deLectura(l: LecturaExcel): RegistroHistorial | null {
    const clave = claveDe(l);
    return clave ? (this.lista().find((r) => r.clave === clave) ?? null) : null;
  }

  registrar(l: LecturaExcel, estado: EstadoHistorial, contexto: { empresa?: string; operacion?: 'Compras' | 'Ventas' | null } = {}): void {
    const clave = claveDe(l);
    if (!clave) return;
    const e = l.encabezado;
    const lado = contexto.operacion === 'Ventas' ? 'receptor' : 'emisor';
    const previo = this.lista().find((r) => r.clave === clave);
    const registro: RegistroHistorial = {
      clave,
      tipo: tipoCorto(e['tipo']) || 'Comprobante',
      numero: e['numero'] ?? '',
      total: l.totales['total'] ?? null,
      razonSocial: e[lado] || e['emisor'] || '',
      cuit: e[`${lado}_cuit`] || e['emisor_cuit'] || '',
      archivo: l.archivo,
      empresa: contexto.empresa ?? previo?.empresa ?? '',
      operacion: contexto.operacion ?? previo?.operacion ?? null,
      estados: [...new Set([...(previo?.estados ?? []), estado])],
      fecha: new Date().toISOString(),
      lectura: { ...l, texto: '' },
    };
    this.lista.update((ls) => [registro, ...ls.filter((r) => r.clave !== clave)].slice(0, MAXIMO));
    escribir(this.lista());
  }

  /** Saca un comprobante del historial (no toca lo que ya se subió a Xubio ni el Excel bajado). */
  borrar(clave: string): void {
    this.lista.update((ls) => ls.filter((r) => r.clave !== clave));
    escribir(this.lista());
  }

  /** Vacía el historial. */
  borrarTodo(): void {
    this.lista.set([]);
    localStorage.removeItem(CLAVE_STORAGE);
  }
}

function leer(): RegistroHistorial[] {
  try {
    const datos = JSON.parse(localStorage.getItem(CLAVE_STORAGE) ?? '[]');
    return Array.isArray(datos) ? datos : [];
  } catch {
    return [];
  }
}

function escribir(registros: RegistroHistorial[]): void {
  // Si no entra (cuota del navegador), se descartan los más viejos hasta que entre.
  for (let n = registros.length; n > 0; n = Math.floor(n * 0.7)) {
    try {
      localStorage.setItem(CLAVE_STORAGE, JSON.stringify(registros.slice(0, n)));
      return;
    } catch {
      // seguir probando con menos
    }
  }
}
