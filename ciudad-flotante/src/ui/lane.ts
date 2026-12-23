/**
 * Carril único de avisos del HUD: una cola con prioridad (peligro > aviso > logro/encargo >
 * información) en vez de una pila que se pisa.
 *
 *  - Se ven como mucho `cap` a la vez (2 jugando, 1 con un panel abierto); el resto espera en cola,
 *    del más importante al más viejo, y sale en cuanto queda sitio.
 *  - Los repetidos se agrupan (×N) tanto a la vista como en la cola (`toastShape`).
 *  - Uno más importante que el menos importante a la vista le quita el sitio: si ese llevaba poco
 *    tiempo a la vista, vuelve a la cola; si no, se da por leído.
 *  - Lo que espera demasiado deja de tener sentido y se descarta (salvo los peligros).
 *  - Congelado (menú, pausa, portada o un «momento» de cámara): nada caduca ni sale, menos los peligros.
 *
 * Estado puro (sin DOM): lo pinta `Hud` y lo prueban los tests.
 */
import type { NotifyKind } from '../core/EventBus';

/** Aviso en pantalla o en la cola. */
export interface ToastEntry {
  id: number;
  /** Titular corto que se ve. */
  text: string;
  kind: NotifyKind;
  /** A la vista: cuándo salió (su reloj); en la cola: cuándo llegó. */
  born: number;
  ttl: number;
  count: number;
  /**
   * Avisos que se sustituyen entre sí aunque digan cosas distintas (p. ej. 'consejos': «Consejos
   * ocultos…» y «Consejos activados…» al pulsar F1 dos veces no se apilan: queda el último).
   */
  key?: string;
  /** Icono propio (si no, el del tipo). */
  glyph?: string;
  /** Texto completo (tooltip). */
  detail?: string;
}

/** Importancia en el carril: peligro > aviso > logro/encargo > información. */
export const LANE_RANK: Record<NotifyKind, number> = { info: 0, good: 1, warn: 2, danger: 3 };
/** Segundos que un aviso puede esperar en la cola antes de perder sentido. */
export const LANE_WAIT: Record<NotifyKind, number> = { info: 6, good: 12, warn: 14, danger: Infinity };
/** Avisos en espera como mucho (sobran los menos importantes y más viejos). */
export const LANE_QUEUE_MAX = 6;
/** Segundos a la vista con los que un aviso ya cuenta como leído si otro más importante lo aparta. */
export const LANE_SEEN = 1.2;

/** Forma de un aviso sin cifras: "Bebes agua (quedan 56 L)" y "(quedan 55 L)" se agrupan. */
export function toastShape(text: string): string {
  return text.replace(/\d+(?:[.,]\d+)?/g, '#').trim();
}

/**
 * Titulares distintos que cuentan el mismo hecho: el clima anuncia «¡Estalla la tormenta!» y el
 * suceso «¡Tormenta!» empieza a la vez (y, si dormías, «Te despierta el estruendo…»); el fuego salta
 * como suceso («¡Fuego en la cocina!») y te despierta con «¡Fuego a bordo!». El que llega mientras
 * otro del mismo hecho sigue a la vista o en cola no sale aparte: se funde con él (sin «×2»).
 * [patrón, hecho, genérico]: dos concretos distintos (fuego en la cocina y en el almacén) son dos
 * hechos; uno genérico («¡Fuego a bordo!», cualquier titular de la tormenta) se funde con todos.
 */
export const SAME_FACT: readonly (readonly [RegExp, string, boolean])[] = [
  [/^¡(?:estalla la )?tormenta!$|estruendo de la tormenta/i, 'tormenta', true],
  [/^¡fuego a bordo!$/i, 'fuego', true],
  [/^¡fuego en [^!]+!$/i, 'fuego', false],
];

/** Hecho del que habla un titular (ver `SAME_FACT`), o null. */
export function factOf(text: string): { key: string; generic: boolean } | null {
  for (const [re, key, generic] of SAME_FACT) if (re.test(text)) return { key, generic };
  return null;
}

/** Clave del hecho de un titular, o null. */
export function factKey(text: string): string | null {
  return factOf(text)?.key ?? null;
}

/** ¿Cuentan los dos titulares el mismo hecho? (uno de los dos genérico, o el mismo texto). */
export function sameFact(a: string, b: string): boolean {
  const fa = factOf(a);
  const fb = factOf(b);
  return !!fa && !!fb && fa.key === fb.key && (fa.generic || fb.generic);
}

export interface LaneOpts {
  /** Avisos a la vista como mucho. */
  cap: number;
  /** Carril congelado: solo pasan los peligros; lo demás espera sin caducar. */
  frozen: boolean;
}

export class ToastLane {
  /** A la vista, en orden de llegada. */
  visible: ToastEntry[] = [];
  /** En espera (se ordena al sacar). */
  queue: ToastEntry[] = [];

  clear(): void {
    this.visible = [];
    this.queue = [];
  }

  /** Busca un aviso a la vista o en la cola. */
  find(id: number): ToastEntry | undefined {
    return this.visible.find((x) => x.id === id) ?? this.queue.find((x) => x.id === id);
  }

