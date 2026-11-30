// La simulación: el pulso del mundo y el árbitro de todo lo que ocurre.
import { RNG, Chronicle, Tone, clamp, dist, TICKS_PER_DAY, DAYS_PER_YEAR, isNight, WORLD } from './core';
import { World } from './world';
import {
  Agent, makeAgent, resetIds, updateBody, isAdult, ageYears, opinion, nudge, remember,
  injure, Part,
} from './agent';
import { Item, ITEMS, Know, KNOW, KNOW_LIST, Skill, SKind, SKIND_LIST, BUILD, add, count } from './economy';
import { Structure, makeStructure, resetSid, needsOf, materialsReady } from './structures';
import { think, act } from './mind';
import * as soc from './society';
import { Gov, newGov, Plot } from './society';

export interface Counters {
  talks: number; lies: number; fights: number; thefts: number; plots: number; trades: number;
  crafted: number; healed: number; gathered: number; taught: number; births: number; deaths: number;
}

const ERAS = ['Supervivencia', 'Asentamiento', 'Oficios', 'Labranza', 'Comercio', 'República', 'Imperio'];
const MAX_STRUCT: Partial<Record<SKind, number>> = {
  taller: 3, granja: 4, panaderia: 2, botica: 2, mercado: 2, almacen: 3, pozo: 2, ayuntamiento: 1, monumento: 1,
};

export class Sim {
  rng: RNG;
  world: World;
  agents: Agent[] = [];
  structs: Structure[] = [];
  plots: Plot[] = [];
  gov: Gov = newGov();
  chron = new Chronicle();
  tick = 0; day = 0; era = 0; maxPop = 240;
  town = { x: 0, z: 0 };
  counters: Counters = { talks: 0, lies: 0, fights: 0, thefts: 0, plots: 0, trades: 0, crafted: 0, healed: 0, gathered: 0, taught: 0, births: 0, deaths: 0 };
  private idx = new Map<number, Agent>();
  private ridx: Map<number, import('./world').Res> | null = null;
  private sidx = new Map<number, Structure>();
  seed: number;

  constructor(seed = 7) {
    this.seed = seed;
    this.rng = new RNG(seed);
    resetIds(); resetSid(); soc.resetPid();
    this.world = new World(seed);
    this.town = this.world.findFoundingSite();
    this.spawnFounders(14);
    this.log(`Catorce personas desembarcan en una isla sin nombre`, 'epic');
  }

