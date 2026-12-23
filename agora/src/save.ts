// Guardar la isla y retomarla otro día: cada vida, cada casa, cada recuerdo, tal como estaban.
// El terreno no se guarda: sale igual del número de isla. Se guarda todo lo que cambia con los años.
import { Sim } from './sim';
import { resetIds, peekIds } from './agent';
import { resetDogIds, peekDogIds } from './animals';
import { resetEventIds, peekEventIds } from './events';
import { resetNewsIds, peekNewsIds } from './news';
import { resetPid, peekPid } from './society';
import { resetSid, peekSid } from './structures';
import { paidLoans, setPaidLoans } from './topics';
import { clearLayouts } from './interior';
import { yearOf } from './core';
import { SKILL_LIST } from './economy';

const VERSION = 1;
const KEEP = 6;                                   // cuántas islas se recuerdan (se olvida la más vieja)
/** Lo que no se guarda: índices y memorias de paso que se rehacen solos al abrir. */
const SKIP = new Set(['world', 'idx', 'ridx', 'sidx', 'didx', 'newsById', 'liv']);
/** Del mundo cambia sólo esto: lo que crece y se tala, los claros, el desgaste de los caminos y su azar. */
const WORLD_KEEP = ['rng', 'res', 'nextId', 'noGrow', 'wear'];

/** Dónde quedó la cámara y a quién se miraba o se vivía, para seguir exactamente ahí. */
export interface SaveView { x: number; z: number; yaw: number; pitch: number; dolly: number; sel: number; live: number; speed: number; line?: string[] }
/** Lo que se muestra en el menú sin abrir la isla. */
export interface SaveMeta { slot: string; seed: number; year: number; era: string; alive: number; savedAt: number; started: number; who?: string }

// ------------------------------------------------------- de objetos a texto (y vuelta) sin perder quién es quién
// Un objeto que está en dos lugares a la vez (el diseño que dibuja alguien y el mismo en el catálogo) se escribe una
// vez; en los otros lugares queda una referencia. Al abrir vuelve a ser un único objeto, como antes.
type Typed = Float32Array | Float64Array | Int32Array | Uint32Array | Int16Array | Uint16Array | Int8Array | Uint8Array | Uint8ClampedArray;
const TYPED: Record<string, { new (b: ArrayBuffer): Typed }> = {
  Float32Array, Float64Array, Int32Array, Uint32Array, Int16Array, Uint16Array, Int8Array, Uint8Array, Uint8ClampedArray,
};
function typedName(v: Typed): string {
  for (const k of Object.keys(TYPED)) if (v instanceof (TYPED[k] as unknown as Function)) return k;
  return 'Uint8Array';
}
function toB64(v: Typed): string {
  const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[]);
  return btoa(s);
}
function fromB64(kind: string, d: string): Typed {
  const s = atob(d), b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return new (TYPED[kind] ?? Uint8Array)(b.buffer);
}

export function encode(root: unknown): unknown {
  const count = new Map<object, number>();
  const scan = (v: unknown): void => {
    if (v === null || typeof v !== 'object') return;
    const c = count.get(v);
    if (c !== undefined) { count.set(v, c + 1); return; }
    count.set(v, 1);
    if (ArrayBuffer.isView(v)) return;
    if (v instanceof Map) { for (const [k, x] of v) { scan(k); scan(x); } return; }
    if (v instanceof Set) { for (const x of v) scan(x); return; }
    if (Array.isArray(v)) { for (const x of v) scan(x); return; }
    for (const k of Object.keys(v)) scan((v as Record<string, unknown>)[k]);
  };
  scan(root);
  const ids = new Map<object, number>();
  let next = 0;
  const enc = (v: unknown): unknown => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: v !== v ? 0 : v > 0 ? 1 : -1 };
    if (v === null || typeof v !== 'object') return typeof v === 'function' ? undefined : v;
    const many = (count.get(v) ?? 1) > 1;
    let id = -1;
    if (many) { const r = ids.get(v); if (r !== undefined) return { $r: r }; id = next++; ids.set(v, id); }
    let out: Record<string, unknown>;
    if (ArrayBuffer.isView(v)) out = { $t: typedName(v as Typed), d: toB64(v as Typed) };
    else if (v instanceof Map) out = { $m: [...v].map(([k, x]) => [enc(k), enc(x)]) };
    else if (v instanceof Set) out = { $s: [...v].map(enc) };
    else if (Array.isArray(v)) { const a = v.map(enc); if (!many) return a; out = { $a: a }; }
    else {
      out = {};
      for (const k of Object.keys(v)) { const e = enc((v as Record<string, unknown>)[k]); if (e !== undefined) out[k] = e; }
    }
    if (many) out.$i = id;
    return out;
  };
  return enc(root);
}

