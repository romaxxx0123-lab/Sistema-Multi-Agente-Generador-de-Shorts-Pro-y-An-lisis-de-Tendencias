// La simulación: el pulso del mundo y el árbitro de todo lo que ocurre.
import { RNG, Chronicle, Tone, clamp, dist, TICKS_PER_DAY, DAYS_PER_YEAR, TICKS_PER_YEAR, isNight, WORLD } from './core';
import { World, ResKind } from './world';
import {
  Agent, makeAgent, resetIds, updateBody, isAdult, ageYears, opinion, nudge, remember,
  injure, Part, CARRY, fertility, speedOf, feel, setClock,
} from './agent';
import { Item, Inv, ITEMS, Know, KNOW, KNOW_LIST, Skill, SKind, SKIND_LIST, BUILD, RECIPES, NATURAL, add, count, foodValue } from './economy';
import { Structure, makeStructure, resetSid, needsOf, materialsReady } from './structures';
import { Design, WALL, allowed, feasible, hasNewTech, finalize, mutate, baseDesign, designValue, art, foundersDesign, footprint, footsCross } from './design';
import { think, act } from './mind';
import { Dog, tickDogs, dailyDogs, ownerDied, resetDogIds } from './animals';
import * as ev from './events';
import * as cg from './cognition';
import * as nw from './news';
import * as cs from './conscience';
import * as life from './life';
import * as land from './landing';
import * as pw from './powers';
import type { Camp, Boat } from './landing';
import { Bote, dailyBoats, boatFoot } from './boats';
import type { News } from './news';
import type { Purse, Gathering, Grave, Wreck, Castaway, Lost, Fire, Ruin } from './events';
import * as soc from './society';
import { Gov, newGov, Plot } from './society';

export interface Counters {
  talks: number; lies: number; fights: number; thefts: number; plots: number; trades: number;
  crafted: number; healed: number; gathered: number; taught: number; births: number; deaths: number; childHunger: number;
  told: number; promised: number; kept: number; broken: number; excused: number; apologies: number; forgiven: number; visits: number;
}

/** De qué oficio sale cada hallazgo, y cuánto cuesta (1 = básico; menos = más difícil). */
const DISCOVERY: Partial<Record<Skill, Know[]>> = {
  tala: ['tala', 'carpinteria'], carpinteria: ['carpinteria', 'comercio', 'arquitectura'],
  cantera: ['mamposteria', 'arquitectura', 'mineria', 'herreria'], construccion: ['mamposteria', 'arquitectura', 'alfareria'],
  agricultura: ['agricultura', 'panaderia', 'alfareria'], cocina: ['panaderia'], herboristeria: ['herboristeria', 'medicina'],
  comercio: ['comercio', 'moneda', 'gobierno', 'escritura', 'imprenta'], retorica: ['gobierno', 'escritura', 'ciencia', 'imprenta'],
  alfareria: ['alfareria', 'vidrieria'], herreria: ['herreria', 'imprenta'],
};
const TIER: Partial<Record<Know, number>> = { medicina: 4, gobierno: 0.5, vidrieria: 0.5, herreria: 0.5, escritura: 0.25, ciencia: 0.4, imprenta: 0.7 };
/** Lo de la larga marcha no sale de un golpe de suerte: se investiga durante años. Cuántas jornadas de investigación
 *  pide cada invento (uno curioso y con oficio rinde más que uno que va a cumplir horario). */
const RESEARCH: Partial<Record<Know, number>> = {
  vapor: 1400, medmoderna: 1100, hormigon: 1800, electricidad: 3200, radio: 1700, computacion: 2000, robotica: 4500, cohetes: 5000, fusion: 4200 };
/** Quiénes investigan qué: la universidad y el laboratorio (ciencia), la fábrica (mecánica), la fragua, la botica y la cantera. */
const RESEARCH_BY: Partial<Record<Skill, Know[]>> = {
  ciencia: ['vapor', 'medmoderna', 'hormigon', 'electricidad', 'radio', 'computacion', 'robotica', 'cohetes', 'fusion'],
  mecanica: ['hormigon', 'electricidad', 'robotica', 'cohetes'],
  herreria: ['vapor'], herboristeria: ['medmoderna'], cantera: ['hormigon'],
};
/** En la universidad, el laboratorio y la fábrica se investiga con lo que sabe la isla (los libros, los colegas); en la
 *  fragua, la botica y la cantera, sólo con lo que sabe cada uno. */
const POOLED: Skill[] = ['ciencia', 'mecanica'];
/** Cuánto se apagan en cuatro días el cariño, el miedo y la confianza (por día: 0,9985, 0,995 y 0,999). */
const FADE = { aff: 0.9985 ** 4, fear: 0.995 ** 4, trust: 0.999 ** 4 };
/** Lo que lleva un cohete: se compra a la fábrica y al laboratorio con plata del tesoro. */
const ROCKET: Inv = { acero: 6, circuito: 3, maquina: 1 };
/** Años que hay que pasar en una era antes de pasar a la siguiente: nada se hace en una semana, y un imperio se
 *  consolida en generaciones. */
const ERA_MIN_YEARS = [0, 0.08, 1, 1, 1.5, 2, 10, 12, 10, 8, 5, 5, 5, 5, 5, 5];
/** Cuánta gente hace falta por cada uno: catorce almas no sostienen siete granjas. */
const PER_HEAD: Partial<Record<SKind, number>> = { granja: 8, taller: 18, almacen: 25, panaderia: 25, botica: 35, mercado: 60, pozo: 40, horno: 35, fragua: 35, escuela: 60, fabrica: 50 };
/** Antes de abrir talleres y graneros, techo para todos; y cada cosa a su tiempo (años desde el desembarco). */
const FIRST_YEARS: Partial<Record<SKind, number>> = { granja: 0.12, taller: 0.18, pozo: 0.3, almacen: 0.4, horno: 0.5, mercado: 0.9, botica: 0.6, panaderia: 0.8, fragua: 0.8 };
/** Oficios que cualquier forastero puede traer de su tierra. */
const COMMON: Know[] = ['tala', 'carpinteria', 'mamposteria', 'agricultura', 'herboristeria', 'comercio'];
const ERAS = ['Supervivencia', 'Asentamiento', 'Oficios', 'Labranza', 'Comercio', 'República', 'República avanzada', 'Imperio', 'Edad de oro', 'Edad de las letras',
  'Edad de la ciencia', 'Edad del vapor', 'Edad eléctrica', 'Edad moderna', 'Edad digital', 'Edad de las estrellas'];
const MAX_STRUCT: Partial<Record<SKind, number>> = {
  taller: 3, granja: 7, panaderia: 3, botica: 2, mercado: 2, almacen: 3, pozo: 2, ayuntamiento: 1, monumento: 1, horno: 2, fragua: 2, escuela: 2,
  universidad: 1, fabrica: 3, usina: 1, hospital: 1, torre: 1, laboratorio: 1, plataforma: 1,
};

/** Lo que pasó y dónde: la pantalla lo muestra (carteles, avisos, chispas) y suena. No cambia la simulación. */
export type FxKind = 'nace' | 'muere' | 'pareja' | 'boda' | 'casa' | 'primera' | 'hallazgo' | 'fuego' | 'pelea' | 'incendio'
  | 'naufrago' | 'descubre' | 'era' | 'lluvia' | 'escampa' | 'rayo' | 'frutos' | 'inspira' | 'despegue' | 'bote' | 'fiesta' | 'tormenta' | 'calma';
export interface Fx { id: number; k: FxKind; x: number; z: number; t: number; text: string; who: number; }

/** Muro mínimo (por su nivel) de lo que no puede ser de troncos. */
const MIN_WALL: Partial<Record<SKind, number>> = { universidad: 2.4, fabrica: 3, usina: 3, hospital: 3, laboratorio: 3 };
/** ¿Alguna obra está esperando alguno de estos materiales? */
function s_siteNeeds(s: Sim, items: Item[]): boolean { return items.some(i => (s.siteDemand[i] ?? 0) > 0); }

/** El nombre de un diseño como lo dice la gente: sin el "· estilo …" ni el número que lo distingue en la crónica. */
const plainName = (n: string) => n.replace(/ · .*$/, '').toLowerCase();

export class Sim {
  rng: RNG;
  world: World;
  agents: Agent[] = [];
  structs: Structure[] = [];
  plots: Plot[] = [];
  gov: Gov = newGov();
  chron = new Chronicle();
  tick = 0; day = 0; era = 0; eraSince = 0; maxPop = 240;
  town = { x: 0, z: 0 };
  counters: Counters = { talks: 0, lies: 0, fights: 0, thefts: 0, plots: 0, trades: 0, crafted: 0, healed: 0, gathered: 0, taught: 0, births: 0, deaths: 0, childHunger: 0,
    told: 0, promised: 0, kept: 0, broken: 0, excused: 0, apologies: 0, forgiven: 0, visits: 0 };
  private idx = new Map<number, Agent>();
  private ridx: Map<number, import('./world').Res> | null = null;
  private sidx = new Map<number, Structure>();
  designs: Design[] = [];
  private didx = new Map<number, Design>();
  private DID = 1;
  knownEver = new Set<Know>();
  knownAlive = new Set<Know>();
  dogs: Dog[] = [];   // lo que hoy sabe al menos alguien vivo (se rehace cada día)
  // encuentros y ritos: bolsas caídas, velorios y bodas, tumbas, restos de naufragios, náufragos y perdidos
  purses: Purse[] = []; gatherings: Gathering[] = []; graves: Grave[] = []; wrecks: Wreck[] = [];
  castaways: Castaway[] = []; lost: Lost[] = []; fires: Fire[] = []; ruins: Ruin[] = [];
  cemetery: { x: number; z: number; rot: number } | null = null;
  visits = new Map<number, number>();
  lastLost = new Map<number, number>();
  gifts = new Map<number, number>();             // cuándo le llevó alguien un regalo de agradecimiento a otro (y a cualquiera)
  news: News[] = []; newsById = new Map<number, News>();   // lo que pasó y se cuenta (cada uno sabe una parte: ver news.ts)
  rate = new Map<string, number>();              // para que la crónica no repita lo mismo cada día
  dinners = new Map<number, number>();           // qué día cenó junta cada casa
  story: { who: number; x: number; z: number; until: number; heard: Set<number> } | null = null;   // un viejo contando historias en la plaza
  ctrl = 0;                                   // el alma que vive el jugador (0: nadie): no decide sola, hace lo que se le pide
  camp: Camp | null = null; boat: Boat | null = null;   // el fuego de los primeros días en el claro, y la barca en que llegaron
  fleet: Bote[] = []; boatSeq = 1;               // los botes de la isla (ver boats.ts)
  fiestas = 0;                                    // cuántas fiestas del desembarco se hicieron
  found = new Set<string>();                     // lo que ya se encontró al reconocer la isla el primer día
  weather = { rain: 0, until: 0, natural: true, was: false,     // la lluvia: cuánto llueve ahora (0..1) y hasta cuándo
    storm: 0, stormAt: 0, stormEnd: 0, power: 0,                 // la tormenta: cuán fuerte ahora, cuándo llega y cuándo pasa
    windDir: 0, wind: 0.12, lastStorm: -1e9, omen: true,         // el viento: hacia dónde sopla y cuánto (0..1); omen: se la vio venir
    toll: [0, 0, 0, 0] as number[], last: [0, 0, 0, 0] as number[] };   // lo que deja (y lo que dejó la última): botes volcados, perdidos, ahogados, árboles
  rainedAt = -1e9;                               // la última vez que llovió (la tierra rinde más unos días)
  fx: Fx[] = []; private fxSeq = 0;
  shore: { x: number; z: number }[] | null = null;  // las playas de la isla grande (adonde el mar trae náufragos)          // cuándo se perdió (o se torció el tobillo) cada uno por última vez
  stats = { hungry: 0, hurt: 0, homeless: 0, loadAvg: 0 };
  landFull = false;
  siteDemand: Partial<Record<Item, number>> = {};   // lo que piden las obras abiertas                 // ya no queda solar libre al alcance del pueblo
  ensuredAt = new Map<string, number>();
  seed: number;

  constructor(seed = 7) {
    this.seed = seed;
    this.rng = new RNG(seed);
    resetIds(); resetSid(); soc.resetPid(); resetDogIds(); ev.resetEventIds(); nw.resetNewsIds();
    this.world = new World(seed);
    this.town = this.world.findFoundingSite();
    this.world.clearArea(this.town.x, this.town.z, 11);             // la plaza: el primer claro
    this.cemetery = ev.chooseCemetery(this);                         // y un campo para los muertos, a un costado
    this.register(foundersDesign(), null);
    // llegan con la mañana, en una barca, a la playa más a mano; el campamento, en el claro
    this.tick = land.LANDING; this.day = Math.floor(this.tick / TICKS_PER_DAY);
    const L = land.chooseLanding(this, ev.beaches(this));
    this.boat = L.boat;
    this.camp = { x: this.town.x, z: this.town.z, fuel: 0, lit: false, first: 0, out: 0, bond: false };
    this.spawnFounders(14, L.x, L.z);
    for (const a of this.agents) for (const k of a.know) { this.knownEver.add(k); this.knownAlive.add(k); }
    this.log(`Catorce personas desembarcan en una isla sin nombre`, 'epic');
  }

