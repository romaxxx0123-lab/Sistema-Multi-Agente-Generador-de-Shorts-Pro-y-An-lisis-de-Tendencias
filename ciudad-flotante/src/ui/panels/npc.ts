/**
 * Panel de HABITANTE: retrato (aspecto real del personaje), nombre, rasgo, puesto con selector,
 * ánimo (y por qué), relaciones con el resto de la tripulación, necesidades, qué hace ahora,
 * frases de `sim.talkTo` y opciones: mediar, curar, vendar, charlar y darle un objeto del inventario.
 */
import { ITEMS } from '../../data/items';
import { ROLES, TRAITS } from '../../data/names';
import { hash01 } from '../../render/ship/geo';
import { lookFromAppearance } from '../../render/ship/character';
import { furFor } from '../../render/ship/characterModel';
import { FRIEND_AT, npcAdj, npcMoodFactors, npcRoleName, npcTraitName, RIVAL_AT } from '../../sim/npc';
import { QUEST_ACTION_GLYPH, questFavor, type QuestView } from '../../sim/quests';
import type { NpcRole, NpcState } from '../../sim/types';
import type { UiEnv } from '../env';
import { duration, itemName, signed } from '../fmt';
import { shade } from '../icons';
import { cx, h, type VNode } from '../vdom';
import { bar, btn, chip, empty, gl, grid, icon, section } from '../widgets';
import type { PanelView } from './index';

