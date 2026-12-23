/**
 * [AGENTE habilidad] MINIJUEGOS DE HABILIDAD de la caña y del gancho (solo presentación: la
 * simulación no cambia; aquí se decide si la acción sale bien y luego se llama a la sim).
 *
 * - `ReelGame`: pelea con el pez. Barra de tensión: mantener el clic la sube, soltarlo la baja.
 *   Con la tensión dentro de la zona verde (que se mueve según lo vivo que es el pez) el pez se
 *   acerca; arriba del todo el sedal se rompe; si se acaba el tiempo, se escapa.
 * - `HaulRhythm`: tirones con ritmo al arrastrar restos pesados. El cabo se tensa a pulsos; un
 *   clic justo entonces es un tirón que adelanta la recogida. Fallar no castiga.
 * - `ReelView`: la barra en pantalla (DOM propio con su <style>, estilo cartoon del HUD).
 *
 * Todo es determinista con el reloj (`dt`) y el `rng` que se inyectan: así se prueba sin navegador.
 *
 * Carácter del pez (`temper`, de su especie en data/fish.ts; sin él, la pelea de siempre):
 * - tranquilo: la zona se mueve menos y más despacio;
 * - rápido: la zona corre más;
 * - nervioso: además de ondular, cambia de idea de golpe (acelerones cortos arriba y abajo);
 * - tirones: cada 1,3–1,9 s da un tirón que sube la tensión de golpe (hay que aflojar a tiempo).
 *
 * Primer pez del juego (ronda 7, lo decide la caña): pelea sin carácter, zona verde `FIRST_FISH_ZONE`
 * veces más ancha y, junto a la barra, un ratón grande con «Mantén» (o «Suelta» cuando la tensión se
 * pasa de la mitad de la zona: `coachCue`). Desde el segundo pez, todo como siempre.
 */
import type { FishRarity, FishTemper } from '../../data/fish';

export type ReelResult = 'playing' | 'caught' | 'snapped' | 'escaped';

/** Duración máxima de la pelea (s): si no se acerca el pez a tiempo, se escapa. */
export const REEL_TIME = 6;
/** Subida y bajada de la tensión por segundo (con el clic mantenido / suelto). */
export const REEL_UP = 0.62;
export const REEL_DOWN = 0.5;
/** Avance del pez por segundo con la tensión en la zona verde (≈2,6 s si todo va perfecto). */
export const REEL_GAIN = 1 / 2.6;
/** Retroceso por segundo con la tensión fuera de la zona. */
export const REEL_LOSS = 0.12;
/** Tiempo fuera de la zona que aún cuenta como pelea perfecta (s). */
export const PERFECT_SLACK = 0.45;
/** Los primeros instantes la zona no se mueve: da tiempo a entender la barra. */
export const REEL_CALM = 1.1;
const SUB = 1 / 120;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Ancho medio de la zona verde según lo vivo que es el pez (0 = tranquilo, 1 = muy vivo). */
export function zoneHalf(vivo: number): number {
  return 0.17 - 0.065 * clamp(vivo, 0, 1);
}

/** Viveza del pez: sube poco a poco con los días (fácil al principio) y con su tamaño (0..1). */
export function fishVivo(days: number, size: number): number {
  const d = Number.isFinite(days) ? Math.max(0, days) : 0;
  const s = Number.isFinite(size) ? clamp(size, 0, 1) : 0;
  return clamp(0.08 + Math.min(0.32, d * 0.04) + s * 0.45, 0, 1);
}

/** Nombre corto del pez según su tamaño (0..1). */
export function fishLabel(size: number): string {
  return size > 0.72 ? '¡Pez grande!' : size > 0.38 ? 'Pez mediano' : 'Pez pequeño';
}

/** Titular de la pelea según el carácter del pez (la especie no se ve hasta sacarlo). */
export function fightLabel(temper: FishTemper | null, rarity: FishRarity | null, size: number): string {
  if (rarity === 'legendaria') return '¡Algo brilla!';
  switch (temper) {
    case 'rapido':
      return '¡Pez rápido!';
    case 'tirones':
      return '¡Da tirones!';
    case 'nervioso':
      return '¡Pez nervioso!';
    case 'tranquilo':
      return size > 0.72 ? '¡Pez grande!' : 'Pez tranquilo';
    default:
      return fishLabel(size);
  }
}