  // ------------------------------------------------------------- accesores
  byId(id: number) { return this.idx.get(id); }
  resById(id: number) { if (!this.ridx) { this.ridx = new Map(); for (const r of this.world.res) this.ridx.set(r.id, r); } return this.ridx.get(id); }
  structById(id: number) { return this.sidx.get(id); }
  plotById(id: number) { return this.plots.find(p => p.id === id); }
  takenNames() { return new Set(this.agents.filter(x => x.alive).map(x => x.name)); }
  private liv = { t: -1, n: 0 };
  /** Cuántos viven (se cuenta una vez por paso; un nacimiento, una llegada o una muerte lo vuelven a contar). */
  living() {
    if (this.liv.t !== this.tick) { let n = 0; for (const a of this.agents) if (a.alive) n++; this.liv.t = this.tick; this.liv.n = n; }
    return this.liv.n;
  }
  log(text: string, tone: Tone = 'neutral') { this.chron.add(this.tick, text, tone); }
  /** ¿Hay alguno de estos levantado? (se pregunta mucho: se recalcula una vez por día) */
  has(k: SKind) { return this.built.has(k); }
  built = new Set<SKind>();
  /** Hay luz eléctrica: usina en pie. */
  get power() { return this.built.has('usina'); }
  rocket = { ready: 0, launches: 0, last: 0 };    // el cohete en la plataforma: cuándo estará listo, cuántos despegaron
  research: Partial<Record<Know, number>> = {};   // jornadas de investigación juntadas para cada invento de la larga marcha
  /** Avisa a la pantalla que pasó algo en un lugar (no se usa para decidir nada). */
  emit(k: FxKind, x: number, z: number, text: string, who = 0) {
    this.fx.push({ id: ++this.fxSeq, k, x, z, t: this.tick, text, who });
    if (this.fx.length > 120) this.fx.splice(0, 60);
  }
  allStructs(kind: SKind) { return this.structs.filter(s => s.kind === kind); }
  sites() { return this.structs.filter(s => !s.built); }
  eraName() { return ERAS[this.era]; }
  /** Alguien que llega de afuera (un forastero, un náufrago): entra al censo y trae lo que sabe. */
  newcomer(a: Agent) {
    this.agents.push(a); this.idx.set(a.id, a); this.liv.t = -1;
    for (const k of a.know) if (!this.knownEver.has(k)) { this.knownEver.add(k); this.onFirstKnow(k, a); }
    nw.witness(this, nw.report(this, 'llegada', a.id, 0, `llegó ${a.name} ${a.house}, de afuera`, 0.35), a.x, a.z, 25, a.id);
  }
  /** Se formó una pareja: habrá boda. */
  coupled(a: Agent, b: Agent) {
    const n = nw.report(this, 'pareja', a.id, b.id, `${a.name} y ${b.name} se juntaron`, 0.6);
    nw.tellKin(this, n, a); nw.tellKin(this, n, b);
    ev.onCouple(this, a, b, n);
    feel(a, 'alegria', 0.5, `se juntó con ${b.name}`, b.id); feel(b, 'alegria', 0.5, `se juntó con ${a.name}`, a.id);
    life.chapter(this, a, `se juntó con ${b.name}`, 0.85, 'pareja'); life.chapter(this, b, `se juntó con ${a.name}`, 0.85, 'pareja');
    this.emit('pareja', (a.x + b.x) / 2, (a.z + b.z) / 2, `${a.name} y ${b.name}`, a.id);
  }
  /** De qué hablan dos que se encuentran (consolar, desahogarse, pedir consejo…). */
  talkTopic(a: Agent, b: Agent) { cg.talk(this, a, b); }

