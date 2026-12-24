/**
 * PINTURA DE LOS GATITOS: pelaje, ojos y brillos dibujados en el sombreador.
 *
 * Las rayas, el hocico, los calcetines y los ojos no se pintan por vértice (saldrían borrosos o
 * poligonales en un primer plano): son formas definidas por su DISTANCIA AL BORDE en metros de
 * diseño, que el sombreador evalúa en cada píxel. Quedan nítidas a cualquier distancia, con el
 * mismo dibujo en todos los gatos del mismo tipo y sin texturas ni más llamadas de dibujo.
 *
 * Atributos que añade characterModel.ts a la malla:
 *  - `pelo` (vec4): punto de diseño (x a la derecha, y arriba, f hacia delante) y zona del cuerpo.
 *    En la cola, x es la longitud recorrida desde la base. En los ojos, (x, y) va de −1 a 1 dentro
 *    del óvalo y f es el lado. Zona: 0..6 pelo, EYE_ZONE ojo, GLOSS_ZONE brillo de barniz, −1 nada.
 *  - `gato` (float): tipo de pelaje (índice en FURS), +100 si está enfermo.
 *
 * `furMarks` es la misma cuenta en TypeScript (la usan las pruebas y el color medio por vértice):
 * si se cambia un dibujo hay que cambiarlo en los dos sitios, que están uno debajo del otro.
 */
import * as THREE from 'three';

/** Tipos de pelaje: color base, rayas o manchas, blanco del hocico y de los calcetines, puntas. */
export interface Fur {
  name: string;
  base: string;
  /** Rayas de atigrado (frente, mofletes, brazos y anillos de la cola). */
  stripes?: string;
  /** Hocico, barbilla y bigoteras blancos. */
  muzzle?: string;
  /** Zarpas y punta de la cola blancas. */
  socks?: string;
  /** Manchas de carey (dos colores). */
  patches?: [string, string];
  /** Puntas oscuras del siamés (cara, orejas, zarpas y cola). */
  points?: string;
  eyes: string;
}

export const FURS: readonly Fur[] = [
  { name: 'atigrado naranja', base: '#f39a45', stripes: '#c45a22', muzzle: '#fff3df', eyes: '#7cc142' },
  { name: 'gris atigrado', base: '#a7aeb9', stripes: '#5d6573', muzzle: '#f3f1ec', eyes: '#f2b632' },
  { name: 'negro con pechera', base: '#2f2d35', muzzle: '#f7f4ee', socks: '#f7f4ee', eyes: '#c8d93a' },
  { name: 'blanco', base: '#f8f4ec', eyes: '#58b4f2' },
  { name: 'carey', base: '#f7f0e4', patches: ['#e5893a', '#3d3532'], eyes: '#e8a33a' },
  { name: 'siamés', base: '#f0e4cf', points: '#5a4033', eyes: '#3f9ff0' },
  { name: 'pardo', base: '#a06d42', stripes: '#5b3a22', muzzle: '#f4e6d0', eyes: '#8fcf4a' },
];

/** Zona del cuerpo de cada vértice (según su hueso dominante), para pintar el pelaje. */
export const enum Zone {
  Body = 0,
  Head = 1,
  Ear = 2,
  Tail = 3,
  Hand = 4,
  Foot = 5,
  Arm = 6,
}
export const EYE_ZONE = 10;
export const GLOSS_ZONE = 11;
export const NO_PAINT = -1;

/** Cola de diseño (personas.py, TAIL) en (y, z del juego) y longitud total con la punta redonda. */
const TAIL_PATH: readonly [number, number][] = [[0.86, 0.13], [0.8, 0.3], [0.9, 0.44], [1.08, 0.5], [1.22, 0.47]];
export const TAIL_LEN = 0.77;

/** Longitud recorrida de la cola (m de diseño) en el punto más cercano de su curva. */
export function tailLength(y: number, z: number): number {
  let best = Infinity;
  let at = 0;
  let acc = 0;
  for (let i = 0; i + 1 < TAIL_PATH.length; i++) {
    const [ay, az] = TAIL_PATH[i]!;
    const [by, bz] = TAIL_PATH[i + 1]!;
    const l = Math.hypot(by - ay, bz - az);
    let t = ((y - ay) * (by - ay) + (z - az) * (bz - az)) / (l * l);
    t = Math.max(i === 0 ? -1 : 0, i + 2 === TAIL_PATH.length ? t : Math.min(1, t));
    const d = Math.hypot(ay + (by - ay) * t - y, az + (bz - az) * t - z);
    if (d < best) {
      best = d;
      at = acc + l * t;
    }
    acc += l;
  }
  return at;
}