  // ------------------------------------------------------------- accesores
  byId(id: number) { return this.idx.get(id); }
  resById(id: number) { if (!this.ridx) { this.ridx = new Map(); for (const r of this.world.res) this.ridx.set(r.id, r); } return this.ridx.get(id); }
  structById(id: number) { return this.sidx.get(id); }
  plotById(id: number) { return this.plots.find(p => p.id === id); }
  living() { return this.agents.reduce((n, a) => n + (a.alive ? 1 : 0), 0); }
  log(text: string, tone: Tone = 'neutral') { this.chron.add(this.tick, text, tone); }
  allStructs(kind: SKind) { return this.structs.filter(s => s.kind === kind); }
  sites() { return this.structs.filter(s => !s.built); }
  eraName() { return ERAS[this.era]; }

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
  private spawnFounders(n: number) {
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2, r = this.rng.range(4, 14);
      let x = this.town.x + Math.cos(ang) * r, z = this.town.z + Math.sin(ang) * r;
      if (!this.world.walkable(x, z)) { x = this.town.x; z = this.town.z; }
      const a = makeAgent(this.rng, 0, x, z, this.world.heightAt(x, z));
      a.coins = this.rng.int(4, 9);
      add(a.inv, 'madera', this.rng.int(2, 5));
      add(a.inv, 'baya', this.rng.int(1, 4));
      // llegan con un oficio aprendido en la tierra que dejaron
      const starters: Know[] = ['carpinteria', 'mamposteria', 'agricultura', 'herboristeria'];
      a.know.add(starters[i % starters.length]);
      if (this.rng.chance(0.3)) a.know.add(this.rng.pick(starters));
      this.agents.push(a); this.idx.set(a.id, a);
    }
    for (const a of this.agents) for (const b of this.agents) {
      if (a !== b) nudge(a, b.id, { aff: this.rng.range(-0.1, 0.3), trust: this.rng.range(0, 0.25) });
    }
  }

  birth(mother: Agent, father: Agent): boolean {
    if (this.living() >= this.maxPop) return false;
    const home = this.structById(mother.home);
    const x = home ? home.x + this.rng.range(-2, 2) : mother.x;
    const z = home ? home.z + this.rng.range(-2, 2) : mother.z;
    const baby = makeAgent(this.rng, this.tick, x, z, this.world.heightAt(x, z), [father, mother]);
    baby.home = mother.home;
    // transmisión cultural: el hijo hereda parte del saber de sus padres
    for (const k of KNOW_LIST) if ((mother.know.has(k) || father.know.has(k)) && this.rng.chance(0.55)) baby.know.add(k);
    baby.know.add('tala');
    mother.children.push(baby.id); father.children.push(baby.id);
    mother.lastBaby = this.tick;
    this.agents.push(baby); this.idx.set(baby.id, baby);
    for (const p of [mother, father]) { nudge(p, baby.id, { aff: 0.85, trust: 0.7 }); remember(p, this.tick, `Nació ${baby.name}`, 1, baby.id); }
    nudge(baby, mother.id, { aff: 0.7, trust: 0.6 }); nudge(baby, father.id, { aff: 0.6, trust: 0.5 });
    this.counters.births++;
    this.log(`Nace ${baby.name} ${baby.house}, de ${mother.name} y ${father.name}`, 'good');
    return true;
  }

  kill(a: Agent, cause: string) {
    if (!a.alive) return;
    a.alive = false; a.deathTick = this.tick; a.cause = cause; a.plan = null;
    this.counters.deaths++;
    this.log(`Muere ${a.name} ${a.house} a los ${Math.floor(ageYears(a))} años — ${cause}`, 'bad');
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
      for (const h of heirs) {
        h.coins += share;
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
    if (p && p.alive) { p.partner = 0; p.needs.social = 1; remember(p, this.tick, `Perdí a ${a.name}`, 1, a.id); }
    if (this.gov.president === a.id) { this.gov.president = 0; this.gov.nextElection = this.tick + TICKS_PER_DAY * 3; this.log('El cargo de presidente queda vacante', 'gov'); }
    this.gov.guards = this.gov.guards.filter(g => g !== a.id);
    for (const b of this.agents) {
      if (!b.alive || b.id === a.id) continue;
      const o = b.op.get(a.id);
      if (o && o.aff > 0.4) { b.needs.social = clamp(b.needs.social + 0.3, 0, 1); remember(b, this.tick, `Murió ${a.name}, que me importaba`, 0.8, a.id); }
      if (b.grudge === a.id) b.grudge = 0;
    }
  }

  // ------------------------------------------------------------ estructuras
  addStruct(kind: SKind, x: number, z: number, owner: number): Structure {
    const st = makeStructure(kind, x, z, this.world.heightAt(x, z), owner, this.tick, this.rng.range(0, 6.283));
    this.structs.push(st); this.sidx.set(st.id, st);
    return st;
  }
  findSpot(x: number, z: number, minD: number): { x: number; z: number } | null {
    for (let k = 0; k < 160; k++) {
      const ang = this.rng.range(0, 6.283);
      const r = 5 + Math.sqrt(this.rng.next()) * (16 + this.structs.length * 0.45);
      const px = this.town.x + Math.cos(ang) * r, pz = this.town.z + Math.sin(ang) * r;
      if (!this.world.walkable(px, pz) || this.world.slopeAt(px, pz) > 0.3) continue;
      let ok = true;
      for (const s of this.structs) if (dist(s.x, s.z, px, pz) < minD) { ok = false; break; }
      if (!ok) continue;
      for (const r2 of this.world.res) if (r2.amount > 0 && dist(r2.x, r2.z, px, pz) < 2.4) { ok = false; break; }
      if (ok) return { x: px, z: pz };
    }
    return null;
  }
  finishStructure(st: Structure, by: Agent) {
    st.built = true; st.progress = st.work;
    const spec = BUILD[st.kind];
    this.log(`Se termina ${spec.label.toUpperCase()}${st.owner ? ` — obra de ${this.byId(st.owner)?.name ?? '?'}` : ''}`, spec.public || spec.prestige > 5 ? 'epic' : 'good');
    const owner = this.byId(st.owner);
    if (st.kind === 'choza' && owner && !owner.home) owner.home = st.id;
    if (st.kind === 'choza' && owner) {
      const p = this.byId(owner.partner);
      if (p && !p.home) p.home = st.id;
      for (const c of owner.children) { const ch = this.byId(c); if (ch && !ch.home && ageYears(ch) < 16) ch.home = st.id; }
    }
    for (const w of st.workers) { const a = this.byId(w); if (a) { a.fame += 0.4; remember(a, this.tick, `Ayudé a construir ${spec.label.toLowerCase()}`, 0.5); } }
    if (owner) {
      owner.fame += spec.prestige * 0.3; remember(owner, this.tick, `Levanté ${spec.label.toLowerCase()}`, 0.9);
      for (const w of st.workers) if (w !== owner.id) { nudge(owner, w, { aff: 0.08, trust: 0.06, debt: 3 }); const wa = this.byId(w); if (wa) nudge(wa, owner.id, { aff: 0.04 }); }
    }
    for (const a of this.agentsNear(st.x, st.z, 70)) a.seen.add(st.id);
  }

  /** Qué conviene fundar: lo que el pueblo necesita y el agente sabe hacer. */
  whatToBuild(a: Agent): SKind | null {
    let best: SKind | null = null, bs = 0.4;
    const pop = Math.max(1, this.living());
    const hungry = this.agents.filter(x => x.alive && x.needs.hambre > 0.5).length / pop;
    const hurt = this.agents.filter(x => x.alive && x.needs.dolor > 0.2).length / pop;
    const homeless = this.agents.filter(x => x.alive && isAdult(x) && !x.home).length / pop;
    for (const kind of SKIND_LIST) {
      if (kind === 'choza') continue;
      const spec = BUILD[kind];
      if (spec.know && !a.know.has(spec.know)) continue;
      const have = this.structs.filter(s => s.kind === kind).length;
      if (have >= (MAX_STRUCT[kind] ?? 2)) continue;
      let sc = spec.prestige * 0.1 + (have === 0 ? 1.2 : 0.2);
      if (kind === 'granja' || kind === 'panaderia') sc += hungry * 2.2;
      if (kind === 'botica') sc += hurt * 2.6;
      if (kind === 'taller') sc += homeless * 1.4 + 0.5;
      if (kind === 'mercado') sc += 0.5 + a.traits.codicia * 0.8;
      if (kind === 'pozo') sc += 0.4 + Math.min(2.5, this.world.waterDist(this.town.x, this.town.z) * 0.12);
      if (kind === 'ayuntamiento') sc += a.traits.ambicion * 2 + (pop > 24 ? 1.2 : -1);
      if (kind === 'monumento') sc += a.traits.ambicion * 1.5 + (this.gov.president === a.id ? 2 : 0) - 1;
      sc += this.rng.range(-0.2, 0.2);
      if (sc > bs) { bs = sc; best = kind; }
    }
    return best;
  }

  /** El bien más escaso ahora mismo (lo que piden las obras, o madera). */
  scarcest(): Item {
    const demand: Partial<Record<Item, number>> = {};
    for (const s of this.sites()) {
      const n = needsOf(s);
      for (const k of Object.keys(n) as Item[]) demand[k] = (demand[k] ?? 0) + (n[k] ?? 0);
    }
    let best: Item = 'madera', bv = 0;
    for (const k of Object.keys(demand) as Item[]) if ((demand[k] ?? 0) > bv) { bv = demand[k] ?? 0; best = k; }
    return bv > 0 ? best : (this.rng.chance(0.6) ? 'madera' : 'piedra');
  }

  // --------------------------------------------------------------- hallazgos
  tryDiscover(a: Agent, skill: Skill) {
    const map: Partial<Record<Skill, Know[]>> = {
      tala: ['tala', 'carpinteria'],
      carpinteria: ['carpinteria', 'comercio', 'arquitectura'],
      cantera: ['mamposteria', 'arquitectura'],
      construccion: ['mamposteria', 'arquitectura'],
      agricultura: ['agricultura', 'panaderia'],
      cocina: ['panaderia'],
      herboristeria: ['herboristeria', 'medicina'],
      comercio: ['comercio', 'moneda', 'gobierno'],
      retorica: ['gobierno'],
    };
    const cands = (map[skill] ?? []).filter(k => !a.know.has(k) && KNOW[k].req.every(r => a.know.has(r)));
    if (!cands.length) return;
    const p = 0.0016 * (1 + a.traits.curiosidad * 2.4) * (0.3 + a.skills[skill]);
    if (!this.rng.chance(p)) return;
    const k = this.rng.pick(cands);
    a.know.add(k);
    a.fame += 2;
    remember(a, this.tick, `Descubrí ${KNOW[k].label.toLowerCase()}`, 1);
    this.log(`${a.name} descubre ${KNOW[k].label.toUpperCase()}`, 'tech');
  }

  converse(a: Agent, b: Agent, conspiring: boolean) { soc.converse(this, a, b, conspiring); }
  foundPlot(a: Agent, target: number) { return soc.foundPlot(this, a, target); }

  // -------------------------------------------------------------------- ciclo
  step() {
    this.tick++;
    this.day = Math.floor(this.tick / TICKS_PER_DAY);
    const night = isNight(this.tick);

    for (const a of this.agents) {
      if (!a.alive) continue;
      updateBody(a, this.tick, night);
      if (ageYears(a) < 8) this.care(a);
      if ((this.tick + a.id) % 5 === 0 || !a.plan || a.replan) think(a, this);
      act(a, this);
      if (ageYears(a) < 7) {                      // los críos siguen a su madre
        const m = this.byId(a.parents[1] ?? a.parents[0] ?? 0);
        if (m && m.alive && dist(a.x, a.z, m.x, m.z) > 8) { a.x += (m.x - a.x) * 0.06; a.z += (m.z - a.z) * 0.06; a.y = this.world.heightAt(a.x, a.z); a.moving = 1; }
      }
      if (a.health <= 0) this.kill(a, a.needs.hambre > 0.85 ? 'hambre' : a.needs.dolor > 0.5 ? 'sus heridas' : 'enfermedad');
    }

    if (this.tick % TICKS_PER_DAY === 0) this.daily();
    if (this.tick % 12 === 0) { const n = this.world.res.length; this.world.regrow(this.rng); if (this.world.res.length !== n) this.ridx = null; }
  }

  /** Crianza: mientras haya familia, al crío no le falta agua ni comida que haya en casa. */
  private care(a: Agent) {
    const fam = a.parents.map(id => this.byId(id)).filter((p): p is Agent => !!p && p.alive);
    if (!fam.length) return;
    a.needs.sed = Math.min(a.needs.sed, 0.3);
    if (a.needs.hambre < 0.45) return;
    const home = this.structById(a.home);
    const sources = [...fam.map(p => p.inv), ...(home ? [home.stock] : [])];
    for (const src of sources) for (const it of ['pan', 'baya', 'grano'] as Item[]) {
      while (a.needs.hambre > 0.2 && (src[it] ?? 0) > 0) {
        add(src, it, -1);
        a.needs.hambre = clamp(a.needs.hambre - ITEMS[it].food, 0, 1);
      }
    }
  }

  private daily() {
    const g = this.gov;
    for (const a of this.agents) {
      if (!a.alive) continue;
      a.ageDays += 1;

      // salarios
      if (a.job) {
        const st = this.structById(a.job.at); const own = st ? this.byId(st.owner) : null;
        if (!st || !own || !own.alive) { a.job = null; }
        else if (own.coins >= a.job.wage) { own.coins -= a.job.wage; a.coins += a.job.wage; nudge(a, own.id, { trust: 0.02, aff: 0.01 }); }
        else { nudge(a, own.id, { aff: -0.06, trust: -0.08 }); remember(a, this.tick, `${own.name} no me pagó la jornada`, 0.6, own.id); if (this.rng.chance(0.3)) { a.job = null; st.workers = st.workers.filter(w => w !== a.id); } }
      }
      // impuestos
      if (g.president && a.coins >= 8 && a.id !== g.president) {
        const t = Math.max(1, Math.round(a.coins * g.tax));
        a.coins -= t; g.treasury += t;
        if (g.tax > 0.2) nudge(a, g.president, { aff: -0.03 });
      }
      // sanación y enfermedad
      for (const inj of a.body.injuries) inj.severity = clamp(inj.severity - (inj.treated ? 0.055 : 0.016) * (0.5 + a.health * 0.8), 0, 1);
      a.body.injuries = a.body.injuries.filter(i => i.severity > 0.03);
      for (const p of Object.keys(a.body.parts) as Part[]) a.body.parts[p] = clamp(a.body.parts[p] + 0.02, 0, 1);
      if (a.health < 0.4 && this.rng.chance(0.02)) { injure(a, 'fiebre', 'torso', this.rng.range(0.15, 0.35), this.day); remember(a, this.tick, 'Caí enfermo', 0.6); }

      // el tiempo apaga los sentimientos
      for (const o of a.op.values()) { o.aff *= 0.9985; o.fear *= 0.995; o.trust *= 0.999; }
      a.fame *= 0.999;
      if (a.grudge && this.rng.chance(0.02) && opinion(a, a.grudge).aff > -0.3) a.grudge = 0;

      // vejez
      const y = ageYears(a);
      if (a.ageDays > a.maxAge * 0.82 && this.rng.chance(0.004 * (1 + (a.ageDays / a.maxAge - 0.82) * 14))) this.kill(a, 'vejez');
      else if (y > 12 && a.needs.hambre > 0.97 && this.rng.chance(0.08)) this.kill(a, 'hambre');
      // huérfanos
      if (y < 15 && !a.home) {
        const m = this.byId(a.parents[1] ?? 0);
        if (!m || !m.alive) {
          const foster = this.agents.find(b => b.alive && isAdult(b) && b.home && (b.op.get(a.id)?.aff ?? 0) > 0.2);
          if (foster) { a.home = foster.home; remember(a, this.tick, `${foster.name} me acogió`, 0.8, foster.id); nudge(a, foster.id, { aff: 0.3, trust: 0.3 }); }
        }
      }
    }

    // la vida encuentra su camino: parejas con casa y comida tienen hijos
    for (const m of this.agents) {
      if (!m.alive || m.sex !== 'f' || !m.partner || !m.home) continue;
      const y = ageYears(m);
      if (y < 17 || y > 43) continue;
      if (this.tick - m.lastBaby < TICKS_PER_DAY * DAYS_PER_YEAR * 2.2) continue;
      const p = this.byId(m.partner);
      if (!p || !p.alive) continue;
      const home = this.structById(m.home);
      const st = home ? home.stock : {};
      const food = (m.inv.pan ?? 0) + (m.inv.baya ?? 0) * 0.3 + (st.pan ?? 0) + (st.baya ?? 0) * 0.3 + (st.grano ?? 0) * 0.2;
      if (food < 1 || m.health < 0.5 || this.living() >= this.maxPop) continue;
      if (this.rng.chance(0.02)) this.birth(m, p);
    }

    // mercado: el comercio acuña moneda
    for (const st of this.structs) {
      if (!st.built) continue;
      const own = this.byId(st.owner);
      if (st.kind === 'mercado' && own && own.alive) own.coins += 6;
      if (st.kind === 'granja' && st.built && this.rng.chance(0.5)) add(st.stock, 'grano', 1);
    }

    soc.advancePlots(this);
    soc.maybeScheduleElection(this);
    if (this.day % 2 === 0) soc.recomputeStatus(this);
    this.updateEra();

    // forasteros: la noticia de la isla corre
    if (this.era >= 3 && this.living() < this.maxPop && this.rng.chance(0.05)) {
      const spot = this.findSpot(this.town.x, this.town.z, 4) ?? this.town;
      const a = makeAgent(this.rng, this.tick, spot.x, spot.z, this.world.heightAt(spot.x, spot.z));
      a.coins = this.rng.int(2, 14);
      for (const k of KNOW_LIST) if (this.rng.chance(0.25)) a.know.add(k);
      this.agents.push(a); this.idx.set(a.id, a);
      this.log(`Llega ${a.name} ${a.house} desde el mar`, 'social');
    }
    // la crónica no guarda a los muertos para siempre
    if (this.agents.length > 420) this.agents = this.agents.filter(a => a.alive || this.tick - a.deathTick < TICKS_PER_DAY * 120);
  }

  private updateEra() {
    const b = (k: SKind) => this.structs.some(s => s.kind === k && s.built);
    const n = (k: SKind) => this.structs.filter(s => s.kind === k && s.built).length;
    let e = 0;
    if (n('choza') >= 3) e = 1;
    if (e === 1 && b('taller')) e = 2;
    if (e === 2 && (b('granja') || b('panaderia'))) e = 3;
    if (e === 3 && b('mercado')) e = 4;
    if (e === 4 && this.gov.president) e = 5;
    if (e === 5 && b('monumento') && this.living() >= 50) e = 6;
    if (e > this.era) {
      this.era = e;
      this.log(`— EDAD DE ${ERAS[e].toUpperCase()} —`, 'epic');
    }
  }
}