/** Tirón de un pez con carácter «tirones»: subida de tensión (total) y su duración (s). */
export const JERK_TENSION = 0.16;
export const JERK_TIME = 0.16;

/** Primer pez del juego: la zona verde es un 30 % más ancha. */
export const FIRST_FISH_ZONE = 1.3;

/** Opciones de la pelea. `zoneScale`: multiplica el ancho de la zona verde (primer pez). */
export interface ReelOptions {
  zoneScale?: number;
}

/** Pista del primer pez: «Mantén» (sube la tensión) o «Suelta» (bájala). */
export type CoachCue = 'hold' | 'release';

/**
 * Pista para la jugadora novata: «Suelta» cuando la tensión pasa de la mitad de la zona verde (más
 * un poco) y «Mantén» cuando baja de ella (menos un poco). La histéresis evita el parpadeo; quien la
 * sigue, aunque reaccione tarde, se queda dentro de la zona.
 */
export function coachCue(g: Pick<ReelGame, 'tension' | 'center' | 'half'>, prev: CoachCue = 'hold'): CoachCue {
  const band = Math.max(0, g.half) * 0.35;
  if (!Number.isFinite(g.tension) || !Number.isFinite(g.center)) return 'hold';
  if (g.tension > g.center + band) return 'release';
  if (g.tension < g.center - band) return 'hold';
  return prev;
}

export class ReelGame {
  tension = 0.22;
  progress = 0;
  t = 0;
  result: ReelResult = 'playing';
  /** Segundos fuera de la zona desde que se entró en ella por primera vez. */
  outTime = 0;
  private entered = false;
  readonly half: number;
  private readonly amp: number;
  private readonly w1: number;
  private readonly w2: number;
  private readonly p1: number;
  private readonly p2: number;
  /** Acelerones del pez nervioso (frecuencia y fase). */
  private readonly w3: number = 0;
  private readonly p3: number = 0;
  /** Tirones: siguiente (s), separación y lo que queda del actual. */
  private nextJerk = Infinity;
  private readonly jerkGap: number = 0;
  private jerkLeft = 0;
  /** Tirones dados (pruebas y vista). */
  jerks = 0;

  constructor(
    rng: () => number,
    readonly vivo: number,
    readonly temper: FishTemper | null = null,
    opts: ReelOptions = {},
  ) {
    const v = Number.isFinite(vivo) ? clamp(vivo, 0, 1) : 0;
    this.vivo = v;
    const zs = opts.zoneScale;
    this.half = zoneHalf(v) * (typeof zs === 'number' && Number.isFinite(zs) ? clamp(zs, 0.5, 1.6) : 1);
    let amp = 0.12 + 0.2 * v;
    let w1 = 1.0 + 1.5 * v;
    let w2 = 2.1 + 2.6 * v;
    if (temper === 'tranquilo') {
      amp *= 0.75;
      w1 *= 0.8;
      w2 *= 0.8;
    } else if (temper === 'rapido') {
      amp *= 1.05;
      w1 *= 1.7;
      w2 *= 1.35;
    }
    this.amp = amp;
    this.w1 = w1;
    this.w2 = w2;
    const r = () => {
      const x = rng();
      return Number.isFinite(x) ? clamp(x, 0, 1) : 0.5;
    };
    this.p1 = r() * Math.PI * 2;
    this.p2 = r() * Math.PI * 2;
    if (temper === 'nervioso') {
      this.w3 = 2.4 + 1.6 * v;
      this.p3 = r() * Math.PI * 2;
    } else if (temper === 'tirones') {
      this.jerkGap = 1.3 + r() * 0.6;
      this.nextJerk = REEL_CALM + 0.5;
    }
  }

  /** ¿Está dando un tirón ahora? (la vista tiembla y lo anuncia). */
  get jerking(): boolean {
    return this.jerkLeft > 0;
  }

