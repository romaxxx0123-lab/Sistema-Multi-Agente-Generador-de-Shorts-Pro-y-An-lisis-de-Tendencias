// El mundo: isla, relieve, agua y recursos naturales.
import { MAP, TILE, WORLD, RNG, clamp, lerp, fbm, dist } from './core';

export type ResKind = 'arbol' | 'roca' | 'arbusto' | 'hierba' | 'barro' | 'arena' | 'cueva' | 'pesca';
export interface Res {
  id: number; kind: ResKind; x: number; z: number; y: number;
  amount: number; max: number; scale: number; variant: number; dead: boolean; rot?: number;
  cleared?: boolean;            // talado para hacer sitio: no vuelve a crecer
}

export const WATER_LEVEL = 0;

const DI8 = [1, -1, 0, 0, 1, 1, -1, -1], DJ8 = [0, 0, 1, -1, 1, -1, 1, -1];

export class World {
  rng: RNG;
  seed: number;
  heights: Float32Array;          // (MAP+1)^2
  res: Res[] = [];
  private grid: Map<number, Res[]> = new Map();
  private cell = 8;
  nextId = 1;
  noGrow: { x: number; z: number; r: number }[] = [];   // claros del pueblo: el bosque no vuelve
  /** El suelo pisado: por donde se camina seguido se abre un sendero (una casilla por unidad de mundo). */
  static readonly WEAR = WORLD;
  wear = new Float32Array(WORLD * WORLD);
  /** Un paso: gasta un poco el suelo donde se pisa (repartido entre las cuatro casillas vecinas, para que el sendero sea parejo). */
  tread(x: number, z: number) {
    const N = World.WEAR, fx = x + WORLD / 2 - 0.5, fz = z + WORLD / 2 - 0.5;
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    if (i < 0 || j < 0 || i >= N - 1 || j >= N - 1) return;
    const w = this.wear, k = 0.004, a = j * N + i;
    w[a] += k * (1 - tx) * (1 - tz) * (1 - w[a]); w[a + 1] += k * tx * (1 - tz) * (1 - w[a + 1]);
    w[a + N] += k * (1 - tx) * tz * (1 - w[a + N]); w[a + N + 1] += k * tx * tz * (1 - w[a + N + 1]);
  }
  /** Cada día, lo que no se pisa vuelve a crecer de a poco. */
  fadeWear() { const w = this.wear; for (let k = 0; k < w.length; k++) if (w[k] > 0.001) w[k] *= 0.99; else w[k] = 0; }
  nav!: Uint8Array;            // 1 = transitable
  comp!: Int32Array;           // componente conexa por casilla
  mainComp = 0;
  private g!: Float32Array; private came!: Int32Array; private stamp!: Int32Array; private shut!: Int32Array; private gen = 0;
  private heap!: Int32Array; private heapK!: Float32Array; private hn = 0;
  drinkFrom!: Int32Array;      // casilla de orilla a la que ir desde aquí
  drinkDist!: Float32Array;    // pasos hasta beber

  constructor(seed: number) {
    this.seed = seed;
    this.rng = new RNG(seed ^ 0x9e3779b9);
    this.heights = new Float32Array((MAP + 1) * (MAP + 1));
    this.generate();
    this.buildNav();
    // de entrada: barro en las orillas, arenales y cuevas en la montaña (a pedido sólo si faltara)
    for (const k of ['barro', 'arena', 'cueva'] as ResKind[]) this.ensure(k);
  }

