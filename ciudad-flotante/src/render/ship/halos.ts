/**
 * HALOS DE LAS LUCES DEL BARCO: un resplandor cálido (sprite aditivo, `GlowPoints` de
 * world/glow.ts) alrededor de cada lámpara y farol, y el reflejo de los faroles de fuera en el agua.
 * Es lo que hace que de noche el barco "brille" como un juguete encendido, sin luces de verdad
 * (que costarían sombreado en todo lo que tocan): unos pocos puntos por nivel.
 *
 *  - Interiores (lámparas de techo y faroles de la bodega): siempre algo encendidos en la bodega;
 *    las lámparas de las habitaciones lucen sobre todo al anochecer.
 *  - Exteriores (apliques junto a las puertas, faroles del aparejo y focos del palo): solo de noche,
 *    con su estela temblorosa reflejada en el mar.
 *  - Ventanas: un resplandor cálido grande por fuera de cada ventana encendida (y su reflejo); se
 *    apagan mientras la cámara está dentro de una habitación (no deben brillar hacia dentro).
 *  - Cada nivel tiene sus puntos: la vista en corte de construcción los oculta con su nivel (los
 *    faroles del aparejo van con los techos).
 */
import * as THREE from 'three';
import { GlowPoints, type GlowShared, type GlowSpot } from '../world/glow';
import type { LightSpot } from './structure';

/** Aspecto de cada tipo de luz (colores sRGB, diámetro en metros, parpadeo). */
export const HALO_LOOK = {
  room: { color: '#ffd596', size: 1.1, flicker: 0.05 },
  hold: { color: '#ffb85c', size: 1.2, flicker: 0.45 },
  deck: { color: '#ffc46b', size: 1.7, flicker: 0.12 },
  lantern: { color: '#ffbe5c', size: 1.8, flicker: 0.3 },
  flood: { color: '#ffe9c2', size: 2.0, flicker: 0 },
  window: { color: '#ffcf7e', size: 2.3, flicker: 0.04 },
} as const;

interface LevelHalos {
  inner: GlowPoints | null;
  outer: GlowPoints | null;
  mirror: GlowPoints | null;
  win: GlowPoints | null;
  winMirror: GlowPoints | null;
}

/** Halos de las luces del barco, por nivel (cuelgan del grupo del barco). */
export class ShipHalos {
  readonly group = new THREE.Group();
  private levels: LevelHalos[] = [];
  private key = '';
  /** Últimas fuentes vistas (si son las mismas, ni se mira la firma). */
  private src: [readonly LightSpot[] | null, readonly THREE.Vector3[] | null, THREE.Vector3 | null, number] = [null, null, null, -1];

  constructor(private readonly shared: GlowShared) {
    this.group.name = 'halos-barco';
  }

  /** Puntos de cada nivel (para pruebas): interiores, exteriores. */
  counts(): { inner: number; outer: number; windows: number }[] {
    return this.levels.map((l) => ({ inner: l.inner?.count ?? 0, outer: l.outer?.count ?? 0, windows: l.win?.count ?? 0 }));
  }

  /**
   * Rehace los puntos si cambian las luces: `spots` de la estructura, `lamps` (centros de los
   * faroles del aparejo, que van con los techos del nivel `levels`) y el foco del palo.
   */
  setSpots(spots: readonly LightSpot[], lamps: readonly THREE.Vector3[], flood: THREE.Vector3 | null, levels: number): void {
    const src = this.src;
    if (src[0] === spots && src[1] === lamps && src[2] === flood && src[3] === levels) return;
    this.src = [spots, lamps, flood, levels];
    let key = `${levels}|${flood ? `${flood.x.toFixed(2)},${flood.y.toFixed(2)}` : '-'}|`;
    for (const s of spots) key += `${s.kind[0]}${s.level}:${s.x.toFixed(2)},${s.y.toFixed(2)},${s.z.toFixed(2)};`;
    for (const p of lamps) key += `f${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)};`;
    if (key === this.key) return;
    this.key = key;
    this.clear();
    for (let l = 0; l <= levels; l++) {
      const inner: GlowSpot[] = [];
      const outer: GlowSpot[] = [];
      const wins: GlowSpot[] = [];
      for (const s of spots) {
        if (s.level !== l) continue;
        const look = HALO_LOOK[s.kind];
        (s.kind === 'deck' ? outer : s.kind === 'window' ? wins : inner).push({ p: [s.x, s.y, s.z], color: look.color, size: look.size, flicker: look.flicker });
      }
      if (l === levels) for (const p of lamps) outer.push({ p: [p.x, p.y, p.z], color: HALO_LOOK.lantern.color, size: HALO_LOOK.lantern.size, flicker: HALO_LOOK.lantern.flicker });
      if (l === 1 && flood) outer.push({ p: [flood.x, flood.y, flood.z], color: HALO_LOOK.flood.color, size: HALO_LOOK.flood.size, flicker: 0 });
      const mk = (list: GlowSpot[], name: string): GlowPoints | null => {
        if (!list.length) return null;
        const g = new GlowPoints(this.shared, list, { minPx: 3, maxPx: 110, fogFloor: 0.4 });
        g.points.name = name;
        this.group.add(g.points);
        return g;
      };
      // el reflejo comparte la geometría de los exteriores
      const mirrorOf = (src: GlowPoints | null, name: string): GlowPoints | null => {
        if (!src) return null;
        const m = new GlowPoints(this.shared, src.geometry, { minPx: 3, maxPx: 110, fogFloor: 0.4, mirror: true });
        m.points.name = name;
        this.group.add(m.points);
        return m;
      };
      const outerPts = mk(outer, `halos-fuera-${l}`);
      const winPts = mk(wins, `halos-ventanas-${l}`);
      this.levels.push({
        inner: mk(inner, `halos-dentro-${l}`),
        outer: outerPts,
        mirror: mirrorOf(outerPts, `reflejos-faroles-${l}`),
        win: winPts,
        winMirror: mirrorOf(winPts, `reflejos-ventanas-${l}`),
      });
    }
  }

  /**
   * Intensidad según la noche (0 día … 1 noche cerrada) y visibilidad por nivel (`maxLevel`, el
   * nivel visible más alto; los faroles del aparejo, con los techos: nivel `levels`).
   */
  update(night: number, maxLevel: number, cameraInRoom = false): void {
    const n = THREE.MathUtils.clamp(night, 0, 1);
    const dusk = THREE.MathUtils.smoothstep(n, 0.3, 0.85);
    this.levels.forEach((h, l) => {
      const shown = l <= maxLevel;
      const winOn = shown && !cameraInRoom;
      if (h.win) h.win.intensity = winOn ? 0.5 * dusk : 0;
      if (h.winMirror) h.winMirror.intensity = winOn ? 0.55 * dusk : 0;
      // bodega: faroles siempre algo encendidos; habitaciones: sobre todo de noche
      if (h.inner) h.inner.intensity = shown ? (l === 0 ? 0.35 + 0.45 * n : 0.15 + 0.55 * dusk) : 0;
      if (h.outer) h.outer.intensity = shown ? 0.95 * dusk : 0;
      if (h.mirror) h.mirror.intensity = shown ? 0.8 * dusk : 0;
    });
  }

  private clear(): void {
    for (const h of this.levels) {
      h.winMirror?.dispose();
      h.win?.dispose();
      h.mirror?.dispose();
      h.outer?.dispose();
      h.inner?.dispose();
    }
    this.levels = [];
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
  }
}