  /** Centro de la zona verde en el instante `t` (se mantiene dentro de la barra, lejos de la rotura). */
  centerAt(t: number): number {
    const ramp = clamp((t - REEL_CALM) / 1.2, 0, 1);
    const a = this.amp * ramp;
    const s1 = Math.sin(this.w1 * t + this.p1) - Math.sin(this.p1);
    const s2 = Math.sin(this.w2 * t + this.p2) - Math.sin(this.p2);
    let c = 0.48 + a * (0.65 * s1 + 0.35 * s2) * 0.6;
    // Nervioso: cambia de idea de golpe (onda casi cuadrada y suave).
    if (this.w3 > 0) c += ramp * (0.07 + 0.06 * this.vivo) * (Math.tanh(3.2 * Math.sin(this.w3 * t + this.p3)) - Math.tanh(3.2 * Math.sin(this.p3)));
    return clamp(c, this.half + 0.04, 0.9 - this.half);
  }

  get center(): number {
    return this.centerAt(this.t);
  }
  get zoneLo(): number {
    return this.center - this.half;
  }
  get zoneHi(): number {
    return this.center + this.half;
  }
  get inZone(): boolean {
    return Math.abs(this.tension - this.center) <= this.half;
  }
  /** Pelea limpia: apenas ha salido de la zona verde. */
  get perfect(): boolean {
    return this.result === 'caught' && this.outTime <= PERFECT_SLACK;
  }
  /** Peligro de rotura (0..1) para avisar antes de que se rompa. */
  get danger(): number {
    return clamp((this.tension - 0.82) / 0.18, 0, 1);
  }

  /** Avanza la pelea `dt` s con el clic mantenido o no. Independiente de los fps (subpasos). */
  step(dt: number, holding: boolean): ReelResult {
    if (this.result !== 'playing') return this.result;
    let left = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    while (left > 1e-9 && this.result === 'playing') {
      const h = Math.min(SUB, left);
      left -= h;
      this.t += h;
      this.tension = clamp(this.tension + (holding ? REEL_UP : -REEL_DOWN) * h, 0, 1);
      // Tirones: el pez tira del sedal y la tensión sube de golpe.
      if (this.t >= this.nextJerk) {
        this.nextJerk += this.jerkGap;
        this.jerkLeft = JERK_TIME;
        this.jerks++;
      }
      if (this.jerkLeft > 0) {
        const k = Math.min(h, this.jerkLeft);
        this.jerkLeft -= k;
        this.tension = clamp(this.tension + (JERK_TENSION / JERK_TIME) * k, 0, 1);
      }
      if (this.inZone) {
        this.entered = true;
        this.progress = Math.min(1, this.progress + REEL_GAIN * h);
      } else {
        this.progress = Math.max(0, this.progress - REEL_LOSS * h);
        if (this.entered) this.outTime += h;
      }
      if (this.tension >= 1) this.result = 'snapped';
      else if (this.progress >= 1) this.result = 'caught';
      else if (this.t >= REEL_TIME) this.result = 'escaped';
    }
    return this.result;
  }

  /** Jugador ideal (pruebas y escenas): mantiene la tensión en el centro de la zona. */
  autoHold(): boolean {
    return this.tension < this.centerAt(this.t + 0.05);
  }
}

/* ------------------------------------------------------------------ */
/* Tirones del gancho                                                  */
/* ------------------------------------------------------------------ */

/** Restos pesados: al arrastrarlos, tirones con ritmo. */
export const HEAVY_DEBRIS: ReadonlySet<string> = new Set(['barril', 'cofre', 'balsa']);
/** Arrastre de un resto pesado sin ningún tirón (s): más lento que uno ligero, nunca bloquea. */
export const HEAVY_PULL_TIME = 2.1;
/** Cada cuánto se tensa el cabo (s). */
export const TUG_BEAT = 0.62;
/** Margen para acertar el tirón alrededor del pico de tensión (s, a cada lado). */
export const TUG_WINDOW = 0.16;
/** Cuánto adelanta un tirón acertado (s de arrastre). */
export const TUG_BOOST = 0.42;
/** Primer pulso tras enganchar. */
const TUG_FIRST = 0.45;

export type TugResult = 'hit' | 'miss' | 'cooldown';

export class HaulRhythm {
  /** Arrastre acumulado (s equivalentes); se recoge al llegar a `total`. */
  done = 0;
  t = 0;
  hits = 0;
  combo = 0;
  private lastBeat = -1;
  private cool = 0;

