/**
 * Burbujas de pensamiento (src/game/thought.ts): mostrar, no decir. Los fallos del jugador se ven
 * como una burbuja con UN icono y su marca, un gesto del gatito y una reacción del HUD; no como frases.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { GameContext } from '../src/game/context';
import { Interaction } from '../src/game/Interaction';
import {
  itemByName,
  promptSubThought,
  thoughtFor,
  thoughtForNotice,
  thoughtForText,
  overflowThought,
  thoughtHtml,
  thoughtKey,
  Thoughts,
  THOUGHT_LIFE,
  THOUGHT_REPEAT,
} from '../src/game/thought';
import { lookDir } from '../src/game/tools/aim';
import { GESTURE_S } from '../src/render/PlayerAvatar';
import { SFX } from '../src/audio/sfx';
import { promptSubNodes } from '../src/ui/hud';
import type { VNode } from '../src/ui/vdom';
import { createNewGame } from '../src/sim/newGame';
import { EYE_HEIGHT } from '../src/sim/physics';
import { Simulation } from '../src/sim/Simulation';

describe('motivo → burbuja (icono, marca, gesto y reacción)', () => {
  it('cada motivo tiene su icono y su marca', () => {
    expect(thoughtFor('falta', { item: 'madera' })).toMatchObject({ item: 'madera', mark: 'falta', gesture: 'no', react: 'chip' });
    expect(thoughtFor('lleno')).toMatchObject({ glyph: 'bag', mark: 'no', gesture: 'no', react: 'bag' });
    expect(thoughtFor('sed')).toMatchObject({ glyph: 'thirst', gesture: 'lick', react: 'thirst' });
    expect(thoughtFor('hambre')).toMatchObject({ glyph: 'hunger', gesture: 'belly', react: 'hunger' });
    expect(thoughtFor('agotado')).toMatchObject({ glyph: 'energy', mark: 'espera', gesture: 'pant', react: 'energy' });
    expect(thoughtFor('sin_sueno')).toMatchObject({ glyph: 'bed', mark: 'no', gesture: 'shrug' });
    expect(thoughtFor('lejos', { glyph: 'fire' })).toMatchObject({ glyph: 'fire', mark: 'lejos' });
    expect(thoughtFor('nada', { glyph: 'wrench' })).toMatchObject({ glyph: 'wrench', mark: 'donde', gesture: 'shrug' });
    expect(thoughtFor('espera')).toMatchObject({ glyph: 'clock', mark: 'espera' });
    // Un objeto manda sobre el pictograma; uno desconocido no se pinta (queda el pictograma).
    expect(thoughtFor('lleno', { item: 'kit_reparacion' }).glyph).toBeUndefined();
    expect(thoughtFor('falta', { item: 'no_existe' }).glyph).toBe('hand');
  });

  it('los gestos que piden las burbujas existen en el gatito y suena el «mm-mm»', () => {
    for (const r of ['falta', 'lleno', 'sed', 'hambre', 'agotado', 'sin_sueno', 'lejos', 'nada', 'no', 'espera', 'donde'] as const) {
      const g = thoughtFor(r).gesture;
      if (g) expect(GESTURE_S[g]).toBeGreaterThan(0);
    }
    expect(SFX['pensar']).toBeDefined();
  });

  it('nombres de objetos en los mensajes (artículos, plurales, alias)', () => {
    expect(itemByName('una caña de pescar')).toBe('cana');
    expect(itemByName('un martillo')).toBe('martillo');
    expect(itemByName('vendajes')).toBe('vendaje');
    expect(itemByName('ningún botiquín')).toBe('botiquin');
    expect(itemByName('2× Madera')).toBe('madera');
    expect(itemByName('leña')).toBe('madera');
  });
});

describe('mensajes de fallo → burbuja (sin frase en pantalla)', () => {
  const cases: [string, Partial<ReturnType<typeof thoughtFor>>][] = [
    ['Faltan: 2× Madera, 1× Cuerda', { item: 'madera', mark: 'falta' }],
    ['Te faltan: 1× Pescado crudo', { item: 'pescado_crudo', mark: 'falta' }],
    ['Necesitas un martillo para ayudar en la obra', { item: 'martillo', mark: 'falta', gesture: 'no' }],
    ['Necesitas una caña de pescar', { item: 'cana', mark: 'falta' }],
    ['Esto se repara con el martillo y un kit de reparación', { item: 'martillo', mark: 'falta' }],
    ['Esto se repara con la llave inglesa y una pieza mecánica', { item: 'llave_inglesa', mark: 'falta' }],
    ['Falta la pieza de repuesto', { item: 'pieza_mecanica', mark: 'falta' }],
    ['Tienes demasiada sed para dormir: bebe algo antes', { glyph: 'thirst', gesture: 'lick', react: 'thirst' }],
    ['Tienes demasiada hambre para dormir: come algo antes', { glyph: 'hunger', gesture: 'belly' }],
    ['No tienes sueño (energía 80 %). Podrás dormir a partir de las 21:00 o cuando estés cansado', { glyph: 'bed', mark: 'no' }],
    ['Estás agotado: aún no puedes levantarte', { glyph: 'energy', gesture: 'pant' }],
    ['No tienes sitio en el inventario para otra botella', { glyph: 'bag', mark: 'no', react: 'bag' }],
    ['Guardas lo que cabe: el contenedor está lleno', { glyph: 'box', mark: 'no' }],
    ['Aquí no hay nada que reparar', { glyph: 'wrench', mark: 'donde', gesture: 'shrug' }],
    ['No llevas nada en la mano', { glyph: 'hand', mark: 'donde' }],
    ['No llevas nada de abrigo', { item: 'abrigo', mark: 'falta' }],
    ['El cubo está vacío: llénalo de agua de mar en la borda', { item: 'cubo_agua', mark: 'falta' }],
    ['El agua de mar no se bebe: sirve para apagar fuegos o destilarla en la cocina', { item: 'cubo_agua', mark: 'no' }],
    ['Acércate más al fuego', { glyph: 'fire', mark: 'lejos' }],
    ['Demasiado lejos: espera a que se acerque', { mark: 'lejos' }],
    ['No tienes sed', { glyph: 'thirst', mark: 'no' }],
    ['No tienes vendajes', { item: 'vendaje', mark: 'falta' }],
    ['No se puede hacer eso ahora', { mark: 'no', gesture: 'no' }],
    // Reparar sin herramienta o sin kit: lo que falta, tachado.
    ['Necesitas una llave inglesa en el inventario', { item: 'llave_inglesa', mark: 'falta' }],
    ['Necesitas un kit de reparación: fabrícalo en el banco de trabajo', { item: 'kit_reparacion', mark: 'falta' }],
    ['Necesitas una pieza mecánica: sale de los restos', { item: 'pieza_mecanica', mark: 'falta' }],
    ['Primero hay que apagar el fuego', { glyph: 'fire', mark: 'no' }],
  ];
  for (const [text, want] of cases) {
    it(`«${text}»`, () => {
      const t = thoughtForText(text);
      expect(t).not.toBeNull();
      expect(t).toMatchObject(want);
      // Nunca una frase: como mucho 1–2 palabras de pista.
      if (t!.label) expect(t!.label.split(/\s+/).length).toBeLessThanOrEqual(2);
    });
  }

  it('lo que no es un fallo sigue su camino (éxitos y avisos de la caña y el gancho)', () => {
    for (const t of ['Bebes agua del depósito', 'Te acuestas a dormir…', 'Llenas el cubo de agua de mar', 'Echas agua al fuego', '¡Sedal roto!', 'Se ha escapado', '¡Casi!', 'Vuelves a la cubierta']) {
      expect(thoughtForText(t)).toBeNull();
    }
  });

  it('lo conseguido que no cabe: el aviso dice solo lo conseguido y la mochila tachada con lo que rebota', () => {
    expect(overflowThought('Recuperas 2× Tornillería (no cabía todo: el resto está en una caja a tus pies)')).toMatchObject({
      text: 'Recuperas 2× Tornillería',
      thought: { glyph: 'bag', mark: 'no', bounce: 'tornillos' },
    });
    expect(overflowThought('Entregas 3× Madera y recibes 1× Cuerda (no cabía todo: el resto está en una caja a tus pies)')?.thought.bounce).toBe('cuerda');
    expect(overflowThought('Recuperas 2× Tornillería')).toBeNull();
  });

  it('«usar» un repuesto desde la mochila no es que falte (lo llevas): sigue su explicación, sin kit tachado ni pasitos', () => {
    for (const t of [
      'El kit de reparación se gasta al reparar estructuras: acércate a lo dañado con un martillo y pulsa R',
      'La pieza mecánica se gasta al reparar máquinas: acércate a la máquina averiada con una llave inglesa y pulsa R',
      'La célula solar sirve para construir paneles solares (modo construcción, B)',
    ]) {
      expect(thoughtForText(t)).toBeNull();
    }
    // Lo que sí es que falte, al reparar, sigue siendo la burbuja del kit o de la pieza tachados.
    expect(thoughtForText('Necesitas un kit de reparación: fabrícalo en el banco de trabajo')).toMatchObject({ item: 'kit_reparacion', mark: 'falta' });
    expect(thoughtForText('Necesitas una pieza mecánica: el taller con energía la fabrica')).toMatchObject({ item: 'pieza_mecanica', mark: 'falta' });
  });

  it('avisos de la simulación: mochila llena (con el objeto que rebota), cocina sin leña y el modo construcción', () => {
    expect(thoughtForNotice('Inventario lleno: 2× Madera en una caja a tus pies', 'warn')).toMatchObject({ glyph: 'bag', mark: 'no', bounce: 'madera' });
    // Construir con la puerta hacia ningún sitio: la salida tachada, no la frase.
    expect(thoughtForNotice('Sin acceso: la puerta debe dar a una zona transitable', 'warn')).toMatchObject({ glyph: 'exit', mark: 'no' });
    expect(thoughtForNotice('La cocina no tiene combustible: echa leña o un bidón en el fogón', 'warn')).toMatchObject({ item: 'madera', mark: 'falta' });
    expect(thoughtForNotice('Faltan: 4× Madera, 2× Cuerda', 'warn')).toMatchObject({ item: 'madera', mark: 'falta' });
    expect(thoughtForNotice('Sin soporte: debe apoyarse sobre una habitación cerrada', 'warn')).toMatchObject({ mark: 'falta' });
    expect(thoughtForNotice('Fuera del casco', 'warn')).toMatchObject({ glyph: 'ship', mark: 'no' });
    // Las necesidades que aprietan: el gatito lo dice con el cuerpo (los peligros siguen en el carril).
    expect(thoughtForNotice('Tienes sed: bebe agua potable', 'warn')).toMatchObject({ glyph: 'thirst', gesture: 'lick', react: 'thirst' });
    expect(thoughtForNotice('Tienes hambre: come algo pronto', 'warn')).toMatchObject({ glyph: 'hunger', gesture: 'belly', react: 'hunger' });
    expect(thoughtForNotice('Estás agotado: duerme en una cama antes de desmayarte', 'warn')).toMatchObject({ glyph: 'energy', gesture: 'pant' });
    expect(thoughtForNotice('¡Te estás deshidratando! Bebe agua cuanto antes', 'danger')).toBeNull();
    // Los sucesos del mundo siguen como aviso (y nada que no sea «warn» pasa a burbuja).
    expect(thoughtForNotice('Un golpe de mar daña el taller (40 %)', 'warn')).toBeNull();
    expect(thoughtForNotice('¡Fuego en la cocina!', 'danger')).toBeNull();
    expect(thoughtForNotice('Inventario lleno: 2× Madera en una caja a tus pies', 'info')).toBeNull();
  });
});

describe('segunda línea del aviso de acción: icono en vez de frase', () => {
  it('«Muy lejos», «Bebe antes», «Falta martillo», «No cabe todo»… son iconos', () => {
    expect(promptSubThought('Muy lejos')).toMatchObject({ mark: 'lejos' });
    expect(promptSubThought('Bebe antes')).toMatchObject({ glyph: 'thirst' });
    expect(promptSubThought('Falta martillo')).toMatchObject({ item: 'martillo', mark: 'falta' });
    expect(promptSubThought('No cabe todo')).toMatchObject({ glyph: 'bag', mark: 'no' });
    expect(promptSubThought('Sin combustible')).toMatchObject({ item: 'madera', mark: 'falta' });
    expect(promptSubThought('Sin energía')).toMatchObject({ glyph: 'power', mark: 'falta' });
    expect(promptSubThought('Aún no tienes sueño')).toMatchObject({ glyph: 'bed', mark: 'no' });
    // El cubo junto a la borda mirando a cubierta: las olas con la interrogación, sin «Mira hacia el agua».
    expect(promptSubThought('Mira hacia el agua')).toMatchObject({ glyph: 'waves', mark: 'donde' });
    // Lo que no es un bloqueo sigue como texto corto.
    expect(promptSubThought('Cama de Marina')).toBeNull();
    expect(promptSubThought('Martilleando… 2')).toBeNull();
    expect(promptSubThought('¡Elige rumbo!')).toBeNull();
  });

  const texts = (n: VNode | null): string[] => {
    if (!n) return [];
    const out: string[] = [];
    const walk = (v: unknown): void => {
      if (typeof v === 'string') out.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object' && 'children' in (v as object)) walk((v as { children: unknown }).children);
    };
    walk(n);
    return out;
  };

  it('el HUD pinta la burbujita sin texto y deja el texto de lo que no bloquea', () => {
    const lejos = promptSubNodes('Muy lejos').filter(Boolean) as VNode[];
    expect(lejos).toHaveLength(1);
    expect(texts(lejos[0]!).join('')).not.toMatch(/lejos/i);
    const mixed = promptSubNodes('¡Ardiendo! · Sin combustible').filter(Boolean) as VNode[];
    expect(mixed).toHaveLength(2);
    expect(texts(mixed[1]!).join('')).toBe('¡Ardiendo!');
    expect(texts(mixed[0]!).join('')).not.toMatch(/combustible/i);
    expect(promptSubNodes('Cama de Marina').filter(Boolean)).toHaveLength(1);
  });

  it('el dibujo lleva el icono y la marca (tachado rojo, ¿dónde?, reloj, pasitos)', () => {
    expect(thoughtHtml(thoughtFor('falta', { item: 'madera' }))).toMatch(/th-strike/);
    expect(thoughtHtml(thoughtFor('nada'))).toMatch(/th-badge th-donde/);
    expect(thoughtHtml(thoughtFor('agotado'))).toMatch(/th-badge th-espera/);
    expect(thoughtHtml(thoughtFor('lejos', { glyph: 'person' }))).toMatch(/th-badge th-lejos/);
    // Sin frases dentro de la burbuja.
    expect(thoughtHtml(thoughtFor('lleno')).replace(/<[^>]*>/g, '').trim()).toBe('');
  });
});

describe('no se apilan', () => {
  it('la nueva sustituye a la anterior y la misma no se repite antes de 2 s', () => {
    const th = new Thoughts();
    expect(th.show(thoughtFor('falta', { item: 'madera' }), 0)).toBe(true);
    const first = th.current!.id;
    expect(th.show(thoughtFor('lleno'), 0.3)).toBe(true);
    expect(th.current!.id).not.toBe(first);
    expect(th.current!.thought.glyph).toBe('bag');
    // La misma seguida: no se repite (ni vuelve a sonar) antes de THOUGHT_REPEAT.
    expect(th.show(thoughtFor('lleno'), 0.3 + THOUGHT_REPEAT - 0.1)).toBe(false);
    expect(th.show(thoughtFor('lleno'), 0.3 + THOUGHT_REPEAT + 0.05)).toBe(true);
    // Dura ~1,6 s y se va sola.
    expect(THOUGHT_LIFE).toBeGreaterThanOrEqual(1.4);
    expect(THOUGHT_LIFE).toBeLessThanOrEqual(1.8);
    expect(th.live(0.3 + THOUGHT_REPEAT + 0.05 + THOUGHT_LIFE - 0.1)).not.toBeNull();
    expect(th.live(0.3 + THOUGHT_REPEAT + 0.05 + THOUGHT_LIFE + 0.1)).toBeNull();
  });

  it('el reloj propio avanza con tick (también en el modo construcción)', () => {
    const th = new Thoughts();
    th.show(thoughtFor('sed'));
    for (let i = 0; i < 10; i++) th.tick(0.1);
    expect(th.live()).not.toBeNull();
    for (let i = 0; i < 10; i++) th.tick(0.1);
    expect(th.live()).toBeNull();
    // Un fotograma larguísimo (pestaña en segundo plano) no se come la burbuja de golpe.
    th.show(thoughtFor('hambre'));
    th.tick(5);
    expect(th.live()).not.toBeNull();
    expect(thoughtKey(thoughtFor('sed'))).toBe(thoughtKey(thoughtFor('sed')));
  });
});

/** Interacción mínima (como en game_player.test.ts) con una interfaz falsa que apunta los avisos. */
function harness(): { ia: Interaction; toasts: string[]; sfx: string[] } {
  const sim = new Simulation(createNewGame(1));
  const st = sim.state.player;
  const toasts: string[] = [];
  const sfx: string[] = [];
  sim.bus.on('sfx', (e) => sfx.push(e.name));
  const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.05, 3000);
  const shipRoot = new THREE.Group();
  shipRoot.add(camera);
  const ui = { panelOpen: false, prompt: null, setPrompt() {}, toast: (t: string) => toasts.push(t), openPanel() {}, closePanel() {} };
  const player = {
    camera,
    firstPersonView: true,
    bobPhase: 0,
    bobAmount: 0,
    landKick: 0,
    eye: () => ({ x: st.pos.x, y: st.pos.y + EYE_HEIGHT, z: st.pos.z }),
    lookDirection: () => lookDir(st.yaw, st.pitch),
    isIndoor: () => false,
    handWorld: (out: THREE.Vector3) => out.set(st.pos.x, st.pos.y + 1.2, st.pos.z),
  };
  const input = { enabled: true, isDown: () => false, pressed: () => false, released: () => false, mouseDown: () => false, mouseClicked: () => false, endFrame() {}, wheel: 0, dx: 0, dy: 0 };
  const ctx = {
    sim,
    bus: sim.bus,
    renderer: { scene: new THREE.Scene(), shipRoot, worldRoot: new THREE.Group(), waterHeight: () => 0, renderer: { shadowMap: { enabled: false } } },
    input,
    ui,
    player,
    mode: 'play',
    highlight: null,
    settings: { fov: 72, perspective: 'first', sensitivity: 2.2, invertY: false },
  } as unknown as GameContext;
  return { ia: new Interaction(ctx), toasts, sfx };
}