/** Dibujo del pelaje: 0 liso, 1 atigrado, 2 manchas, 3 puntas. */
const pattern = (f: Fur): number => (f.stripes ? 1 : f.patches ? 2 : f.points ? 3 : 0);

const NONE = -0.05;

/* ---------------- el dibujo, en TypeScript ---------------- */

/** Distancia al borde (m, positiva dentro) de la marca A (rayas, mancha 1, puntas) y la B (blanco, mancha 2). */
export function furMarks(fur: Fur, zone: Zone, x: number, y: number, f: number): [number, number] {
  const p = pattern(fur);
  const ax = Math.abs(x);
  let a = NONE;
  let b = NONE;
  const lens = (u: number): number => 1 - u * u;
  const blob = (cx: number, cy: number, cf: number, r: number): number => r - Math.hypot(x - cx, y - cy, f - cf) + 0.012 * Math.sin(x * 34 + y * 27) * Math.sin(f * 30 + y * 19);
  if (p === 1) {
    if (zone === Zone.Head) {
      const top = Math.atan2(f - 0.01, y - 1.435);
      const side = Math.atan2(ax, f);
      a = Math.max(a, 0.024 * (1 - Math.pow((top - 0.1) / 0.86, 4)) - ax);
      a = Math.max(a, 0.021 * (1 - Math.pow((top - 0.05) / 0.72, 4)) - Math.abs(ax - 0.083 - 0.03 * (0.8 - top)));
      a = Math.max(a, 0.019 * lens((side - 1.6) / 0.6) - Math.abs(y - 1.405 - 0.035 * (side - 1)));
      a = Math.max(a, 0.019 * lens((side - 1.65) / 0.6) - Math.abs(y - 1.325 - 0.02 * (side - 1)));
      if (f < -0.02) for (let i = 0; i < 3; i++) a = Math.max(a, Math.min(-0.02 - f, 0.02 * lens(x / 0.17) - Math.abs(y - 1.36 - 0.095 * i)));
    } else if (zone === Zone.Arm) {
      a = Math.max(a, 0.022 - Math.min(Math.abs(y - 0.93), Math.abs(y - 0.845)));
    } else if (zone === Zone.Tail) {
      const m = (((x - 0.03) % 0.14) + 0.14) % 0.14;
      a = Math.max(a, 0.032 - Math.abs(m - 0.07), x - (TAIL_LEN - 0.1));
    } else if (zone === Zone.Foot) a = NONE;
  } else if (p === 2) {
    if (zone === Zone.Head) {
      a = Math.max(blob(0.18, 1.6, 0.13, 0.155), blob(-0.2, 1.42, -0.17, 0.16));
      b = Math.max(blob(-0.19, 1.61, 0.1, 0.135), blob(0.15, 1.45, -0.2, 0.15));
    } else if (zone === Zone.Ear) {
      if (x > 0) a = 0.05;
      else b = 0.05;
    } else if (zone === Zone.Tail) {
      a = 0.12 - Math.abs(x - 0.14);
      b = x - 0.42;
    } else if (zone === Zone.Arm) {
      if (x < 0) a = y - 0.86;
      else b = 0.035 - Math.abs(y - 0.9);
    } else if (zone === Zone.Foot && x > 0) a = 0.05;
  } else if (p === 3) {
    if (zone === Zone.Ear || zone === Zone.Hand || zone === Zone.Foot) a = 0.05;
    else if (zone === Zone.Tail) a = x - 0.2;
    else if (zone === Zone.Arm) a = 0.86 - y;
    else if (zone === Zone.Head) a = Math.min(0.15 * (1 - Math.hypot(x / 0.2, (y - 1.385) / 0.16)), f * 0.8);
  }
  if (fur.muzzle && zone === Zone.Head) {
    const m = 0.085 * (1 - Math.hypot(x / 0.125, (y - 1.335) / (y > 1.335 ? 0.075 : 0.17)));
    const blaze = Math.min(0.036 * (1 - (y - 1.38) / 0.185) - ax, y - 1.33);
    // unión suave de la bigotera con el pico que sube entre los ojos
    const h = Math.max(0.03 - Math.abs(m - blaze), 0) / 0.03;
    b = Math.min(Math.max(m, blaze) + h * h * 0.0075, f);
  }
  if (fur.socks) {
    if (zone === Zone.Hand) b = 0.8 - y;
    else if (zone === Zone.Foot) b = 0.05;
    else if (zone === Zone.Tail) b = x - (TAIL_LEN - 0.13);
  }
  return [Math.max(a, NONE), Math.max(b, NONE)];
}

