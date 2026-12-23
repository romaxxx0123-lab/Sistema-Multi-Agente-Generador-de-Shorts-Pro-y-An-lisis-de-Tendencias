/**
 * [AGENTE render-world] Escena, cielo, sol y luna, océano, clima, avistamientos y balanceo del
 * barco (docs/SISTEMAS.md §12 "Mundo").
 *
 * Marcos de referencia:
 *  - `worldRoot` / escena = marco del OCÉANO. El barco está en el origen y navega hacia +x; el
 *    agua, los restos y los avistamientos se desplazan hacia popa (−x).
 *  - `shipRoot` = marco LOCAL del barco: se mece con las olas (cabeceo, balanceo, arfada) en
 *    torno al centro del casco. Todo lo que vive a bordo (y la cámara del jugador) cuelga de aquí.
 *
 * Piezas (src/render/world): oleaje compartido CPU/GPU (`waves`), perfil del casco en la
 * flotación (`hullProfile`), océano (`ocean`), atmósfera pura (`atmosphere`), cúpula, sol, luna y
 * estrellas (`sky`), nubes, lluvia, relámpagos, rociones de proa, gaviotas, movimiento del barco
 * (`shipMotion`) y avistamientos/decorado lejano (`sightings`, `models`, `kit`).
 *
 * Puerto Esperanza (`harbor`, `harborModels`, `glow`): la luz verde en el horizonte al acercarse
 * con ese rumbo, el fondeadero de barcos-hogar y, al llegar (`story.arrived` pasa a true), la
 * celebración con fuegos artificiales y farolillos (`celebration`), que se repite la primera noche.
 *
 * Calidad: 'baja' sin sombras ni antialias, malla del mar gruesa y menos nubes/lluvia; 'media'
 * sombras 1024; 'alta' sombras 2048, más resolución. El antialias (MSAA) solo puede fijarse al
 * crear el contexto WebGL: `needsReloadFor(q)` dice si la calidad pedida necesita recargar la
 * página para aplicarlo (la interfaz lo avisa); todo lo demás cambia en caliente.
 *
 * Depuración (`window.__game.cmd`): `vista(px,py,pz, tx,ty,tz[, fov])` cámara libre (sin
 * argumentos vuelve a la del juego), `clima('tormenta')`, `avistamiento(tipo, x, distancia, lado,
 * nombre)`, `decorado()` (repuebla el decorado lejano), `delfines(s)`, `peces(true|false)`,
 * `puerto(millas)` (lleva el barco a Puerto Esperanza), `luzVerde(millasRestantes)` (rumbo a
 * Puerto Esperanza al final de la región actual), `fiesta()` (fuegos y farolillos) y `mundo()`
 * (estado resumido); `salpicar(x, z, gancho)` (chapoteo con aros de espuma), `viento(n)` (saca
 * líneas de viento ya) y `pulido(false)` (quita contornos, gradación, halos y líneas de viento
 * para medir su coste).
 *
 * Pulido de dibujos animados (ola 2): contorno de tinta (`outline.ts`), gradación de color por
 * hora sin pase extra (`toon.ts`), halos y charcos de luz del barco (`ship/halos.ts`), aros de
 * chapoteo (`world/ripples.ts`), líneas de viento (`world/windLines.ts`), sombra redonda de los
 * gatitos sin sombras de verdad (`ship/character.ts`). El mar se dibuja a la altura de la línea
 * de flotación (`ocean.ts`), la misma que `waterHeight`.
 */
import * as THREE from 'three';
import { clamp } from '../core/math';
import { REGIONS, START_REGION } from '../data/regions';
import { FINAL_REGION } from '../data/story';
import { registerDebug } from '../game/debug';
import type { Quality } from '../game/types';
import { VISUAL_DRIFT, WATERLINE_Y } from '../sim/constants';
import type { ShipLayout } from '../sim/ship';
import { hourOf } from '../sim/time';
import type { GameState, WeatherKind } from '../sim/types';
import { computeAtmosphere, createAtmosphere, lerpRegionColors, regionColors, type RegionColors } from './world/atmosphere';
import { Birds } from './world/birds';
import { arrivalJustHappened, Celebration, fiestaLevel } from './world/celebration';
import { sceneGlow } from './world/glow';
import { HarborView } from './world/harbor';
import { Clouds } from './world/clouds';
import { waterlineProfile } from './world/hullProfile';
import { Lightning } from './world/lightning';
import { MarineLife } from './world/marine';
import { Ocean } from './world/ocean';
import { Rain } from './world/rain';
import { Ripples } from './world/ripples';
import { WindLines } from './world/windLines';
import { setBlobShadows } from './ship/character';
import { ShipMotion } from './world/shipMotion';
import { Sky } from './world/sky';
import { Spray } from './world/spray';
import { SightingsView } from './world/sightings';
import { HULL_SAMPLES, hullHalfWidthAt, WaveField, type HullProfile } from './world/waves';
import { setOutlineQuality, setOutlineViewHeight } from './outline';
import { installColorGrade, installToonShading, setColorGrade } from './toon';

