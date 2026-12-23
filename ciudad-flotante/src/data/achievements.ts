/**
 * LOGROS (ver src/sim/progress.ts): metas cortas con icono, nombre y pista.
 *
 * Cada logro mide un valor del estado (`metric`) y se consigue al llegar a `goal`. Las métricas las
 * calcula progress.ts (estadísticas del jugador, tripulación, historia, viaje, encargos…), así que
 * aquí solo hay datos. La pista es la condición en pocas palabras: se ve en la página «Logros» del
 * Diario mientras el logro está en silueta.
 */

/** Qué mide un logro. */
export type AchievementMetric =
  | 'peces'
  | 'restos'
  | 'fabricados'
  | 'construidos'
  | 'reparaciones'
  | 'fuegos'
  | 'mejoras'
  | 'ampliaciones'
  | 'tormentas'
  | 'rescates'
  | 'hojas'
  | 'rumbo'
  | 'llegada'
  | 'encargos'
  | 'amistades'
  | 'favores'
  | 'habitantes'
  | 'millas'
  | 'dias'
  | 'especies'
  | 'raros'
  | 'tesoros';

export interface AchievementDef {
  id: string;
  name: string;
  /** Glifo de src/ui/icons.ts. */
  glyph: string;
  metric: AchievementMetric;
  goal: number;
  /** Pista corta (la condición). */
  hint: string;
  /** Color del sello. */
  color: string;
}

const BLUE = '#3f8fd0';
const GREEN = '#4caf6a';
const GOLD = '#e8a63a';
const RED = '#e0573f';
const PURPLE = '#7b5cd6';
const PINK = '#c0508a';
const TEAL = '#2aa6a0';

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'primera_pesca', name: 'Primera pesca', glyph: 'fish', metric: 'peces', goal: 1, hint: 'Pesca un pez', color: BLUE },
  { id: 'buen_pescador', name: 'Buen pescador', glyph: 'fish', metric: 'peces', goal: 25, hint: 'Pesca 25 peces', color: TEAL },
  { id: 'al_gancho', name: '¡Al gancho!', glyph: 'lifebuoy', metric: 'restos', goal: 1, hint: 'Rescata un resto', color: BLUE },
  { id: 'rescatador', name: 'Rescatador', glyph: 'box', metric: 'restos', goal: 50, hint: 'Rescata 50 restos', color: TEAL },
  { id: 'manos_obra', name: 'Manos a la obra', glyph: 'hammer', metric: 'fabricados', goal: 1, hint: 'Fabrica algo', color: GOLD },
  { id: 'artesano', name: 'Artesano', glyph: 'gear', metric: 'fabricados', goal: 25, hint: 'Fabrica 25 cosas', color: GOLD },
  { id: 'primera_obra', name: 'Primera obra', glyph: 'hammer', metric: 'construidos', goal: 1, hint: 'Construye un módulo', color: GREEN },
  { id: 'arquitecto', name: 'Arquitecto naval', glyph: 'ship', metric: 'construidos', goal: 10, hint: 'Construye 10 módulos', color: GREEN },
  { id: 'como_nuevo', name: 'Mejor que nuevo', glyph: 'upgrade', metric: 'mejoras', goal: 1, hint: 'Mejora una instalación', color: GREEN },
  { id: 'mas_eslora', name: 'Más eslora', glyph: 'chevrons', metric: 'ampliaciones', goal: 1, hint: 'Amplía el casco', color: GREEN },
  { id: 'manitas', name: 'Manitas', glyph: 'wrench', metric: 'reparaciones', goal: 1, hint: 'Repara una avería', color: GOLD },
  { id: 'bombero', name: 'Bombero', glyph: 'fire', metric: 'fuegos', goal: 1, hint: 'Apaga un fuego', color: RED },
  { id: 'temporal', name: 'Capear el temporal', glyph: 'storm', metric: 'tormentas', goal: 1, hint: 'Sobrevive a una tormenta', color: PURPLE },
  { id: 'al_rescate', name: 'Al rescate', glyph: 'lifebuoy', metric: 'rescates', goal: 1, hint: 'Rescata a unos náufragos', color: RED },
  { id: 'tras_la_pista', name: 'Tras la pista', glyph: 'page', metric: 'hojas', goal: 3, hint: 'Lee 3 hojas del cuaderno', color: PINK },
  { id: 'rumbo', name: 'El rumbo de la capitana', glyph: 'compass', metric: 'rumbo', goal: 1, hint: 'Descubre el rumbo', color: PINK },
  { id: 'esperanza', name: 'Puerto Esperanza', glyph: 'lighthouse', metric: 'llegada', goal: 1, hint: 'Llega a Puerto Esperanza', color: PURPLE },
  { id: 'primer_encargo', name: 'Primer encargo', glyph: 'check', metric: 'encargos', goal: 1, hint: 'Cumple un encargo', color: GOLD },
  { id: 'de_confianza', name: 'Gatito de confianza', glyph: 'star', metric: 'encargos', goal: 5, hint: 'Cumple 5 encargos', color: GOLD },
  { id: 'gran_amistad', name: 'Gran amistad', glyph: 'heart', metric: 'amistades', goal: 1, hint: 'Dos gatitos, amigos', color: PINK },
  { id: 'mejor_amigo', name: 'Mejor amigo', glyph: 'smile', metric: 'favores', goal: 3, hint: '3 encargos a un gatito', color: PINK },
  { id: 'tripulacion', name: 'Tripulación', glyph: 'people', metric: 'habitantes', goal: 5, hint: '5 habitantes', color: TEAL },
  { id: 'ciudad_viva', name: 'Ciudad viva', glyph: 'people', metric: 'habitantes', goal: 10, hint: '10 habitantes', color: PURPLE },
  { id: 'trotamares', name: 'Trotamares', glyph: 'waves', metric: 'millas', goal: 500, hint: 'Navega 500 millas', color: BLUE },
  { id: 'una_semana', name: 'Una semana a flote', glyph: 'sun', metric: 'dias', goal: 8, hint: 'Llega al día 8', color: GOLD },
  // Pecera (src/sim/collection.ts): especies distintas, peces raros o legendarios y tesoros.
  { id: 'acuario', name: 'Acuario', glyph: 'fish', metric: 'especies', goal: 5, hint: '5 especies en la Pecera', color: TEAL },
  { id: 'naturalista', name: 'Naturalista', glyph: 'book', metric: 'especies', goal: 10, hint: '10 especies en la Pecera', color: BLUE },
  { id: 'pecera_llena', name: 'Pecera llena', glyph: 'fish', metric: 'especies', goal: 20, hint: 'Las 20 especies', color: PURPLE },
  { id: 'pieza_rara', name: '¡Pieza rara!', glyph: 'star', metric: 'raros', goal: 1, hint: 'Pesca un pez raro', color: GOLD },
  { id: 'cazatesoros', name: 'Cazatesoros', glyph: 'chest', metric: 'tesoros', goal: 6, hint: 'Los 6 tesoros', color: GOLD },
];

export const ACHIEVEMENT_BY_ID: Record<string, AchievementDef> = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a]));