const _a = new THREE.Color();
/** Color de la marca A y de la B de un pelaje (el base si no tiene). */
const markA = (f: Fur): string => f.stripes ?? f.patches?.[0] ?? f.points ?? f.base;
const markB = (f: Fur): string => f.muzzle ?? f.patches?.[1] ?? f.socks ?? f.base;

/** Color del pelo en un punto de diseño (sin el suavizado del borde): lo que dibuja el sombreador. */
export function furColor(fur: Fur, zone: Zone, x: number, y: number, f: number, out: THREE.Color): THREE.Color {
  const [a, b] = furMarks(fur, zone, x, y, f);
  out.set(fur.base);
  if (a > 0) out.lerp(_a.set(markA(fur)), fur.points ? Math.min(1, 0.5 + a * 12) : 1);
  if (b > 0) out.set(markB(fur));
  return out;
}

/* ---------------- el dibujo, en GLSL ---------------- */

const num = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
const rgb = (hex: string): string => {
  const c = new THREE.Color(hex);
  return `vec3( ${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)} )`;
};
const list = (type: string, vals: string[]): string => `${type}[ ${vals.length} ]( ${vals.join(', ')} )`;

export const PAINT_VERTEX_PARS = /* glsl */ `
attribute vec4 pelo;
attribute float gato;
varying vec4 vPelo;
varying float vGato;
`;