export function decode(root: unknown): any {
  const table: unknown[] = [];
  const dec = (v: any): any => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(dec);
    if (v.$r !== undefined) return table[v.$r];
    if (v.$n !== undefined) return v.$n > 0 ? Infinity : v.$n < 0 ? -Infinity : NaN;
    const id: number | undefined = v.$i;
    if (v.$t !== undefined) { const t = fromB64(v.$t, v.d); if (id !== undefined) table[id] = t; return t; }
    if (v.$m !== undefined) { const m = new Map(); if (id !== undefined) table[id] = m; for (const [k, x] of v.$m) m.set(dec(k), dec(x)); return m; }
    if (v.$s !== undefined) { const s = new Set(); if (id !== undefined) table[id] = s; for (const x of v.$s) s.add(dec(x)); return s; }
    if (v.$a !== undefined) { const a: unknown[] = []; if (id !== undefined) table[id] = a; for (const x of v.$a) a.push(dec(x)); return a; }
    const o: Record<string, unknown> = {};
    if (id !== undefined) table[id] = o;
    for (const k of Object.keys(v)) if (k !== '$i') o[k] = dec(v[k]);
    return o;
  };
  return dec(root);
}

// ---------------------------------------------------------------- la isla entera
/** La isla como texto: todo lo que cambia, más los contadores que numeran personas, casas y noticias. */
export function snapshot(sim: Sim, view?: SaveView): string {
  const S = sim as unknown as Record<string, unknown>, W = sim.world as unknown as Record<string, unknown>;
  const simPart: Record<string, unknown> = {}, worldPart: Record<string, unknown> = {};
  for (const k of Object.keys(S)) if (!SKIP.has(k)) simPart[k] = S[k];
  for (const k of WORLD_KEEP) worldPart[k] = W[k];
  return JSON.stringify({
    v: VERSION, seed: sim.seed, view, paid: paidLoans(),
    ids: { a: peekIds(), d: peekDogIds(), e: peekEventIds(), n: peekNewsIds(), p: peekPid(), s: peekSid() },
    state: encode({ sim: simPart, world: worldPart }),
  });
}

const classy = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map) && !(v instanceof Set)
  && !ArrayBuffer.isView(v) && Object.getPrototypeOf(v) !== Object.prototype;