  /**
   * Añade un aviso. Devuelve el id con que queda (el de uno agrupado) o -1 si se ha descartado.
   * Con `key`, sustituye al que siga vivo con esa clave aunque diga otra cosa.
   */
  push(t: Omit<ToastEntry, 'count'>, now: number, o: LaneOpts): number {
    if (t.key) {
      const drop = (x: ToastEntry): boolean => x.key === t.key && x.text !== t.text;
      this.visible = this.visible.filter((x) => !drop(x));
      this.queue = this.queue.filter((x) => !drop(x));
    }
    // Otro titular del mismo hecho aún vivo: se funde con él (se queda el primero, sin contador).
    if (!t.key && factOf(t.text)) {
      const twin = this.visible.find((x) => now - x.born < x.ttl && sameFact(x.text, t.text)) ?? this.queue.find((x) => sameFact(x.text, t.text));
      if (twin) {
        if (LANE_RANK[t.kind] > LANE_RANK[twin.kind]) twin.kind = t.kind;
        if (t.glyph && !twin.glyph) twin.glyph = t.glyph;
        if (t.detail && !twin.detail) twin.detail = t.detail;
        return twin.id;
      }
    }
    const shape = toastShape(t.text);
    const match = (x: ToastEntry): boolean => x.kind === t.kind && toastShape(x.text) === shape;
    const vis = this.visible.find((x) => match(x) && now - x.born < x.ttl);
    const queued = vis ? undefined : this.queue.find(match);
    const same = vis ?? queued;
    if (same) {
      same.count = same.text === t.text ? same.count + 1 : 1;
      same.text = t.text;
      same.ttl = t.ttl;
      if (t.glyph) same.glyph = t.glyph;
      if (t.detail) same.detail = t.detail;
      if (vis) {
        // El agrupado vuelve a empezar su reloj y pasa al final (es el más reciente).
        vis.born = now;
        this.visible = [...this.visible.filter((x) => x !== vis), vis];
      }
      return same.id;
    }
    const entry: ToastEntry = { ...t, born: now, count: 1 };
    const pass = !o.frozen || t.kind === 'danger';
    if (pass && this.visible.length < o.cap) {
      this.visible.push(entry);
      return entry.id;
    }
    if (pass) {
      // ¿Hay a la vista uno menos importante (el más viejo de los menos importantes)?
      let low: ToastEntry | null = null;
      for (const x of this.visible) if (!low || LANE_RANK[x.kind] < LANE_RANK[low.kind]) low = x;
      if (low && LANE_RANK[low.kind] < LANE_RANK[t.kind]) {
        this.visible = this.visible.filter((x) => x !== low);
        // Si apenas se ha visto, vuelve a la cola (con su reloj de espera desde ahora).
        if (now - low.born < LANE_SEEN) this.enqueue({ ...low, born: now });
        this.visible.push(entry);
        return entry.id;
      }
    }
    return this.enqueue(entry) ? entry.id : -1;
  }

  private enqueue(e: ToastEntry): boolean {
    this.queue.push(e);
    while (this.queue.length > LANE_QUEUE_MAX) {
      // Sobra el menos importante y, entre iguales, el más viejo.
      let drop = 0;
      for (let i = 1; i < this.queue.length; i++) {
        const a = this.queue[i]!;
        const b = this.queue[drop]!;
        if (LANE_RANK[a.kind] < LANE_RANK[b.kind] || (LANE_RANK[a.kind] === LANE_RANK[b.kind] && a.born < b.born)) drop = i;
      }
      const [gone] = this.queue.splice(drop, 1);
      if (gone === e) return false;
    }
    return true;
  }

  /** Avanza el reloj: caducan los vistos, se descarta lo que esperó demasiado y sale lo siguiente. */
  update(dt: number, now: number, o: LaneOpts): void {
    if (o.frozen && dt > 0) {
      for (const t of this.visible) if (t.kind !== 'danger') t.born += dt;
      for (const t of this.queue) if (t.kind !== 'danger') t.born += dt;
    }
    this.visible = this.visible.filter((t) => now - t.born < t.ttl);
    this.queue = this.queue.filter((t) => now - t.born < LANE_WAIT[t.kind]);
    while (this.visible.length < o.cap && this.queue.length) {
      let best = -1;
      for (let i = 0; i < this.queue.length; i++) {
        const a = this.queue[i]!;
        if (o.frozen && a.kind !== 'danger') continue;
        const b = best < 0 ? null : this.queue[best]!;
        if (!b || LANE_RANK[a.kind] > LANE_RANK[b.kind] || (LANE_RANK[a.kind] === LANE_RANK[b.kind] && a.born < b.born)) best = i;
      }
      if (best < 0) break;
      const [next] = this.queue.splice(best, 1);
      next!.born = now;
      this.visible.push(next!);
    }
  }

  /** Lo que se pinta: con el carril congelado, solo los peligros; con sitio para uno, el más importante. */
  shown(o: LaneOpts): ToastEntry[] {
    const list = o.frozen ? this.visible.filter((t) => t.kind === 'danger') : this.visible;
    if (list.length <= o.cap) return list;
    const sorted = [...list].sort((a, b) => LANE_RANK[b.kind] - LANE_RANK[a.kind] || b.born - a.born);
    const keep = new Set(sorted.slice(0, o.cap));
    return list.filter((t) => keep.has(t));
  }
}
