// Edificios: propiedad privada, obras en curso, tiendas y bienes públicos.
import { Inv, Item, SKind, BUILD, add } from './economy';

export interface Structure {
  id: number; kind: SKind; x: number; z: number; y: number; rot: number;
  owner: number; built: boolean; progress: number; work: number;
  delivered: Inv; stock: Inv; price: Partial<Record<Item, number>>;
  workers: number[]; founded: number; name: string; integrity: number;
}

let SID = 1;
export function resetSid() { SID = 1; }

export function makeStructure(kind: SKind, x: number, z: number, y: number, owner: number, tick: number, rot: number): Structure {
  return {
    id: SID++, kind, x, z, y, rot, owner, built: false, progress: 0, work: BUILD[kind].work,
    delivered: {}, stock: {}, price: {}, workers: [], founded: tick, name: BUILD[kind].label, integrity: 1,
  };
}

export const needsOf = (s: Structure): Inv => {
  const out: Inv = {};
  const cost = BUILD[s.kind].cost;
  for (const k of Object.keys(cost) as Item[]) {
    const d = (cost[k] ?? 0) - (s.delivered[k] ?? 0);
    if (d > 0) out[k] = d;
  }
  return out;
};
export const materialsReady = (s: Structure) => Object.keys(needsOf(s)).length === 0;
export const stockOf = (s: Structure, it: Item) => s.stock[it] ?? 0;
export const sellsFrom = (s: Structure) => BUILD[s.kind].sells;
export function deposit(s: Structure, it: Item, n: number) { add(s.stock, it, n); }