/** Declaraciones del sombreador de píxel; recibe el tinte de enfermo y cuánto se mezcla. */
export const paintFragmentPars = (sickTint: string, sickMix: number): string => /* glsl */ `
varying vec4 vPelo;
varying float vGato;
const vec3 PEL_BASE[ ${FURS.length} ] = ${list('vec3', FURS.map((f) => rgb(f.base)))};
const vec3 PEL_A[ ${FURS.length} ] = ${list('vec3', FURS.map((f) => rgb(markA(f))))};
const vec3 PEL_B[ ${FURS.length} ] = ${list('vec3', FURS.map((f) => rgb(markB(f))))};
// dibujo (0 liso, 1 atigrado, 2 manchas, 3 puntas), hocico blanco y calcetines
const ivec3 PEL_TIPO[ ${FURS.length} ] = ${list('ivec3', FURS.map((f) => `ivec3( ${pattern(f)}, ${f.muzzle ? 1 : 0}, ${f.socks ? 1 : 0} )`))};
float pelLente( float u ) { return 1.0 - u * u; }
float pelMancha( vec3 p, vec3 c, float r ) {
	return r - length( p - c ) + 0.012 * sin( p.x * 34.0 + p.y * 27.0 ) * sin( p.z * 30.0 + p.y * 19.0 );
}
// Distancia al borde (m, positiva dentro) de las marcas A y B; igual que furMarks() en TypeScript.
vec2 pelMarcas( ivec3 tipo, int zona, vec3 p ) {
	float ax = abs( p.x );
	float a = ${num(NONE)};
	float b = ${num(NONE)};
	if ( tipo.x == 1 ) {
		if ( zona == 1 ) {
			float top = atan( p.z - 0.01, p.y - 1.435 );
			float lado = atan( ax, p.z );
			float u = ( top - 0.1 ) / 0.86;
			a = max( a, 0.024 * ( 1.0 - u * u * u * u ) - ax );
			u = ( top - 0.05 ) / 0.72;
			a = max( a, 0.021 * ( 1.0 - u * u * u * u ) - abs( ax - 0.083 - 0.03 * ( 0.8 - top ) ) );
			a = max( a, 0.019 * pelLente( ( lado - 1.6 ) / 0.6 ) - abs( p.y - 1.405 - 0.035 * ( lado - 1.0 ) ) );
			a = max( a, 0.019 * pelLente( ( lado - 1.65 ) / 0.6 ) - abs( p.y - 1.325 - 0.02 * ( lado - 1.0 ) ) );
			if ( p.z < -0.02 ) for ( int i = 0; i < 3; i ++ ) a = max( a, min( -0.02 - p.z, 0.02 * pelLente( p.x / 0.17 ) - abs( p.y - 1.36 - 0.095 * float( i ) ) ) );
		} else if ( zona == 6 ) {
			a = max( a, 0.022 - min( abs( p.y - 0.93 ), abs( p.y - 0.845 ) ) );
		} else if ( zona == 3 ) {
			a = max( a, max( 0.032 - abs( mod( p.x - 0.03, 0.14 ) - 0.07 ), p.x - ${num(TAIL_LEN - 0.1)} ) );
		}
	} else if ( tipo.x == 2 ) {
		if ( zona == 1 ) {
			a = max( pelMancha( p, vec3( 0.18, 1.6, 0.13 ), 0.155 ), pelMancha( p, vec3( -0.2, 1.42, -0.17 ), 0.16 ) );
			b = max( pelMancha( p, vec3( -0.19, 1.61, 0.1 ), 0.135 ), pelMancha( p, vec3( 0.15, 1.45, -0.2 ), 0.15 ) );
		} else if ( zona == 2 ) {
			if ( p.x > 0.0 ) a = 0.05; else b = 0.05;
		} else if ( zona == 3 ) {
			a = 0.12 - abs( p.x - 0.14 );
			b = p.x - 0.42;
		} else if ( zona == 6 ) {
			if ( p.x < 0.0 ) a = p.y - 0.86; else b = 0.035 - abs( p.y - 0.9 );
		} else if ( zona == 5 && p.x > 0.0 ) a = 0.05;
	} else if ( tipo.x == 3 ) {
		if ( zona == 2 || zona == 4 || zona == 5 ) a = 0.05;
		else if ( zona == 3 ) a = p.x - 0.2;
		else if ( zona == 6 ) a = 0.86 - p.y;
		else if ( zona == 1 ) a = min( 0.15 * ( 1.0 - length( vec2( p.x / 0.2, ( p.y - 1.385 ) / 0.16 ) ) ), p.z * 0.8 );
	}
	if ( tipo.y == 1 && zona == 1 ) {
		float m = 0.085 * ( 1.0 - length( vec2( p.x / 0.125, ( p.y - 1.335 ) / ( p.y > 1.335 ? 0.075 : 0.17 ) ) ) );
		float pico = min( 0.036 * ( 1.0 - ( p.y - 1.38 ) / 0.185 ) - ax, p.y - 1.33 );
		float h = max( 0.03 - abs( m - pico ), 0.0 ) / 0.03;
		b = min( max( m, pico ) + h * h * 0.0075, p.z );
	}
	if ( tipo.z == 1 ) {
		if ( zona == 4 ) b = 0.8 - p.y;
		else if ( zona == 5 ) b = 0.05;
		else if ( zona == 3 ) b = p.x - ${num(TAIL_LEN - 0.13)};
	}
	return max( vec2( a, b ), vec2( ${num(NONE)} ) );
}
// Pelo: el color de vértice es el base ya sombreado (coloretes, barbilla); las marcas llevan esa misma sombra.
vec3 pelColor( vec3 vert, vec4 pelo, float gato, int zona ) {
	float enfermo = step( 99.5, gato ) * ${num(sickMix)};
	int g = int( mod( gato + 0.5, 100.0 ) );
	vec3 tinte = ${rgb(sickTint)};
	vec3 base = mix( PEL_BASE[ g ], tinte, enfermo );
	vec3 sombra = vert / max( base, vec3( 0.004 ) );
	vec2 m = pelMarcas( PEL_TIPO[ g ], zona, pelo.xyz );
	vec2 w = clamp( fwidth( m ) * 0.8, vec2( 0.0006 ), vec2( 0.01 ) );
	if ( PEL_TIPO[ g ].x == 3 ) w.x = 0.042;
	m = smoothstep( -w, w, m );
	vec3 c = mix( base, mix( PEL_A[ g ], tinte, enfermo ), m.x );
	return mix( c, mix( PEL_B[ g ], tinte, enfermo ), m.y ) * sombra;
}
// Ojo: iris con degradado y borde oscuro, pupila ovalada, párpado grueso y dos brillos (alfa).
vec4 ojoColor( vec3 iris, vec2 q, float lado ) {
	float r = length( q );
	float e = max( fwidth( r ), 0.004 );
	vec3 tinta = vec3( 0.010, 0.008, 0.018 );
	vec3 c = mix( iris * 1.5 + 0.06, iris * 0.34, smoothstep( -0.65, 0.7, q.y ) );
	// luna de luz en la parte baja del iris
	float luna = smoothstep( 0.52, 0.78, length( ( q - vec2( 0.0, 0.10 ) ) * vec2( 0.92, 1.0 ) ) ) * smoothstep( 0.05, -0.5, q.y );
	c = mix( c, iris * 1.3 + 0.28, luna * 0.6 );
	vec2 pc = q - vec2( -lado * 0.10, 0.03 );
	c = mix( tinta, c, smoothstep( 0.93, 1.05 + e, length( pc / vec2( 0.50, 0.56 ) ) ) );
	// borde: fino abajo, línea gruesa de párpado arriba
	float dentro = 0.90 - 0.13 * smoothstep( 0.15, 0.95, q.y );
	c = mix( c, tinta, smoothstep( dentro - e, dentro + e, r ) );
	vec2 k = vec2( 0.79, 1.0 );
	float b1 = length( ( q - vec2( 0.27, 0.38 ) ) * k );
	float b2 = length( ( q - vec2( -0.30, -0.40 ) ) * k );
	float brillo = max( 1.0 - smoothstep( 0.225 - e, 0.225 + e, b1 ), 0.9 * ( 1.0 - smoothstep( 0.105 - e, 0.105 + e, b2 ) ) );
	return vec4( mix( c, vec3( 1.0 ), brillo ), brillo );
}
`;