/** Vuelve a levantar la isla: la misma tierra (del número de isla) con todo lo vivido encima. */
export function restore(text: string): { sim: Sim; view?: SaveView } {
  const data = JSON.parse(text);
  if (data.v !== VERSION) throw new Error(`isla guardada con otra versión (${data.v})`);
  const sim = new Sim(data.seed);
  const st = decode(data.state);
  const S = sim as unknown as Record<string, any>, W = sim.world as unknown as Record<string, any>;
  for (const k of Object.keys(S)) if (!SKIP.has(k) && !(k in st.sim)) S[k] = undefined;    // lo que estaba vacío, vacío
  for (const k of Object.keys(st.sim)) {
    const cur = S[k], val = st.sim[k];
    if (classy(cur) && val && typeof val === 'object') Object.assign(cur, val);   // el azar y la crónica: misma clase, su estado
    else S[k] = val;
  }
  Object.assign(W.rng, st.world.rng);
  for (const k of WORLD_KEEP) if (k !== 'rng' && st.world[k] !== undefined) W[k] = st.world[k];
  W.grid = new Map(); for (const r of W.res) W.put(r);
  W.pcache = new Map(); W.pold = new Map();
  S.idx = new Map(sim.agents.map(a => [a.id, a]));
  S.sidx = new Map(sim.structs.map(x => [x.id, x]));
  S.didx = new Map(sim.designs.map(d => [d.id, d]));
  S.newsById = new Map(sim.news.map(n => [n.id, n]));
  S.ridx = null; S.liv = { t: -1, n: 0 };
  // lo que se sumó al juego después (una isla guardada antes no lo tiene): arranca como en una isla nueva
  S.fleet ??= []; S.boatSeq ??= 1; S.fiestas ??= Math.floor(sim.day / 72);
  for (const a of sim.agents) { a.afloat ??= 0; a.swim ??= 0; }
  const W0 = sim.weather; W0.storm ??= 0; W0.stormAt ??= 0; W0.stormEnd ??= 0; W0.power ??= 0; W0.windDir ??= 0; W0.wind ??= 0.12; W0.lastStorm ??= -1e9; W0.omen ??= true; W0.toll ??= [0, 0, 0, 0]; W0.last ??= [0, 0, 0, 0];
  const ids = data.ids ?? {};
  resetIds(ids.a ?? 1); resetDogIds(ids.d ?? 1); resetEventIds(ids.e ?? 1); resetNewsIds(ids.n ?? 1); resetPid(ids.p ?? 1); resetSid(ids.s ?? 1);
  setPaidLoans(data.paid ?? []);
  for (const a of sim.agents) for (const k of SKILL_LIST) if (typeof a.skills[k] !== 'number') a.skills[k] = 0;   // destrezas nuevas (la pesca): de cero
  clearLayouts();
  return { sim, view: data.view };
}

export function metaOf(sim: Sim, slot: string, started: number, who?: string): SaveMeta {
  return { slot, seed: sim.seed, year: yearOf(sim.tick) + 1, era: sim.eraName(), alive: sim.living(), savedAt: Date.now(), started, who };
}

// ------------------------------------------------------------------- en el navegador
// IndexedDB: cada isla en dos partes (lo que se lista en el menú y el estado comprimido). Si el navegador no deja
// guardar (ventana privada, permisos), el juego sigue igual: sólo no habrá "Seguir" la próxima vez.
function openDb(): Promise<IDBDatabase> {
  return new Promise((ok, ko) => {
    const r = indexedDB.open('agora', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'slot' });
      if (!d.objectStoreNames.contains('data')) d.createObjectStore('data');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
    r.onblocked = () => ko(new Error('bloqueado'));
  });
}
async function run<T>(mode: IDBTransactionMode, fn: (meta: IDBObjectStore, data: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((ok, ko) => {
    const t = db.transaction(['meta', 'data'], mode);
    const req = fn(t.objectStore('meta'), t.objectStore('data'));
    t.oncomplete = () => { db.close(); ok(req ? req.result : undefined); };
    t.onerror = () => { db.close(); ko(t.error); };
    t.onabort = () => { db.close(); ko(t.error); };
  });
}
async function pack(text: string): Promise<ArrayBuffer | string> {
  if (typeof CompressionStream === 'undefined') return text;
  try { return await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(); } catch { return text; }
}
async function unpack(body: ArrayBuffer | Blob | string): Promise<string> {
  if (typeof body === 'string') return body;
  const blob = body instanceof Blob ? body : new Blob([body]);
  return await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

export async function listSaves(): Promise<SaveMeta[]> {
  try {
    if (typeof indexedDB === 'undefined') return [];
    const all = (await run('readonly', m => m.getAll() as IDBRequest<SaveMeta[]>)) ?? [];
    return all.filter(x => x && x.slot).sort((a, b) => b.savedAt - a.savedAt);
  } catch { return []; }
}
export async function writeSave(meta: SaveMeta, text: string): Promise<void> {
  const body = await pack(text);
  await run('readwrite', (m, d) => { d.put(body, meta.slot); m.put(meta); });
  const all = await listSaves();
  for (const x of all.slice(KEEP)) await deleteSave(x.slot);
}
export async function readSave(slot: string): Promise<string | null> {
  const body = await run('readonly', (_m, d) => d.get(slot) as IDBRequest<ArrayBuffer | Blob | string>);
  return body == null ? null : unpack(body);
}
export async function deleteSave(slot: string): Promise<void> {
  try { await run('readwrite', (m, d) => { m.delete(slot); d.delete(slot); }); } catch { /* nada que borrar */ }
}