  constructor(readonly total: number = HEAVY_PULL_TIME) {}

  /** Momento del pulso más cercano a `t`. */
  private nearestBeat(t: number): { k: number; at: number } {
    const k = Math.max(0, Math.round((t - TUG_FIRST) / TUG_BEAT));
    return { k, at: TUG_FIRST + k * TUG_BEAT };
  }

  /** Tensión visual del cabo (0 = flojo, 1 = tirante en el pulso). */
  get taut(): number {
    const { at } = this.nearestBeat(this.t);
    const d = Math.abs(this.t - at);
    return this.t < TUG_FIRST - TUG_WINDOW ? 0 : clamp(1 - d / (TUG_WINDOW * 1.6), 0, 1);
  }

  /** ¿Está ahora el cabo en la ventana de tirón? */
  get inWindow(): boolean {
    const { k, at } = this.nearestBeat(this.t);
    return Math.abs(this.t - at) <= TUG_WINDOW && k !== this.lastBeat;
  }

  /** 0..1 de la recogida. */
  get u(): number {
    return clamp(this.done / this.total, 0, 1);
  }

  get finished(): boolean {
    return this.done >= this.total;
  }

  update(dt: number): void {
    const h = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    this.t += h;
    this.done = Math.min(this.total, this.done + h);
    this.cool = Math.max(0, this.cool - h);
    // Pulso que pasó sin tirón: se rompe la racha (sin castigo).
    const passed = Math.floor((this.t - TUG_FIRST - TUG_WINDOW) / TUG_BEAT);
    if (passed >= 0 && passed > this.lastBeat && this.combo > 0) this.combo = 0;
  }

  /** Clic: tirón si coincide con el pulso; si no, nada (solo un pequeño respiro para no aporrear). */
  tug(): TugResult {
    if (this.cool > 0) return 'cooldown';
    const { k, at } = this.nearestBeat(this.t);
    if (Math.abs(this.t - at) <= TUG_WINDOW && k !== this.lastBeat) {
      this.lastBeat = k;
      this.hits++;
      this.combo++;
      this.done = Math.min(this.total, this.done + TUG_BOOST);
      return 'hit';
    }
    this.combo = 0;
    this.cool = 0.18;
    return 'miss';
  }
}

/* ------------------------------------------------------------------ */
/* Vista en pantalla                                                   */
/* ------------------------------------------------------------------ */