// Sombreado cartoon para todos los materiales Lambert y gradación de color por hora para todos:
// antes de compilar ningún shader.
installToonShading();
installColorGrade();

/**
 * Gradación de color según la atmósfera (render/toon.ts): de día colores algo más vivos; al
 * atardecer luces doradas y sombras malva; de noche sombras azul noche y las zonas que alumbran los
 * faroles, cálidas; con tormenta, más apagado. Devuelve [sombras, luces, saturación extra].
 */
export function gradeFor(day: number, golden: number, storm: number, overcast: number): { lo: [number, number, number]; hi: [number, number, number]; sat: number } {
  const night = clamp(1 - day, 0, 1);
  const gold = clamp(golden, 0, 1) * (1 - 0.7 * clamp(overcast, 0, 1));
  const clear = 1 - 0.8 * clamp(overcast, 0, 1);
  const lo: [number, number, number] = [
    -0.01 * clear - 0.03 * gold - 0.1 * night,
    -0.035 * gold - 0.03 * night,
    0.03 * clear + 0.07 * gold + 0.13 * night,
  ];
  const hi: [number, number, number] = [
    0.015 * clear + 0.09 * gold + 0.07 * night,
    0.008 * clear + 0.025 * gold + 0.015 * night,
    -0.012 * clear - 0.08 * gold - 0.07 * night,
  ];
  const sat = 0.07 * clear * day + 0.08 * gold + 0.02 * night - 0.14 * clamp(storm, 0, 1);
  return { lo, hi, sat };
}

/** Parámetros de cada nivel de calidad. */
const QUALITY: Record<Quality, { pixelRatio: number; shadows: boolean; shadowMap: number }> = {
  baja: { pixelRatio: 1, shadows: false, shadowMap: 512 },
  media: { pixelRatio: 1.5, shadows: true, shadowMap: 1024 },
  alta: { pixelRatio: 2, shadows: true, shadowMap: 2048 },
};

/** Clima "de manual" para pruebas (`__game.cmd.clima('tormenta')`). */
const WEATHER_PRESETS: Record<WeatherKind, { cloudiness: number; rain: number; fog: number; wind: number; waveHeight: number }> = {
  despejado: { cloudiness: 0.15, rain: 0, fog: 0, wind: 0.3, waveHeight: 0.6 },
  nublado: { cloudiness: 0.7, rain: 0, fog: 0.1, wind: 0.45, waveHeight: 0.9 },
  lluvia: { cloudiness: 0.9, rain: 0.7, fog: 0.2, wind: 0.55, waveHeight: 1.2 },
  tormenta: { cloudiness: 1, rain: 1, fog: 0.3, wind: 1, waveHeight: 2.6 },
  niebla: { cloudiness: 0.6, rain: 0, fog: 0.85, wind: 0.15, waveHeight: 0.5 },
};

const num = (v: number, d: number): number => (Number.isFinite(v) ? v : d);

/** Salpicadura de un sonido del bus: grande (gancho), pequeña (corcho) o ninguna (null). */
/**
 * ¿Cae en el mar un sonido de chapoteo en (x, y, z)? No si suena muy por encima del agua (en
 * cubierta) ni dentro de la eslora y la manga del casco.
 */
export function splashOnSea(x: number, y: number | undefined, z: number, hull: HullProfile): boolean {
  if (y !== undefined && Number.isFinite(y) && y > WATERLINE_Y + 1.5) return false;
  const hw = hullHalfWidthAt(hull, x);
  return !(hw >= 0 && Math.abs(z) < hw);
}

export function sfxSplash(name: string): boolean | null {
  if (name === 'chapoteo') return true;
  if (name === 'chapoteo_corcho') return false;
  return null;
}

/** Antialias (MSAA del contexto) que pide cada calidad. */
export function antialiasFor(q: Quality): boolean {
  return q !== 'baja';
}

/** ¿Hay que recargar para que la calidad `q` tenga su antialias, con un contexto creado con `contextAntialias`? */
export function reloadNeededFor(contextAntialias: boolean, q: Quality): boolean {
  return antialiasFor(q) !== contextAntialias;
}