/** Misma semilla que usa NpcView para el aspecto (pelo, gorro). */
function seedOf(id: string): number {
  let hh = 0;
  for (let i = 0; i < id.length; i++) hh = (hh * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(hh % 1000) + hash01(hh) * 0.001;
}

/**
 * Retrato cartoon del habitante: un gatito redondo con los colores reales del personaje (su tipo de
 * pelaje, `furFor`, el mismo que pinta el modelo 3D: atigrado, carey, siamés…; ropa y gorro), ojos
 * grandes del color de su tipo con brillos, hocico, bigotes y una expresión según su ánimo
 * (contento, serio o triste; ojos cerrados si duerme; mofletes verdes si está enfermo, tirita si
 * está herido). Las orejas salen por encima del gorro de lana; la gorra de marinero va entre ellas.
 */
export function portrait(npc: NpcState): string {
  const seed = seedOf(npc.id);
  const look = lookFromAppearance(npc.appearance, seed);
  const cat = furFor(look);
  const tint = (c: string): string => (npc.sick ? shade(c, 0.92) : c);
  const fur = tint(cat.base);
  const mood = npc.needs.mood;
  const sleeping = npc.activity === 'sleeping';
  const iris = cat.eyes;
  const O = '#1b2233';
  const S = `stroke="${O}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"`;
  // Hocico y pechera: blancos si su tipo los tiene; el siamés lleva la cara oscura (máscara).
  const points = cat.points ? tint(cat.points) : null;
  const muzzle = cat.muzzle ?? (points ? null : shade(fur, 1.12));
  const cream = cat.muzzle ?? shade(fur, 1.12);
  // Manoplas y patitas: calcetines blancos o puntas oscuras si su tipo los tiene.
  const paws = cat.socks ?? points ?? fur;
  const body = look.coat ?? look.shirt;
  const ear = (sx: number): string => {
    // Oreja izquierda (sx = -1) o derecha (sx = 1), con su interior rosa.
    const x = (v: number): number => 50 + sx * v;
    const earFur = points ?? (cat.patches && sx > 0 ? tint(cat.patches[1]) : fur);
    return (
      `<path d="M${x(13)} 37 L${x(25)} 11 Q${x(27)} 8 ${x(29)} 12 L${x(32)} 40 Z" fill="${earFur}" ${S}/>` +
      `<path d="M${x(17)} 33 L${x(25)} 17 L${x(27)} 33 Z" fill="#ffb3c4"/>`
    );
  };
  const ears = ear(-1) + ear(1);
  const eye = (cx: number): string =>
    sleeping
      ? `<path d="M${cx - 6} 46 Q${cx} 51 ${cx + 6} 46" fill="none" stroke="${O}" stroke-width="2.8" stroke-linecap="round"/>`
      : `<ellipse cx="${cx}" cy="46" rx="6.6" ry="7.6" fill="${iris}" ${S}/>` +
        `<ellipse cx="${cx}" cy="46.6" rx="3.6" ry="5.6" fill="${O}"/>` +
        `<circle cx="${cx - 2.2}" cy="43.2" r="2.2" fill="#fff"/><circle cx="${cx + 2}" cy="49" r="1.1" fill="#fff"/>`;
  const mouth =
    mood >= 60
      ? `<path d="M44.5 59 Q47 63.5 50 59.5 Q53 63.5 55.5 59" fill="none" stroke="${O}" stroke-width="2.2" stroke-linecap="round"/>` +
        `<path d="M47.6 61.4 Q50 66 52.4 61.4 Z" fill="#ff7b8c" stroke="${O}" stroke-width="1.4" stroke-linejoin="round"/>`
      : mood >= 35
        ? `<path d="M45 60 Q47.5 62 50 60 Q52.5 62 55 60" fill="none" stroke="${O}" stroke-width="2.2" stroke-linecap="round"/>`
        : `<path d="M45 62.5 Q50 58 55 62.5" fill="none" stroke="${O}" stroke-width="2.2" stroke-linecap="round"/>`;
  const cheeks = npc.sick ? '#9dcf7a' : '#ff9fb1';
  const whiskers =
    `<g stroke="${O}" stroke-width="1.5" stroke-linecap="round" opacity="0.85" fill="none">` +
    `<path d="M33 56 L17 53 M33 59 L16 60 M34 62 L19 66 M67 56 L83 53 M67 59 L84 60 M66 62 L81 66"/></g>`;
  // Dibujo del pelaje en la cara: rayas de atigrado en la frente, manchas de carey o máscara de siamés.
  let coat = '';
  if (cat.stripes)
    coat =
      `<g stroke="${tint(cat.stripes)}" stroke-width="3.2" stroke-linecap="round" fill="none">` +
      `<path d="M50 26.5 V33 M43.5 28 L45.5 33.5 M56.5 28 L54.5 33.5 M28.5 49 L34 50 M29 54 L34 54 M71.5 49 L66 50 M71 54 L66 54"/></g>`;
  else if (cat.patches)
    coat = `<ellipse cx="38" cy="35" rx="9" ry="7" fill="${tint(cat.patches[0])}"/><ellipse cx="62" cy="31" rx="8" ry="6" fill="${tint(cat.patches[1])}"/>`;
  else if (points) coat = `<ellipse cx="50" cy="52" rx="18" ry="15" fill="${points}" opacity="0.9"/>`;
  let hat = '';
  if (look.hat === 'beanie')
    hat =
      `<path d="M27 37 C27 14 73 14 73 37 Z" fill="${look.hatColor}" ${S}/>` +
      `<rect x="25.5" y="33" width="49" height="8" rx="4" fill="${shade(look.hatColor, 0.8)}" ${S}/>` +
      `<circle cx="50" cy="16" r="5" fill="${shade(look.hatColor, 1.25)}" ${S}/>`;
  else if (look.hat === 'cap')
    hat =
      `<path d="M37 27 C37 15 63 15 63 27 Z" fill="${look.hatColor}" ${S}/>` +
      `<rect x="35.5" y="25" width="29" height="5.5" rx="2.5" fill="#264653" ${S}/>` +
      `<path d="M37 30 Q50 36 63 30" fill="none" stroke="${O}" stroke-width="2.2" stroke-linecap="round"/>`;
  const bandage = npc.injured
    ? `<g transform="rotate(-18 62 34)"><rect x="54" y="30" width="17" height="8" rx="3" fill="#f6e3c4" ${S}/>` +
      `<path d="M60 34 h5 M62.5 31.5 v5" stroke="#e5604d" stroke-width="1.8" stroke-linecap="round"/></g>`
    : '';
  const sweat = npc.sick ? `<path d="M74 30 Q71 36 74 38 Q77 36 74 30 Z" fill="#8fd3ff" ${S}/>` : '';
  return (
    `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
    `<defs><linearGradient id="pbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fd6f5"/><stop offset="1" stop-color="#3b8fc0"/></linearGradient></defs>` +
    `<rect width="100" height="100" rx="14" fill="url(#pbg)"/>` +
    `<circle cx="18" cy="20" r="9" fill="#fff" opacity="0.35"/><circle cx="84" cy="28" r="6" fill="#fff" opacity="0.3"/>` +
    `<path d="M0 84 C20 79 30 88 50 84 C70 79 80 88 100 84 L100 100 L0 100 Z" fill="#1d5c84" opacity="0.55"/>` +
    // Cuerpo CHIBI de cuerpo entero (como el gatito 3D): colita, cuerpecito de pera más estrecho
    // que la cabezota, pantalón, patitas y manoplas; la pechera de pelo claro bajo la barbilla.
    `<path d="M63 90 Q78 92 76 77" fill="none" stroke="${O}" stroke-width="8.6" stroke-linecap="round"/>` +
    `<path d="M63 90 Q78 92 76 77" fill="none" stroke="${points ?? fur}" stroke-width="4.4" stroke-linecap="round"/>` +
    `<ellipse cx="42" cy="95.5" rx="6.4" ry="3.8" fill="${paws}" ${S}/><ellipse cx="58" cy="95.5" rx="6.4" ry="3.8" fill="${paws}" ${S}/>` +
    `<path d="M38 71 C31 77 30 88 34 93 L66 93 C70 88 69 77 62 71 Z" fill="${body}" ${S}/>` +
    `<path d="M33.5 86 L66.5 86 C67 90 66 93 64 94 L36 94 C34 93 33 90 33.5 86 Z" fill="${look.pants}" ${S}/>` +
    `<path d="M44 71 L50 80 L56 71 Z" fill="${cream}" ${S}/>` +
    `<circle cx="32" cy="83" r="5.4" fill="${paws}" ${S}/><circle cx="68" cy="83" r="5.4" fill="${paws}" ${S}/>` +
    (look.hat === 'beanie' ? '' : ears) +
    // Cabezota redonda con mofletes de pelo a los lados.
    `<path d="M26 50 C24 30 36 21 50 21 C64 21 76 30 74 50 L78 55 L73 57 C70 68 60 73 50 73 C40 73 30 68 27 57 L22 55 Z" fill="${fur}" ${S}/>` +
    (look.hat === 'none' || !cat.stripes ? coat : '') +
    (muzzle ? `<ellipse cx="44.5" cy="58" rx="7.5" ry="6" fill="${muzzle}"/><ellipse cx="55.5" cy="58" rx="7.5" ry="6" fill="${muzzle}"/>` : '') +
    `<ellipse cx="33" cy="55" rx="4.6" ry="2.8" fill="${cheeks}" opacity="0.75"/><ellipse cx="67" cy="55" rx="4.6" ry="2.8" fill="${cheeks}" opacity="0.75"/>` +
    eye(40) +
    eye(60) +
    `<path d="M46.5 53.2 Q50 52 53.5 53.2 L50 57 Z" fill="#ff7b9c" stroke="${O}" stroke-width="1.8" stroke-linejoin="round"/>` +
    mouth +
    whiskers +
    hat +
    (look.hat === 'beanie' ? ears : '') +
    bandage +
    sweat +
    `</svg>`
  );
}

const NEEDS = [
  { k: 'hunger', label: 'Hambre', glyph: 'hunger' },
  { k: 'thirst', label: 'Sed', glyph: 'thirst' },
  { k: 'energy', label: 'Energía', glyph: 'energy' },
  { k: 'health', label: 'Salud', glyph: 'health' },
] as const;

export function renderNpc(env: UiEnv, npcId: string): PanelView | null {
  const sim = env.ctx.sim;
  const npc = sim.state.npcs.find((n) => n.id === npcId);
  if (!npc) return null;
  const talk = sim.talkTo(npc.id);
  if (!talk) return null;
  const trait = TRAITS[npc.trait];
  const away = npc.awayUntil !== null;
  const mood = npc.needs.mood;
  const moodGlyph = mood >= 60 ? 'smile' : mood >= 35 ? 'meh' : 'frown';
  const moodTone = mood >= 60 ? 'good' : mood >= 35 ? 'warn' : 'danger';
  let factors: { label: string; value: number }[] = [];
  try {
    factors = npcMoodFactors(sim, npc).filter((f) => f.label !== 'Ánimo de base');
  } catch {
    factors = [];
  }

  const card = h(
    'div',
    { class: 'npc-card' },
    h('div', { class: 'npc-portrait', html: portrait(npc) }),
    h('div', { class: 'npc-name' }, npc.name),
    h('div', { class: 'npc-trait', title: trait?.desc ?? '' }, npcTraitName(npc)),
    h('div', { class: 'npc-chips' }, chip(npcRoleName(npc, npc.role), 'info', 'wrench'), npc.sick ? chip(npcAdj(npc, 'Enfermo'), 'warn', 'sick') : null, npc.injured ? chip(npcAdj(npc, 'Herido'), 'warn', 'medical') : null, away ? chip('De expedición', 'dim', 'ship') : null, !npc.bed ? chip('Sin cama', 'warn', 'bed') : null),
    h('div', { class: cx('npc-mood', `tone-${moodTone}`) }, h('div', { class: 'mood-head' }, gl(moodGlyph), h('span', null, 'Ánimo'), h('b', null, String(Math.round(mood)))), bar(mood / 100, `var(--${moodTone})`)),
    h(
      'div',
      { class: 'npc-needs' },
      NEEDS.map((d) => {
        const v = Math.max(0, Math.min(100, (npc.needs as unknown as Record<string, number>)[d.k] ?? 0));
        return h('div', { key: d.k, class: cx('nt-row', 'compact', v < 30 && 'low') }, gl(d.glyph, 'gl need-ico'), h('span', { class: 'nt-label' }, d.label), bar(v / 100, `var(--${d.k})`), h('span', { class: 'nt-val' }, String(Math.round(v))));
      }),
    ),
  );

  const status = h('div', { class: 'npc-doing', title: 'Ahora mismo' }, gl('eye'), h('b', null, sim.npcStatus(npc.id) || '—'));
  // Lo que hace ya está arriba: los bocadillos, sin repetirlo y como mucho dos.
  // Si tiene un encargo pendiente, lo primero que dice es lo que pide.
  let asks: string | null = null;
  try {
    asks = sim.quests().find((x) => x.npcId === npc.id && !x.ready)?.say ?? null;
  } catch {
    asks = null;
  }
  const said = [...(asks ? [asks] : []), ...talk.lines.filter((l) => !/^Ahora mismo\b/i.test(l))].slice(0, asks ? 2 : undefined).slice(-2);
  const lines = h(
    'div',
    { class: 'talk' },
    said.map((l, i) => h('div', { key: `${i}-${l.length}`, class: cx('bubble', i === 0 && 'first') }, l)),
  );

  const opts = talk.options.filter((o) => !o.id.startsWith('rol:'));
  const OPT_GLYPH: Record<string, string> = { mediar: 'chat', curar: 'medical', vendar: 'health', charlar: 'smile', dar: 'hand' };
  const actions = h(
    'div',
    { class: 'npc-actions' },
    opts.map((o) =>
      btn(
        o.label,
        () => {
          if (o.id === 'dar') {
            env.ps.giving = !env.ps.giving;
            env.refresh();
            return;
          }
          env.act(sim.npcOption(npc.id, o.id), 'good');
        },
        { key: o.id, disabled: !o.enabled, primary: o.id === 'mediar' || (o.id === 'curar' && o.enabled), glyph: OPT_GLYPH[o.id] ?? 'chat', cls: o.id === 'dar' && env.ps.giving ? 'active' : undefined },
      ),
    ),
  );

  const giving = env.ps.giving && !away
    ? section(
        h('span', { title: 'Si es comida, bebida o medicina y lo necesita, lo usa; lo demás lo guarda en el almacén.' }, 'Darle un objeto'),
        grid(env, { kind: 'player' }, 8, (i, s) => ({
          noDrag: true,
          hints: s ? [`Clic: dárselo a ${npc.name}`] : [],
          onClick: () => {
            if (!s) return;
            env.act(sim.giveItemToNpc(npc.id, i), 'good');
          },
          dim: !!s && !['comida', 'bebida', 'medicina'].includes(ITEMS[s.id]?.category ?? ''),
        })),
      )
    : null;

  const roles = section(
    'Puesto de trabajo',
    h(
      'div',
      { class: 'role-grid' },
      (Object.keys(ROLES) as NpcRole[]).map((r) =>
        h(
          'button',
          {
            key: r,
            type: 'button',
            class: cx('role', npc.role === r && 'active'),
            title: ROLES[r].desc,
            disabled: away,
            onclick: () => {
              if (npc.role !== r) env.act(sim.setNpcRole(npc.id, r), 'good');
            },
          },
          h('b', null, npcRoleName(npc, r)),
        ),
      ),
    ),
  );

  const why = factors.length
    ? section(
        '¿Cómo se siente?',
        h(
          'ul',
          { class: 'mini-list mood-factors' },
          factors.map((f, i) => h('li', { key: i }, h('span', { class: 'ml-name' }, f.label), h('span', { class: cx('ml-val', f.value > 0 ? 'good' : 'danger') }, signed(f.value)))),
        ),
      )
    : null;

  const ties = relationsSection(env, npc);
  const quest = questSection(env, npc, away);

  return {
    title: npc.name,
    glyph: 'person',
    body: h('div', { class: 'npc-layout' }, card, h('div', { class: 'npc-main scroll' }, status, quest, lines, away ? empty('Fuera del barco', 'ship') : actions, giving, why, ties, roles)),
    cls: 'pn-wide',
  };
}


/** Tono y glifo de una afinidad (−100..100). */
export function relationTone(value: number): { tone: 'good' | 'warn' | 'danger'; glyph: string } {
  if (value >= FRIEND_AT) return { tone: 'good', glyph: 'heart' };
  if (value > 0) return { tone: 'good', glyph: 'smile' };
  if (value <= RIVAL_AT) return { tone: 'danger', glyph: 'frown' };
  return { tone: 'warn', glyph: 'meh' };
}

/**
 * Relaciones con el resto de la tripulación (`sim.npcRelations`, de la mejor a la peor), con una
 * barra de afinidad centrada en cero. Clic en un nombre abre su ficha.
 */
function relationsSection(env: UiEnv, npc: NpcState): VNode {
  const sim = env.ctx.sim;
  let rels: { id: string; name: string; value: number; label: string }[] = [];
  try {
    rels = sim.npcRelations(npc.id);
  } catch {
    rels = [];
  }
  const alone = sim.state.npcs.length <= 1;
  return section(
    h('span', null, gl('people'), 'Relaciones'),
    rels.length
      ? h(
          'ul',
          { class: 'mini-list relations' },
          rels.map((r) => {
            const t = relationTone(r.value);
            const v = Math.max(-100, Math.min(100, r.value));
            return h(
              'li',
              { key: r.id, class: `rel-${t.tone}` },
              gl(t.glyph, `gl ${t.tone}`),
              h('button', { type: 'button', class: 'rel-name', title: `Ver la ficha de ${r.name}`, onclick: () => env.open({ kind: 'npc', npcId: r.id }) }, r.name),
              h('span', { class: 'rel-bar', title: `Afinidad ${v > 0 ? '+' : ''}${v}` }, h('i', { class: v >= 0 ? 'pos' : 'neg', style: { width: `${Math.abs(v) / 2}%` } })),
              h('span', { class: `ml-val ${t.tone}` }, r.label),
            );
          }),
        )
      : empty(alone ? 'Sin más tripulación' : 'Sin amigos ni roces', 'people'),
  );
}

/**
 * Encargo que ha pedido este habitante: objeto (o acción) con «1/3», tiempo que queda, recompensa en
 * iconos y el botón «Entregar» (coge lo pedido de la mochila y de los almacenes). Los de acción se
 * cumplen solos. Debajo, el aprecio ganado con encargos cumplidos (corazones). Null si no hay nada.
 */
export function questSection(env: UiEnv, npc: NpcState, away: boolean): VNode | null {
  const sim = env.ctx.sim;
  let q: QuestView | undefined;
  try {
    q = sim.quests().find((x) => x.npcId === npc.id);
  } catch {
    q = undefined;
  }
  const favor = questFavor(sim, npc.id);
  if (!q && favor <= 0) return null;
  const hearts = favor > 0 ? h('span', { class: 'q-favor', title: `Encargos cumplidos: ${favor}` }, gl('heart'), `×${favor}`) : null;
  if (!q) return h('div', { class: 'npc-quest done' }, gl('check'), h('b', null, 'Sin encargos'), hearts);
  const what = q.item ? icon(q.item, 'ico q-big') : gl(q.action ? QUEST_ACTION_GLYPH[q.action] : 'star', 'gl q-big');
  const deliver = q.action
    ? h('span', { class: cx('q-auto', q.ready && 'ready') }, gl(q.ready ? 'check' : 'eye'), q.ready ? '¡Hecho!' : 'Se cumple solo')
    : btn(
        'Entregar',
        () => {
          env.act(sim.deliverQuest(q.id), 'good');
        },
        { key: `dq${q.id}`, primary: true, disabled: !q.ready || away, glyph: 'hand', cls: 'q-deliver', title: q.ready ? `Dar ${q.label} a ${npc.name}` : `Te faltan ${q.qty - q.have}` },
      );
  return h(
    'div',
    { class: cx('npc-quest', q.ready && 'ready', q.left < 120 && !q.ready && 'urgent'), title: `«${q.say}»` },
    h('div', { class: 'q-head' }, gl('star'), h('b', null, 'Encargo'), h('span', { class: 'q-time' }, gl('clock'), duration(q.left)), hearts),
    h(
      'div',
      { class: 'q-body' },
      what,
      h('div', { class: 'q-what' }, h('b', null, q.label), h('div', { class: 'q-bar' }, h('i', { style: { width: `${Math.round((q.have / q.qty) * 100)}%` } }), h('span', null, `${q.have}/${q.qty}`))),
      deliver,
    ),
    h(
      'div',
      { class: 'q-reward', title: 'Recompensa' },
      gl('plus'),
      q.reward.map((r, i) => h('span', { key: i, class: 'q-rw' }, icon(r.id, 'ico ico-sm'), r.qty > 1 ? h('b', null, `×${r.qty}`) : null, h('span', null, itemName(r.id)))),
      h('span', { class: 'q-rw mood' }, gl('smile'), h('b', null, 'Ánimo')),
    ),
  );
}