const CSS = `
.mg-reel{position:fixed;left:calc(50% + 70px);top:50%;transform:translateY(-50%) scale(var(--mg-s,1));
  z-index:30;pointer-events:none;display:flex;gap:8px;align-items:center;font-family:var(--font-game,'Fredoka',sans-serif);
  transition:opacity .18s;opacity:0}
.mg-reel.on{opacity:1;animation:mg-pop .32s var(--pop,cubic-bezier(.2,1.6,.4,1))}
@keyframes mg-pop{from{transform:translateY(-50%) scale(.4)}to{transform:translateY(-50%) scale(1)}}
.mg-col{display:flex;flex-direction:column;align-items:center;gap:6px}
.mg-title{font-weight:700;font-size:20px;color:#fff6e2;text-shadow:0 2px 0 #12233a,0 0 6px rgba(0,0,0,.35);white-space:nowrap;
  -webkit-text-stroke:1px #12233a}
.mg-sub{font-size:13px;font-weight:600;color:#fff6e2;background:rgba(18,35,58,.72);border-radius:999px;padding:2px 9px;white-space:nowrap}
.mg-sub b{background:#ffe070;color:#3d2a1a;border-radius:6px;padding:0 5px;margin-right:4px;box-shadow:0 2px 0 #c98d1c}
.mg-bar{position:relative;width:34px;height:190px;border-radius:17px;border:4px solid #12233a;
  background:linear-gradient(180deg,#d8432f 0 9%,#255d92 9% 100%);box-shadow:0 4px 0 #12233a,inset 0 3px 0 rgba(255,255,255,.25);overflow:hidden}
.mg-zone{position:absolute;left:3px;right:3px;border-radius:10px;background:linear-gradient(90deg,#8fe06a,#45a33a);
  box-shadow:inset 0 2px 0 rgba(255,255,255,.5),0 0 0 2px rgba(18,35,58,.35)}
.mg-zone.hot{background:linear-gradient(90deg,#c9ff9c,#5fc24a);box-shadow:0 0 10px #c9ff9c,inset 0 2px 0 rgba(255,255,255,.6)}
.mg-knob{position:absolute;left:-2px;right:-2px;height:12px;margin-bottom:-6px;border-radius:6px;background:#fff5dd;
  border:3px solid #12233a;box-shadow:0 2px 0 #12233a}
.mg-reel.danger .mg-bar{animation:mg-shake .09s linear infinite}
.mg-reel.calm.danger .mg-bar{animation:none}
.mg-reel.danger .mg-knob{background:#ff8a6e}
@keyframes mg-shake{0%{transform:translateX(-2px)}50%{transform:translateX(2px)}100%{transform:translateX(-2px)}}
.mg-prog{position:relative;width:14px;height:190px;border-radius:8px;border:3px solid #12233a;background:rgba(18,35,58,.6);overflow:hidden}
.mg-fill{position:absolute;left:0;right:0;bottom:0;background:linear-gradient(180deg,#ffe070,#f5a524)}
.mg-fish{position:absolute;left:50%;width:30px;height:18px;margin:0 0 -9px -15px;transition:none}
.mg-reel.r-rara .mg-fish svg path{fill:#c39bff}
.mg-reel.r-legendaria .mg-fish svg path{fill:#ffd23f}
.mg-reel.r-legendaria .mg-fish{filter:drop-shadow(0 0 6px #ffe070) drop-shadow(0 0 2px #fff)}
.mg-reel.r-legendaria .mg-title{color:#ffe070}
.mg-jerk{position:absolute;left:50%;top:-30px;transform:translateX(-50%) scale(0);font-weight:700;font-size:16px;color:#fff;
  background:#d8432f;border:3px solid #12233a;border-radius:999px;padding:0 8px;box-shadow:0 3px 0 #12233a;white-space:nowrap;
  transition:transform .12s var(--pop,cubic-bezier(.2,1.6,.4,1))}
.mg-reel.jerk .mg-jerk{transform:translateX(-50%) scale(1) rotate(-6deg)}
.mg-reel.jerk .mg-bar{animation:mg-shake .07s linear infinite}
.mg-reel.calm.jerk .mg-bar{animation:none}
.mg-col{position:relative}
.mg-progwrap{position:relative}
.mg-progwrap .mg-fish{z-index:1;filter:drop-shadow(0 2px 0 rgba(18,35,58,.5))}
.mg-fish.mg-sil{width:40px;height:27px;margin:0 0 -13px -20px}
.mg-fish.mg-sil svg{width:40px;height:27px;filter:brightness(0) invert(1) drop-shadow(0 0 1.5px #12233a)}
.mg-reel.r-rara .mg-fish.mg-sil svg{filter:brightness(0) invert(1) drop-shadow(0 0 3px #c39bff) drop-shadow(0 0 1px #7a4fd0)}
.mg-reel.r-legendaria .mg-fish.mg-sil svg{filter:brightness(0) invert(1) drop-shadow(0 0 4px #ffe070) drop-shadow(0 0 1px #f5a524)}
.mg-end{font-size:22px}
.mg-end.good{color:#c9ff9c}
.mg-end.bad{color:#ffb39f}
.mg-coach{display:none;flex-direction:column;align-items:center;gap:2px;margin-left:4px}
.mg-reel.coach .mg-coach{display:flex}
.mg-reel.coach .mg-sub{display:none}
.mg-reel.over .mg-coach{visibility:hidden}
.mg-mouse{width:48px;height:64px;filter:drop-shadow(0 3px 0 #12233a)}
.mg-mouse .body{fill:#fff6e2;stroke:#12233a;stroke-width:2.2}
.mg-mouse .line{fill:none;stroke:#12233a;stroke-width:1.8;stroke-linecap:round}
.mg-mouse .btn{fill:#ffe070;stroke:#12233a;stroke-width:1.8;stroke-linejoin:round}
.mg-reel.coach.hold .mg-mouse .btn{animation:mg-press .42s ease-in-out infinite alternate}
@keyframes mg-press{from{fill:#ffe070}to{fill:#f59a1c}}
.mg-reel.coach.rel .mg-mouse .btn{fill:#fff6e2;animation:none}
.mg-coach-w{font-weight:700;font-size:30px;line-height:1;color:#fff6e2;-webkit-text-stroke:1.4px #12233a;
  text-shadow:0 3px 0 #12233a,0 0 8px rgba(0,0,0,.35);white-space:nowrap}
.mg-reel.coach.rel .mg-coach-w{color:#ffb39f}
.mg-reel.calm .mg-mouse .btn{animation:none}
/* Una sola pista: con la grande, calla la ayuda de primera vez de la guía (repetía «Mantén» y tapaba la barra). */
body:has(.mg-reel.coach.on) .guide-help{display:none}
`;