  private generate() {
    const n = MAP + 1;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const nx = (i / MAP) * 2 - 1, nz = (j / MAP) * 2 - 1;
        const r = Math.hypot(nx, nz);
        const mask = clamp(1.25 - r * r * 1.45, 0, 1);
        let e = fbm(i / 13, j / 13, this.seed, 5);
        const ridge = 1 - Math.abs(fbm(i / 26, j / 26, this.seed + 404, 3) * 2 - 1);
        e = e * 0.78 + ridge * 0.34;
        let h = (e * mask - 0.26) * 46;
        if (h < 0) h *= 0.45;                      // fondos suaves
        this.heights[j * n + i] = h;
      }
    }
    this.scatter();
  }

  private scatter() {
    const r = this.rng;
    const tries = 11000;
    for (let k = 0; k < tries; k++) {
      const x = r.range(-WORLD / 2 + 6, WORLD / 2 - 6);
      const z = r.range(-WORLD / 2 + 6, WORLD / 2 - 6);
      const y = this.heightAt(x, z);
      if (y < 0.7 || y > 28) continue;
      const slope = this.slopeAt(x, z);
      const wet = fbm(x / 40 + 10, z / 40 + 10, this.seed + 77, 3);
      let kind: ResKind | null = null;
      if (y > 21 || slope > 0.58) kind = r.chance(0.45) ? 'roca' : null;
      else if (wet > 0.46) kind = r.chance(0.6) ? 'arbol' : (r.chance(0.6) ? 'arbusto' : 'hierba');
      else if (wet > 0.33) kind = r.chance(0.4) ? 'arbol' : (r.chance(0.55) ? 'arbusto' : (r.chance(0.5) ? 'hierba' : 'roca'));
      else kind = r.chance(0.42) ? 'arbusto' : (r.chance(0.35) ? 'hierba' : (r.chance(0.4) ? 'roca' : null));
      if (!kind) continue;
      const minD = kind === 'arbol' ? 2.4 : kind === 'roca' ? 5 : 1.8;
      if (this.near(x, z, minD)) continue;
      const max = kind === 'arbol' ? 34 : kind === 'roca' ? 48 : kind === 'arbusto' ? 18 : 10;
      const res: Res = {
        id: this.nextId++, kind, x, z, y, amount: max, max,
        scale: r.range(0.75, 1.35), variant: r.int(0, 2), dead: false,
      };
      this.res.push(res);
      this.put(res);
    }
  }

  // ------------------------------------------------------------ navegación
  tileOf(x: number, z: number): number {
    const i = Math.floor((x + WORLD / 2) / TILE), j = Math.floor((z + WORLD / 2) / TILE);
    if (i < 0 || j < 0 || i >= MAP || j >= MAP) return -1;
    return j * MAP + i;
  }
  tileCenter(t: number): { x: number; z: number } {
    const i = t % MAP, j = Math.floor(t / MAP);
    return { x: (i + 0.5) * TILE - WORLD / 2, z: (j + 0.5) * TILE - WORLD / 2 };
  }
  compAt(x: number, z: number): number { const t = this.tileOf(x, z); return t < 0 ? -1 : this.comp[t]; }
  navAt(x: number, z: number): boolean { const t = this.tileOf(x, z); return t >= 0 && this.nav[t] === 1; }

  buildNav() {
    const n = MAP * MAP;
    this.nav = new Uint8Array(n);
    this.comp = new Int32Array(n).fill(-1);
    for (let t = 0; t < n; t++) {
      const c = this.tileCenter(t);
      const h = this.heightAt(c.x, c.z);
      this.nav[t] = (h > WATER_LEVEL + 0.3 && this.slopeAt(c.x, c.z) < 0.8) ? 1 : 0;
    }
    // componentes conexas: nadie intenta ir a donde no se puede llegar
    const q = new Int32Array(n);
    let cid = 0, bestSize = 0;
    for (let t0 = 0; t0 < n; t0++) {
      if (this.nav[t0] !== 1 || this.comp[t0] >= 0) continue;
      let head = 0, tail = 0, size = 0;
      q[tail++] = t0; this.comp[t0] = cid;
      while (head < tail) {
        const t = q[head++]; size++;
        const i = t % MAP, j = (t - (t % MAP)) / MAP;
        for (let k = 0; k < 4; k++) {
          const ni = i + (k === 0 ? 1 : k === 1 ? -1 : 0), nj = j + (k === 2 ? 1 : k === 3 ? -1 : 0);
          if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP) continue;
          const nt = nj * MAP + ni;
          if (this.nav[nt] !== 1 || this.comp[nt] >= 0) continue;
          this.comp[nt] = cid; q[tail++] = nt;
        }
      }
      if (size > bestSize) { bestSize = size; this.mainComp = cid; }
      cid++;
    }
    this.g = new Float32Array(n); this.came = new Int32Array(n); this.stamp = new Int32Array(n); this.shut = new Int32Array(n);
    this.heap = new Int32Array(n * 8 + 1); this.heapK = new Float32Array(n * 8 + 1);
    this.buildDrinkField();
    this.buildTravel();
    this.buildLandmarks();
  }

  // ------------------------------------------------------- referencias del caminante
  /** Lo que cuesta de verdad (rodeos y cuestas incluidos) llegar a cada casilla desde unos pocos puntos alejados entre
   *  sí, que se calcula una sola vez al nacer la isla. Con eso el buscador de caminos sabe cuánto falta COMO MÍNIMO
   *  (desigualdad del triángulo) y no tantea cada ladera en vano: los caminos salen iguales de buenos, pero se
   *  encuentran abriendo muchas menos casillas. */
  private lm: Float32Array[] = [];
  private lmAct = new Int32Array(4); private lmGoal = new Float32Array(4);
  private dijkstra(src: number): Float32Array {
    const n = MAP * MAP, out = new Float32Array(n).fill(Infinity);
    this.hn = 0; out[src] = 0; this.push(src, 0);
    while (this.hn > 0) {
      const k0 = this.heapK[1], t = this.pop();
      if (k0 > out[t]) continue;   // entrada vieja: ya se llegó por menos
      const i = t % MAP, j = (t - i) / MAP, hc = this.heights[j * (MAP + 1) + i];
      for (let k = 0; k < 8; k++) {
        const di = DI8[k], dj = DJ8[k], ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP) continue;
        const nt = nj * MAP + ni;
        if (this.nav[nt] !== 1) continue;
        if (di && dj && (this.nav[j * MAP + ni] !== 1 || this.nav[nj * MAP + i] !== 1)) continue;
        const nd = out[t] + (di && dj ? 1.41 : 1) + Math.abs(this.heights[nj * (MAP + 1) + ni] - hc) * 0.22;
        if (nd < out[nt]) { out[nt] = nd; this.push(nt, nd); }
      }
    }
    return out;
  }
  private buildLandmarks(count = 10) {
    const n = MAP * MAP;
    let first = -1;
    for (let t = 0; t < n && first < 0; t++) if (this.nav[t] === 1 && this.comp[t] === this.mainComp) first = t;
    if (first < 0) return;
    // el primero, lo más lejos posible de un lugar cualquiera; cada siguiente, lo más lejos de todos los anteriores
    const near = this.dijkstra(first);
    const farthest = (d: Float32Array) => { let best = -1, bv = -1; for (let t = 0; t < n; t++) if (d[t] < Infinity && d[t] > bv) { bv = d[t]; best = t; } return best; };
    let next = farthest(near);
    near.fill(Infinity);
    for (let k = 0; k < count && next >= 0; k++) {
      const d = this.dijkstra(next);
      this.lm.push(d);
      for (let t = 0; t < n; t++) if (d[t] < near[t]) near[t] = d[t];
      next = farthest(near);
      if (next >= 0 && near[next] < 6) break;   // isla chica: ya no hay rincones lejos
    }
  }

  // --------------------------------------------------------- mapa mental
  /** Cuánto se camina de verdad entre dos zonas de la isla, rodeando lagos y barrancos. Se calcula una vez al nacer
   *  la isla (por zonas de 4×4 casillas) y es lo que la gente "sabe" de su tierra al decidir adónde ir. */
  private regionTile!: Int32Array; private travelT!: Float32Array; private regionsPerSide = 0;
  private buildTravel() {
    const RG = 4, R = Math.ceil(MAP / RG), nR = R * R, n = MAP * MAP;
    this.regionsPerSide = R;
    this.regionTile = new Int32Array(nR).fill(-1);
    for (let rj = 0; rj < R; rj++) for (let ri = 0; ri < R; ri++) {
      let best = -1, bd = Infinity;
      for (let j = rj * RG; j < Math.min(MAP, (rj + 1) * RG); j++) for (let i = ri * RG; i < Math.min(MAP, (ri + 1) * RG); i++) {
        const t = j * MAP + i;
        if (this.nav[t] !== 1 || this.comp[t] !== this.mainComp) continue;
        const d = (i - ri * RG - RG / 2) ** 2 + (j - rj * RG - RG / 2) ** 2;
        if (d < bd) { bd = d; best = t; }
      }
      this.regionTile[rj * R + ri] = best;
    }
    this.travelT = new Float32Array(nR * nR).fill(Infinity);
    const d4 = new Int32Array(n), d8 = new Int32Array(n), q = new Int32Array(n);
    const bfs = (src: number, out: Int32Array, diag: boolean) => {
      out.fill(-1); let head = 0, tail = 0; q[tail++] = src; out[src] = 0;
      while (head < tail) {
        const t = q[head++]; const i = t % MAP, j = (t - i) / MAP;
        for (let k = 0; k < (diag ? 8 : 4); k++) {
          const ni = i + [1, -1, 0, 0, 1, 1, -1, -1][k], nj = j + [0, 0, 1, -1, 1, -1, 1, -1][k];
          if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP) continue;
          const nt = nj * MAP + ni;
          if (this.nav[nt] !== 1 || out[nt] >= 0) continue;
          out[nt] = out[t] + 1; q[tail++] = nt;
        }
      }
    };
    for (let a = 0; a < nR; a++) {
      const src = this.regionTile[a]; if (src < 0) continue;
      bfs(src, d4, false); bfs(src, d8, true);
      for (let b = 0; b < nR; b++) {
        const t = this.regionTile[b]; if (t < 0 || d4[t] < 0) continue;
        this.travelT[a * nR + b] = (d4[t] + d8[t]) / 2 * TILE * 1.04;   // entre el paso en cruz y el diagonal: casi la línea real
      }
    }
  }
  private regionAt(x: number, z: number): number {
    const i = Math.floor((x + WORLD / 2) / TILE), j = Math.floor((z + WORLD / 2) / TILE);
    if (i < 0 || j < 0 || i >= MAP || j >= MAP) return -1;
    const r = Math.floor(j / 4) * this.regionsPerSide + Math.floor(i / 4);
    return this.regionTile[r] >= 0 ? r : -1;
  }
  /** Distancia a pie (no en línea recta) entre dos puntos, según el mapa mental. */
  travel(x1: number, z1: number, x2: number, z2: number): number {
    const d = dist(x1, z1, x2, z2);
    if (d < 9) return d;
    const r1 = this.regionAt(x1, z1), r2 = this.regionAt(x2, z2);
    if (r1 < 0 || r2 < 0) return d;
    const t = this.travelT[r1 * this.regionsPerSide * this.regionsPerSide + r2];
    return t === Infinity ? d * 3 : Math.max(d, t);
  }

  /** Para cada casilla transitable, a qué orilla ir a beber (garantiza que hay camino). */
  private buildDrinkField() {
    const n = MAP * MAP;
    this.drinkFrom = new Int32Array(n).fill(-1);
    this.drinkDist = new Float32Array(n).fill(Infinity);
    const q = new Int32Array(n * 2);
    let head = 0, tail = 0;
    for (let t = 0; t < n; t++) {
      if (this.nav[t] !== 1) continue;
      const i = t % MAP, j = (t - i) / MAP;
      let shore = false;
      for (let k = 0; k < 4 && !shore; k++) {
        const ni = i + (k === 0 ? 1 : k === 1 ? -1 : 0), nj = j + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP) continue;
        const c = this.tileCenter(nj * MAP + ni);
        if (this.heightAt(c.x, c.z) < WATER_LEVEL + 0.1) shore = true;
      }
      if (shore) { this.drinkFrom[t] = t; this.drinkDist[t] = 0; q[tail++] = t; }
    }
    while (head < tail) {
      const t = q[head++];
      const i = t % MAP, j = (t - i) / MAP;
      for (let k = 0; k < 4; k++) {
        const ni = i + (k === 0 ? 1 : k === 1 ? -1 : 0), nj = j + (k === 2 ? 1 : k === 3 ? -1 : 0);
        if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP) continue;
        const nt = nj * MAP + ni;
        if (this.nav[nt] !== 1 || this.drinkDist[nt] < Infinity) continue;
        this.drinkDist[nt] = this.drinkDist[t] + 1;
        this.drinkFrom[nt] = this.drinkFrom[t];
        q[tail++] = nt;
      }
    }
  }

  private push(t: number, k: number) {
    let i = ++this.hn;
    this.heap[i] = t; this.heapK[i] = k;
    while (i > 1) {
      const p = i >> 1;
      if (this.heapK[p] <= this.heapK[i]) break;
      const tt = this.heap[p]; this.heap[p] = this.heap[i]; this.heap[i] = tt;
      const kk = this.heapK[p]; this.heapK[p] = this.heapK[i]; this.heapK[i] = kk;
      i = p;
    }
  }
  private pop(): number {
    const top = this.heap[1];
    this.heap[1] = this.heap[this.hn]; this.heapK[1] = this.heapK[this.hn]; this.hn--;
    let i = 1;
    for (;;) {
      const l = i << 1, r = l + 1;
      let m = i;
      if (l <= this.hn && this.heapK[l] < this.heapK[m]) m = l;
      if (r <= this.hn && this.heapK[r] < this.heapK[m]) m = r;
      if (m === i) break;
      const tt = this.heap[m]; this.heap[m] = this.heap[i]; this.heap[i] = tt;
      const kk = this.heapK[m]; this.heapK[m] = this.heapK[i]; this.heapK[i] = kk;
      i = m;
    }
    return top;
  }

  /** Los caminos ya hechos, de casilla a casilla: el terreno no cambia, así que la casa-taller de todos los días no se
   *  vuelve a buscar. Se guardan en dos tandas: cuando la nueva se llena, la anterior (lo que nadie volvió a usar) se olvida. */
  private pcache = new Map<number, { x: number; z: number }[] | null>();
  private pold = new Map<number, { x: number; z: number }[] | null>();     // la tanda anterior: lo que se sigue usando, pasa a la nueva
  /** A* por casillas. Devuelve puntos de paso, o null si no hay camino. */
  path(ax: number, az: number, bx: number, bz: number): { x: number; z: number }[] | null {
    const t0 = this.tileOf(ax, az), t1 = this.tileOf(bx, bz);
    if (t0 < 0 || t1 < 0) return this.search(ax, az, bx, bz);
    if (this.nav[t0] === 1 && this.nav[t1] === 1 && this.clearLine(ax, az, bx, bz)) return [{ x: bx, z: bz }];   // a la vista: derecho
    const key = t0 * MAP * MAP + t1;
    let way = this.pcache.get(key);
    if (way === undefined) {
      way = this.pold.get(key);
      if (way === undefined) { const p = this.search(ax, az, bx, bz); way = p ? p.slice(0, -1) : null; }   // sin el punto exacto de llegada
      if (this.pcache.size >= 8000) { this.pold = this.pcache; this.pcache = new Map(); }               // tanda llena: la vieja se olvida
      this.pcache.set(key, way);
    }
    if (!way) return null;
    const out = way.slice(); out.push({ x: bx, z: bz });
    return out;
  }
  /** ¿Se ve el destino y se llega derecho? (todo el segmento sobre tierra transitable; lo lejano lo resuelve el buscador) */
  private clearLine(ax: number, az: number, bx: number, bz: number): boolean {
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / (TILE / 3));
    if (n > 150) return false;
    for (let i = 1; i < n; i++) {
      const t = this.tileOf(ax + (bx - ax) * i / n, az + (bz - az) * i / n);
      if (t < 0 || this.nav[t] !== 1) return false;
    }
    return true;
  }
  private search(ax: number, az: number, bx: number, bz: number): { x: number; z: number }[] | null {
    let start = this.tileOf(ax, az), goal = this.tileOf(bx, bz);
    if (start < 0) return null;
    if (this.nav[start] !== 1) { const alt = this.nearestNav(ax, az, 6); if (alt < 0) return null; start = alt; }
    if (goal < 0 || this.nav[goal] !== 1) { const alt = goal < 0 ? -1 : this.nearestNav(bx, bz, 7); if (alt < 0) return null; goal = alt; }
    if (this.comp[start] !== this.comp[goal]) return null;
    if (start === goal) return [{ x: bx, z: bz }];

    this.gen++; this.hn = 0;
    const gi = this.gen;
    const gx = goal % MAP, gz = (goal - gx) / MAP;
    // las referencias que mejor acotan este viaje (las que, vistas desde la salida, más dicen de lo que falta)
    const act = this.lmAct, gd = this.lmGoal, lms = this.lm;
    let na = 0;
    for (let k = 0; k < lms.length; k++) {
      const dg = lms[k][goal], ds = lms[k][start];
      if (dg === Infinity || ds === Infinity) continue;
      const v = Math.abs(dg - ds);
      let p = na < 4 ? na++ : 4;
      if (p === 4) { if (v <= Math.abs(gd[3] - lms[act[3]][start])) continue; p = 3; }
      while (p > 0 && v > Math.abs(gd[p - 1] - lms[act[p - 1]][start])) { act[p] = act[p - 1]; gd[p] = gd[p - 1]; p--; }
      act[p] = k; gd[p] = dg;
    }
    const l0 = na > 0 ? lms[act[0]] : null, l1 = na > 1 ? lms[act[1]] : null, l2 = na > 2 ? lms[act[2]] : null, l3 = na > 3 ? lms[act[3]] : null;
    const g0 = gd[0], g1 = gd[1], g2 = gd[2], g3 = gd[3];
    // lo mínimo que puede costar llegar: la distancia octil (recto 1, en diagonal 1.41) o lo que dicen las referencias
    const h = (t: number) => {
      const i = t % MAP, j = (t - i) / MAP; const dx = Math.abs(i - gx), dz = Math.abs(j - gz);
      let b = Math.max(dx, dz) + 0.41 * Math.min(dx, dz), v: number;
      if (l0) { v = Math.abs(l0[t] - g0); if (v > b) b = v;
        if (l1) { v = Math.abs(l1[t] - g1); if (v > b) b = v;
          if (l2) { v = Math.abs(l2[t] - g2); if (v > b) b = v;
            if (l3) { v = Math.abs(l3[t] - g3); if (v > b) b = v; } } } }
      return b;
    };
    this.stamp[start] = gi; this.g[start] = 0; this.came[start] = -1;
    this.push(start, h(start));
    let expansions = 0;
    while (this.hn > 0) {
      const t = this.pop();
      if (t === goal) break;
      if (this.shut[t] === gi) continue;   // ya abierta antes por un camino mejor
      this.shut[t] = gi;
      if (++expansions > 9000) return null;
      const i = t % MAP, j = (t - i) / MAP;
      const hc = this.heights[j * (MAP + 1) + i];
      for (let k = 0; k < 8; k++) {
        const di = DI8[k], dj = DJ8[k];
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= MAP || nj >= MAP) continue;
        const nt = nj * MAP + ni;
        if (this.nav[nt] !== 1) continue;
        if (di && dj && (this.nav[j * MAP + ni] !== 1 || this.nav[nj * MAP + i] !== 1)) continue;
        const dh = Math.abs(this.heights[nj * (MAP + 1) + ni] - hc);
        const cost = (di && dj ? 1.41 : 1) + dh * 0.22;
        const ng = this.g[t] + cost;
        if (this.stamp[nt] === gi && (this.g[nt] <= ng || this.shut[nt] === gi)) continue;
        this.stamp[nt] = gi; this.g[nt] = ng; this.came[nt] = t;
        this.push(nt, ng + h(nt) * 1.08);
      }
    }
    if (this.stamp[goal] !== gi) return null;
    const out: { x: number; z: number }[] = [];
    let t = goal, guard = 0;
    while (t >= 0 && guard++ < 4096) { out.push(this.tileCenter(t)); t = this.came[t]; }
    out.reverse();
    out.shift();
    out.push({ x: bx, z: bz });
    return out;
  }
  /** La casilla de tierra firme (la isla grande) más cercana: para quien quedó varado en un islote. */
  mainlandNear(x: number, z: number, radius: number): { x: number; z: number } | null {
    const i0 = Math.floor((x + WORLD / 2) / TILE), j0 = Math.floor((z + WORLD / 2) / TILE);
    for (let r = 1; r <= radius; r++) {
      for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = i0 + di, j = j0 + dj;
        if (i < 0 || j < 0 || i >= MAP || j >= MAP) continue;
        const t = j * MAP + i;
        if (this.nav[t] === 1 && this.comp[t] === this.mainComp) return this.tileCenter(t);
      }
    }
    return null;
  }
  private nearestNav(x: number, z: number, radius: number): number {
    const t0 = this.tileOf(x, z);
    if (t0 >= 0 && this.nav[t0] === 1) return t0;
    const i0 = Math.floor((x + WORLD / 2) / TILE), j0 = Math.floor((z + WORLD / 2) / TILE);
    for (let r = 1; r <= radius; r++) {
      for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = i0 + di, j = j0 + dj;
        if (i < 0 || j < 0 || i >= MAP || j >= MAP) continue;
        const t = j * MAP + i;
        if (this.nav[t] === 1) return t;
      }
    }
    return -1;
  }

  private key(x: number, z: number) {
    return ((Math.floor(x / this.cell) + 512) << 11) | (Math.floor(z / this.cell) + 512);
  }
  private put(r: Res) {
    const k = this.key(r.x, r.z);
    const l = this.grid.get(k); if (l) l.push(r); else this.grid.set(k, [r]);
  }
  private near(x: number, z: number, d: number) {
    const c = this.cell;
    for (let dx = -c; dx <= c; dx += c) for (let dz = -c; dz <= c; dz += c) {
      const l = this.grid.get(this.key(x + dx, z + dz));
      if (!l) continue;
      for (const r of l) if (dist(r.x, r.z, x, z) < d) return true;
    }
    return false;
  }

  heightAt(x: number, z: number): number {
    const n = MAP + 1;
    const fx = clamp((x + WORLD / 2) / TILE, 0, MAP - 0.001);
    const fz = clamp((z + WORLD / 2) / TILE, 0, MAP - 0.001);
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const h00 = this.heights[j * n + i], h10 = this.heights[j * n + i + 1];
    const h01 = this.heights[(j + 1) * n + i], h11 = this.heights[(j + 1) * n + i + 1];
    return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
  }
  slopeAt(x: number, z: number) {
    const d = TILE;
    const hx = this.heightAt(x + d, z) - this.heightAt(x - d, z);
    const hz = this.heightAt(x, z + d) - this.heightAt(x, z - d);
    return Math.hypot(hx, hz) / (2 * d);
  }
  isWater(x: number, z: number) { return this.heightAt(x, z) < WATER_LEVEL + 0.25; }
  inBounds(x: number, z: number) { const m = WORLD / 2 - 3; return x > -m && x < m && z > -m && z < m; }
  walkable(x: number, z: number) { return this.inBounds(x, z) && this.navAt(x, z); }

  /** Recurso vivo más cercano de un tipo. */
  nearestRes(kind: ResKind, x: number, z: number, maxR = 70, includeEmpty = false, skip?: (r: Res) => boolean): Res | null {
    let best: Res | null = null, bd = maxR * maxR;
    const myComp = this.compAt(x, z);
    for (const r of this.res) {
      if (r.kind !== kind || r.cleared) continue;
      if (!includeEmpty && (r.dead || r.amount <= 0)) continue;
      // primero lo barato (¿está más cerca que el mejor hasta ahora?); lo caro, sólo para los que podrían ganar
      const d = (r.x - x) * (r.x - x) + (r.z - z) * (r.z - z);
      if (d >= bd) continue;
      if (myComp >= 0 && this.compAt(r.x, r.z) !== myComp) continue;
      if (skip && skip(r)) continue;
      bd = d; best = r;
    }
    return best;
  }
  /** Orilla alcanzable más cercana (por el campo de distancia, nunca al otro lado de un risco). */
  nearestWater(x: number, z: number): { x: number; z: number } | null {
    let t = this.tileOf(x, z);
    if (t < 0 || this.nav[t] !== 1) t = this.nearestNav(x, z, 8);
    if (t < 0) return null;
    const to = this.drinkFrom[t];
    if (to < 0) return null;
    return this.tileCenter(to);
  }
  /** Pasos hasta poder beber desde aquí. */
  waterDist(x: number, z: number): number {
    let t = this.tileOf(x, z);
    if (t < 0 || this.nav[t] !== 1) t = this.nearestNav(x, z, 8);
    return t < 0 ? Infinity : this.drinkDist[t];
  }

  /** Un claro llano y seco para fundar el pueblo. */
  findFoundingSite(): { x: number; z: number } {
    let best = { x: 0, z: 0 }, score = -Infinity;
    for (let k = 0; k < 2400; k++) {
      const x = this.rng.range(-WORLD / 2 + 20, WORLD / 2 - 20);
      const z = this.rng.range(-WORLD / 2 + 20, WORLD / 2 - 20);
      const y = this.heightAt(x, z);
      if (y < 1.5 || y > 14) continue;
      const slope = this.slopeAt(x, z);
      if (slope > 0.18) continue;
      if (this.compAt(x, z) !== this.mainComp) continue;
      let trees = 0, rocks = 0, food = 0;
      for (const r of this.res) {
        const d = dist(r.x, r.z, x, z);
        if (d < 40) { if (r.kind === 'arbol') trees++; else if (r.kind === 'roca') rocks++; else if (r.kind === 'arbusto') food++; }
      }
      const wd = this.waterDist(x, z) * TILE;
      if (!isFinite(wd) || wd > 13 || food < 10) continue;            // sin comida cerca no se funda nada
      let flat = 0, pts = 0;
      for (let gx = -44; gx <= 44; gx += 4) for (let gz = -44; gz <= 44; gz += 4) {
        if (gx * gx + gz * gz > 44 * 44) continue;
        pts++;
        const qx = x + gx, qz = z + gz;
        if (this.walkable(qx, qz) && this.slopeAt(qx, qz) < 0.3) flat++;
      }
      const s = trees * 0.9 + rocks * 0.25 + food * 3.2 - slope * 60 - wd * 1.1 - Math.abs(y - 6) * 1.2 + (flat / Math.max(1, pts)) * 30;
      if (s > score) { score = s; best = { x, z }; }
    }
    return best;
  }

  /** Desmontar un claro: árboles, matorrales y hierbas fuera; devuelve la madera aprovechable. */
  clearArea(x: number, z: number, r: number): number {
    let wood = 0;
    for (const res of this.res) {
      if (res.cleared || (res.kind !== 'arbol' && res.kind !== 'arbusto' && res.kind !== 'hierba')) continue;
      const dd = dist(res.x, res.z, x, z);
      if (dd > r || (res.kind !== 'arbol' && dd > Math.min(r, 3))) continue;
      if (res.kind === 'arbol') wood += Math.floor(res.amount * 0.5);
      res.cleared = true; res.dead = true; res.amount = 0;
    }
    this.noGrow.push({ x, z, r: r + 1.5 });
    return wood;
  }

  /** El mundo crece cuando la gente lo necesita: vetas, arenales y cuevas donde tendría sentido que estén.
   *  Cada casilla se puntúa (cerca del agua, baja, llana) en vez de exigir el lugar perfecto: siempre aparece algo. */
  ensure(kind: ResKind, want = kind === 'barro' ? 14 : kind === 'arena' ? 10 : 4, avoid?: (x: number, z: number) => boolean): number {
    const cands: { x: number; z: number; rot: number; sc: number }[] = [];
    for (let t = 0; t < MAP * MAP; t++) {
      if (this.nav[t] !== 1 || this.comp[t] !== this.mainComp) continue;
      const c = this.tileCenter(t);
      const h = this.heightAt(c.x, c.z), sl = this.slopeAt(c.x, c.z), dd = this.drinkDist[t];
      let sc = Infinity, rot = 0;
      if (kind === 'barro') { if (dd <= 6 && h < 8) sc = dd + sl * 3 + Math.max(0, h - 3) * 0.6; }
      else if (kind === 'arena') { if (dd <= 6 && h < 5) sc = dd * 0.8 + h * 0.9 + sl * 3; }
      else if (kind === 'pesca' && dd === 0 && h < 3.5) {               // donde se pesca: al borde, mirando al agua más honda
        let deep = 0;
        for (let k = 0; k < 12; k++) {
          const ang = (k / 12) * Math.PI * 2, d = this.heightAt(c.x + Math.cos(ang) * 4.5, c.z + Math.sin(ang) * 4.5);
          if (-d > deep) { deep = -d; rot = ang; }
        }
        if (deep > 0.6) sc = -deep * 1.4 + h * 0.5 + sl * 1.5;
      }
      else if (kind === 'cueva' && h > 4) {
        let best = 0;
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          const dh = this.heightAt(c.x + Math.cos(a) * 4, c.z + Math.sin(a) * 4) - h;
          if (dh > best) { best = dh; rot = a; }
        }
        if (best > 1.8) sc = -best - h * 0.05;
      }
      if (sc < Infinity) cands.push({ x: c.x, z: c.z, rot, sc: sc + this.rng.range(0, 1.2) });
    }
    cands.sort((p, q) => p.sc - q.sc);
    const minD = kind === 'cueva' ? 26 : kind === 'pesca' ? 16 : 12;
    const placedAt = this.res.filter(r => r.kind === kind && !r.cleared);
    let placed = 0;
    for (const spacing of [minD, minD * 0.5]) {          // si no entran bien separadas, se aprietan
      for (const c of cands) {
        if (placed >= want) break;
        if (placedAt.some(p => dist(p.x, p.z, c.x, c.z) < spacing)) continue;
        if ((avoid && avoid(c.x, c.z)) || this.mineralNear(c.x, c.z, 2.4)) continue;
        this.clearPlants(c.x, c.z, 1.9);                  // el matorral del lugar se aparta: la veta tiene que verse
        const max = kind === 'barro' ? 40 : kind === 'arena' ? 60 : kind === 'pesca' ? 24 : 420;
        const r: Res = { id: this.nextId++, kind, x: c.x, z: c.z, y: this.heightAt(c.x, c.z), amount: max, max,
          scale: this.rng.range(0.85, 1.2), variant: this.rng.int(0, 2), dead: false, rot: c.rot };
        this.res.push(r); this.put(r); placedAt.push(r); placed++;
      }
    }
    return placed;
  }
  private mineralNear(x: number, z: number, d: number) {
    const c = this.cell;
    for (let dx = -c; dx <= c; dx += c) for (let dz = -c; dz <= c; dz += c) {
      const l = this.grid.get(this.key(x + dx, z + dz));
      if (l) for (const r of l) if (!r.cleared && r.kind !== 'arbol' && r.kind !== 'arbusto' && r.kind !== 'hierba' && dist(r.x, r.z, x, z) < d) return true;
    }
    return false;
  }
  private clearPlants(x: number, z: number, d: number) {
    const c = this.cell;
    for (let dx = -c; dx <= c; dx += c) for (let dz = -c; dz <= c; dz += c) {
      const l = this.grid.get(this.key(x + dx, z + dz));
      if (l) for (const r of l) if ((r.kind === 'arbol' || r.kind === 'arbusto' || r.kind === 'hierba') && dist(r.x, r.z, x, z) < d) { r.cleared = true; r.dead = true; r.amount = 0; }
    }
    this.noGrow.push({ x, z, r: d + 0.6 });
  }

  /** Crecimiento natural: lo talado vuelve, despacio. */
  regrow(rng: RNG) {
    for (const r of this.res) {
      if (r.amount >= r.max || r.cleared) continue;
      const rate = r.kind === 'arbusto' ? 1.9 : r.kind === 'hierba' ? 0.9 : r.kind === 'arbol' ? 0.35
        : r.kind === 'barro' ? 0.3 : r.kind === 'arena' ? 0.15 : r.kind === 'cueva' ? 0 : r.kind === 'pesca' ? 0.7 : 0.05;
      r.amount = Math.min(r.max, r.amount + rate);
      if (r.dead && r.amount > r.max * 0.3) r.dead = false;
    }
    // semillas nuevas en los claros
    if (rng.chance(0.35)) {
      const parent = rng.pick(this.res.filter(r => r.kind === 'arbol' && r.amount > r.max * 0.8));
      if (parent) {
        const ang = rng.range(0, Math.PI * 2), d = rng.range(4, 11);
        const x = parent.x + Math.cos(ang) * d, z = parent.z + Math.sin(ang) * d;
        if (this.walkable(x, z) && !this.near(x, z, 2.6) && this.res.length < 7000 && !this.noGrow.some(c => dist(c.x, c.z, x, z) < c.r)) {
          const res: Res = { id: this.nextId++, kind: 'arbol', x, z, y: this.heightAt(x, z), amount: 6, max: 34, scale: rng.range(0.8, 1.2), variant: rng.int(0, 2), dead: false };
          this.res.push(res); this.put(res);
        }
      }
    }
  }
}