/** Tras el color por vértice: pinta el pelo o el ojo. */
export const PAINT_COLOR = /* glsl */ `
	int pelZona = int( floor( vPelo.w + 0.5 ) );
	float ojoBrillo = 0.0;
	if ( pelZona >= 0 && pelZona < ${EYE_ZONE} ) diffuseColor.rgb = pelColor( diffuseColor.rgb, vPelo, vGato, pelZona );
	else if ( pelZona == ${EYE_ZONE} ) {
		vec4 ojo = ojoColor( diffuseColor.rgb, vPelo.xy, vPelo.z );
		diffuseColor.rgb = ojo.rgb;
		ojoBrillo = ojo.a;
	}
`;

/** Tras las luces: borde de luz del pelo, y brillos de los ojos, la nariz y los metales. */
export const paintLights = (rim: number): string => /* glsl */ `
	{
		vec3 pelN = normalize( normal );
		float pelCanto = 1.0 - saturate( dot( pelN, geometryViewDir ) );
		if ( pelZona < ${EYE_ZONE} ) {
			// proporcional a la luz que ya recibe: de noche no brilla solo (abajo, un hilo azul de luna)
			float furRim = 1.0 + smoothstep( 0.45, 0.95, pelCanto ) * ${rim.toFixed(3)};
			reflectedLight.directDiffuse *= furRim;
			reflectedLight.indirectDiffuse *= furRim;
		}
		vec3 pelLuz = ( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse ) / max( material.diffuseColor, vec3( 0.02 ) );
		if ( pelZona == ${EYE_ZONE} ) totalEmissiveRadiance += vec3( 0.22 ) * ojoBrillo + material.diffuseColor * 0.10 + pelLuz * 0.10 * smoothstep( 0.35, 0.95, pelCanto );
		else if ( pelZona == ${GLOSS_ZONE} ) {
			float barniz = smoothstep( 0.90, 0.955, dot( pelN, normalize( vec3( -0.32, 0.62, 0.72 ) ) ) );
			totalEmissiveRadiance += pelLuz * 0.75 * barniz;
		} else totalEmissiveRadiance += material.diffuseColor * 0.012 + mix( material.diffuseColor, vec3( 0.35, 0.45, 0.7 ), 0.6 ) * 0.05 * smoothstep( 0.5, 0.95, pelCanto );
	}
`;
