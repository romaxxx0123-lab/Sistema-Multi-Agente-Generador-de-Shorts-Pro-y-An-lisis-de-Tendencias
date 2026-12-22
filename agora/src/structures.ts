// Edificios: propiedad, obras en curso que se levantan viaje a viaje, tiendas y bienes públicos.
import { Inv, Item, SKind, BUILD, add } from './economy';
import type { Design } from './design';

export interface Structure {
  id: number; kind: SKind; x: number; z: number; y: number; rot: number;
  owner: number; built: boolean; progress: number; work: number;
  delivered: Inv; stock: Inv; price: Partial<Record<Item, number>>;
  workers: number[]; founded: number; name: string; integrity: number;
  design: number; cost: Inv;
  replaces?: number;             // reforma: al terminar, ocupa el lugar de este edificio
  done?: number;                 // cuándo se terminó
  lastWork?: number;             // la última vez que alguien trabajó o trajo material (para ver si la obra está parada)
  crew?: Map<number, number>;
  dayAt?: number; dayWork?: number;   // lo trabajado hoy (lo de hormigón y acero no se apura: cada planta fragua)    // quiénes están trabajando ahora en la obra (y cuándo pusieron la última mano)
}

let SID = 1;
export function resetSid(n = 1) { SID = n; }
export const peekSid = () => SID;

export function makeStructure(d: Design, x: number, z: number, y: number, owner: number, tick: number, rot: number): Structure {
  return {
    id: SID++, kind: d.kind, x, z, y, rot, owner, built: false, progress: 0, work: d.work,
    delivered: {}, stock: {}, price: {}, workers: [], founded: tick, name: d.name, integrity: 1,
    design: d.id, cost: { ...d.cost },
  };
}

export const needsOf = (s: Structure): Inv => {
  const out: Inv = {};
  for (const k of Object.keys(s.cost) as Item[]) {
    const d = (s.cost[k] ?? 0) - (s.delivered[k] ?? 0);
    if (d > 0) out[k] = d;
  }
  return out;
};
/** Fracción de materiales ya en obra: la obra no puede avanzar más que lo que hay apilado. */
export const deliveredFrac = (s: Structure): number => {
  let tot = 0, got = 0;
  for (const k of Object.keys(s.cost) as Item[]) {
    const c = s.cost[k] ?? 0; tot += c; got += Math.min(c, s.delivered[k] ?? 0);
  }
  return tot ? got / tot : 1;
};
export const materialsReady = (s: Structure) => Object.keys(needsOf(s)).length === 0;
export const stockOf = (s: Structure, it: Item) => s.stock[it] ?? 0;
export const sellsFrom = (s: Structure) => BUILD[s.kind].sells;
export function deposit(s: Structure, it: Item, n: number) { add(s.stock, it, n); }
