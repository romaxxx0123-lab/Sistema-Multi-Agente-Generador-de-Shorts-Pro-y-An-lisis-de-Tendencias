/**
 * «Puesta en escena» de la tripulación para la portada y la intro: junta a los gatitos en un corro
 * sobre la cubierta, mirando a la cámara, y al acabar los devuelve EXACTAMENTE a donde estaban
 * (posición, orientación, actividad, tarea y camino). Solo se usa con la partida parada (portada o
 * intro en pausa): la simulación no avanza mientras dura, así que no cambia nada del juego.
 *
 * También el clima de la intro: «Tras la gran tormenta…» con cielo gris y lluvia que amaina, y al
 * acabar se devuelve el tiempo que había (solo cambian valores visuales; la partida está en pausa).
 */
import { cellAtPoint } from '../sim/ship';
import type { Simulation } from '../sim/Simulation';
import type { NpcState, WeatherState } from '../sim/types';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Lo que había antes de juntar a los gatitos (para devolverlos a su sitio). */
export interface StagedCats {
  saved: { n: NpcState; pos: Vec3; yaw: number; activity: NpcState['activity']; task: NpcState['task']; path: NpcState['path'] }[];
}

/** ¿Está despejado este punto (al aire libre o fuera del barco)? */
export function clearAt(sim: Simulation, x: number, y: number, z: number): boolean {
  try {
    return !cellAtPoint(sim.layout, x, y, z)?.indoor;
  } catch {
    return false;
  }
}

/**
 * Sitio para el corro y dirección despejada para la cámara: el primer punto al aire libre (el
 * jugador, luego los gatitos) con `dist` metros despejados en alguna de ocho direcciones.
 */
export function groupSpot(sim: Simulation, dist = 6): { spot: Vec3; dir: { x: number; z: number } } | null {
  const cands = [sim.state.player.pos, ...sim.state.npcs.map((n) => n.pos)];
  for (const c of cands) {
    if (!clearAt(sim, c.x, c.y + 0.5, c.z)) continue;
    for (const k of [1, 7, 2, 6, 0, 3, 5, 4]) {
      const a = (k * Math.PI) / 4;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      let ok = true;
      for (let r = 1; r <= dist; r += 1) {
        if (!clearAt(sim, c.x + dx * r, c.y + 1.2, c.z + dz * r) || !clearAt(sim, c.x + dx * r, c.y + 1.2 + r * 0.45, c.z + dz * r)) {
          ok = false;
          break;
        }
      }
      // Los lados del corro también despejados (que nadie quede dentro de una pared).
      for (const s of [-1.3, 1.3]) if (ok && !clearAt(sim, c.x - dz * s, c.y + 0.6, c.z + dx * s)) ok = false;
      if (ok) return { spot: { x: c.x, y: c.y, z: c.z }, dir: { x: dx, z: dz } };
    }
  }
  return null;
}

/** Orientación (yaw) para mirar desde `from` hacia `to` (convención de los personajes: −Z delante). */
export function yawTowards(from: { x: number; z: number }, to: { x: number; z: number }): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}

/**
 * Junta hasta `max` gatitos en fila suave alrededor de `spot`, de cara a `camAt`. Devuelve lo que
 * había para `unstageCats`.
 */
export function stageCats(sim: Simulation, spot: Vec3, camAt: { x: number; z: number }, max = 4): StagedCats {
  const npcs = sim.state.npcs.slice(0, max);
  const saved: StagedCats['saved'] = npcs.map((n) => ({ n, pos: { ...n.pos }, yaw: n.yaw, activity: n.activity, task: n.task, path: n.path }));
  // Perpendicular a la cámara: el corro se abre a lo ancho del encuadre.
  const fx = camAt.x - spot.x;
  const fz = camAt.z - spot.z;
  const len = Math.hypot(fx, fz) || 1;
  const px = -fz / len;
  const pz = fx / len;
  const gap = 1.05;
  npcs.forEach((n, i) => {
    const k = i - (npcs.length - 1) / 2;
    // Un poco en arco (los de los lados, algo más atrás) para que no tapen unos a otros.
    const back = Math.abs(k) * 0.35;
    const x = spot.x + px * k * gap - (fx / len) * back;
    const z = spot.z + pz * k * gap - (fz / len) * back;
    n.pos = { x, y: spot.y, z };
    n.yaw = yawTowards({ x, z }, camAt);
    n.activity = 'idle';
    n.task = null;
    n.path = [];
  });
  return { saved };
}

/** Devuelve a cada gatito a donde estaba antes de `stageCats`. */
export function unstageCats(st: StagedCats | null): void {
  if (!st) return;
  for (const s of st.saved) {
    s.n.pos = s.pos;
    s.n.yaw = s.yaw;
    s.n.activity = s.activity;
    s.n.task = s.task;
    s.n.path = s.path;
  }
}

/** Valores visuales del clima que toca la intro (y que se devuelven al acabar). */
export const WEATHER_LOOK_KEYS = ['cloudiness', 'rain', 'fog', 'wind', 'waveHeight'] as const;
export type WeatherLook = Pick<WeatherState, (typeof WEATHER_LOOK_KEYS)[number]>;

export function weatherLook(w: WeatherState): WeatherLook {
  return { cloudiness: w.cloudiness, rain: w.rain, fog: w.fog, wind: w.wind, waveHeight: w.waveHeight };
}

export function applyWeatherLook(w: WeatherState, look: WeatherLook): void {
  for (const k of WEATHER_LOOK_KEYS) w[k] = look[k];
}

/** Aspecto de la tormenta que amaina (inicio de la intro), del nublado y mezcla lineal entre dos. */
export const STORM_LOOK: WeatherLook = { cloudiness: 1, rain: 0.9, fog: 0.3, wind: 0.85, waveHeight: 1.8 };
export const DRIZZLE_LOOK: WeatherLook = { cloudiness: 0.88, rain: 0.3, fog: 0.22, wind: 0.6, waveHeight: 1.2 };
export const OVERCAST_LOOK: WeatherLook = { cloudiness: 0.72, rain: 0, fog: 0.12, wind: 0.45, waveHeight: 0.9 };

export function mixLook(a: WeatherLook, b: WeatherLook, t: number): WeatherLook {
  const k = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  return {
    cloudiness: a.cloudiness + (b.cloudiness - a.cloudiness) * k,
    rain: a.rain + (b.rain - a.rain) * k,
    fog: a.fog + (b.fog - a.fog) * k,
    wind: a.wind + (b.wind - a.wind) * k,
    waveHeight: a.waveHeight + (b.waveHeight - a.waveHeight) * k,
  };
}

/**
 * Clima de la intro según el plano y su avance (0..1): tormenta que amaina a llovizna en el primero,
 * llovizna a nublado en el segundo y, del tercero al final, de nublado al tiempo real de la partida.
 */
export function introWeather(shot: number, k: number, real: WeatherLook): WeatherLook {
  if (shot <= 0) return mixLook(STORM_LOOK, DRIZZLE_LOOK, k);
  if (shot === 1) return mixLook(DRIZZLE_LOOK, OVERCAST_LOOK, k);
  // Del tercer plano al último, poco a poco hacia el tiempo de verdad.
  const t = Math.min(1, (shot - 2 + k) / 2);
  return mixLook(OVERCAST_LOOK, real, t);
}
