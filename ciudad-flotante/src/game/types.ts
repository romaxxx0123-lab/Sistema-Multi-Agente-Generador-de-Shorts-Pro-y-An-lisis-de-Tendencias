/** Tipos compartidos de la capa de juego/presentación. */
export type GameMode = 'menu' | 'play' | 'build' | 'dead';

export type Quality = 'baja' | 'media' | 'alta';

export interface Settings {
  /** Sensibilidad del ratón (radianes por píxel ×1000). */
  sensitivity: number;
  invertY: boolean;
  fov: number;
  quality: Quality;
  /** Cámara: 'third' (por defecto, detrás del hombro del gatito) o 'first' (V cambia). */
  perspective: 'first' | 'third';
  tutorial: boolean;
  /** 0..1 */
  volume: number;
  /** Mostrar FPS. */
  showFps: boolean;
  /**
   * Movimiento de cámara 0..1: balanceo al andar, rebote al aterrizar y sacudidas en los impactos
   * (0 = cámara quieta, para quien se marea).
   */
  cameraMotion: number;
  /** Volumen de la música 0..1 (el general `volume` lo escala). */
  musicVolume: number;
  /**
   * Versión de los ajustes guardados (migraciones de una sola vez al cargar; ver
   * `migrateSettings`). Opcional: los guardados antiguos no la tienen.
   */
  version?: number;
}

/**
 * Versión actual de los ajustes. 2: la cámara pasa a tercera persona por defecto (los ajustes
 * guardados antes, sin versión, venían con la primera persona de serie).
 */
export const SETTINGS_VERSION = 2;

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 2.2,
  invertY: false,
  fov: 72,
  quality: 'media',
  perspective: 'third',
  tutorial: true,
  volume: 0.7,
  showFps: false,
  cameraMotion: 1,
  musicVolume: 0.6,
  version: SETTINGS_VERSION,
};

/**
 * Ajustes leídos del navegador → ajustes válidos. Los campos que falten o no tengan el tipo
 * esperado toman el valor por defecto. Migración de una sola vez: unos ajustes sin versión (o de
 * una versión anterior a la 2) pasan a tercera persona; desde ahí, la elección del jugador (V o
 * Ajustes) se respeta porque ya se guardan con la versión actual.
 */
export function migrateSettings(raw: unknown): Settings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_SETTINGS };
  const r = raw as Record<string, unknown>;
  // Se conservan los campos que esta versión no conoce (ajustes nuevos de otras partes del juego).
  const out = { ...DEFAULT_SETTINGS, ...r } as Settings;
  const o = out as unknown as Record<string, unknown>;
  const d = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  for (const k of ['sensitivity', 'fov', 'volume', 'cameraMotion', 'musicVolume'] as const) {
    const v = r[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) o[k] = d[k];
  }
  for (const k of ['volume', 'cameraMotion', 'musicVolume'] as const) out[k] = Math.max(0, Math.min(1, out[k]));
  for (const k of ['invertY', 'tutorial', 'showFps'] as const) if (typeof r[k] !== 'boolean') o[k] = d[k];
  if (r['quality'] !== 'baja' && r['quality'] !== 'media' && r['quality'] !== 'alta') out.quality = DEFAULT_SETTINGS.quality;
  if (r['perspective'] !== 'first' && r['perspective'] !== 'third') out.perspective = DEFAULT_SETTINGS.perspective;
  const ver = typeof r['version'] === 'number' && Number.isFinite(r['version']) ? r['version'] : 0;
  if (ver < 2) out.perspective = 'third';
  out.version = SETTINGS_VERSION;
  return out;
}

/** Paneles que la UI puede abrir. */
export type PanelRequest =
  | { kind: 'inventory'; tab?: 'objetos' | 'fabricar' | 'diario' }
  | { kind: 'station'; moduleId: number }
  | { kind: 'crate'; crateId: number }
  | { kind: 'npc'; npcId: string }
  | { kind: 'helm' }
  | { kind: 'trade'; eventId: number };

export interface PromptInfo {
  /** Tecla mostrada (E, Clic, Mantén E...). */
  key: string;
  text: string;
  sub?: string;
  /** 0..1 para acciones mantenidas. */
  progress?: number;
  disabled?: boolean;
  /** Acción secundaria (p.ej. "R: Reparar"). */
  alt?: { key: string; text: string; disabled?: boolean };
}

export type HighlightTarget =
  | { kind: 'prop'; key: string }
  | { kind: 'module'; id: number }
  | { kind: 'npc'; id: string }
  | { kind: 'debris'; id: number }
  | { kind: 'crate'; id: number };
