// Los dones de la isla: lo único que puede hacer el jugador. No da órdenes: cambia las circunstancias (llueve, se
// cargan de frutos los arbustos, alguien tiene un momento de lucidez, el mar trae a alguien, cae un rayo) y cada
// habitante reacciona por su cuenta, como reaccionaría a cualquier cosa que le pasa.
// También acá vive el tiempo (la lluvia natural): el don de la lluvia sólo la llama.
import type { Sim } from './sim';
import { Agent, feel, remember, ageYears } from './agent';
import { clamp, dist, TICKS_PER_DAY } from './core';
import { BUILD } from './economy';
import * as ev from './events';
import * as cg from './cognition';

export type PowerId = 'lluvia' | 'frutos' | 'inspirar' | 'naufrago' | 'rayo';
export interface Power { id: PowerId; name: string; cost: number; target: 'nada' | 'lugar' | 'alma'; hint: string; aim: string; }
export const POWERS: Power[] = [
  { id: 'lluvia', name: 'Lluvia', cost: 30, target: 'nada', aim: '',
    hint: 'Llueve unas horas: reverdece lo comido, se apagan los fuegos y la tierra rinde más unos días.' },
  { id: 'frutos', name: 'Frutos', cost: 25, target: 'lugar', aim: 'Elegí dónde se cargan de frutos los arbustos',
    hint: 'Los arbustos de un lugar amanecen cargados de bayas.' },
  { id: 'inspirar', name: 'Inspirar', cost: 20, target: 'alma', aim: 'Elegí a quién inspirar',
    hint: 'Alguien siente de golpe que puede con todo: descubre algo, entiende lo que aprendía o se le afina la mano.' },
  { id: 'naufrago', name: 'Náufrago', cost: 45, target: 'nada', aim: '',
    hint: 'El mar trae a alguien a la playa. Si lo ayudan o no, lo deciden ellos.' },
  { id: 'rayo', name: 'Rayo', cost: 35, target: 'lugar', aim: 'Elegí dónde cae el rayo',
    hint: 'Cae un rayo: parte un árbol o prende una casa de madera. Ellos verán si apagan el fuego.' },
];
export const powerById = (id: PowerId) => POWERS.find(p => p.id === id)!;

/** «del bosque del norte», «de la costa del este». */
const de = (place: string) => (place.startsWith('el ') ? `del ${place.slice(3)}` : `de ${place}`);
const en = (place: string) => `en ${place}`;

/** Usa un don. Devuelve null si salió, o por qué no se pudo (y entonces no cuesta nada). */
export function cast(s: Sim, id: PowerId, x = 0, z = 0, who = 0): string | null {
  switch (id) {
    case 'lluvia': return rain(s, false);
    case 'frutos': return bounty(s, x, z);
    case 'inspirar': return inspire(s, s.byId(who));
    case 'naufrago': return castaway(s);
    case 'rayo': return lightning(s, x, z);
  }
}

// ------------------------------------------------------------------ la lluvia
export function rain(s: Sim, natural: boolean): string | null {
  const w = s.weather;
  if (w.until > s.tick) return 'Ya está lloviendo';
  w.until = s.tick + (natural ? s.rng.int(8, 22) : 20);
  w.natural = natural;
  if (!natural) {
    s.log('El cielo se cierra sobre la isla: llueve', 'isla');
    s.emit('lluvia', s.town.x, s.town.z, 'Lluvia');
  }
  return null;
}

/** Cada cuarto de hora: la lluvia empieza y termina de a poco; mientras llueve, crece lo verde, se apagan los
 *  fuegos y nadie pasa sed. A veces llueve sola (más o menos una vez por semana). */
export function tickWeather(s: Sim) {
  const w = s.weather;
  if (w.until <= s.tick && s.tick - s.rainedAt > TICKS_PER_DAY * 2 && s.rng.chance(0.15 / TICKS_PER_DAY)) rain(s, true);
  const want = w.until > s.tick;
  w.rain = clamp(w.rain + (want ? 0.25 : -0.2), 0, 1);
  if (w.rain > 0.3) {
    s.rainedAt = s.tick;
    if (!w.was) {
      w.was = true;
      for (const a of s.agents) if (a.alive && ageYears(a) >= 4 && s.rng.chance(0.25)) cg.think(a, s, ageYears(a) < 13 ? '¡Llueve!' : 'Se largó a llover.');
    }
    if (s.tick % 2 === 0) s.world.regrow(s.rng);                     // la lluvia hace crecer lo verde
    for (const f of s.fires) if (!f.done) ev.douse(s, f, 0.09 * w.rain);
    for (const a of s.agents) if (a.alive && a.needs.sed > 0.15) a.needs.sed = Math.max(0.15, a.needs.sed - 0.012 * w.rain);
  } else if (w.was && w.rain === 0) {
    w.was = false;
    if (!w.natural) { s.log('Escampa: la isla huele a tierra mojada', 'isla'); s.emit('escampa', s.town.x, s.town.z, 'Escampa'); }
  }
}