describe('ya no hay avisos de texto para los fallos', () => {
  it('los fallos son una burbuja (con su «mm-mm»), no un aviso; lo demás sigue como aviso', () => {
    const { ia, toasts, sfx } = harness();
    ia.toast('Necesitas un martillo para ayudar en la obra', 'warn');
    expect(toasts).toEqual([]);
    expect(ia.thoughts.current?.thought).toMatchObject({ item: 'martillo', mark: 'falta' });
    expect(sfx).toContain('pensar');
    ia.toast('Aquí no hay nada que reparar', 'info');
    ia.toast('Tienes demasiada sed para dormir: bebe algo antes', 'warn');
    ia.toast('Estás agotado: aún no puedes levantarte', 'warn');
    expect(toasts).toEqual([]);
    // Una sola burbuja a la vez: la última.
    expect(ia.thoughts.current?.thought.glyph).toBe('energy');
    // Lo que no es un fallo reconocible (la caña, el gancho) sigue como aviso.
    ia.toast('¡Sedal roto!', 'warn');
    expect(toasts).toEqual(['¡Sedal roto!']);
    // Depuración: se ve que fue burbuja.
    expect(ia.recentToasts.some((t) => t.startsWith('[burbuja] Necesitas un martillo'))).toBe(true);
  });

  it('lo conseguido que no cabe: burbuja de la mochila con lo que rebota y sin «(no cabía todo…)» en el aviso', () => {
    const { ia, toasts } = harness();
    // El rescate normal no dice nada (vuelan los objetos): con la mochila llena, solo la burbuja.
    ia.toast('Recuperas 2× Tornillería (no cabía todo: el resto está en una caja a tus pies)', 'good');
    expect(toasts).toEqual([]);
    expect(ia.thoughts.current?.thought).toMatchObject({ glyph: 'bag', mark: 'no', bounce: 'tornillos' });
    // Otros éxitos se quedan con lo conseguido, sin la coletilla.
    ia.toast('Entregas 3× Madera y recibes 1× Cuerda (no cabía todo: el resto está en una caja a tus pies)', 'good');
    expect(toasts).toEqual(['Entregas 3× Madera y recibes 1× Cuerda']);
  });

  it('el mismo fallo en ráfaga no repite la burbuja', () => {
    const { ia, sfx } = harness();
    ia.toast('No tienes sitio en el inventario para otra botella', 'warn');
    const id = ia.thoughts.current!.id;
    ia.thoughts.tick(0.6);
    ia.toast('No tienes sitio en el inventario para otra botella', 'warn');
    expect(ia.thoughts.current!.id).toBe(id);
    expect(sfx.filter((s) => s === 'pensar')).toHaveLength(1);
  });
});