/** Ratón con el botón izquierdo marcado (el mismo dibujo que la pista de clic del HUD). */
const MOUSE_SVG = `<svg class="mg-mouse" viewBox="0 0 24 32" aria-hidden="true"><rect class="body" x="2.5" y="2.5" width="19" height="27" rx="9.5"/><path class="btn" d="M12 2.5A9.5 9.5 0 0 0 2.5 12v.5H12z"/><path class="line" d="M12 2.5v10M2.5 12.5h19"/></svg>`;

/** Palabra de la pista grande del primer pez. */
export const COACH_WORD: Readonly<Record<CoachCue, string>> = { hold: 'Mantén', release: 'Suelta' };

const FISH_SVG = `<svg viewBox="0 0 30 18" width="30" height="18"><path d="M3 9c4-7 15-8 20 0c-5 8-16 7-20 0z" fill="#f4c242" stroke="#12233a" stroke-width="2.4"/><path d="M22 9l6-6v12z" fill="#f4c242" stroke="#12233a" stroke-width="2.4" stroke-linejoin="round"/><circle cx="8" cy="8" r="1.8" fill="#12233a"/></svg>`;

/** Barra de la pelea con el pez (DOM). Sin `document` (pruebas en Node) no hace nada. */
export class ReelView {
  private root: HTMLDivElement | null = null;
  private zone: HTMLDivElement | null = null;
  private knob: HTMLDivElement | null = null;
  private fill: HTMLDivElement | null = null;
  private fish: HTMLDivElement | null = null;
  private title: HTMLDivElement | null = null;
  private sub: HTMLDivElement | null = null;
  private coachWord: HTMLDivElement | null = null;
  private hideAt = 0;
  private clock = 0;
  visible = false;
  /** Pista grande «Mantén / Suelta» junto a la barra (primer pez). */
  coach = false;
  /** Lo que dice ahora la pista grande. */
  cue: CoachCue = 'hold';