export class Renderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  /** Grupo que se balancea con las olas. Todo lo que vive "en el barco" cuelga de aquí (coords locales). */
  readonly shipRoot = new THREE.Group();
  /** Marco del océano (restos flotantes, islas). El barco está en el origen; el agua se desplaza. */
  readonly worldRoot = new THREE.Group();

  private quality: Quality;
  private readonly waves = new WaveField();
  private readonly ocean: Ocean;
  private readonly sky: Sky;
  private readonly clouds: Clouds;
  private readonly rain: Rain;
  private readonly lightning: Lightning;
  private readonly sightings: SightingsView;
  private readonly birds: Birds;
  private readonly spray = new Spray();
  /** Aros de espuma de las salpicaduras (corcho, gancho). */
  private readonly ripples = new Ripples();
  /** Líneas de viento sobre el mar (de día y con viento). */
  private readonly windLines = new WindLines();
  private readonly windColor = new THREE.Color();
  /** ¿Pasa (x, z) por encima del barco (con margen)? Las líneas de viento lo evitan. */
  private readonly overShip = (x: number, z: number): boolean => {
    const h = this.hull;
    if (x < h.xMin - 4 || x > h.xMax + 4) return false;
    const hw = hullHalfWidthAt(h, THREE.MathUtils.clamp(x, h.xMin, h.xMax));
    return Math.abs(z) < Math.max(0, hw) + 2;
  };
  /** Último sonido atendido (el mismo aviso puede llegar por dos suscripciones). */
  private lastSfx: object | null = null;
  private sfxHooked = false;
  private readonly marine = new MarineLife();
  /** Uniformes compartidos por los halos de luz (puerto, fuegos). */
  private readonly glowShared = sceneGlow();
  private readonly harbor: HarborView;
  private readonly celebration: Celebration;
  private lastArrived = false;
  private readonly flashTint = new THREE.Color();
  private readonly bufSize = new THREE.Vector2();
  /** Antialias con el que se creó el contexto (no puede cambiar sin recargar). */
  readonly antialias: boolean;
  private readonly bow = new THREE.Vector3();
  private readonly sprayColor = new THREE.Color();
  private readonly motion = new ShipMotion();
  private readonly sun: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly fog = new THREE.FogExp2('#bfe0ea', 0.0007);
  private readonly atm = createAtmosphere();
  private region: RegionColors | null = null;
  private readonly regionTargets = new Map<string, RegionColors>();
  private readonly rainColor = new THREE.Color();
  private regionId = '';
  private hull: HullProfile;
  private hullKey = '';
  private lastState: GameState | null = null;
  private lastTime: number | null = null;
  private readonly camPos = new THREE.Vector3();
  private readonly camDir = new THREE.Vector3();
  private viewAz: number | null = null;
  private readonly center = new THREE.Vector3();
  private debugCam: THREE.PerspectiveCamera | null = null;
  /** Depuración: fuerza el banco de peces visual. */
  private forceFish = false;
  /** `waterHeight` ligada (se pasa a los subsistemas sin crear cierres en cada frame). */
  private readonly waterFn = (x: number, z: number): number => this.waterHeight(x, z);
  private readonly splashFn = (x: number, y: number, z: number, big: boolean): void => {
    this.spray.burst(x, y, z, big ? 14 : 6, big ? 3.2 : 2, big ? 1.8 : 1);
    if (big) this.ripples.spawn(x, z, true);
  };

  constructor(
    readonly container: HTMLElement,
    quality: Quality,
  ) {
    this.quality = quality;
    // El antialias solo puede fijarse al crear el contexto (cambiarlo requiere recargar).
    this.antialias = antialiasFor(quality);
    this.renderer = new THREE.WebGLRenderer({ antialias: this.antialias, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY[quality].pixelRatio));
    this.renderer.setSize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene.name = 'escena';
    this.scene.background = new THREE.Color('#bfe0ea');
    this.scene.fog = this.fog;
    this.shipRoot.name = 'barco';
    this.shipRoot.matrixAutoUpdate = false;
    this.worldRoot.name = 'oceano-marco';
    this.scene.add(this.shipRoot, this.worldRoot);

    this.hemi = new THREE.HemisphereLight('#cfe8f5', '#2b5266', 1.1);
    this.hemi.name = 'luz-cielo';
    this.sun = new THREE.DirectionalLight('#fff2dd', 3);
    this.sun.name = 'luz-sol';
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.hull = waterlineProfile(10, 4);
    this.waves.hull = this.hull;
    this.ocean = new Ocean(quality);
    this.sky = new Sky();
    this.clouds = new Clouds(quality);
    this.rain = new Rain(quality);
    this.lightning = new Lightning();
    this.sightings = new SightingsView(this.worldRoot);
    this.birds = new Birds();
    this.harbor = new HarborView(this.glowShared, quality);
    this.worldRoot.add(this.harbor.root);
    this.celebration = new Celebration(this.glowShared);
    this.scene.add(this.celebration.group);
    this.scene.add(this.sky.group, this.ocean.mesh, this.clouds.mesh, this.rain.lines, this.rain.splashes, this.lightning.mesh, this.birds.mesh, this.spray.points, this.ripples.group, this.windLines.group, this.marine.fishMesh, this.marine.dolphinMesh);
    this.applyQuality(quality, false);
    this.registerDebug();
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /**
   * Actitud actual del barco sobre las olas (cabeceo y balanceo en radianes, arfada en metros).
   * Útil para el audio (crujidos) o efectos de cámara. Solo lectura.
   */
  get attitude(): { pitch: number; roll: number; heave: number } {
    return { pitch: this.motion.pitch.x, roll: this.motion.roll.x, heave: this.motion.heave.x };
  }

  /**
   * Aviso de cada estallido de fuegos artificiales (posición en el marco del océano: el barco en el
   * origen), para que el audio suene a la vez que se ve. null = sin aviso.
   */
  set onFirework(fn: ((x: number, y: number, z: number) => void) | null) {
    this.celebration.onBurst = fn;
  }

  /** ¿Hay fuegos o farolillos en el cielo? (audio de fiesta, pruebas). */
  get celebrating(): boolean {
    return this.celebration.active;
  }

  /**
   * Efecto visual de un sonido puntual del bus 'sfx' (el juego lo conecta: `bus.on('sfx', (e) =>
   * renderer.onSfx(e))`): el corcho al caer al agua y el gancho al zambullirse salpican. Devuelve si
   * hubo efecto.
   */
  onSfx(e: { name: string; x?: number; y?: number; z?: number }): boolean {
    if (e === this.lastSfx) return false;
    this.lastSfx = e;
    if (e.x === undefined || e.z === undefined || !Number.isFinite(e.x) || !Number.isFinite(e.z)) return false;
    const big = sfxSplash(e.name);
    if (big === null) return false;
    // solo en el mar: un chapoteo en cubierta (el cubo que no apaga nada) no salpica el océano
    if (!splashOnSea(e.x, e.y, e.z, this.hull)) return false;
    this.splash(e.x, e.z, big);
    return true;
  }

  /** Salpicadura en el agua en (x, z) del marco del océano: gotas y un aro de espuma que se abre. */
  splash(x: number, z: number, big: boolean): void {
    const y = this.waterHeight(x, z);
    this.spray.burst(x, y, z, big ? 14 : 8, big ? 2.6 : 1.7, big ? 1.5 : 0.9);
    this.ripples.spawn(x, z, big);
    this.splashes++;
  }

  /**
   * Puente provisional con el bus de sonidos: hasta que el juego conecte `onSfx` (núcleo), la vista
   * se suscribe sola a través del objeto del juego publicado en `window.__game` (siempre existe).
   * Si luego se conecta también por el núcleo, `onSfx` descarta el aviso repetido.
   */
  private hookSfx(): void {
    if (this.sfxHooked || typeof window === 'undefined') return;
    type SfxEv = { name: string; x?: number; y?: number; z?: number };
    const bus = (window as unknown as { __game?: { ctx?: { bus?: { on?: (t: 'sfx', h: (e: SfxEv) => void) => unknown } } } }).__game?.ctx?.bus;
    if (!bus?.on) return;
    this.sfxHooked = true;
    bus.on('sfx', (e) => this.onSfx(e));
  }

  /** Salpicaduras hechas (pruebas). */
  splashes = 0;
  /** Pulido visual de la ola 2 activo (contornos, gradación, halos); `pulido(false)` lo quita para medir. */
  private polish = true;

  /** Altura del agua (coordenadas del océano, barco en el origen). Misma función que el shader. */
  waterHeight(x: number, z: number): number {
    return WATERLINE_Y + this.waves.heightAt(x, z);
  }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.applyQuality(q, true);
  }

  /**
   * ¿Hace falta recargar la página para que la calidad `q` quede completa? Solo el antialias
   * (MSAA) depende del contexto WebGL, que no puede cambiarse en caliente: al pasar de baja a
   * media/alta (o al revés) el resto se aplica ya y el suavizado de bordes, al recargar.
   */
  needsReloadFor(q: Quality): boolean {
    return reloadNeededFor(this.antialias, q);
  }

  private applyQuality(q: Quality, recompile: boolean): void {
    this.quality = q;
    const cfg = QUALITY[q];
    // Contorno de tinta de gatitos y muebles: solo en media y alta.
    setOutlineQuality(q);
    this.windLines.setQuality(q);
    // sin sombras de verdad, sombra redonda bajo los gatitos
    setBlobShadows(!cfg.shadows);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pixelRatio));
    this.resize();
    this.renderer.shadowMap.enabled = cfg.shadows;
    this.sun.castShadow = cfg.shadows;
    if (cfg.shadows && this.sun.shadow.mapSize.x !== cfg.shadowMap) {
      this.sun.shadow.mapSize.set(cfg.shadowMap, cfg.shadowMap);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.ocean.setQuality(q);
    this.clouds.setQuality(q);
    this.rain.setQuality(q);
    this.harbor.setQuality(q);
    if (recompile) {
      // Activar/desactivar sombras cambia los programas de los materiales iluminados.
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!m) return;
        for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
      });
    }
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h);
    setOutlineViewHeight(h);
    if (this.debugCam) {
      this.debugCam.aspect = w / h;
      this.debugCam.updateProjectionMatrix();
    }
  }

  /* ================================================================== */
  /* Actualización por frame                                             */
  /* ================================================================== */

  update(state: GameState, layout: ShipLayout, dtReal: number, camera: THREE.Camera): void {
    const dt = clamp(num(dtReal, 0), 0, 0.1);
    const newSim = state !== this.lastState;
    this.lastState = state;
    const w = state.weather;
    const v = state.voyage;

    // --- Tiempo de juego transcurrido (saltos: carga, depuración → sin arrastre) ---
    let dGame = this.lastTime === null || newSim ? 0 : state.time - this.lastTime;
    if (!(dGame >= 0) || dGame > 5) dGame = 0;
    this.lastTime = state.time;

    // --- Casco (cambia con las ampliaciones) ---
    const hk = `${layout.length}x${layout.width}`;
    if (hk !== this.hullKey) {
      this.hullKey = hk;
      this.hull = waterlineProfile(layout.length, layout.width);
      this.waves.hull = this.hull;
      let hwMax = 0;
      for (let i = 0; i < HULL_SAMPLES; i++) hwMax = Math.max(hwMax, this.hull.hw[i]!);
      this.waves.wake.hwMid = hwMax;
      this.waves.wake.hwStern = this.hull.hw[0]! > 0 ? this.hull.hw[0]! : hwMax;
    }

    // --- Oleaje y desplazamiento del agua hacia popa ---
    const speed = Math.max(0, num(v.speed, 0));
    const driftPerMin = (VISUAL_DRIFT * speed) / 6;
    const ds = driftPerMin * dGame;
    this.waves.wake.sf = clamp(speed / 6, 0, 1.5);
    if (newSim) this.waves.setSea(num(w.waveHeight, 0.6), num(w.wind, 0.3), num(w.windDir, 0.6));
    this.waves.advance(dt, ds, num(w.waveHeight, 0.6), num(w.wind, 0.3), num(w.windDir, 0.6));

    // --- Paleta de la región (transición suave) ---
    const reg = REGIONS[v.regionId] ?? REGIONS[START_REGION]!;
    let target = this.regionTargets.get(reg.id);
    if (!target) {
      target = regionColors(reg.palette);
      this.regionTargets.set(reg.id, target);
    }
    if (!this.region || newSim) {
      this.region = regionColors(reg.palette);
    } else {
      // Al entrar en otra región la paleta cambia poco a poco (≈ 15 s).
      lerpRegionColors(this.region, target, 1 - Math.exp(-dt / 6));
    }
    this.regionId = reg.id;

    // --- Atmósfera ---
    this.lightning.update(dt, num(w.lightning, 0), this.camPos, this.viewAz);
    computeAtmosphere(
      state.time,
      this.region,
      { cloudiness: num(w.cloudiness, 0.2), rain: num(w.rain, 0), fog: num(w.fog, 0), wind: num(w.wind, 0.3), flash: this.lightning.flash },
      this.atm,
    );
    const atm = this.atm;
    if (this.polish) {
      const grade = gradeFor(atm.day, atm.golden, atm.storm, atm.overcast);
      setColorGrade(grade.lo, grade.hi, grade.sat);
    } else setColorGrade([0, 0, 0], [0, 0, 0], 0);

    // --- Barco sobre las olas ---
    if (newSim) this.motion.reset();
    this.motion.update(dt, this.waves, this.hull, this.waves.wind, this.waves.windDir, atm.storm, this.shipRoot);

    // --- Cámara (posición mundial) ---
    const cam = this.debugCam ?? camera;
    cam.updateWorldMatrix(true, false);
    this.camPos.setFromMatrixPosition(cam.matrixWorld);
    this.camDir.set(0, 0, -1).transformDirection(cam.matrixWorld);
    this.viewAz = Math.hypot(this.camDir.x, this.camDir.z) > 0.05 ? Math.atan2(this.camDir.z, this.camDir.x) : null;

    // --- Luces y niebla ---
    const cx = (this.hull.xMin + this.hull.xMax) / 2;
    this.center.set(cx, 4, 0).applyMatrix4(this.shipRoot.matrixWorld);
    this.sun.position.copy(this.center).addScaledVector(atm.lightDir, 180);
    this.sun.target.position.copy(this.center);
    this.sun.target.updateMatrixWorld();
    this.sun.color.copy(atm.lightColor);
    this.sun.intensity = atm.lightIntensity;
    if (this.sun.castShadow) {
      const R = (this.hull.xMax - this.hull.xMin) / 2 + 14;
      const sc = this.sun.shadow.camera;
      if (sc.right !== R) {
        sc.left = -R;
        sc.right = R;
        sc.top = R;
        sc.bottom = -R;
        sc.near = 20;
        sc.far = 180 + R + 40;
        sc.updateProjectionMatrix();
      }
    }
    this.hemi.color.copy(atm.hemiSky);
    this.hemi.groundColor.copy(atm.hemiGround);
    this.hemi.intensity = atm.hemiIntensity;
    this.fog.color.copy(atm.fogColor);
    this.fog.density = atm.fogDensity;
    (this.scene.background as THREE.Color).copy(atm.fogColor);

    // --- Cielo, nubes ---
    this.sky.aurora = reg.id === 'boreal' ? 1 : 0;
    this.sky.update(atm, this.camPos, dt, hourOf(state.time), this.renderer.getPixelRatio());
    if (newSim) this.clouds.snap(num(w.cloudiness, 0.2));
    const windSpeed = this.waves.wind * 7;
    const wx = Math.cos(this.waves.windDir) * windSpeed;
    const wz = Math.sin(this.waves.windDir) * windSpeed;
    this.clouds.update(dt, ds, wx, wz, num(w.cloudiness, 0.2), atm);

    // --- Océano ---
    const u = this.ocean.uniforms;
    u.uShallow.value.copy(atm.waterShallow);
    u.uDeep.value.copy(atm.waterDeep);
    u.uFoamCol.value.copy(atm.foam).multiplyScalar(0.9);
    u.uSkyZen.value.copy(atm.zenith);
    u.uSkyHor.value.copy(atm.horizon);
    u.uSkyHorSun.value.copy(atm.horizonSun);
    u.uSunDirW.value.copy(atm.sunDir);
    u.uSunCol.value.copy(atm.sunColor).multiplyScalar(atm.day * (1 - atm.overcast * 0.9) * (1 - atm.fogAmount));
    u.uAlgae.value += ((reg.id === 'sargazos' ? 1 : 0) - u.uAlgae.value) * (1 - Math.exp(-dt / 6));
    // reflejo del cielo algo contenido: el agua conserva su turquesa (estilo cartoon)
    u.uReflect.value = 0.32 + 0.12 * atm.day;
    u.uAmbScale.value = atm.hemiWater / Math.max(0.05, atm.hemiIntensity);
    const crest = THREE.MathUtils.smoothstep(this.waves.wind, 0.25, 0.95) * 0.85 + atm.storm * 0.35;
    this.ocean.sync(this.waves, this.shipRoot.matrixWorld, crest);
    // Destellos del sol (o de la luna) en las facetas: el pico de Blinn-Phong se normaliza con la
    // intensidad de la luz para que el reflejo sea un camino de destellos (no una mancha blanca)
    // tanto a mediodía como al ocaso o con luna. Sin disco visible (nubes, niebla) no hay
    // destellos: `uGlint` apaga todo el término, también el Fresnel rasante (ver ocean.ts).
    const peak = ((0.5 * this.ocean.material.shininess + 1) / Math.PI) * Math.max(0.3, atm.lightIntensity);
    this.ocean.material.specular.setScalar(THREE.MathUtils.clamp(2 / peak, 0, 0.5));
    u.uGlint.value = atm.glint;

    // --- Lluvia y relámpagos ---
    this.rain.updateCover(layout, this.hull);
    this.rainColor.copy(atm.fogColor).lerp(atm.hemiSky, 0.3).multiplyScalar(0.85 + 0.6 * atm.day);
    this.rain.update(dt, num(w.rain, 0), wx * 1.2 - driftPerMin, wz * 1.2, this.camPos, this.shipRoot.matrixWorld, this.rainColor, WATERLINE_Y - 0.4, this.waterFn, this.renderer.getPixelRatio());

    // --- Salpicaduras (corcho, gancho) ---
    this.hookSfx();
    this.ripples.update(dt, ds, this.waterFn);

    // --- Líneas de viento ---
    this.windColor.copy(atm.foam).multiplyScalar(0.55 + 0.45 * atm.day);
    this.windLines.update(dt, ds, this.camPos, this.viewAz, this.waves.windDir, this.waves.wind, atm.day * (1 - atm.fogAmount), WATERLINE_Y, this.windColor, this.overShip);

    // --- Rociones de proa con mar movido ---
    this.bow.set(this.hull.xMax - 1.5, WATERLINE_Y, 0).applyMatrix4(this.shipRoot.matrixWorld);
    const rough = THREE.MathUtils.smoothstep(this.waves.ampTotal, 0.42, 1.2);
    this.spray.update(dt, this.bow, this.waterHeight(this.bow.x, this.bow.z), rough, this.waves.wake.sf, wx, wz, Math.max(1, hullHalfWidthAt(this.hull, this.hull.xMax - 4)), this.sprayColor.copy(atm.foam).multiplyScalar(0.35 + 0.65 * atm.day), this.renderer.getPixelRatio());

    // --- Avistamientos y decorado lejano ---
    this.sightings.update(state, dt, ds, this.waterFn, atm, newSim);

    // --- Puerto Esperanza: luz verde en el horizonte, fondeadero y celebración ---
    const g = this.glowShared;
    g.uTime.value = (g.uTime.value + dt) % 10000;
    this.renderer.getDrawingBufferSize(this.bufSize);
    g.uViewH.value = Math.max(1, this.bufSize.y);
    g.uPix.value = this.renderer.getPixelRatio();
    g.uFogDensity.value = atm.fogDensity;
    g.uWaterY.value = WATERLINE_Y;
    let hwMax = 0;
    for (let i = 0; i < HULL_SAMPLES; i++) hwMax = Math.max(hwMax, this.hull.hw[i]!);
    this.harbor.update(state, dt, ds, this.waterFn, atm, newSim, { xMin: this.hull.xMin, xMax: this.hull.xMax, halfWidth: hwMax });
    const arrived = !!state.story?.arrived;
    if (newSim) this.celebration.clear();
    else if (arrivalJustHappened(this.lastArrived, state, newSim)) this.celebration.start();
    this.lastArrived = arrived;
    const fiesta = fiestaLevel(state);
    if (this.celebration.active || fiesta > 0) this.celebration.update(dt, ds, atm, () => this.harbor.launchSpots(), { x: wx, z: wz }, fiesta);
    // Los estallidos tiñen un instante la luz ambiente (sobre todo de noche).
    const fl = this.celebration.flash;
    if (fl.r + fl.g + fl.b > 0.002) {
      const k = 0.35 + 0.65 * (1 - atm.day);
      this.hemi.color.add(this.flashTint.copy(fl).multiplyScalar(k));
      this.hemi.intensity += (fl.r + fl.g + fl.b) * 0.25 * k;
    }

    // --- Gaviotas: de día, más cerca de tierra o con banco de peces ---
    const land = reg.id === 'archipielago' || reg.id === FINAL_REGION || v.sightings.some((x) => x.kind === 'isla' || x.kind === 'naufragio');
    const fish = this.forceFish || state.events.active.some((e) => e.type === 'banco_peces');
    const want = (fish ? 0.9 : land ? 0.65 : 0.35) * THREE.MathUtils.smoothstep(atm.day, 0.35, 0.8) * (1 - atm.storm) * (1 - 0.6 * atm.fogAmount);
    this.birds.update(dt, want, cx);

    // --- Vida marina: peces con banco de peces; delfines con buen tiempo en aguas cálidas ---
    const warm = reg.id === 'templadas' || reg.id === 'archipielago' || reg.id === 'sargazos' || reg.id === FINAL_REGION;
    const dolphinsOk = warm && atm.day > 0.6 && atm.storm < 0.1 && this.waves.ampTotal < 0.6 && this.waves.wake.sf > 0.4;
    this.marine.update(dt, fish, dolphinsOk, ds, this.hull, this.waves.wake.sf, this.waterFn, this.splashFn);
  }

  render(camera: THREE.Camera): void {
    this.renderer.render(this.scene, this.debugCam ?? camera);
  }

  dispose(): void {
    this.ocean.dispose();
    this.sky.dispose();
    this.clouds.dispose();
    this.rain.dispose();
    this.lightning.dispose();
    this.sightings.dispose();
    this.harbor.dispose();
    this.celebration.dispose();
    this.birds.dispose();
    this.spray.dispose();
    this.ripples.dispose();
    this.windLines.dispose();
    this.marine.dispose();
    this.sun.shadow.map?.dispose();
    this.renderer.dispose();
  }

  /* ================================================================== */
  /* Depuración                                                          */
  /* ================================================================== */

  /** Estado interno resumido (para pruebas y depuración). */
  debugInfo(): Record<string, unknown> {
    const d = this.motion.degrees;
    return {
      region: this.regionId,
      calidad: this.quality,
      antialias: this.antialias,
      cabeceo: +d.pitch.toFixed(2),
      balanceo: +d.roll.toFixed(2),
      arfada: +d.heave.toFixed(2),
      amplitud: +this.waves.ampTotal.toFixed(2),
      niebla: +this.fog.density.toFixed(5),
      luz: +this.sun.intensity.toFixed(2),
      casco: [+this.hull.xMin.toFixed(2), +this.hull.xMax.toFixed(2)],
      avistamientos: this.sightings.count,
      puerto: this.harbor.debugInfo(),
      fuegos: this.celebration.sparkCount,
      farolillos: this.celebration.lanternCount,
    };
  }

  private registerDebug(): void {
    // Cámara libre en coordenadas del océano: vista(px,py,pz, tx,ty,tz[, fov]); vista() la quita.
    registerDebug('vista', ((px?: number, py = 12, pz = 30, tx = 0, ty = 3, tz = 0, fov = 55) => {
      if (px === undefined) {
        this.debugCam = null;
        return 'vista del juego';
      }
      const c = this.debugCam ?? new THREE.PerspectiveCamera(fov, 1, 0.3, 3000);
      c.fov = fov;
      c.aspect = Math.max(1, this.container.clientWidth) / Math.max(1, this.container.clientHeight);
      c.position.set(px, py, pz);
      c.lookAt(tx, ty, tz);
      c.updateProjectionMatrix();
      this.debugCam = c;
      return 'vista libre';
    }) as never);
    // Fija un clima al instante: clima('tormenta').
    registerDebug('clima', ((kind: WeatherKind) => {
      const st = this.lastState;
      const p = WEATHER_PRESETS[kind];
      if (!st || !p) return 'clima desconocido';
      Object.assign(st.weather, p, { kind, blend: 1, remaining: Math.max(st.weather.remaining, 240) });
      return kind;
    }) as never);
    // Añade un avistamiento visual: avistamiento('isla', 60, 70, 1).
    registerDebug('avistamiento', ((kind: 'naufragio' | 'isla' | 'balsa' | 'mercante' | 'estructura', x = 60, distance = 70, side: 1 | -1 = 1, name = '') => {
      const st = this.lastState;
      if (!st) return null;
      const id = st.nextId++;
      st.voyage.sightings.push({ id, kind, name: name || kind, expiresAt: st.time + 120, side, distance, x, eventId: -1 });
      return id;
    }) as never);
    registerDebug('mundo', (() => this.debugInfo()) as never);
    // Mide el coste del pulido visual: pulido(false) quita contornos, gradación y halos del barco.
    registerDebug('pulido', ((on = true) => {
      this.polish = !!on;
      setOutlineQuality(on ? this.quality : 'baja');
      const halos = this.shipRoot.getObjectByName('halos-barco');
      if (halos) halos.visible = !!on;
      this.windLines.group.visible = !!on;
      return this.polish;
    }) as never);
    // Saca `n` líneas de viento ya, delante de la cámara (capturas): viento(4).
    registerDebug('viento', ((n = 4) => {
      for (let i = 0; i < n; i++) this.windLines.spawn(this.camPos, this.viewAz ?? 0, this.waves.windDir, 2 + this.waves.wind * 9, WATERLINE_Y, this.overShip);
      return this.windLines.active;
    }) as never);
    // Salpicadura del corcho (false) o del gancho (true) en (x, z): salpicar(6, 9, true).
    registerDebug('salpicar', ((x = 6, z = 9, big = true) => this.splash(x, z, !!big)) as never);
    // Fuerza un grupo de delfines junto a la proa (pruebas visuales).
    registerDebug('delfines', ((s = 40) => this.marine.startPod(s)) as never);
    // Fuerza (o quita) el banco de peces visual: peces('si') / peces().
    registerDebug('peces', ((on?: unknown) => (this.forceFish = !!on)) as never);
    // Lleva el barco a Puerto Esperanza, `millas` dentro del puerto (pruebas visuales). Con
    // `llegado` (por defecto) la llegada queda hecha y vista: ni fuegos ni pantalla final (la UI la
    // da por vista con su orden `uiHistoriaVista`, como al cargar una partida ya llegada). Con
    // `llegado = false` no se toca: si aún no se había llegado, la llegada ocurre como en una partida.
    registerDebug('puerto', ((millas = 6, llegado = true) => {
      const st = this.lastState;
      const port = REGIONS[FINAL_REGION];
      if (!st || !port) return null;
      const vv = st.voyage;
      vv.regionId = port.id;
      vv.regionLength = port.length;
      vv.regionDistance = Math.max(0, Math.min(port.length - 0.5, millas));
      vv.nextChoices = null;
      vv.chosenNext = null;
      if (vv.route[vv.route.length - 1] !== port.id) vv.route.push(port.id);
      st.story ??= { pages: [], revealed: false, arrived: false };
      st.story.revealed = true;
      if (llegado) {
        st.story.arrived = true;
        const cmd = (window as unknown as { __game?: { cmd?: Record<string, (() => unknown) | undefined> } }).__game?.cmd;
        cmd?.['uiHistoriaVista']?.();
      }
      this.lastArrived = st.story.arrived;
      this.region = null;
      return this.harbor.debugInfo();
    }) as never);
    // Rumbo a Puerto Esperanza con la luz verde en el horizonte: faltan `millas` para la bocana.
    registerDebug('luzVerde', ((millas = 25) => {
      const st = this.lastState;
      if (!st) return null;
      const vv = st.voyage;
      if (vv.regionId === FINAL_REGION) return 'ya estamos en Puerto Esperanza';
      st.story ??= { pages: [], revealed: false, arrived: false };
      st.story.revealed = true;
      st.story.arrived = false;
      this.lastArrived = false;
      vv.regionDistance = Math.max(0, vv.regionLength - Math.max(0.5, millas));
      vv.chosenNext = FINAL_REGION;
      return this.harbor.debugInfo();
    }) as never);
    // Fuegos artificiales y farolillos de la llegada (sin tocar la partida).
    registerDebug('fiesta', (() => {
      this.celebration.start();
      return 'fiesta';
    }) as never);
    // Repuebla el decorado lejano de la región actual (pruebas visuales).
    registerDebug('decorado', (() => {
      this.sightings.populate(this.regionId);
      return this.sightings.decorCount;
    }) as never);
  }
}