// ------------------------------------------------------------------ los frutos
function bounty(s: Sim, x: number, z: number): string | null {
  let n = 0;
  for (const r of s.world.res) {
    if ((r.kind !== 'arbusto' && r.kind !== 'hierba') || r.cleared || dist(r.x, r.z, x, z) > 14) continue;
    r.amount = r.max; r.dead = false;
    if (r.kind === 'arbusto') n++;
  }
  if (!n) return 'No hay arbustos ahí';
  const place = s.placeName(x, z);
  s.log(`Los arbustos ${de(place)} amanecen cargados de bayas`, 'isla');
  s.emit('frutos', x, z, 'Frutos');
  for (const a of s.agentsNear(x, z, 26)) {
    if (ageYears(a) < 4) continue;
    feel(a, 'alegria', 0.15, 'los arbustos se cargaron de bayas');
    remember(a, s.tick, 'Los arbustos se cargaron de bayas de un día para otro', 0.4);
  }
  return null;
}

// ------------------------------------------------------------------ la inspiración
function inspire(s: Sim, a: Agent | undefined): string | null {
  if (!a || !a.alive) return 'Elegí a una persona';
  if (ageYears(a) < 6) return 'Es muy chico todavía';
  s.log(`${a.name} siente de golpe que puede con todo`, 'isla');
  const what = s.inspire(a);
  feel(a, 'esperanza', 0.45, 'sintió de golpe que podía con todo');
  feel(a, 'alegria', 0.25, 'tuvo un momento de lucidez');
  remember(a, s.tick, 'Un día se me abrió la cabeza: de golpe entendí cosas que antes no', 0.7);
  cg.think(a, s, what.startsWith('descubre') ? '¡Se me ocurrió algo que nadie pensó!' : what.startsWith('adelanta') ? '¡Ya sé cómo seguir con lo que estamos investigando!'
    : what.startsWith('entiende') ? 'Ahora sí lo entiendo.' : 'Hoy me sale todo.');
  s.emit('inspira', a.x, a.z, a.name, a.id);
  return null;
}

// ------------------------------------------------------------------ el náufrago
function castaway(s: Sim): string | null {
  if (s.living() >= s.maxPop) return 'La isla ya está llena';
  const n = s.castaways.length;
  ev.spawnCastaway(s);
  if (s.castaways.length === n) return 'El mar no encuentra una playa';
  return null;
}

// ------------------------------------------------------------------ el rayo
function lightning(s: Sim, x: number, z: number): string | null {
  let hx = x, hz = z, what = '';
  const st = s.structs.filter(q => q.built && dist(q.x, q.z, x, z) < 6).sort((p, q) => dist(p.x, p.z, x, z) - dist(q.x, q.z, x, z))[0];
  if (st) {
    hx = st.x; hz = st.z;
    const o = s.byId(st.owner);
    const la = st.kind === 'choza' || BUILD[st.kind].fem ? 'la' : 'el';
    const name = st.kind === 'choza' ? `la casa${o ? ` de ${o.name}` : ''}` : `${la} ${BUILD[st.kind].label.toLowerCase()}${o ? ` de ${o.name}` : ''}`;
    if (ev.flammable(s, st)) { ev.startFire(s, st, 'un rayo'); what = `Un rayo cae sobre ${name}: se prende fuego`; }
    else what = `Un rayo cae sobre ${name}: la piedra aguanta`;
  } else {
    const tree = s.world.res.filter(r => r.kind === 'arbol' && !r.dead && !r.cleared && dist(r.x, r.z, x, z) < 7)
      .sort((p, q) => dist(p.x, p.z, x, z) - dist(q.x, q.z, x, z))[0];
    if (tree) { hx = tree.x; hz = tree.z; tree.amount = 0; tree.dead = true; what = `Un rayo parte un árbol ${en(s.placeName(hx, hz))}`; }
    else what = `Cae un rayo ${en(s.placeName(x, z))}`;
  }
  s.log(what, 'isla');
  s.emit('rayo', hx, hz, 'Rayo');
  for (const a of s.agentsNear(hx, hz, 20)) {
    if (ev.noThink(a)) continue;
    a.needs.miedo = clamp(a.needs.miedo + (dist(a.x, a.z, hx, hz) < 8 ? 0.5 : 0.25), 0, 1);
    feel(a, 'inquietud', 0.3, 'cayó un rayo cerca');
    if (dist(a.x, a.z, hx, hz) < 10) remember(a, s.tick, 'Cayó un rayo a unos pasos de donde estaba', 0.6);
  }
  return null;
}