  private ensure(): boolean {
    if (this.root) return true;
    if (typeof document === 'undefined' || !document.body) return false;
    if (!document.getElementById('mg-style')) {
      const st = document.createElement('style');
      st.id = 'mg-style';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    const r = document.createElement('div');
    r.className = 'mg-reel';
    r.setAttribute('aria-hidden', 'true');
    r.innerHTML = `<div class="mg-col"><div class="mg-title"></div><div class="mg-bar"><div class="mg-zone"></div><div class="mg-knob"></div></div><div class="mg-sub"><b>Clic</b>Mantén</div><div class="mg-jerk">¡Tirón!</div></div><div class="mg-progwrap"><div class="mg-prog"><div class="mg-fill"></div></div><div class="mg-fish">${FISH_SVG}</div></div><div class="mg-coach">${MOUSE_SVG}<div class="mg-coach-w">${COACH_WORD.hold}</div></div>`;
    document.body.appendChild(r);
    this.root = r;
    this.zone = r.querySelector('.mg-zone');
    this.knob = r.querySelector('.mg-knob');
    this.fill = r.querySelector('.mg-fill');
    this.fish = r.querySelector('.mg-fish');
    this.title = r.querySelector('.mg-title');
    this.sub = r.querySelector('.mg-sub');
    this.coachWord = r.querySelector('.mg-coach-w');
    return true;
  }

  /** Pinta la pista grande (palabra y botón del ratón) según `cue`. */
  private paintCoach(): void {
    if (!this.root) return;
    this.root.classList.toggle('hold', this.coach && this.cue === 'hold');
    this.root.classList.toggle('rel', this.coach && this.cue === 'release');
    if (this.coachWord) this.coachWord.textContent = COACH_WORD[this.cue];
  }

  /**
   * `calm`: sin temblores (ajuste «movimiento de cámara» a 0). `rarity`: tiñe el pez de la barra (rara,
   * legendaria). `silhouette`: dibujo SVG de la especie enganchada, que sube por la barra como sombra
   * clara (se adivina la forma; la especie se ve al sacarlo). `coach`: pista grande «Mantén» junto a
   * la barra en vez de la píldora (primer pez del juego).
   */
  show(label: string, calm = false, rarity: FishRarity | null = null, silhouette: string | null = null, coach = false): void {
    // La pista se decide aunque no haya DOM (pruebas en Node).
    this.coach = !!coach;
    this.cue = 'hold';
    if (!this.ensure() || !this.root) return;
    this.visible = true;
    if (this.fish) {
      this.fish.innerHTML = silhouette ?? FISH_SVG;
      this.fish.classList.toggle('mg-sil', !!silhouette);
    }
    this.root.classList.toggle('calm', calm);
    this.root.classList.toggle('r-rara', rarity === 'rara');
    this.root.classList.toggle('r-legendaria', rarity === 'legendaria');
    this.root.classList.toggle('coach', this.coach);
    this.root.classList.remove('over');
    this.paintCoach();
    this.hideAt = 0;
    this.root.classList.remove('on');
    void this.root.offsetWidth;
    this.root.classList.add('on');
    if (this.title) {
      this.title.className = 'mg-title';
      this.title.textContent = label;
    }
    if (this.sub) this.sub.innerHTML = '<b>Clic</b>Mantén y suelta';
  }

  render(g: ReelGame, _dt: number): void {
    // La pista grande sigue a la tensión (también sin DOM, para las pruebas).
    const cue = this.coach && g.result === 'playing' ? coachCue(g, this.cue) : this.cue;
    const changed = cue !== this.cue;
    this.cue = cue;
    if (!this.root || !this.visible) return;
    if (changed) this.paintCoach();
    const pct = (v: number) => `${(Math.max(0, Math.min(1, v)) * 100).toFixed(1)}%`;
    if (this.zone) {
      this.zone.style.bottom = pct(g.zoneLo);
      this.zone.style.height = pct(g.zoneHi - g.zoneLo);
      this.zone.classList.toggle('hot', g.inZone);
    }
    if (this.knob) this.knob.style.bottom = pct(g.tension);
    if (this.fill) this.fill.style.height = pct(g.progress);
    if (this.fish) {
      this.fish.style.bottom = pct(g.progress);
      const wig = Math.sin(this.clock * (14 + g.vivo * 16)) * (6 + g.vivo * 10);
      this.fish.style.transform = `rotate(${(-90 + wig).toFixed(1)}deg)`;
    }
    this.root.classList.toggle('danger', g.danger > 0.25);
    this.root.classList.toggle('jerk', g.jerking);
  }

  /** Cartel final un instante y se oculta. */
  end(text: string, good: boolean): void {
    if (!this.root || !this.visible) return;
    if (this.title) {
      this.title.textContent = text;
      this.title.className = `mg-title mg-end ${good ? 'good' : 'bad'}`;
    }
    this.root.classList.remove('danger', 'jerk');
    // Con el cartel final, la pista grande ya no dice nada.
    this.root.classList.add('over');
    this.hideAt = this.clock + 0.7;
  }

  /** Reloj de la vista (lo llama la caña cada frame, haya pelea o no). */
  tick(dt: number): void {
    if (Number.isFinite(dt) && dt > 0) this.clock += dt;
    if (!this.root) return;
    if (this.hideAt > 0 && this.clock >= this.hideAt) this.hide();
  }

  hide(): void {
    this.visible = false;
    this.hideAt = 0;
    if (this.root) this.root.classList.remove('on', 'danger', 'jerk', 'over');
  }
}