  agentsNear(x: number, z: number, r: number, except = 0): Agent[] {
    const out: Agent[] = [];
    const r2 = r * r;
    for (const a of this.agents) {
      if (!a.alive || a.id === except) continue;
      const dx = a.x - x, dz = a.z - z;
      if (dx * dx + dz * dz <= r2) out.push(a);
    }
    return out;
  }
  nearestStruct(kinds: SKind[], x: number, z: number, filter?: (s: Structure) => boolean, maxR = 160): Structure | null {
    let best: Structure | null = null, bd = maxR * maxR;
    for (const s of this.structs) {
      if (!kinds.includes(s.kind)) continue;
      if (filter && !filter(s)) continue;
      const d = (s.x - x) * (s.x - x) + (s.z - z) * (s.z - z);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  // ------------------------------------------------------------- población
  private spawnFounders(n: number, lx: number, lz: number) {
    const taken = new Set<string>();
    const comp = this.world.compAt(this.town.x, this.town.z);
    for (let i = 0; i < n; i++) {
      // el azar se consume como siempre (una tirada por lugar): la misma isla trae a los mismos catorce
      const u = this.rng.range(4, 14), ang = (i / n) * Math.PI * 2 + ((u * 7.31) % 1 - 0.5) * 0.4, r = 1.2 + (u - 4) * 0.33;
      let x = lx + Math.cos(ang) * r, z = lz + Math.sin(ang) * r;
      if (!this.world.walkable(x, z) || this.world.compAt(x, z) !== comp) { x = lx; z = lz; }
      if (!this.world.walkable(x, z) || this.world.compAt(x, z) !== comp) { x = this.town.x + Math.cos(ang) * 4; z = this.town.z + Math.sin(ang) * 4; }
      const a = makeAgent(this.rng, this.tick, x, z, this.world.heightAt(x, z), undefined, taken);
      a.facing = Math.atan2(this.town.z - z, this.town.x - x);          // mirando tierra adentro
      taken.add(a.name);
      a.coins = this.rng.int(4, 9);
      add(a.inv, 'madera', this.rng.int(2, 5));
      add(a.inv, 'baya', this.rng.int(1, 4));
      // llegan con un oficio aprendido en la tierra que dejaron
      const starters: Know[] = ['carpinteria', 'mamposteria', 'agricultura', 'herboristeria', 'comercio'];
      a.know.add(starters[i % starters.length]);
      if (this.rng.chance(0.3)) a.know.add(this.rng.pick(starters));
      this.agents.push(a); this.idx.set(a.id, a); this.liv.t = -1;
      life.chapter(this, a, 'llegó a la isla con los catorce que la fundaron', 0.9, 'fundador');
    }
    for (const a of this.agents) for (const b of this.agents) {
      if (a !== b) nudge(a, b.id, { aff: this.rng.range(-0.1, 0.3), trust: this.rng.range(0, 0.25) });
    }
    for (const a of this.agents) a.settle = land.settleTime(this, a);   // cuándo se decide cada uno a levantar su choza
  }

  // ------------------------------------------------------------------ viajes
  /** De vez en cuando alguien decide irse unos días: a traer de lejos lo que falta, o a conocer la isla. */
  private planTrips() {
    for (const a of this.agents) {
      if (!a.alive || a.trip || !isAdult(a) || ageYears(a) > 62 || a.health < 0.8 || !a.home || a.pregnant) continue;
      if (a.role === 'presidente' || a.role === 'guardia' || this.gov.outlaws.has(a.id) || a.duties.length || ev.noThink(a)) continue;
      if (a.sex === 'f' && a.children.some(c => { const k = this.byId(c); return !!k && k.alive && ageYears(k) < 7; })) continue;
      if (!this.rng.chance(0.001 + a.traits.curiosidad * 0.003)) continue;
      const d = this.tripDestination(a); if (!d) continue;
      a.trip = { stage: 'prep', ...d, stay: this.rng.int(1, 2), until: 0, started: this.tick, asked: [], keeper: 0, withDog: false };
      remember(a, this.tick, `Decidí viajar a ${d.place}`, 0.5);
    }
  }
  private tripDestination(a: Agent): { x: number; z: number; place: string; what: Item | '' } | null {
    const home = this.structById(a.home); if (!home) return null;
    const far = (x: number, z: number) => { const d = this.world.travel(home.x, home.z, x, z); return d >= 60 && d <= 150; };
    const wants: [ResKind, Item][] = [['arbol', 'madera']];
    if (a.know.has('mineria')) wants.push(['cueva', 'mineral']);
    if (a.know.has('vidrieria')) wants.push(['arena', 'arena']);
    if (a.know.has('herboristeria')) wants.push(['hierba', 'hierba']);
    for (const [kind, it] of this.rng.shuffle(wants)) {
      if (this.rng.chance(0.4)) continue;
      const rs = this.world.res.filter(r => r.kind === kind && !r.dead && r.amount > 8 && far(r.x, r.z));
      if (rs.length) { const r = this.rng.pick(rs); return { x: r.x, z: r.z, place: this.placeName(r.x, r.z), what: it }; }
    }
    for (let k = 0; k < 30; k++) {
      const x = this.town.x + this.rng.range(-90, 90), z = this.town.z + this.rng.range(-90, 90);
      if (this.world.walkable(x, z) && this.world.compAt(x, z) === this.world.mainComp && far(x, z)) return { x, z, place: this.placeName(x, z), what: '' };
    }
    return null;
  }
  /** Cómo llama la gente a un lugar: qué es y hacia dónde queda del pueblo. */
  placeName(x: number, z: number): string {
    const ang = Math.atan2(z - this.town.z, x - this.town.x);
    const dirs = ['el este', 'el sureste', 'el sur', 'el suroeste', 'el oeste', 'el noroeste', 'el norte', 'el noreste'];
    const dir = dirs[((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8];
    const h = this.world.heightAt(x, z), wd = this.world.waterDist(x, z);
    const what = h > 9 ? 'las montañas' : wd <= 3 ? 'la costa' : this.world.res.some(r => r.kind === 'arbol' && !r.dead && dist(r.x, r.z, x, z) < 10) ? 'el bosque' : 'el llano';
    return `${what} ${dir.replace(/^el /, 'del ')}`;
  }

  /** ¿Puede quedar embarazada? Pareja, casa, salud, comida y la lactancia del anterior ya pasada. */
  canConceive(m: Agent): boolean {
    if (!m.alive || m.sex !== 'f' || m.pregnant || !m.partner || !m.home || fertility(m) <= 0) return false;
    const p = this.byId(m.partner);
    if (!p || !p.alive || this.tick - m.lastBaby < TICKS_PER_YEAR * 1.5) return false;
    if (m.health < 0.5 || m.needs.hambre > 0.7 || this.living() >= this.maxPop) return false;
    const home = this.structById(m.home);
    return foodValue(m.inv) + foodValue(p.inv) * 0.5 + (home ? foodValue(home.stock) : 0) >= 0.6;
  }
  conceive(m: Agent, f: Agent) {
    m.pregnant = this.tick; m.pregFather = f.id;
    remember(m, this.tick, `Espero un hijo de ${f.name}`, 0.9, f.id); remember(f, this.tick, `${m.name} espera un hijo mío`, 0.9, m.id);
    nudge(m, f.id, { aff: 0.1 }); nudge(f, m.id, { aff: 0.1 });
    feel(m, 'esperanza', 0.4, 'va a tener un hijo', f.id); feel(f, 'esperanza', 0.35, `va a ser ${f.sex === 'f' ? 'madre' : 'padre'}`, m.id);
    cg.think(m, this, `Voy a tener un hijo de ${f.name}.`); cg.think(f, this, `${m.name} está esperando. Voy a ser padre.`);
  }
  /** El parto: nueve meses después. Sin botica ni quien sepa de medicina, a veces la madre no sobrevive. */
  private deliver(m: Agent) {
    const f = this.byId(m.pregFather) ?? m;
    m.pregnant = 0; m.pregFather = 0;
    if (!this.birth(m, f)) return;
    const healer = this.structs.some(st => st.built && st.kind === 'botica');
    const risk = 0.008 * (healer ? 0.4 : 1) * (m.know.has('medicina') || f.know.has('medicina') ? 0.6 : 1);
    if (this.rng.chance(risk)) this.kill(m, 'el parto');
  }
  /** Riesgo diario de que un crío se lleve una fiebre: la botica y la medicina lo bajan mucho. */
  private childRisk(a: Agent): number {
    let r = 0.0008;
    if (this.structs.some(st => st.built && st.kind === 'botica')) r *= 0.6;
    if (a.parents.some(id => this.byId(id)?.know.has('medicina'))) r *= 0.7;
    if (a.needs.hambre > 0.6) r *= 2;
    return r;
  }

  birth(mother: Agent, father: Agent): boolean {
    if (this.living() >= this.maxPop + 10) return false;
    const home = this.structById(mother.home);
    let x = home ? home.x + this.rng.range(-2, 2) : mother.x;
    let z = home ? home.z + this.rng.range(-2, 2) : mother.z;
    if (!this.world.walkable(x, z) && home) { x = home.x; z = home.z; }   // la casa junto al agua: adentro, no en la orilla
    const baby = makeAgent(this.rng, this.tick, x, z, this.world.heightAt(x, z), [father, mother], this.takenNames());
    baby.home = mother.home;
    // transmisión cultural: lo que se oye en casa es una ventaja, pero el oficio se aprende creciendo
    for (const k of KNOW_LIST) if (mother.know.has(k) || father.know.has(k)) baby.learning.set(k, this.rng.range(0.25, 0.45));
    baby.know.add('tala');
    mother.children.push(baby.id); father.children.push(baby.id);
    mother.lastBaby = this.tick;
    this.agents.push(baby); this.idx.set(baby.id, baby); this.liv.t = -1;
    for (const p of [mother, father]) {
      nudge(p, baby.id, { aff: 0.85, trust: 0.7 }); remember(p, this.tick, `Nació ${baby.name}`, 1, baby.id); feel(p, 'alegria', 0.65, `nació ${baby.name}`, baby.id);
      if (p.alive) life.chapter(this, p, `nació ${baby.sex === 'f' ? 'su hija' : 'su hijo'} ${baby.name}`, 0.85, 'hijo');
    }
    if (!father.alive) life.chapter(this, mother, `nació ${baby.sex === 'f' ? 'su hija' : 'su hijo'} ${baby.name}, cuando ${father.name} ya no estaba`, 0.95, 'hijo');
    for (const gp of [...mother.parents, ...father.parents]) {
      const g = this.byId(gp);
      if (!g || !g.alive) continue;
      feel(g, 'alegria', 0.35, `nació su ${baby.sex === 'f' ? 'nieta' : 'nieto'} ${baby.name}`, baby.id);
      life.chapter(this, g, `nació su ${baby.sex === 'f' ? 'primera nieta' : 'primer nieto'}, ${baby.name}`, 0.7, 'primerNieto');
    }
    life.chapter(this, baby, `nació en ${home ? `la casa de ${mother.name}` : 'la isla'}, ${baby.sex === 'f' ? 'hija' : 'hijo'} de ${mother.name} y ${father.name}`, 1, 'nacimiento');
    nudge(baby, mother.id, { aff: 0.7, trust: 0.6 }); nudge(baby, father.id, { aff: 0.6, trust: 0.5 });
    if (this.has('hospital')) baby.maxAge += DAYS_PER_YEAR * this.rng.range(6, 12);   // con hospital se vive más
    this.counters.births++;
    this.log(`Nace ${baby.name} ${baby.house}, de ${mother.name} y ${father.name}`, 'good');
    this.emit('nace', x, z, `Nace ${baby.name}`, baby.id);
    const n = nw.report(this, 'nacimiento', baby.id, mother.id, `nació ${baby.name}, ${baby.sex === 'f' ? 'la hija' : 'el hijo'} de ${mother.name} y ${father.name}`, 0.5, { ids: [father.id] });
    nw.tellKin(this, n, mother); nw.tellKin(this, n, father); nw.witness(this, n, x, z, 16);
    return true;
  }

  kill(a: Agent, cause: string) {
    if (!a.alive) return;
    if (a.afloat) {                                                     // murió en el agua: el bote vuelve a su orilla, y él con el bote
      const b = this.boatById(a.afloat);
      if (b) { b.out = 0; a.x = b.x; a.z = b.z; }
      a.afloat = 0; a.y = this.world.heightAt(a.x, a.z);
    }
    a.alive = false; a.deathTick = this.tick; a.cause = cause; a.plan = null; a.draft = null; this.liv.t = -1;
    this.counters.deaths++;
    ownerDied(this, a);
    ev.onDeath(this, a);
    if (cause === 'hambre' && ageYears(a) < 10) this.counters.childHunger++;
    const age = Math.floor(ageYears(a));
    this.log(`Muere ${a.name} ${a.house} ${age < 1 ? 'a los pocos meses' : age === 1 ? 'con un año' : `a los ${age} años`} — ${cause}`, 'bad');
    this.emit('muere', a.x, a.z, `Muere ${a.name}`, a.id);
    // herencia: pareja, hijos, o el vecino de más confianza
    const heirs: Agent[] = [];
    const p = this.byId(a.partner); if (p && p.alive) heirs.push(p);
    for (const c of a.children) { const ch = this.byId(c); if (ch && ch.alive) heirs.push(ch); }
    if (!heirs.length) {
      let best: Agent | null = null, bs = 0.3;
      for (const [id, o] of a.op) { const b = this.byId(id); if (b && b.alive && o.aff > bs) { bs = o.aff; best = b; } }
      if (best) heirs.push(best);
    }
    if (heirs.length) {
      const share = Math.floor(a.coins / heirs.length);
      let rest = a.coins - share * heirs.length;
      for (const h of heirs) {
        h.coins += share + rest; rest = 0;
        for (const it of Object.keys(a.inv) as Item[]) add(h.inv, it, Math.floor((a.inv[it] ?? 0) / heirs.length));
        remember(h, this.tick, `Murió ${a.name}: ${cause}`, 0.95, a.id);
      }
      for (const sid of a.owns) {
        const st = this.structById(sid); if (!st) continue;
        const h = heirs[0];
        st.owner = h.id; h.owns.push(sid);
        if (st.built && BUILD[st.kind].sells.length) this.log(`${h.name} hereda ${BUILD[st.kind].label.toLowerCase()} de ${a.name}`, 'neutral');
      }
    }
    a.inv = {}; a.coins = 0; a.owns = []; a.job = null;
    for (const st of this.structs) if (st.workers.includes(a.id)) st.workers = st.workers.filter(w => w !== a.id);
    life.chapter(this, a, life.deathText(a, cause), 1, 'muerte');
    if (p && p.alive) {
      p.partner = 0; p.needs.social = 1; remember(p, this.tick, `Perdí a ${a.name}`, 1, a.id); feel(p, 'pena', 0.95, `murió ${a.name}`, a.id);
      life.chapter(this, p, `murió ${a.name}, ${a.sex === 'f' ? 'su compañera' : 'su compañero'}`, 1, 'viudez');
      life.shape(this, p, 'curiosidad', -0.06, `desde que murió ${a.name}`);
      life.shape(this, p, 'empatia', 0.03, `desde que murió ${a.name}`, true);
    }
    for (const id of [...a.children, ...a.parents]) {
      const k = this.byId(id);
      if (!k || !k.alive) continue;
      feel(k, 'pena', ageYears(a) < 5 && a.parents.includes(k.id) ? 0.95 : 0.8, `murió ${a.name}`, a.id);
      if (a.children.includes(k.id)) life.chapter(this, k, `murió ${a.sex === 'f' ? 'su madre' : 'su padre'}, ${a.name}`, ageYears(k) < 13 ? 1 : 0.85, ageYears(k) < 13 ? 'orfandad' : 'muertePadre');
      else {
        life.chapter(this, k, `murió ${a.sex === 'f' ? 'su hija' : 'su hijo'} ${a.name}`, 1, 'muerteHijo');
        life.shape(this, k, 'ambicion', -0.06, `desde que murió ${a.name}`);
      }
    }
    if (this.gov.president === a.id) { this.gov.president = 0; this.gov.nextElection = this.tick + TICKS_PER_DAY * 3; this.log('El cargo de presidente queda vacante', 'gov'); }
    this.gov.guards = this.gov.guards.filter(g => g !== a.id);
    for (const b of this.agents) if (b.alive && b.grudge === a.id) b.grudge = 0;
    // la noticia: los de la casa y la familia lo saben enseguida; los que andaban cerca, lo ven; los amigos se enteran
    // cuando alguien se lo cuenta (y recién ahí les duele: ver conscience.onNews)
    const mourners = this.agents.filter(b => b.alive && b !== a && (b.partner === a.id || a.children.includes(b.id) || a.parents.includes(b.id) || (a.home && b.home === a.home)));
    const main = mourners.find(b => b.partner === a.id) ?? mourners.find(b => a.children.includes(b.id) && isAdult(b)) ?? mourners[0];
    const rel = !main ? '' : main.partner === a.id ? `, ${main.sex === 'f' ? 'el compañero' : 'la compañera'} de ${main.name}`
      : a.children.includes(main.id) ? `, ${a.sex === 'f' ? 'la madre' : 'el padre'} de ${main.name}` : '';
    const n = nw.report(this, 'muerte', a.id, main?.id ?? 0, `murió ${a.name}${rel}`, 0.9, { ids: mourners.map(b => b.id) });
    nw.tellKin(this, n, a);
    nw.witness(this, n, a.x, a.z, 18, a.id);
  }

  // ------------------------------------------------------------ estructuras
  addStruct(d: Design, x: number, z: number, owner: number): Structure {
    // la puerta mira a la plaza: el pueblo se ordena solo
    const rot = Math.atan2(this.town.x - x, this.town.z - z) + this.rng.range(-0.25, 0.25);
    const R = 1.4 + d.size * 0.9;
    let y = this.world.heightAt(x, z);
    for (const [dx, dz] of [[R, R], [R, -R], [-R, R], [-R, -R]]) y = Math.max(y, this.world.heightAt(x + dx, z + dz));
    const st = makeStructure(d, x, z, y, owner, this.tick, rot);
    this.structs.push(st); this.sidx.set(st.id, st); this.touched();
    return st;
  }
  /** ¿Entra este edificio acá, así orientado, sin pisar a ningún otro (ni a una obra) y dejando `pad` de paso alrededor?
   *  `except`: el que se va a reemplazar (y la obra que ya lo reemplaza) no cuentan. */
  fits(d: Design, x: number, z: number, rot: number, pad: number, except?: Structure): boolean {
    const A = footprint(d, x, z, rot, pad);
    for (const st of this.structs) {
      if (except && (st === except || st.replaces === except.id)) continue;
      const sd = this.designById(st.design);
      if (sd && footsCross(A, footprint(sd, st.x, st.z, st.rot))) return false;
    }
    for (const b of this.fleet) if (b.hp > 0 && footsCross(A, boatFoot(b))) return false;   // ni sobre el amarre de un bote
    return true;
  }
  /** Un solar libre cerca del pueblo. Con diseño, además, que la planta entera quepa (mirando a la plaza, como se levanta). */
  findSpot(x: number, z: number, minD: number, d?: Design): { x: number; z: number } | null {
    const comp = this.world.compAt(this.town.x, this.town.z);
    for (let k = 0; k < 400; k++) {
      const ang = this.rng.range(0, 6.283);
      const reach = Math.min(120, 14 + this.structs.length * 0.4 + k * 0.25);     // centro lleno: nacen barrios más lejos
      const r = 4 + Math.sqrt(this.rng.next()) * reach;
      const px = this.town.x + Math.cos(ang) * r, pz = this.town.z + Math.sin(ang) * r;
      if (!this.world.walkable(px, pz) || this.world.slopeAt(px, pz) > 0.45) continue;   // en ladera, sobre terraza
      if (this.world.compAt(px, pz) !== comp) continue;
      if (this.cemetery && dist(this.cemetery.x, this.cemetery.z, px, pz) < 15) continue;
      if (this.camp && dist(this.camp.x, this.camp.z, px, pz) < 6) continue;      // el fogón de los fundadores queda en medio de la plaza
      if (this.fleet.some(b => b.hp > 0 && dist(b.x, b.z, px, pz) < 4.5)) continue;   // ni en la playa de los botes
      const md = k > 250 ? minD * 0.8 : minD;
      let ok = true;
      for (const s of this.structs) if (dist(s.x, s.z, px, pz) < Math.max(md, s.kind === 'granja' ? 11 : 0)) { ok = false; break; }
      if (!ok) continue;
      if (d && !this.fits(d, px, pz, Math.atan2(this.town.x - px, this.town.z - pz), k > 250 ? 0.6 : 1.1)) continue;
      for (const r2 of this.world.res) {
        if ((r2.kind === 'roca' || r2.kind === 'cueva') && r2.amount > 0 && dist(r2.x, r2.z, px, pz) < 3) { ok = false; break; }
      }
      if (ok) return { x: px, z: pz };
    }
    return null;
  }
  /** El tesoro compra en tiendas y almacenes lo que le falta a una obra pública y lo hace llevar (lo público no se cobra). */
  procure(site: Structure) {
    const g = this.gov, need = needsOf(site);
    // lo que no se toca: los sueldos de la guardia y de la universidad, y un fondo de un cuarto de lo holgado
    const reserve = 60 + 3 * this.living() + g.guards.length * 40;
    let budget = Math.max(0, g.treasury - reserve);
    for (const it of Object.keys(need) as Item[]) {
      let want = need[it] ?? 0;
      for (const st of this.structs) {
        if (want <= 0) break;
        if (!st.built || st === site || (st.kind !== 'almacen' && !BUILD[st.kind].sells.includes(it))) continue;
        const have = st.stock[it] ?? 0;
        if (have <= 0) continue;
        const price = BUILD[st.kind].public ? 0 : (st.price[it] ?? ITEMS[it].value);
        const n = Math.min(want, have, price ? Math.floor(budget / price) : have);
        if (n <= 0) continue;
        add(st.stock, it, -n); add(site.delivered, it, n); want -= n;
        if (price) { g.treasury -= n * price; budget -= n * price; const o = this.byId(st.owner); if (o && o.alive) o.coins += n * price; }
      }
    }
  }
  /** Una obra que no se pudo terminar se levanta: el solar queda libre. */
  abandonSite(st: Structure) {
    this.removeStruct(st); this.sidx.delete(st.id);
    const o = this.byId(st.owner); if (o) o.owns = o.owns.filter(i => i !== st.id);
    for (const a of this.agents) if (a.job?.at === st.id) a.job = null;
  }
  removeStruct(st: Structure) {
    this.structs = this.structs.filter(x => x !== st); this.touched();
    this.sidx.delete(st.id);
    for (const x of this.agents) if (x.owns.includes(st.id)) x.owns = x.owns.filter(i => i !== st.id);
  }
  /** Cuánto mejor podría ser su casa con lo que sabe hoy (0 si no le interesa o no es suya). */
  private reformGapOf(a: Agent): number {
    const home = a.home ? this.structById(a.home) : undefined;
    if (!home || !home.built || home.owner !== a.id) return 0;
    if (this.tick - home.founded < TICKS_PER_YEAR) return 0;            // una casa recién hecha no se rehace
    if (this.structs.some(st => !st.built && st.replaces === home.id)) return 0;
    const keen = a.traits.ambicion + Math.min(0.4, a.coins / 300);
    if (keen < 0.45) return 0;
    const cur = this.designById(home.design)?.prestige ?? 0;
    const known = this.designs.filter(d => d.kind === home.kind && feasible(d, a.know));
    const reach = Math.max(0, ...known.map(d => d.prestige)) + (hasNewTech(allowed(a.know), known) ? 2.5 : 0);
    return reach - cur;
  }
  /** Rehacer un edificio propio en su mismo sitio: no hace falta tierra nueva. */
  foundReform(a: Agent, old: Structure, d0: Design): Structure | null {
    const cur = this.designById(old.design)?.prestige ?? 0;
    if (d0.kind !== old.kind || d0.prestige <= cur + 1) return null;
    if (!this.fits(d0, old.x, old.z, old.rot, 0.3, old)) return null;        // más grande no entra: los vecinos están ahí
    const d = d0.id ? d0 : this.register(d0, a);
    if (a.draft === d0) a.draft = null;
    d.uses++;
    const st = makeStructure(d, old.x, old.z, old.y, a.id, this.tick, old.rot);
    st.replaces = old.id;
    this.structs.push(st); this.sidx.set(st.id, st); this.touched();
    for (const k of Object.keys(st.cost) as Item[]) {
      const n = Math.min(a.inv[k] ?? 0, st.cost[k] ?? 0);
      if (n > 0) { add(a.inv, k, -n); add(st.delivered, k, n); }
    }
    a.owns.push(st.id); a.seen.add(st.id);
    this.log(`${a.name} ${a.house} rehace su ${old.name.toLowerCase()}: será ${art(d)} ${d.name.toLowerCase()}`, 'good');
    remember(a, this.tick, `Empecé a rehacer mi casa: ${plainName(d.name)}`, 0.85);
    return st;
  }
  /** El ayuntamiento rehace un edificio público en el mismo solar; sigue siendo de quien era. */
  publicReform(by: Agent, old: Structure, d0: Design): Structure | null {
    const cur = this.designById(old.design)?.prestige ?? 0;
    if (d0.kind !== old.kind || d0.prestige <= cur + 1 || this.structs.some(x => !x.built && x.replaces === old.id)) return null;
    if (!this.fits(d0, old.x, old.z, old.rot, 0.3, old)) return null;
    const d = d0.id ? d0 : this.register(d0, by);
    if (by.draft === d0) by.draft = null;
    d.uses++;
    const st = makeStructure(d, old.x, old.z, old.y, old.owner, this.tick, old.rot);
    st.replaces = old.id;
    this.structs.push(st); this.sidx.set(st.id, st); this.touched();
    const owner = this.byId(old.owner);
    if (owner) owner.owns.push(st.id);
    for (const a of this.agentsNear(st.x, st.z, 70)) a.seen.add(st.id);
    return st;
  }
  /** Sin solares libres, se derriba la casa abandonada más céntrica para levantar algo que el pueblo necesita. */
  private demolishFor(d: Design): { x: number; z: number } | null {
    const occupied = new Set<number>();
    for (const x of this.agents) if (x.alive && x.home) occupied.add(x.home);
    let best: Structure | null = null, bs = Infinity;
    for (const st of this.structs) {
      if (!st.built || st.kind !== 'choza' || occupied.has(st.id)) continue;
      if (!this.fits(d, st.x, st.z, Math.atan2(this.town.x - st.x, this.town.z - st.z), 0.4, st)) continue;   // que lo nuevo quepa ahí
      const sc = dist(st.x, st.z, this.town.x, this.town.z) + (this.designById(st.design)?.prestige ?? 0) * 2;
      if (sc < bs) { bs = sc; best = st; }
    }
    if (!best) return null;
    const gone = best;
    this.structs = this.structs.filter(x => x !== gone); this.touched();
    this.sidx.delete(gone.id);
    const o = this.byId(gone.owner);
    if (o) o.owns = o.owns.filter(i => i !== gone.id);
    this.log(`Derriban la ${gone.name.toLowerCase()} abandonada para levantar ${art(d)} ${d.name.toLowerCase()}`, 'neutral');
    return { x: gone.x, z: gone.z };
  }
  /** Una casa vacía que pueda ocupar: sin nadie dentro y sin dueño vivo, o de su familia. */
  /** Casas vacías de verdad en las que podría vivir (de nadie, suyas, de su casa o de su familia). */
  private occ = { t: -1, homes: new Set<number>() };
  /** Las casas donde vive alguien (se cuenta una vez por paso). */
  occupiedHomes(): Set<number> {
    const c = this.occ;
    if (c.t !== this.tick) { c.t = this.tick; c.homes.clear(); for (const x of this.agents) if (x.alive && x.home) c.homes.add(x.home); }
    return c.homes;
  }
  emptyHomesFor(a: Agent): Structure[] {
    const occupied = this.occupiedHomes();
    return this.structs.filter(st => {
      if (!st.built || st.kind !== 'choza' || occupied.has(st.id)) return false;
      const o = this.byId(st.owner);
      return !o || !o.alive || o.id === a.id || o.house === a.house || a.parents.includes(o.id) || o.partner === a.id;
    });
  }
  vacantHome(a: Agent): Structure | null {
    const occupied = this.occupiedHomes();
    let best: Structure | null = null, bs = -Infinity;
    for (const st of this.structs) {
      if (!st.built || st.kind !== 'choza' || occupied.has(st.id)) continue;
      const o = this.byId(st.owner);
      const free = !o || !o.alive || o.id === a.id || o.house === a.house || a.parents.includes(o.id) || o.partner === a.id;
      if (!free) continue;
      const sc = (this.designById(st.design)?.prestige ?? 0) - dist(a.x, a.z, st.x, st.z) * 0.03;
      if (sc > bs) { bs = sc; best = st; }
    }
    if (best || !this.landFull) return best;
    for (const id of [...a.parents, ...a.children]) {
      const f = this.byId(id);
      const h = f && f.alive && f.home ? this.structById(f.home) : undefined;
      if (h && h.built) return h;
    }
    return null;
  }
  finishStructure(st: Structure, by: Agent) {
    st.built = true; st.progress = st.work; st.done = this.tick; this.touched();
    this.built.add(st.kind);
    const spec = BUILD[st.kind];
    const owner = this.byId(st.owner);
    const la = st.kind === 'choza' || spec.fem ? 'la' : 'el';
    const old = st.replaces ? this.structById(st.replaces) : undefined;
    // los que ayudaron a levantarla se llevan el mérito; los empleados son otra cosa (en una nueva, todavía nadie)
    const builders = st.workers;
    st.workers = [];
    if (old) {
      // reforma terminada: la gente, el empleo y lo guardado pasan a la nueva; la vieja desaparece
      for (const x of this.agents) { if (x.home === old.id) x.home = st.id; if (x.job && x.job.at === old.id) { x.job.at = st.id; if (x.alive) st.workers.push(x.id); } }
      for (const k of Object.keys(old.stock) as Item[]) add(st.stock, k, old.stock[k] ?? 0);
      this.removeStruct(old);
      st.replaces = undefined;
      this.log(`${owner ? owner.name : '?'} estrena ${la} ${st.name.toUpperCase()}`, 'good');
      this.emit('casa', st.x, st.z, st.kind === 'choza' ? 'Casa nueva' : `${BUILD[st.kind].label} nuev${la === 'la' ? 'a' : 'o'}`, st.owner);
    } else if (st.kind === 'choza' && owner && !this.structs.some(x => x !== st && x.built && x.kind === 'choza')) {
      this.log(`${owner.name} termina la primera choza de la isla: ya hay un techo`, 'epic');
      this.emit('primera', st.x, st.z, 'El primer techo', owner.id);
      this.moveIn(owner, st);
    } else {
      this.log(`Se termina ${la} ${st.name.toUpperCase()}${owner ? ` — obra de ${owner.name}` : ''}`, spec.public || spec.prestige > 5 ? 'epic' : 'good');
      this.emit('casa', st.x, st.z, st.kind === 'choza' ? 'Casa nueva' : BUILD[st.kind].label, st.owner);
      if (st.kind === 'choza' && owner) this.moveIn(owner, st);
    }
    for (const w of builders) { const a = this.byId(w); if (a) { a.fame += 0.4; remember(a, this.tick, `Ayudé a levantar ${la} ${plainName(st.name)}`, 0.5, st.owner); } }
    if (owner) {
      owner.fame += spec.prestige * 0.3; remember(owner, this.tick, `Levanté ${la} ${plainName(st.name)}`, 0.9);
      feel(owner, 'alegria', st.kind === 'choza' ? 0.5 : 0.4, st.kind === 'choza' ? 'terminó su casa' : `terminó ${la} ${plainName(st.name)}`);
      if (!spec.public) {
        const nm = st.name.replace(/ · .*$/, '').toLowerCase(), d = this.designById(st.design);
        const una = d ? art(d) : 'una';
        const what = old ? (st.kind === 'choza' ? `estrenó su casa nueva, ${una} ${nm}` : `estrenó ${la} ${nm}`)
          : st.kind === 'choza' ? `terminó su casa, ${una} ${nm}` : `abrió ${la} ${nm}`;
        cs.proud(this, owner, `${what}`, st.kind === 'choza' ? 0.4 : 0.5, `${old ? (st.kind === 'choza' ? 'Estrené mi casa nueva' : `Estrené ${la} ${spec.label.toLowerCase()} nuev${la === 'la' ? 'a' : 'o'}`)
          : st.kind === 'choza' ? 'Terminé mi casa' : `Abrí ${la} ${spec.label.toLowerCase()}`}. Lo hice con mis manos.`);
        const n = nw.report(this, 'logro', owner.id, 0, `${owner.name} ${what}`, spec.sells.length ? 0.45 : 0.4, { ref: st.id, tag: old ? 'reforma' : st.kind });
        nw.tellKin(this, n, owner); nw.witness(this, n, st.x, st.z, 24, owner.id);
      }
      if (!spec.public) {
        const nm = st.name.replace(/ · .*$/, '').toLowerCase(), d = this.designById(st.design);
        if (old) life.chapter(this, owner, st.kind === 'choza' ? `rehízo su casa: ${d ? art(d) : 'una'} ${nm}` : `renovó ${la} ${spec.label.toLowerCase()}`, 0.55, 'reforma');
        else if (st.kind === 'choza') { life.chapter(this, owner, `levantó su casa: ${d ? art(d) : 'una'} ${nm}`, 0.8, 'primerCasa'); life.addPlace(this, owner, st.x, st.z, 'levanté mi casa', 0.4); }
        else life.chapter(this, owner, `abrió ${la} ${nm}`, 0.85, `negocio:${st.kind}`);
      }
      const main = builders.map(w => this.byId(w)).filter((w): w is Agent => !!w && w.alive && w !== owner)[0];
      if (main) cs.grateful(this, owner, main.id, `${main.name} ${owner.sex === 'f' ? 'la' : 'lo'} ayudó con la obra`, 0.25);
      for (const w of builders) if (w !== owner.id) { nudge(owner, w, { aff: 0.08, trust: 0.06, debt: 3 }); const wa = this.byId(w); if (wa) nudge(wa, owner.id, { aff: 0.04 }); }
    }
    for (const a of this.agentsNear(st.x, st.z, 70)) a.seen.add(st.id);
  }
  /** Mudanza: a la casa nueva si es mejor; la vieja queda para un hijo o pariente sin techo. */
  private moveIn(owner: Agent, st: Structure) {
    const prev = owner.home ? this.structById(owner.home) : undefined;
    const pd = prev ? this.designById(prev.design) : undefined, nd = this.designById(st.design);
    if (prev && prev.owner === owner.id && pd && nd && nd.prestige < pd.prestige) return;
    const prevId = owner.home;
    owner.home = st.id;
    const p = this.byId(owner.partner);
    if (p && p.alive && (!p.home || p.home === prevId)) p.home = st.id;
    for (const c of owner.children) { const ch = this.byId(c); if (ch && ch.alive && ageYears(ch) < 16 && (!ch.home || ch.home === prevId)) ch.home = st.id; }
    if (prev && prev.owner === owner.id) {
      const heir = this.agents.find(x => x.alive && isAdult(x) && x.id !== owner.id && x.id !== owner.partner
        && (!x.home || x.home === prevId) && (owner.children.includes(x.id) || x.house === owner.house));
      if (heir) {
        prev.owner = heir.id; heir.owns.push(prev.id); owner.owns = owner.owns.filter(i => i !== prev.id); heir.home = prev.id;
        this.log(`${owner.name} se muda a su ${st.name.toLowerCase()}; ${heir.name} se queda con la casa vieja`, 'social');
      } else this.log(`${owner.name} se muda a su ${st.name.toLowerCase()}`, 'social');
    }
  }

  private cfm = { t: -1, v: false };
  private kc = { t: -1, count: new Map<SKind, number>(), owned: new Map<number, Set<SKind>>() };
  /** Cambió el plano del pueblo (obra nueva, demolida o caída): lo que se contaba en este paso se vuelve a contar. */
  private touched() { this.cfm.t = -1; this.kc.t = -1; }
  /** Cuántos hay de cada cosa y qué tiene cada dueño (se cuenta una vez por paso). */
  private kinds() {
    const c = this.kc;
    if (c.t !== this.tick) {
      c.t = this.tick; c.count.clear(); c.owned.clear();
      for (const st of this.structs) {
        c.count.set(st.kind, (c.count.get(st.kind) ?? 0) + 1);
        let o = c.owned.get(st.owner); if (!o) c.owned.set(st.owner, o = new Set()); o.add(st.kind);
      }
    }
    return c;
  }
  /** ¿Caben más obras privadas a la vez? (se cuenta una vez por paso; una obra nueva lo vuelve a contar) */
  canFoundMore() {
    if (this.cfm.t === this.tick) return this.cfm.v;
    let open = 0;
    for (const st of this.structs) if (!st.built && !BUILD[st.kind].public) open++;
    this.cfm.t = this.tick; this.cfm.v = open < 3 + Math.floor(this.living() / 12);
    return this.cfm.v;
  }
  private updateStats() {
    const live = this.agents.filter(x => x.alive);
    const pop = Math.max(1, live.length);
    this.stats = {
      hungry: live.filter(x => x.needs.hambre > 0.5).length / pop,
      hurt: live.filter(x => x.needs.dolor > 0.2).length / pop,
      homeless: live.filter(x => isAdult(x) && !x.home).length / pop,
      loadAvg: live.reduce((s, x) => s + count(x.inv), 0) / pop / CARRY,
    };
    const dem: Partial<Record<Item, number>> = {};
    for (const st of this.structs) if (!st.built) { const n = needsOf(st); for (const k of Object.keys(n) as Item[]) dem[k] = (dem[k] ?? 0) + (n[k] ?? 0); }
    this.siteDemand = dem;
  }
  /** Qué conviene fundar: lo que el pueblo necesita, lo que el agente sabe hacer y una casa a su altura. */
  whatToBuild(a: Agent): SKind | null {
    if (a.owns.some(id => { const st = this.structById(id); return st && !st.built; })) return null;
    if (!this.canFoundMore()) return null;
    let best: SKind | null = null, bs = 0.4;
    const pop = Math.max(1, this.living()), K = this.kinds();
    const { hungry, hurt, homeless, loadAvg } = this.stats;
    const years = (this.tick - land.LANDING) / TICKS_PER_YEAR;
    const adults = this.agents.filter(x => x.alive && isAdult(x));
    const roofless = adults.filter(x => !x.home).length / Math.max(1, adults.length);
    for (const kind of SKIND_LIST) {
      if (kind === 'choza') continue;
      if (roofless > 0.2 || years < (FIRST_YEARS[kind] ?? 0)) continue;   // primero un techo para cada uno; cada cosa a su tiempo
      if (kind === 'mercado' && pop < 18) continue;                       // entre catorce se truecan las cosas a mano
      const spec = BUILD[kind];
      if (spec.know && !a.know.has(spec.know)) continue;
      const have = K.count.get(kind) ?? 0;
      if (have >= Math.min(MAX_STRUCT[kind] ?? 2, 1 + Math.floor(pop / (PER_HEAD[kind] ?? 30)))) continue;   // tantos como gente haya para usarlos
      if (K.owned.get(a.id)?.has(kind)) continue;                                  // uno de cada cosa
      if (this.landFull && have > 0 && !spec.public) continue;
      let sc = spec.prestige * 0.1 + (have === 0 ? 1.2 : 0.2);
      if (kind === 'granja' || kind === 'panaderia') sc += hungry * 2.2;
      if (kind === 'botica') sc += hurt * 2.6 + 0.3;
      if (kind === 'taller') sc += homeless * 1.4 + 0.5;
      if (kind === 'mercado') sc += 0.5 + a.traits.codicia * 0.8;
      if (kind === 'pozo') sc += 0.4 + Math.min(2.5, this.world.waterDist(this.town.x, this.town.z) * 0.12);
      if (kind === 'almacen') sc += 0.2 + loadAvg * 1.4;
      if (kind === 'horno') sc += 0.6 + (a.know.has('vidrieria') ? 0.3 : 0);
      if (kind === 'fragua') sc += 0.5;
      if (kind === 'fabrica') sc += 0.8 + a.traits.ambicion * 0.8 + (s_siteNeeds(this, ['acero', 'cemento', 'maquina']) ? 1 : 0);
      if (kind === 'escuela') sc += 0.4 + this.agents.filter(x => x.alive && ageYears(x) >= 6 && ageYears(x) < 14).length / pop * 3;
      if (kind === 'ayuntamiento') sc += a.traits.ambicion * 2 + (pop > 24 ? 1.2 : -1);
      if (kind === 'monumento') sc += a.traits.ambicion * 1.5 + (this.gov.president === a.id ? 2 : 0) - 1;
      sc += cg.buildWish(a, kind);                                    // lo que sueña abrir, o lo que concluyó que hace falta
      sc += this.rng.range(-0.2, 0.2);
      if (sc > bs) { bs = sc; best = kind; }
    }
    // casa propia para quien todavía vive en la de sus padres (o en la de otro). Quien ya es dueño de la suya,
    // si prospera, la rehace en el mismo solar: nadie se hace casas para dejarlas vacías
    const home = a.home ? this.structById(a.home) : undefined;
    const hd = home ? this.designById(home.design) : undefined;
    const grown = ageYears(a) >= 18 && (a.partner !== 0 || ageYears(a) >= 24);
    const ownsHouse = a.owns.some(id => this.structById(id)?.kind === 'choza');
    if (!this.landFull && home && home.owner !== a.id && grown && !ownsHouse && !this.vacantHome(a)) {
      const known = this.designs.filter(d => d.kind === 'choza' && feasible(d, a.know));
      const gap = Math.max(0, ...known.map(d => d.prestige)) - (hd?.prestige ?? 0);
      const sc = 1.15 + a.traits.ambicion * 1.1 + Math.max(0, gap) * 0.1 + this.rng.range(-0.2, 0.2);
      if (sc > bs) { bs = sc; best = 'choza'; }
    }
    return best;
  }

  // ------------------------------------------------------------ arquitectura
  designById(id: number) { return this.didx.get(id); }
  /** Registra un diseño nuevo (o devuelve el idéntico que ya existía). */
  register(d: Design, by: Agent | null): Design {
    const ex = this.designs.find(x => x.sig === d.sig);
    if (ex) return ex;
    let name = d.name;
    if (this.designs.some(x => x.name === name)) name = `${d.name} · estilo ${d.house}`;
    let n = 2;
    while (this.designs.some(x => x.name === name)) name = `${d.name} · ${n++}`;
    d.name = name;
    d.id = this.DID++;
    this.designs.push(d); this.didx.set(d.id, d);
    if (by) {
      by.fame += 3;
      remember(by, this.tick, `Diseñé ${art(d)} ${plainName(d.name)}`, 0.95);
      this.log(`${by.name} ${by.house} diseña ${art(d)} ${d.name.toUpperCase()}`, 'tech');
    }
    return d;
  }
  /** Los diseños que conoce de vista: los de los edificios que vio o que tiene cerca (una pasada por el pueblo). */
  private seenDesigns(a: Agent): Set<number> {
    const out = new Set<number>();
    for (const st of this.structs) if (a.seen.has(st.id) || dist(a.x, a.z, st.x, st.z) < 46) out.add(st.design);
    return out;
  }
  /** Elegir (o inventar) cómo construir: prestigio, costo, gusto de familia e innovación. */
  pickDesign(a: Agent, kind: SKind): Design {
    if (a.draft && a.draft.kind === kind) return a.draft;
    const o = allowed(a.know);
    const seen = this.seenDesigns(a);           // conoce lo que inventó, lo de su familia, lo de los fundadores y lo que vio
    const known = this.designs.filter(d => d.kind === kind && feasible(d, a.know) && (d.inventor === a.id || d.house === a.house || d.inventor === 0 || seen.has(d.id)));
    const top = Math.max(1, ...known.map(d => d.uses));
    const score = (d: Design) => d.prestige * (0.2 + a.traits.ambicion * 0.5) - designValue(d) * (0.02 + a.traits.codicia * 0.04)
      + (d.house === a.house ? 0.8 : 0)
      + Math.log1p(d.uses) * 0.3 * (1 - a.traits.curiosidad)            // los conservadores copian lo que se lleva
      - (d.uses / top) * a.traits.curiosidad * 1.2                        // los curiosos quieren distinguirse
      + this.rng.range(-0.3, 0.3);
    const ranked = known.map(d => [d, score(d)] as [Design, number]).sort((x, y) => y[1] - x[1]).map(x => x[0]);
    const innov = clamp(0.04 + a.traits.curiosidad * 0.18 + a.traits.ambicion * 0.08 + (hasNewTech(o, known) ? 0.32 : 0) + (top > 20 ? 0.12 : 0), 0, 0.75)
      * (this.designs.length > 90 ? 0.2 : 1);
    const cands: Design[] = [];
    if (!ranked.length || this.rng.chance(innov)) {
      const draft = finalize(ranked.length ? mutate(ranked[0], a, this.rng, this.tick) : baseDesign(kind, a, this.tick));
      cands.push(this.designs.find(x => x.sig === draft.sig) ?? draft);
    }
    cands.push(...ranked);
    const plain = finalize(baseDesign(kind, a, this.tick));
    cands.push(this.designs.find(x => x.sig === plain.sig) ?? plain);
    // lo moderno no se levanta con troncos: universidad de piedra para arriba; fábrica, usina, hospital y laboratorio, de ladrillo
    const minT = MIN_WALL[kind] ?? -1;
    for (const d of cands) if (WALL[d.wall].tier >= minT && this.designObtainable(a, d)) { a.draft = d; return d; }
    const floor = minT > 0 ? (o.walls.filter(w => WALL[w].tier >= minT).sort((x, y) => WALL[x].tier - WALL[y].tier)[0] ?? 'piedra') : 'madera';
    const humble = finalize({ ...baseDesign(kind, a, this.tick), wall: floor, roof: minT > 0 ? 'losa' : 'ramas', shape: minT > 0 ? 'plano' : 'conico',
      size: minT > 0 ? baseDesign(kind, a, this.tick).size : 1, floors: 1, columns: 0, chimney: false, porch: false, glass: false, orn: 'ninguno' });
    a.draft = this.designs.find(x => x.sig === humble.sig) ?? humble;
    return a.draft;
  }
  /** La primera choza, recién llegados: troncos y ramas, chica; lo que se levanta con las manos y sin herramientas. */
  firstShelter(a: Agent): Design {
    const d = this.pickDesign(a, 'choza');
    if (d.wall === 'madera' && d.size === 1 && d.floors === 1 && !d.glass) return d;
    a.draft = null;
    return this.designs.find(x => x.kind === 'choza' && x.inventor === 0) ?? d;
  }
  private stocked = { t: -1, items: new Set<Item>() };
  /** ¿Hay de esto guardado en algún edificio? (se mira una vez por paso) */
  inStock(it: Item): boolean {
    const c = this.stocked;
    if (c.t !== this.tick) {
      c.t = this.tick; c.items.clear();
      for (const st of this.structs) if (st.built) for (const k in st.stock) if ((st.stock[k as Item] ?? 0) > 0) c.items.add(k as Item);
    }
    return c.items.has(it);
  }
  designObtainable(a: Agent, d: Design) { return (Object.keys(d.cost) as Item[]).every(it => this.obtainable(a, it, 2)); }
  /** ¿Lo puede hacer la isla? (para las obras del gobierno: cuenta lo que sabe cualquiera de los vivos, no sólo el que manda)
   *  En la naturaleza, en algún depósito, o con una receta que alguien sabe y un taller donde hacerla. */
  islandCanMake(it: Item, depth = 2): boolean {
    const nat = NATURAL[it];
    if (nat && (!nat.know || this.knownAlive.has(nat.know))) return true;
    if (this.inStock(it)) return true;
    const r = RECIPES[it];
    if (!r || depth <= 0 || !this.knownAlive.has(r.know) || (r.at !== null && !this.has(r.at))) return false;
    return (Object.keys(r.in) as Item[]).every(k => this.islandCanMake(k, depth - 1));
  }
  islandCanBuild(d: Design) { return (Object.keys(d.cost) as Item[]).every(it => this.islandCanMake(it, 2)); }
  /** ¿Puede conseguir este bien? Zurrón, naturaleza (que sepa aprovechar), tiendas o receta con lo necesario. */
  obtainable(a: Agent, it: Item, depth = 2): boolean {
    if ((a.inv[it] ?? 0) > 0) return true;
    const nat = NATURAL[it];
    if (nat && (!nat.know || a.know.has(nat.know))) return true;
    if (this.inStock(it)) return true;
    const r = RECIPES[it];
    if (r && depth > 0 && a.know.has(r.know) && (r.at === null || this.structs.some(st => st.kind === r.at && st.built && this.canUse(a, st)))) {
      return (Object.keys(r.in) as Item[]).every(k => this.obtainable(a, k, depth - 1));
    }
    return false;
  }
  /** ¿Puede usar este taller? El propio, el de su familia, donde trabaja o uno público. */
  canUse(a: Agent, st: Structure) {
    return st.owner === a.id || st.workers.includes(a.id) || BUILD[st.kind].public === true
      || st.owner === a.partner || a.parents.includes(st.owner) || a.children.includes(st.owner);
  }
  /** Marca el terreno y empieza la obra; lo que ya lleva encima lo deja allí. */
  foundSite(a: Agent, d0: Design, at?: { x: number; z: number }, exact = false): Structure | null {
    const minD = d0.kind === 'choza' ? 5 + d0.size * 0.5 : d0.kind === 'granja' ? 11 : 7.5 + d0.size;
    // en el mismo lugar (levantar la casa donde estaba la que se quemó), si está libre
    const free = exact && at && this.world.walkable(at.x, at.z) && this.world.compAt(at.x, at.z) === this.world.compAt(this.town.x, this.town.z)
      && !this.structs.some(x => dist(x.x, x.z, at.x, at.z) < Math.max(minD * 0.8, x.kind === 'granja' ? 11 : 0))
      && this.fits(d0, at.x, at.z, Math.atan2(this.town.x - at.x, this.town.z - at.z), 0.6);
    let spot = free ? { x: at!.x, z: at!.z } : this.findSpot(at ? at.x : a.x, at ? at.z : a.z, minD, d0);
    const essential = d0.kind !== 'choza' && (BUILD[d0.kind].public || !this.structs.some(x => x.kind === d0.kind));
    if (!spot && essential) spot = this.demolishFor(d0);
    if (!spot && essential) spot = this.findSpot(a.x, a.z, 3.5, d0);        // ciudad llena: lo esencial se levanta apretado (pero sin pisar a nadie)
    if (!spot) return null;
    const d = d0.id ? d0 : this.register(d0, a);
    if (a.draft === d0) a.draft = null;
    d.uses++;
    const st = this.addStruct(d, spot.x, spot.z, a.id);
    for (const k of Object.keys(st.cost) as Item[]) {
      const n = Math.min(a.inv[k] ?? 0, st.cost[k] ?? 0);
      if (n > 0) { add(a.inv, k, -n); add(st.delivered, k, n); }
    }
    // desmontar el solar: la madera de los árboles caídos va a la obra
    const wood = this.world.clearArea(st.x, st.z, [0, 3.4, 4.4, 5.6][d.size] + (d.kind === 'granja' ? 5 : 0));
    const needW = Math.max(0, (st.cost.madera ?? 0) - (st.delivered.madera ?? 0));
    if (wood && needW) add(st.delivered, 'madera', Math.min(wood, needW));
    a.owns.push(st.id); a.seen.add(st.id);
    this.log(d.kind === 'choza' && !a.home ? `${a.name} ${a.house} elige dónde vivir y empieza ${art(d)} ${d.name.toLowerCase()}`
      : `${a.name} ${a.house} empieza ${art(d)} ${d.name.toLowerCase()}`, d.kind === 'choza' ? 'neutral' : 'good');
    remember(a, this.tick, `Empecé a levantar ${art(d)} ${plainName(d.name)}`, 0.8);
    return st;
  }

  // ------------------------------------------------- el mundo se amplía solo
  /** Si alguien necesita barro, arena o una cueva y no queda ninguna viva, el mundo la crea: sí o sí (con mesura). */
  ensureResource(kind: ResKind, by?: Agent): boolean {
    const mine = this.world.res.filter(r => r.kind === kind && !r.cleared);
    const live = mine.filter(r => !r.dead && r.amount > 0).length;
    if (live >= 2) return true;
    if (this.tick - (this.ensuredAt.get(kind) ?? -1e9) < TICKS_PER_DAY * 3) return live > 0;
    this.ensuredAt.set(kind, this.tick);
    if (mine.length >= (kind === 'cueva' ? 12 : kind === 'barro' ? 40 : 30)) return live > 0;
    const n = this.world.ensure(kind, kind === 'cueva' ? 2 : 6, (x, z) => this.structs.some(st => dist(st.x, st.z, x, z) < 7));
    this.ridx = null;
    const who = by ? `${by.name} encuentra` : 'Aparecen';
    if (n) this.log(kind === 'pesca' ? `${who} buenos lugares para pescar en la costa (${n})`
      : kind === 'barro' ? `${who} vetas de barro en las orillas (${n})`
      : kind === 'arena' ? `${who} arenales finos en la costa (${n})`
      : kind === 'cueva' ? `${who} ${n} cuevas con mineral en la montaña` : `Aparece ${kind}`, 'tech');
    return n > 0 || live > 0;
  }
  private onFirstKnow(k: Know, a: Agent) {
    if (k === 'alfareria') this.ensureResource('barro', a);
    if (k === 'vidrieria') this.ensureResource('arena', a);
    if (k === 'mineria') this.ensureResource('cueva', a);
    if (k === 'moneda') {
      const adults = this.agents.filter(x => x.alive && isAdult(x)).length;
      a.coins += adults * 3; a.fame += 6;
      this.log(`${a.name} acuña las primeras monedas de la isla (${adults * 3})`, 'epic');
    }
  }

  /** El bien más escaso ahora mismo (lo que piden las obras, o madera). */
  private scarce = { t: -1, it: 'madera' as Item, v: 0 };
  /** Lo que más falta en las obras (se cuenta una vez por paso); si no falta nada, madera o piedra. */
  scarcest(): Item {
    const c = this.scarce;
    if (c.t !== this.tick) {
      const demand: Partial<Record<Item, number>> = {};
      for (const s of this.structs) {
        if (s.built) continue;
        const n = needsOf(s);
        for (const k of Object.keys(n) as Item[]) demand[k] = (demand[k] ?? 0) + (n[k] ?? 0);
      }
      let best: Item = 'madera', bv = 0;
      for (const k of Object.keys(demand) as Item[]) if ((demand[k] ?? 0) > bv) { bv = demand[k] ?? 0; best = k; }
      c.t = this.tick; c.it = best; c.v = bv;
    }
    return c.v > 0 ? c.it : (this.rng.chance(0.6) ? 'madera' : 'piedra');
  }

  // --------------------------------------------------------------- hallazgos
  /** Practicar un oficio: de quien practica salen los hallazgos (se evalúan una vez por día). */
  tryDiscover(a: Agent, skill: Skill) { a.practice.set(skill, this.tick); }
  /** Cada día, quien practica un oficio puede dar con algo que nadie en la isla sabe: más probable con destreza
   *  y curiosidad. Lo básico tarda años; lo avanzado, más; la escritura, mucho más. Lo que ya sabe alguien no se
   *  descubre: se aprende de él. */
  private discover() {
    const order = this.orderNeed(), barter = this.barterNeed();
    for (const a of this.agents) {
      if (!a.alive || ageYears(a) < 16) continue;
      for (const skill of Object.keys(DISCOVERY) as Skill[]) {
        const field = DISCOVERY[skill]!;
        const practiced = this.tick - (a.practice.get(skill) ?? -1e9) <= TICKS_PER_DAY * 10;
        if (!practiced && !field.some(k => a.know.has(k))) continue;          // ni lo practica ni lo conoce
        const cands = field.filter(k => !this.knownAlive.has(k) && KNOW[k].req.every(r => a.know.has(r)));
        const f = practiced ? 1 : 0.5;
        const k = cands.find(c => this.rng.chance(0.0001 * f * (TIER[c] ?? 1) * (c === 'gobierno' ? order : c === 'moneda' ? barter : 1) * (1 + a.traits.curiosidad * 2.4) * (0.2 + a.skills[skill])));
        if (!k) continue;
        this.discovered(a, k);
        break;
      }
    }
    this.doResearch();
  }
  /** Cuánta falta hace gobernarse: entre veinte se arreglan hablando; entre sesenta, con peleas y robos, a alguien se
   *  le ocurre que hacen falta reglas y quien las haga cumplir. */
  private orderNeed(): number {
    let n = 0, crimes = 0;
    for (const a of this.agents) if (a.alive) { n++; crimes += a.crimes; }
    return 1 + Math.max(0, n - 30) / 12 + Math.min(2, crimes / 20);
  }
  /** Cuánta falta hace la moneda: con pocos el trueque alcanza; cuando decenas cambian cosas todos los días, a alguien
   *  se le ocurre algo que valga para todo y se pueda guardar. */
  private barterNeed(): number {
    if (this.knownAlive.has('moneda')) return 1;
    let n = 0;
    for (const a of this.agents) if (a.alive && this.tick - (a.practice.get('comercio') ?? -1e9) <= TICKS_PER_DAY * 10) n++;
    return 1 + Math.max(0, n - 8) / 8;
  }
  /** Cada día, quien trabajó en la universidad, el laboratorio o la fábrica (o en la fragua, la botica y la cantera,
   *  sabiendo lo que hace falta) suma una jornada al invento más avanzado de los que puede encarar. El que completa lo
   *  que faltaba se lleva el descubrimiento; el mérito es de muchos. */
  private doResearch() {
    const inst = (this.has('laboratorio') ? 1.5 : 1) * (this.knownAlive.has('imprenta') ? 1.2 : 1);
    for (const a of this.agents) {
      if (!a.alive || ageYears(a) < 16) continue;
      for (const skill of Object.keys(RESEARCH_BY) as Skill[]) {
        if (this.tick - (a.practice.get(skill) ?? -1e9) > TICKS_PER_DAY * 10) continue;   // hay que estar en el oficio
        const list = RESEARCH_BY[skill]!, pooled = POOLED.includes(skill);
        let best: Know | null = null, bp = -1;
        for (let i = 0; i < list.length; i++) {
          const k = list[i];
          if (this.knownAlive.has(k)) continue;
          if (!KNOW[k].req.every(r => pooled ? this.knownAlive.has(r) : a.know.has(r))) continue;
          const p = (this.research[k] ?? 0) + ((a.id + i) % list.length) * 1e-6;      // a igual avance, cada cual tira para su lado
          if (p > bp) { bp = p; best = k; }
        }
        if (!best) continue;
        const r = (0.5 + a.traits.curiosidad) * (0.3 + a.skills[skill]) * (skill === 'ciencia' ? inst : 1);
        const v = this.research[best] = (this.research[best] ?? 0) + r;
        if (v >= RESEARCH[best]!) this.discovered(a, best);
        break;                                                                     // una línea por día y por persona
      }
    }
  }
  /** ¿Cuánto falta para cada invento que se está investigando? (0 a 1, para la ficha del pueblo) */
  researchProgress(): [Know, number][] {
    return (Object.keys(this.research) as Know[]).filter(k => !this.knownAlive.has(k) && (this.research[k] ?? 0) > 0)
      .map(k => [k, Math.min(1, (this.research[k] ?? 0) / RESEARCH[k]!)] as [Know, number]).sort((x, y) => y[1] - x[1]);
  }
  private discovered(a: Agent, k: Know) {
    a.know.add(k); this.knownAlive.add(k);
    a.fame += 4;
    if (!this.knownEver.has(k)) { this.knownEver.add(k); this.onFirstKnow(k, a); }
    remember(a, this.tick, `Descubrí ${KNOW[k].label.toLowerCase()}`, 1);
    feel(a, 'alegria', 0.6, `descubrió ${KNOW[k].label.toLowerCase()}`);
    cs.proud(this, a, `descubrió ${KNOW[k].label.toLowerCase()}`, 0.5, `Descubrí ${KNOW[k].label.toLowerCase()}. Nadie en la isla lo sabía.`);
    life.chapter(this, a, `descubrió ${KNOW[k].label.toLowerCase()}, que nadie en la isla sabía`, 0.85, `saber:${k}`);
    this.log(`${a.name} descubre ${KNOW[k].label.toUpperCase()}`, 'tech');
    this.emit('descubre', a.x, a.z, KNOW[k].label, a.id);
  }
  /** Un momento de lucidez (la isla lo inspira): descubre algo de lo suyo, entiende de golpe lo que estaba
   *  aprendiendo o, si no, se le afina la mano. Devuelve qué le pasó, para contarlo. */
  inspire(a: Agent): string {
    // sólo se descubre el paso siguiente de lo que viene practicando, y con la mano ya hecha: la lucidez no regala oficios
    const cands: [Know, number][] = [];
    for (const skill of Object.keys(DISCOVERY) as Skill[]) {
      if (this.tick - (a.practice.get(skill) ?? -1e9) > TICKS_PER_DAY * 20 || a.skills[skill] < 0.3) continue;
      for (const k of DISCOVERY[skill]!) if (!this.knownAlive.has(k) && KNOW[k].req.every(r => a.know.has(r))) cands.push([k, a.skills[skill]]);
    }
    if (cands.length) {
      const [k, sk] = this.rng.pick(cands);
      if (this.rng.chance(clamp(0.2 + sk * 0.5, 0, 0.7))) { this.discovered(a, k); return `descubre ${KNOW[k].label.toLowerCase()}`; }
    }
    // en la universidad, el laboratorio o la fábrica, la lucidez es una idea que adelanta meses de trabajo
    for (const skill of Object.keys(RESEARCH_BY) as Skill[]) {
      if (this.tick - (a.practice.get(skill) ?? -1e9) > TICKS_PER_DAY * 20) continue;
      const pooled = POOLED.includes(skill);
      const k = RESEARCH_BY[skill]!.find(k => !this.knownAlive.has(k) && KNOW[k].req.every(r => pooled ? this.knownAlive.has(r) : a.know.has(r)));
      if (!k) continue;
      const need = RESEARCH[k]!, v = this.research[k] = (this.research[k] ?? 0) + need * 0.2;
      if (v >= need) { this.discovered(a, k); return `descubre ${KNOW[k].label.toLowerCase()}`; }
      remember(a, this.tick, `Se me ocurrió algo que adelanta la investigación de ${KNOW[k].label.toLowerCase()}`, 0.7);
      this.log(`${a.name} tiene una idea que adelanta la investigación de ${KNOW[k].label.toLowerCase()}`, 'tech');
      return `adelanta la investigación de ${KNOW[k].label.toLowerCase()}`;
    }
    const learning = [...a.learning].sort((x, y) => y[1] - x[1])[0];
    if (learning) {
      const k = learning[0];
      a.learning.delete(k); a.know.add(k);
      remember(a, this.tick, `De golpe entendí ${KNOW[k].label.toLowerCase()}`, 0.8);
      this.log(`${a.name} entiende de golpe ${KNOW[k].label.toLowerCase()}, que venía aprendiendo`, 'tech');
      return `entiende de golpe ${KNOW[k].label.toLowerCase()}`;
    }
    const best = (Object.keys(a.skills) as Skill[]).sort((x, y) => a.skills[y] - a.skills[x])[0];
    a.skills[best] = clamp(a.skills[best] + 0.12, 0, 1);
    life.shape(this, a, 'curiosidad', 0.03, 'desde aquel día de lucidez', false, 'desde aquel día');
    return 'se le afina la mano';
  }

  /** Su bote (terminado y entero). */
  boatOf(a: Agent): Bote | undefined { return this.fleet.find(b => b.owner === a.id && b.prog >= 1 && b.hp > 0); }
  boatById(id: number): Bote | undefined { return id ? this.fleet.find(b => b.id === id) : undefined; }

  converse(a: Agent, b: Agent, conspiring: boolean) { soc.converse(this, a, b, conspiring); }
  foundPlot(a: Agent, target: number) { return soc.foundPlot(this, a, target); }

  // -------------------------------------------------------------------- ciclo
  step() {
    this.tick++;
    setClock(this.tick);
    this.day = Math.floor(this.tick / TICKS_PER_DAY);
    const night = isNight(this.tick);

    for (const a of this.agents) { if (!a.alive) continue; a.px = a.x; a.pz = a.z; a.py = a.y; a.trail.length = 0; }
    for (const a of this.agents) {
      if (!a.alive) continue;
      updateBody(a, this.tick, night);
      if (a.moving > 0.3 && !a.stranded) this.world.tread(a.x, a.z);   // el sendero se hace al andar
      const still = ev.noThink(a);                // tendido en la playa, en brazos, perdido o en cama: no decide
      const ctrl = a.id === this.ctrl;            // lo vive el jugador: decide él (lo que no eligió, no lo hace)
      if (ageYears(a) < 8 && !a.lost) this.care(a);
      else if (!still && !ctrl && a.needs.hambre > 0.75 && (this.tick + a.id) % 4 === 0) this.shareFood(a);
      if (ctrl) { if (a.plan && !a.plan.mine) a.plan = null; a.replan = 0; }
      else if (!still && ((this.tick + a.id) % 5 === 0 || !a.plan || a.replan)) think(a, this);
      if (!ev.noAct(a)) act(a, this);
      if (ageYears(a) < 7 && !still && (!ctrl || ageYears(a) < 1.2)) {   // los críos siguen a su madre (al bebé lo lleva ella, aunque lo vivas vos)
        const m = this.byId(a.parents[1] ?? a.parents[0] ?? 0);
        const d = m && m.alive ? dist(a.x, a.z, m.x, m.z) : 0;
        if (m && d > 8 && !m.afloat) {                                  // (si salió al mar, se quedan en la orilla)
          const step = Math.min(speedOf(a), d - 6), nx = a.x + (m.x - a.x) / d * step, nz = a.z + (m.z - a.z) / d * step;
          if (d > 30 || !this.world.walkable(nx, nz) || this.world.compAt(nx, nz) !== this.world.compAt(m.x, m.z)) {
            a.x = m.x + this.rng.range(-1.2, 1.2); a.z = m.z + this.rng.range(-1.2, 1.2); a.trail = [...m.trail];   // la madre lo lleva en brazos
            if (!this.world.walkable(a.x, a.z)) { a.x = m.x; a.z = m.z; }   // (en la orilla, no al agua)
          } else { a.x = nx; a.z = nz; }
          a.y = this.world.heightAt(a.x, a.z); a.moving = 1;
        }
      }
      if (a.health <= 0) this.kill(a, a.stranded ? 'el naufragio' : a.needs.sed > 0.9 ? 'sed' : a.needs.hambre > 0.85 ? 'hambre' : a.needs.dolor > 0.5 ? 'sus heridas' : 'enfermedad');
    }
    ev.tickEvents(this);
    land.tickCamp(this);
    pw.tickWeather(this);
    cg.tickMind(this);
    life.tickLife(this);
    tickDogs(this);

    if (this.tick % TICKS_PER_DAY === 0) this.daily();
    if (this.tick % 12 === 0) { const n = this.world.res.length; this.world.regrow(this.rng); if (this.world.res.length !== n) this.ridx = null; }
  }

  /** El tesoro también gasta: guardias a sueldo y, si el presidente tiene corazón, ayuda a los que pasan hambre. */
  private publicSpending() {
    const g = this.gov;
    const pres = this.byId(g.president);
    if (!pres || !pres.alive) return;
    for (const id of g.guards) {
      const gu = this.byId(id);
      if (!gu || !gu.alive) continue;
      const wage = g.treasury > 40 + 12 * this.living() ? 4 : 2;           // con el tesoro holgado, mejor paga
      if (g.treasury >= wage) { g.treasury -= wage; gu.coins += wage; }
      else if (this.rng.chance(0.2)) { gu.role = 'plebeyo'; g.guards = g.guards.filter(x => x !== id); this.log(`${gu.name} deja la guardia: no le pagan`, 'gov'); }
    }
    // vivienda pública: un presidente con empatía y tesoro paga la reforma de la choza más pobre
    if (pres.traits.empatia > 0.4 && g.treasury > 600 && this.day % 10 === 0 && this.canFoundMore()) {
      const hut = this.structs.find(st => {
        if (!st.built || st.kind !== 'choza' || (this.designById(st.design)?.prestige ?? 0) >= 2) return false;
        if (this.structs.some(x => !x.built && x.replaces === st.id)) return false;
        const o = this.byId(st.owner);
        return !!o && o.alive && o.coins < 30;
      });
      const stone = this.designs.filter(d => d.kind === 'choza' && d.wall === 'piedra' && d.size <= 2).sort((x, y) => y.uses - x.uses)[0];
      const owner = hut ? this.byId(hut.owner) : undefined;
      if (hut && owner && stone) {
        const site = this.foundReform(owner, hut, stone);
        if (site) {
          for (const k of Object.keys(site.cost) as Item[]) add(site.delivered, k, Math.ceil((site.cost[k] ?? 0) * 0.6));
          g.treasury -= Math.min(g.treasury, Math.round(designValue(stone) * 1.5));
          nudge(owner, pres.id, { aff: 0.25, trust: 0.15, debt: 8 });
          this.log(`El ayuntamiento de ${pres.name} paga la casa nueva de ${owner.name}`, 'gov');
          g.laws.push(`Vivienda para ${owner.name}`);
        }
      }
    }
    const hungry = this.agents.filter(x => x.alive && x.coins < 4 && x.needs.hambre > 0.5);
    if (!hungry.length || g.treasury < 30) return;
    if (pres.traits.empatia > 0.35) {
      // se reparte de lo que sobra: primero se guarda para pagarle a la guardia diez días
      const reserve = g.guards.length * 4 * 10;
      const each = 4, budget = Math.floor(Math.max(0, g.treasury - reserve) * 0.15);
      const n = Math.min(hungry.length, Math.floor(budget / each));
      for (const x of hungry.slice(0, n)) { x.coins += each; g.treasury -= each; nudge(x, pres.id, { aff: 0.05, trust: 0.03 }); }
      if (n && this.day % 6 === 0) this.log(`${pres.name} reparte ${n * each} monedas del tesoro entre los que pasan hambre`, 'gov');
    } else {
      for (const x of hungry) nudge(x, pres.id, { aff: -0.02 });
      if (this.day % 12 === 0) this.log(`Hambre en las calles; ${pres.name} no abre el tesoro (${g.treasury} monedas)`, 'gov');
    }
  }

  /** La familia no deja pasar hambre: quien tiene de sobra y está cerca, comparte. */
  private shareFood(a: Agent) {
    const kin = [a.partner, ...a.parents, ...a.children].map(id => this.byId(id)).filter((x): x is Agent => !!x && x.alive);
    for (const k of kin) {
      if (dist(k.x, k.z, a.x, a.z) > 10 || k.needs.hambre > 0.6) continue;
      for (const it of ['pan', 'pescado', 'grano', 'baya'] as Item[]) {
        if ((k.inv[it] ?? 0) < 2) continue;
        const n = Math.min(k.inv[it] ?? 0, it === 'pan' ? 1 : 3);
        add(k.inv, it, -n);
        a.needs.hambre = clamp(a.needs.hambre - ITEMS[it].food * n, 0, 1);
        nudge(a, k.id, { aff: 0.06, trust: 0.04, debt: 2 });
        if (a.needs.hambre < 0.5) remember(a, this.tick, `${k.name} compartió su comida conmigo`, 0.7, k.id);
        return;
      }
    }
  }

  /** Crianza: mientras haya familia, al crío no le falta agua ni comida que haya en casa. */
  private care(a: Agent) {
    const fam = a.parents.map(id => this.byId(id)).filter((p): p is Agent => !!p && p.alive);
    if (!fam.length) return;
    a.needs.sed = Math.min(a.needs.sed, 0.3);
    if (a.needs.hambre < 0.45) return;
    const home = this.structById(a.home);
    const sources = [...fam.map(p => p.inv), ...(home ? [home.stock] : [])];
    for (const src of sources) for (const it of ['pan', 'pescado', 'baya', 'grano'] as Item[]) {
      while (a.needs.hambre > 0.2 && (src[it] ?? 0) > 0) {
        add(src, it, -1);
        a.needs.hambre = clamp(a.needs.hambre - ITEMS[it].food, 0, 1);
      }
    }
  }

  private daily() {
    const g = this.gov;
    this.knownAlive = new Set();
    for (const a of this.agents) if (a.alive) for (const k of a.know) this.knownAlive.add(k);
    this.built = new Set(this.structs.filter(st => st.built).map(st => st.kind));
    // la nómina al día: sólo quienes siguen vivos y trabajando ahí (el que heredó el taller no hereda al empleado que se fue)
    for (const st of this.structs) if (st.built && st.workers.length) st.workers = st.workers.filter(w => { const x = this.byId(w); return !!x && x.alive && x.job?.at === st.id; });
    this.modernDaily();
    dailyBoats(this);
    this.world.fadeWear();
    this.discover();
    dailyDogs(this);
    ev.dailyEvents(this);
    cg.dailyMind(this);
    life.dailyLife(this);
    nw.dailyNews(this);
    this.planTrips();
    for (const a of this.agents) {
      if (!a.alive) continue;
      a.ageDays += 1;

      // salarios
      if (a.job && BUILD[this.structById(a.job.at)?.kind ?? 'choza'].public) {
        // lo público lo paga el tesoro: la universidad, el laboratorio
        const st = this.structById(a.job.at)!;
        if (g.treasury >= a.job.wage) { g.treasury -= a.job.wage; a.coins += a.job.wage; }
        else if (this.rng.chance(0.3)) { a.job = null; st.workers = st.workers.filter(w => w !== a.id); remember(a, this.tick, `Dejé ${st.kind === 'universidad' ? 'la universidad' : 'el laboratorio'}: el tesoro no tenía para pagar`, 0.5); }
      } else if (a.job) {
        const st = this.structById(a.job.at); const own = st ? this.byId(st.owner) : null;
        if (!st || !own || !own.alive) { a.job = null; }
        else if (own.coins >= a.job.wage) { own.coins -= a.job.wage; a.coins += a.job.wage; nudge(a, own.id, { trust: 0.02, aff: 0.01 }); }
        else { nudge(a, own.id, { aff: -0.06, trust: -0.08 }); remember(a, this.tick, `${own.name} no me pagó la jornada`, 0.6, own.id); if (this.rng.chance(0.3)) { a.job = null; st.workers = st.workers.filter(w => w !== a.id); } }
      }
      // impuesto a las fortunas (la venta ya tributa en cada trato)
      if (g.president && a.coins > 60 && (a.id !== g.president || a.traits.codicia <= 0.6) && g.treasury < 40 + 12 * this.living()) {
        const t = Math.max(1, Math.round((a.coins - 60) * g.tax * 0.05));
        a.coins -= t; g.treasury += t;
        if (g.tax > 0.2) nudge(a, g.president, { aff: -0.03 });
      }
      // sanación y enfermedad
      for (const inj of a.body.injuries) inj.severity = clamp(inj.severity - (inj.treated ? 0.055 : 0.016) * (0.5 + a.health * 0.8), 0, 1);
      a.body.injuries = a.body.injuries.filter(i => i.severity > 0.03);
      for (const p of Object.keys(a.body.parts) as Part[]) a.body.parts[p] = clamp(a.body.parts[p] + 0.02, 0, 1);
      if (a.health < 0.4 && this.rng.chance(0.02)) { injure(a, 'fiebre', 'torso', this.rng.range(0.15, 0.35), this.day); remember(a, this.tick, 'Caí enfermo', 0.6); }

      if (a.crimes > 0 && this.rng.chance(1 / 60)) a.crimes--;
      if (isAdult(a) && (this.day + a.id) % 5 === 0) a.reformGap = this.reformGapOf(a);        // los delitos prescriben
      // el tiempo apaga los sentimientos
      // (se repasa cada cuatro días, un cuarto del pueblo por día, con lo de los cuatro días junto) y se anota a quiénes
      // quiere más: la docena que buscaría aunque haya otros más a mano
      if ((this.day + a.id) % 4 === 0) {
        a.dear.length = 0;
        for (const [id, o] of a.op) { o.aff *= FADE.aff; o.fear *= FADE.fear; o.trust *= FADE.trust; if (o.aff > 0.3) a.dear.push(id); }
        if (a.dear.length > 12) { a.dear.sort((x, y) => (a.op.get(y)?.aff ?? 0) - (a.op.get(x)?.aff ?? 0)); a.dear.length = 12; }
      }
      for (const [k, until] of a.blocked) if (until <= this.tick) a.blocked.delete(k);   // lo que ya se puede volver a intentar, se olvida
      for (const [k, until] of a.tried) if (until <= this.tick) a.tried.delete(k);
      a.fame *= 0.999;
      if (a.grudge && this.rng.chance(0.02) && opinion(a, a.grudge).aff > -0.3) a.grudge = 0;

      // vejez y fiebres de la infancia
      const y = ageYears(a);
      if (y < 5 && this.rng.chance(this.childRisk(a))) { this.kill(a, 'fiebres de la infancia'); continue; }
      if (a.ageDays > a.maxAge * 0.82 && this.rng.chance(0.004 * (1 + (a.ageDays / a.maxAge - 0.82) * 14))) this.kill(a, 'vejez');
      // huérfanos
      if (y < 15 && !a.home) {
        const m = this.byId(a.parents[1] ?? 0);
        if (!m || !m.alive) {
          const foster = this.agents.find(b => b.alive && isAdult(b) && b.home && (b.op.get(a.id)?.aff ?? 0) > 0.2);
          if (foster) { a.home = foster.home; remember(a, this.tick, `${foster.name} me acogió`, 0.8, foster.id); nudge(a, foster.id, { aff: 0.3, trust: 0.3 }); }
        }
      }
    }

    // embarazos y partos: nueve meses, y la fertilidad según la edad
    for (const m of this.agents) {
      if (!m.alive || m.sex !== 'f') continue;
      if (m.pregnant) { if (this.tick - m.pregnant >= TICKS_PER_DAY * 54) this.deliver(m); continue; }
      if (this.canConceive(m) && this.rng.chance(0.012 * fertility(m))) this.conceive(m, this.byId(m.partner)!);
    }

    // mercado: el comercio acuña moneda
    for (const st of this.structs) {
      if (!st.built) continue;
      const own = this.byId(st.owner);
      if (st.kind === 'mercado' && own && own.alive) own.coins += 6;
      if (st.kind === 'granja' && st.built) { add(st.stock, 'grano', 2); if (this.rng.chance(0.5)) add(st.stock, 'paja', 1); }
    }

    this.updateStats();
    this.publicSpending();
    if (this.day % 3 === 0) this.landFull = !this.findSpot(this.town.x, this.town.z, 8.5);
    // una obra con todo el material y el trabajo hecho se da por terminada
    for (const st of this.structs) if (!st.built && st.progress >= st.work - 0.01) { const o = this.byId(st.owner); if (o) this.finishStructure(st, o); }
    soc.advancePlots(this);
    soc.maybeScheduleElection(this);
    if (this.day % 2 === 0) soc.recomputeStatus(this);
    this.updateEra();

    // forasteros: la noticia de la isla corre (cuando ya hay un pueblo con oficios, pasado el primer año)
    if (this.era >= 2 && this.living() < this.maxPop && this.rng.chance(this.era >= 6 ? 0.012 : 0.006)) {
      const spot = this.findSpot(this.town.x, this.town.z, 4) ?? this.town;
      const a = makeAgent(this.rng, this.tick, spot.x, spot.z, this.world.heightAt(spot.x, spot.z), undefined, this.takenNames());
      a.coins = this.rng.int(2, 14);
      for (const k of KNOW_LIST) if ((COMMON.includes(k) || this.knownEver.has(k)) && this.rng.chance(0.25) && KNOW[k].req.every(r => a.know.has(r))) a.know.add(k);
      this.newcomer(a);
      this.log(`Llega ${a.name} ${a.house} desde el mar`, 'social');
    }
    // la crónica no guarda a los muertos para siempre
    if (this.agents.length > 420) this.agents = this.agents.filter(a => a.alive || this.tick - a.deathTick < TICKS_PER_DAY * 120);
  }

  /** Lo que cambia la vida en los tiempos modernos: el hospital cura, la radio cuenta, la plataforma lanza cohetes. */
  private modernDaily() {
    // los libros van a la biblioteca y a las casas; los circuitos, a las máquinas: así la universidad y el laboratorio no paran
    for (const st of this.structs) if (st.built && (st.kind === 'universidad' || st.kind === 'laboratorio')) {
      const out = st.kind === 'universidad' ? 'libro' : 'circuito', n = st.stock[out] ?? 0;
      if (n > 4) add(st.stock, out, -Math.ceil(n * (out === 'libro' ? 0.3 : 0.1)));
    }
    if (this.has('hospital')) for (const a of this.agents) if (a.alive) for (const inj of a.body.injuries) inj.severity = Math.max(0, inj.severity - 0.03);
    if (this.has('torre')) {                                          // por la radio, lo importante lo sabe toda la isla el mismo día
      const day0 = this.tick - TICKS_PER_DAY;
      for (const n of this.news) if (n.t >= day0 && n.w >= 0.7) for (const a of this.agents) if (a.alive && isAdult(a)) nw.learn(this, a, n, 0);
    }
    const pad = this.structs.find(st => st.built && st.kind === 'plataforma');
    if (pad) {
      const r = this.rocket;
      if (!r.ready) r.ready = this.tick + TICKS_PER_DAY * 20;                                   // armar el primero lleva semanas
      else if (this.tick >= r.ready && this.rng.chance(0.15) && this.buyParts(ROCKET)) this.launch(pad);
    }
  }
  /** El tesoro compra en la fábrica y el laboratorio lo que pide una obra del estado: si no hay o no alcanza, se espera. */
  private buyParts(parts: Inv): boolean {
    const g = this.gov, plan: [Structure, Item, number, number][] = [];
    let cost = 0;
    for (const it of Object.keys(parts) as Item[]) {
      let need = parts[it] ?? 0;
      for (const st of this.structs) {
        if (need <= 0) break;
        const have = st.built ? st.stock[it] ?? 0 : 0;
        if (have <= 0) continue;
        const n = Math.min(need, have), price = BUILD[st.kind].public ? 0 : n * (st.price[it] ?? ITEMS[it].value);
        plan.push([st, it, n, price]); need -= n; cost += price;
      }
      if (need > 0) return false;
    }
    if (g.treasury < cost) return false;
    for (const [st, it, n, price] of plan) {
      add(st.stock, it, -n);
      if (!price) continue;
      g.treasury -= price;
      const o = this.byId(st.owner); if (o && o.alive) o.coins += price;
    }
    return true;
  }
  /** Despega un cohete: toda la isla mira el cielo. */
  private launch(pad: Structure) {
    const r = this.rocket;
    r.launches++; r.last = this.tick; r.ready = this.tick + TICKS_PER_DAY * this.rng.int(30, 60);   // el próximo, en unos meses
    const first = r.launches === 1;
    this.log(first ? 'Despega el primer cohete de la isla: todos miran el cielo' : `Despega un cohete desde la plataforma (el ${r.launches}º)`, first ? 'epic' : 'tech');
    this.emit('despegue', pad.x, pad.z, first ? 'El primer cohete' : 'Despegue', 0);
    if (!first) return;
    for (const a of this.agents) {
      if (!a.alive || ageYears(a) < 4) continue;
      remember(a, this.tick, 'Vi despegar el primer cohete de la isla', 0.85);
      feel(a, 'alegria', 0.3, 'vio despegar el primer cohete');
      if (a.know.has('cohetes')) life.chapter(this, a, 'vio despegar el cohete que ayudó a hacer', 0.9, 'cohete');
    }
  }

  private updateEra() {
    const b = (k: SKind) => this.structs.some(s => s.kind === k && s.built);
    const n = (k: SKind) => this.structs.filter(s => s.kind === k && s.built).length;
    let e = 0;
    const adultsE = this.agents.filter(a => a.alive && isAdult(a));
    if (n('choza') >= 3 && adultsE.filter(a => !a.home).length <= adultsE.length * 0.2) e = 1;   // un caserío: casi todos bajo techo
    if (e === 1 && b('taller')) e = 2;
    if (e === 2 && (b('granja') || b('panaderia'))) e = 3;
    if (e === 3 && b('mercado')) e = 4;
    if (e === 4 && this.gov.president && this.living() >= 40) e = 5;            // una aldea de veinte no es una república
    // república avanzada e imperio exigen hechos: gobierno estable y una ciudad de piedra, ladrillo y vidrio
    const houses = this.structs.filter(s => s.built && s.kind === 'choza');
    const solid = houses.length ? houses.filter(s => { const d = this.designById(s.design); return !!d && WALL[d.wall].tier >= 2.4; }).length / houses.length : 0;
    const has = (f: (d: Design) => boolean) => this.structs.some(s => { const d = s.built ? this.designById(s.design) : undefined; return !!d && f(d); });
    const stable = this.gov.president !== 0 && this.tick - this.gov.since >= TICKS_PER_YEAR;
    if (e === 5 && stable && solid >= 0.3 && b('horno') && this.living() >= 70) e = 6;
    if (e === 6 && b('monumento') && this.living() >= 120 && solid >= 0.5 && has(d => d.wall === 'ladrillo') && has(d => d.glass)) e = 7;
    // después del imperio: una edad de oro (escuela, monumentos, casas sólidas, nadie con hambre) y una de las letras
    const adults = this.agents.filter(a => a.alive && isAdult(a));
    const share = (k: Know) => adults.filter(a => a.know.has(k)).length / Math.max(1, adults.length);
    if (e === 7 && b('escuela') && n('monumento') >= 3 && solid >= 0.75 && this.stats.hungry < 0.05 && this.living() >= 160) e = 8;
    if (e === 8 && share('escritura') >= 0.6 && share('medicina') >= 0.5 && stable && this.living() >= 180) e = 9;
    // la larga marcha: cada edad pide su saber difundido y su obra en pie
    const modernN = houses.filter(s => { const d = this.designById(s.design); return !!d && WALL[d.wall].tier >= 4; }).length;
    const modern = houses.length ? modernN / houses.length : 0;
    if (this.era >= 9 && e < this.era) e = this.era;           // lo ganado no se pierde por un mal año: cada edad pide sólo lo suyo
    // desde el imperio, la ciencia también abre camino: una isla con universidad, fábricas y luz ya dejó atrás la edad
    // de oro y la de las letras aunque le falten monumentos (pasa por ellas, cada una con su tiempo)
    let t = e >= 9 || this.era >= 7 ? 9 : 0;
    if (t === 9 && b('universidad') && share('ciencia') >= 0.08) t = 10;
    if (t === 10 && b('fabrica') && share('vapor') >= 0.08) t = 11;
    if (t === 11 && b('usina') && share('electricidad') >= 0.06) t = 12;
    // moderna: con hospital, y una ciudad que se rehízo en hormigón y vidrio (o que ya tiene computadoras)
    if (t === 12 && b('hospital') && (modern >= 0.2 || modernN >= 12 || this.knownAlive.has('computacion'))) t = 13;
    if (t === 13 && b('laboratorio') && b('torre') && share('computacion') >= 0.06) t = 14;
    if (t === 14 && b('plataforma') && this.rocket.launches >= 1 && this.knownAlive.has('fusion')) t = 15;
    if (t >= 10 && t > e) e = t;
    // se sube de a una era, y sólo después de haber vivido la anterior el tiempo que pide
    if (e > this.era && this.tick - this.eraSince >= ERA_MIN_YEARS[this.era + 1] * TICKS_PER_YEAR) {
      this.era++; this.eraSince = this.tick;
      this.log(`— ${ERAS[this.era].toUpperCase()} —`, 'epic');
      this.emit('era', this.town.x, this.town.z, ERAS[this.era]);
    }
  }
}
