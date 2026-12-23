/**
 * Panel de ESTACIÓN según el tipo de módulo:
 *  - almacén: tu inventario ↔ estanterías;
 *  - banco de trabajo / taller / cocina: recetas, ficha tengo/necesito y tiempo, Fabricar ×1/×5,
 *    cola con progreso y cancelar, bandeja de salida, combustible del fogón, despensa y energía;
 *  - huerto: 4 parcelas (cultivo, crecimiento, agua, luz), plantar con selector de semilla,
 *    cosechar y retirar plaga o plantas secas;
 *  - depósito, colector, potabilizadora, generador, baterías, panel solar, motor;
 *  - ahumadero (estación con recetas y bandeja), vivero de peces (producción, energía, bandeja),
 *    grúa de rescate (fase, objetivo, alcance, bandeja) y radar y radio (avistamientos y radio);
 *  - y en todos: nombre según el nivel de mejora, «Nivel N/M» con la mejora siguiente o la obra de
 *    mejora en curso, condición, avería/daño/fuga/fuego, obra en curso y Reparar con requisitos.
 *
 * Las capacidades y producciones se leen con `moduleStat`/`moduleMult` (moduleStats.ts) para que
 * los números del panel sean los del nivel actual del módulo.
 */
import { breakdownReason } from '../../sim/events';
import { CROPS } from '../../data/crops';
import { ITEMS } from '../../data/items';
import { moduleDef, type ModuleDef } from '../../data/modules';
import { WATER_PER_DRINK } from '../../sim/constants';
import { demolishLosses } from '../../sim/construction';
import { DEBRIS_NAMES, type GruaStatus } from '../../sim/debris';
import { findModule, payInventories } from '../../sim/helpers';
import { countIn, countItem } from '../../sim/inventory';
import { maxTier, moduleDisplayName, moduleMult, moduleStat, moduleTier, nextUpgrade } from '../../sim/moduleStats';
import type { ActionResult, InvRef } from '../../sim/Simulation';
import { bedComfortBonus } from '../../sim/needs';
import { MAX_QUEUE, plotLight, stationKindOf, viveroStatus, type StationSkill } from '../../sim/stations';
import { daylight } from '../../sim/time';
import type { ModuleInstance } from '../../sim/types';
import { conditionFactor, fuelMinutes, hasGrowLamps, hasPowerSwitch, moduleHasSky } from '../../sim/utilities';
import { barometer } from '../../sim/weather';
import type { UiEnv } from '../env';
import { agoText, duration, itemName, num, pct, qtyName } from '../fmt';
import { glyph, MODULE_GLYPH, SIGHTING_GLYPH } from '../icons';
import { moduleSubtitle, radioMessages, upgradeEffectsText } from '../model';
import { cx, h, type VInput, type VNode } from '../vdom';
import { bar, btn, chip, empty, gl, icon, kbd, meter, richKeys, section, slot } from '../widgets';
import { craftFeedback, mainOutput, recipeDetail, recipeRow } from './crafting';

/** A dónde vuela lo encargado: la cola de la estación (o su primera sección). */
const QUEUE_SEL = '.ui-panels .st-side .queue, .ui-panels .st-side .sec';
/** Estado local de una estación: `pick` = «Otra receta» pulsado con un trabajo tuyo en marcha. */
type StationPs = UiEnv['ps'] & { pick?: boolean };
import type { PanelView } from './index';
import { helpTip } from './tip';
import { moveSlotOpts, takeAllFrom, transferHelp, transferView } from './transfer';

export function renderStation(env: UiEnv, moduleId: number): PanelView | null {
  const sim = env.ctx.sim;
  const m = findModule(sim, moduleId);
  if (!m) return null;
  const def = moduleDef(m.type);
  // Sin subtítulo explicativo: la descripción del módulo va en la «?» de la cabecera.
  const head = h('div', { class: 'pn-chips' }, statusChips(m), helpTip(moduleSubtitle(m)));
  const glyphName = MODULE_GLYPH[m.type] ?? 'box';
  const title = moduleDisplayName(m);
  if (m.status === 'construction') {
    return { title, glyph: glyphName, head, body: constructionBody(env, m, def), cls: 'pn-narrow' };
  }
  const kind = stationKindOf(m);
  let body: VInput;
  let cls = 'pn-wide';
  let tabs: VInput = null;
  if (kind) {
    const res = craftStation(env, m, def);
    body = res.body;
    tabs = res.tabs;
    // Vista rápida: panel estrecho (el objeto respira a la izquierda). La despensa sigue ancha.
    if (!(m.type === 'cocina' && env.ps.tab === 'despensa')) cls = 'pn-quick';
  } else {
    switch (m.type) {
      case 'almacen':
        body = [transferView(env, { ref: { kind: 'module', id: m.id, slot: 'inventory' }, title: h('span', null, gl('box'), 'Estanterías'), cols: 5 }), transferHelp()];
        cls = 'pn-wide pn-auto';
        break;
      case 'huerto':
        body = gardenBody(env, m);
        break;
      case 'deposito':
        body = tankBody(env, m);
        cls = 'pn-mid';
        break;
      case 'colector':
        body = collectorBody(env, m);
        cls = 'pn-mid';
        break;
      case 'potabilizadora':
        body = purifierBody(env, m);
        cls = 'pn-mid';
        break;
      case 'generador':
        body = generatorBody(env, m);
        cls = 'pn-mid';
        break;
      case 'bateria':
        body = batteryBody(env, m);
        cls = 'pn-mid';
        break;
      case 'panel_solar':
        body = solarBody(env, m);
        cls = 'pn-mid';
        break;
      case 'motor':
        body = motorBody(env, m);
        cls = 'pn-mid';
        break;
      case 'vivero':
        body = viveroBody(env, m);
        cls = 'pn-mid';
        break;
      case 'grua':
        body = gruaBody(env, m);
        cls = 'pn-mid';
        break;
      case 'radar':
        body = radarBody(env, m);
        cls = 'pn-mid';
        break;
      default:
        body = genericBody(env, m, def);
        cls = 'pn-mid';
    }
  }
  // En la vista rápida, nivel y estado solo con el pliegue «Más» abierto o si hay algo que atender.
  const quiet = cls === 'pn-quick' && !env.ps.more && !stationNeedsCare(m);
  return { title, glyph: glyphName, head, tabs, body, foot: quiet ? null : conditionFoot(env, m, def), cls: `${cls} st-${m.type}` };
}

/** ¿Tiene la estación algo que atender (fuego, avería, fuga, daño u obra de mejora)? */
function stationNeedsCare(m: ModuleInstance): boolean {
  return m.fire > 0 || m.status === 'broken' || !!m.leak || m.condition < 50 || !!m.upgrade;
}

/* ================================================================== */
/* Estado, avería y reparación (común)                                 */
/* ================================================================== */

function statusChips(m: ModuleInstance): VNode {
  const chips: VNode[] = [];
  if (m.status === 'construction') chips.push(chip(`En obras · ${Math.floor(m.buildProgress * 100)} %`, 'info', 'hammer'));
  else if (m.upgrade) {
    const p = Math.floor(Math.max(0, Math.min(1, m.upgrade.progress)) * 100);
    // Mientras arde, la obra de mejora no avanza (SISTEMAS §13).
    chips.push(m.fire > 0 ? chip(`Mejora parada · ${p} %`, 'danger', 'upgrade') : chip(`Mejorando · ${p} %`, 'info', 'upgrade'));
  }
  if (m.fire > 0) chips.push(chip(`¡Ardiendo! ${Math.round(m.fire)} %`, 'danger', 'fire'));
  if (m.status === 'broken') chips.push(chip('Averiado', 'danger', 'wrench'));
  if (m.leak) chips.push(chip('Fuga', 'warn', 'leak'));
  return h('div', { class: 'pn-chips' }, chips);
}

function conditionColor(c: number): string {
  return c < 25 ? 'var(--danger)' : c < 50 ? 'var(--warn)' : 'var(--good)';
}

/** Pie del panel: condición, motivo de la avería y reparación con requisitos. */
function conditionFoot(env: UiEnv, m: ModuleInstance, def: ModuleDef): VNode {
  const sim = env.ctx.sim;
  const info = sim.repairInfo(m.id);
  const parts: VInput[] = [upgradeLine(env, m)];
  // La barra de condición, en una línea compacta (detalle al pasar el ratón).
  parts.push(
    h(
      'div',
      { class: 'cond-meter', title: `Condición ${Math.round(m.condition)} %` },
      h('span', { class: 'cm-label' }, gl('wrench')),
      bar(m.condition / 100, conditionColor(m.condition)),
      h('b', { class: 'cm-val' }, `${Math.round(m.condition)} %`),
    ),
  );
  let msg: VInput = null;
  if (m.fire > 0) msg = h('span', { class: 'danger', title: 'Llena el cubo en la borda y haz clic sobre las llamas' }, gl('fire'), '¡Fuego! Usa el cubo');
  else if (m.status === 'broken') msg = h('span', { class: 'danger' }, gl('alert'), `Averiado: ${m.brokenReason ?? 'reparar'}`);
  else if (m.leak) msg = h('span', { class: 'warn' }, gl('leak'), 'Fuga de agua');
  else if (m.condition < 50) msg = h('span', { class: 'warn', title: def.machine ? 'Rinde un 30 % menos hasta repararlo' : 'Repáralo antes de la próxima tormenta' }, gl('alert'), def.machine ? 'Dañado: −30 %' : 'Dañado');
  else if (breakdownReason(sim, m.id)) msg = h('span', { class: 'warn' }, gl('alert'), `Avería: ${breakdownReason(sim, m.id)}`);
  if (msg) parts.push(h('div', { class: 'cond-msg' }, msg));
  if (info.needed && info.tool && info.part) {
    const hasTool = countItem(sim.state.player.inventory, info.tool) > 0;
    const parts2 = countItem(sim.state.player.inventory, info.part);
    // La pieza se paga con el inventario y, si no, con los almacenes.
    const partTotal = countIn(payInventories(sim), info.part);
    parts.push(
      h(
        'div',
        { class: 'repair' },
        h('span', { class: cx('req', hasTool ? 'ok' : 'short'), title: hasTool ? `${itemName(info.tool)}: lo llevas encima` : `${itemName(info.tool)}: tiene que estar en tu inventario` }, icon(info.tool, 'ico ico-sm'), gl(hasTool ? 'check' : 'close')),
        h('span', { class: 'plus' }, '+'),
        h(
          'span',
          { class: cx('req', partTotal > 0 ? 'ok' : 'short'), title: `${itemName(info.part)}: se toma de tu inventario o de los almacenes (llevas ${parts2}, hay ${partTotal} en total)` },
          icon(info.part, 'ico ico-sm'),
          h('small', null, `×${partTotal}`),
        ),
        btn('Reparar', () => env.act(sim.repair(m.id), 'good'), { primary: info.ok, disabled: !info.ok, glyph: 'wrench', title: info.reason ?? 'Repara el módulo (también con R mirándolo)' }),
        !info.ok && info.reason ? h('span', { class: 'repair-why warn' }, info.reason) : null,
      ),
    );
  }
  return h('div', { class: 'cond-foot' }, parts);
}

/**
 * Nivel del módulo y su mejora: «Nivel 1/3 · Mejorable en el modo construcción (B, herramienta
 * Mejorar): Almacén con altillo (32 huecos)», la obra de mejora en curso con su progreso o «Nivel
 * máximo». Nada en los módulos que no se pueden mejorar.
 */
export function upgradeLine(env: UiEnv, m: ModuleInstance): VNode | null {
  const sim = env.ctx.sim;
  const max = maxTier(m.type);
  const cs = m.upgrade ? sim.constructionStatus(m.id) : null;
  if (max <= 1 && !cs) return null;
  const tier = moduleTier(m);
  const lvl = h('span', { class: 'tier-badge', title: `Nivel de mejora ${tier} de ${max}` }, gl('chevrons'), `Nv ${tier}/${max}`);
  if (cs && cs.toTier && m.fire > 0) {
    // Parada mientras arde: sin cuenta atrás (no baja), sin «sigue funcionando» y sin el martillo,
    // que ahora no ayuda (`helpBuild` lo rechaza hasta apagar el fuego).
    return h(
      'div',
      { class: 'tier-row upgrading paused' },
      lvl,
      h(
        'div',
        { class: 'tier-main' },
        meter([gl('upgrade'), cs.name], `${Math.floor(cs.progress * 100)} % · parada`, cs.progress, 'var(--danger)'),
        h('div', { class: 'danger small', title: 'Apaga el fuego con el cubo y la obra seguirá donde se quedó' }, gl('fire'), ' Parada por el fuego'),
      ),
    );
  }
  if (cs && cs.toTier) {
    const hammer = countItem(sim.state.player.inventory, 'martillo') > 0;
    // El detalle (sigue funcionando, cómo ayudar) al pasar el ratón; a la vista, barra y cifras.
    const help = [
      m.status === 'active' ? 'Sigue funcionando con su nivel actual mientras dura la obra.' : 'La obra sigue aunque no funcione hasta repararlo.',
      // Como en Interaction: en una mejora, E sigue abriendo el panel y ayuda el clic con el martillo.
      hammer ? 'Con el martillo en la mano, mantén Clic sobre él para acabar antes.' : 'Con un martillo en la mano puedes ayudar.',
    ].join(' ');
    return h(
      'div',
      { class: 'tier-row upgrading', title: help },
      lvl,
      h(
        'div',
        { class: 'tier-main' },
        meter([gl('upgrade'), cs.name], `${Math.floor(cs.progress * 100)} % · ≈ ${duration(cs.etaMin)}`, cs.progress, 'var(--accent)'),
        cs.builders > 0 ? h('div', { class: 'faint small' }, gl('hammer'), ` ×${cs.builders}`) : null,
      ),
    );
  }
  const next = nextUpgrade(m);
  if (!next) return h('div', { class: 'tier-row max' }, h('span', { class: 'tier-badge', title: 'Nivel máximo' }, gl('check'), `Nv ${tier}/${max}`));
  // Solo la chapita «Nv 1/2 ↑»: qué da la mejora y dónde se hace, al pasar el ratón.
  const fx = upgradeEffectsText(m.type, next.effects, next.tier);
  const tip = `Mejora: ${next.name}${fx ? ` (${fx})` : ''}. En el modo construcción (B), herramienta Mejorar (U).${next.desc ? ` ${next.desc}` : ''}`;
  return h('div', { class: 'tier-row', title: tip }, h('span', { class: 'tier-badge' }, gl('chevrons'), `Nv ${tier}/${max} ↑`));
}

function powerSwitch(env: UiEnv, m: ModuleInstance, label?: string): VNode | null {
  const sim = env.ctx.sim;
  if (!hasPowerSwitch(sim, m)) return null;
  return h(
    'div',
    { class: 'switch-row' },
    h('button', { type: 'button', class: cx('switch', m.on && 'on'), role: 'switch', 'aria-checked': m.on ? 'true' : 'false', onclick: () => env.act(sim.togglePower(m.id), 'info') }, h('i')),
    h('span', null, label ?? (m.on ? 'Encendido' : 'Apagado')),
    m.on ? (m.status === 'broken' ? chip('Averiado', 'danger', 'alert') : m.powered ? chip('Con energía', 'good', 'power') : chip('Sin energía', 'warn', 'plug')) : null,
  );
}

/* ================================================================== */
/* Obras                                                               */
/* ================================================================== */

function constructionBody(env: UiEnv, m: ModuleInstance, def: ModuleDef): VNode {
  const cs = env.ctx.sim.constructionStatus(m.id);
  const hammer = countItem(env.ctx.sim.state.player.inventory, 'martillo') > 0;
  return h(
    'div',
    { class: 'build-site' },
    meter([gl('hammer'), 'En obras'], `${Math.floor((cs?.progress ?? m.buildProgress) * 100)} % · ${cs ? `≈ ${duration(cs.etaMin)}` : '—'}`, cs?.progress ?? m.buildProgress, 'var(--accent)'),
    h('div', { class: 'kv', title: def.desc }, kvRow('Ayudan', String(cs?.builders ?? 0))),
    h('div', { class: 'note' }, gl('hammer'), hammer ? [kbd('Mantén E'), ' con el martillo'] : 'Falta martillo'),
  );
}

function kvRow(k: string, v: VInput): VNode {
  return h('div', { class: 'kv-row' }, h('span', { class: 'kv-k' }, k), h('span', { class: 'kv-v' }, v));
}

/* ================================================================== */
/* Estaciones de fabricación                                           */
/* ================================================================== */

/**
 * Con el panel delante, «En cola en el banco…» sobra: el trabajo ya se ve en marcha (y el dibujo
 * vuela a la cola). Solo se avisa si hay matiz («solo alcanzaba para 3») o si falla.
 */
export function quietQueued(res: ActionResult): ActionResult {
  return res.ok && res.msg && /^En cola en /.test(res.msg) && !res.msg.includes('(') ? { ok: true } : res;
}

function craftStation(env: UiEnv, m: ModuleInstance, _def: ModuleDef): { body: VNode; tabs: VInput } {
  const sim = env.ctx.sim;
  const isKitchen = m.type === 'cocina';
  const isSmoker = m.type === 'ahumadero';
  const tab = env.ps.tab ?? 'fabricar';
  const tabs = isKitchen
    ? h(
        'nav',
        { class: 'pn-tabs' },
        [
          { id: 'fabricar', label: 'Cocinar', glyph: 'pot' },
          { id: 'despensa', label: 'Despensa y fogón', glyph: 'box' },
        ].map((t) =>
          h(
            'button',
            {
              key: t.id,
              type: 'button',
              class: cx('tab', tab === t.id && 'active'),
              onclick: () => {
                env.ps.tab = t.id;
                env.tip.hide();
                env.refresh();
              },
            },
            gl(t.glyph),
            t.label,
          ),
        ),
      )
    : null;
  if (isKitchen && tab === 'despensa') {
    return {
      tabs,
      body: h(
        'div',
        null,
        transferView(env, {
          ref: { kind: 'module', id: m.id, slot: 'inventory' },
          title: h('span', null, gl('box'), 'Despensa'),
          cols: 4,
          extra: fuelBox(env, m, 'Fogón'),
        }),
        transferHelp(),
      ),
    };
  }

  bindSkillKeys(env);
  const recipes = sim.stationRecipes(m.id);
  const ss = sim.stationStatus(m.id);
  const tut = stationTutorial(env, m);
  let selId = env.ps.recipe ?? null;
  const hinted = tut ? recipes.find((r) => r.recipe.id === tut.recipe && !r.locked) : undefined;
  if (!selId || !recipes.some((r) => r.recipe.id === selId)) {
    selId = hinted?.recipe.id ?? recipes.find((r) => r.canCraft)?.recipe.id ?? recipes[0]?.recipe.id ?? null;
  }
  // Con el tutorial en «Fabrica una caña» (o «Asa el pescado»), su receta sale elegida y la primera
  // del carrusel: se ve al abrir, sin buscarla entre las doce.
  const shown = hinted ? [hinted, ...recipes.filter((r) => r !== hinted)] : recipes;
  const sel = recipes.find((r) => r.recipe.id === selId) ?? null;
  const queueFull = m.queue.length >= MAX_QUEUE;

  const verb = isKitchen ? 'Cocinar' : isSmoker ? 'Ahumar' : 'Fabricar';
  const more = !!env.ps.more;
  const ps = env.ps as StationPs;
  // Vista rápida (como el «hazlo tú mismo» de un juego de vida): un carrusel de recetas grandes, la
  // elegida con lo que pide y un único botón grande. Cola, nivel, eficiencia y combustible, en «Más».
  const list = h(
    'div',
    { class: 'rc-list rc-carousel scroll' },
    shown.map((a) => {
      const state = a.locked ? 'locked' : a.canCraft ? 'ok' : Object.keys(a.missing).length ? 'missing' : 'blocked';
      return recipeRow(a.recipe, state, a.recipe.id === selId, () => {
        env.ps.recipe = a.recipe.id;
        env.refresh();
      });
    }),
  );

  let detail: VNode = empty('Elige una receta.');
  if (sel) {
    const r = sel.recipe;
    detail = recipeDetail(
      env,
      r,
      sel.reason,
      [
        // «Cocinar» grande con una chapita «×1» (con «Más», al lado sale ×5).
        // Encargada otra receta desde «Otra receta», el panel vuelve a centrarse en el trabajo.
        btn([verb, h('span', { class: 'st-go-n' }, ' ×1')], (e) => {
          ps.pick = false;
          // Lo encargado queda elegido: al acabar, la vista completa vuelve con esa receta (no salta al
          // «Martillo» cuando el tutorial deja de sugerir la caña).
          env.ps.recipe = r.id;
          craftFeedback(env, e, mainOutput(r), env.act(quietQueued(sim.queueCraft(m.id, r.id, 1)), 'info'), QUEUE_SEL);
        }, {
          primary: true,
          cls: 'st-go',
          disabled: !sel.canCraft || queueFull,
          glyph: isKitchen ? 'pot' : isSmoker ? 'smoke' : 'hammer',
          title: isSmoker
            ? 'La leña va en la receta. Se paga al encargarlo con tu inventario y los almacenes; cancelar lo devuelve.'
            : 'Se paga al encargarlo con tu inventario y los almacenes. Cancelar devuelve los ingredientes.',
        }),
        more ? btn('×5', (e) => craftFeedback(env, e, mainOutput(r), env.act(quietQueued(sim.queueCraft(m.id, r.id, 5)), 'info'), QUEUE_SEL), { disabled: !sel.canCraft || queueFull, title: 'Encola hasta 5 (los que alcancen)' }) : null,
      ],
      queueFull ? h('span', { class: 'warn' }, gl('clock'), ' Cola llena') : null,
    );
  }

  // Lo que está en marcha, en una línea: el trabajo actual con su barra y cuántos esperan.
  const jobs = ss?.jobs ?? [];
  const cur = jobs[0];
  // Ronda 5: con lo tuyo en marcha, el banco se martillea y el guiso se voltea (aquí mismo).
  const skill = cur && ss?.working ? sim.stationSkill(m.id) : null;
  const flipOpen = skill?.kind === 'vuelta' && skill.state === 'abierta';
  // Ronda 7: con un trabajo TUYO avanzando, el panel se centra en él (`focus`): sin carrusel, sin
  // «Fabricar» ni «Más», y el martillo (o la vuelta) en grande a media altura. «Otra receta» (`pick`)
  // devuelve la vista completa; en ella, mientras trabajas, nada invita a encargar otra (`busy`).
  const busy = !!cur && !cur.byNpc && !!ss?.working;
  const focus = busy && !ps.pick;
  // Durante la vuelta, el aro dorado cuenta lo que queda para dársela (se vacía).
  const ringP = flipOpen ? skill.left : Math.max(0, Math.min(1, cur?.progress ?? 0));
  const working = cur
    ? h(
        'div',
        { class: cx('st-now', ss?.working ? 'on' : 'stopped', skill?.kind === 'martillo' && 'sk-hammer', flipOpen && 'sk-flip', focus && 'st-now-big'), title: skill ? false : (ss?.status ?? false) },
        // El tiempo que queda es un aro que se llena alrededor del objeto (sin relojes en texto).
        h(
          'span',
          { key: 'ring', class: cx('st-now-ring', flipOpen && 'flip'), style: `--p:${Math.round(ringP * 360)}deg`, title: flipOpen || cur.etaMin === null ? false : `≈ ${duration(cur.etaMin)}` },
          h('span', { class: 'st-now-ico' }, icon(Object.keys(cur.recipe.outputs)[0] ?? '', 'ico ico-md')),
        ),
        h(
          'div',
          { key: 'main', class: 'q-main' },
          h('div', { class: 'q-name' }, cur.recipe.name),
          // El martillo: una marca que va y viene sobre una barra corta con la zona dorada.
          skill?.kind === 'martillo' ? h('div', { key: 'beat', class: 'st-beat', 'aria-hidden': 'true' }, h('i', { class: 'st-beat-zone' }), h('i', { class: 'st-beat-mark' })) : bar(cur.progress, 'var(--accent)', 'thin'),
        ),
        skillButton(env, m.id, skill, focus),
        skillFxNode(m.id),
        ss?.working ? null : h('span', { key: 'eta', class: 'q-eta' }, gl('alert')),
        jobs.length > 1 ? h('span', { key: 'more', class: 'st-more-n', title: `${jobs.length - 1} más en cola` }, `+${jobs.length - 1}`) : null,
      )
    : null;

  // Lo tuyo va solo a tu mochila al terminar. En la bandeja (o la despensa) queda lo que no cupo y lo
  // que hacen los gatitos: la tira solo sale si hay algo, con un único botón grande.
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'inventory' };
  const used = m.inventory ? m.inventory.slots.filter((x) => !!x).length : 0;
  const ready =
    used > 0
      ? h(
          'div',
          { class: cx('st-ready', isKitchen && 'pantry'), title: isKitchen ? 'Despensa de la cocina' : 'Lo que no cupo en tu mochila y lo que hacen los gatitos' },
          // La despensa es la comida de todos (los gatitos comen y cocinan de ahí): se coge de una en
          // una con clic, sin un «Recoger» que la vacíe de golpe en tu mochila.
          isKitchen ? h('span', { class: 'st-ready-t' }, gl('box'), 'Despensa') : null,
          trayRow(env, m, 6),
          isKitchen ? null : btn('Recoger', () => takeAllFrom(env, ref), { primary: true, cls: 'st-take', glyph: 'hand' }),
        )
      : null;

  // Pliegue «Más»: cola con cancelar, ×5, electricidad, mejora de velocidad, fogón completo, despensa.
  const fold: VInput[] = [];
  if (more) {
    fold.push(
      section(
        h('span', { class: 'sec-row' }, h('span', null, gl('clock'), 'En cola'), ss ? chip(ss.status, !ss ? 'dim' : ss.working ? 'good' : /Sin|Averiad|Ardiendo/.test(ss.status) ? 'warn' : 'dim') : null),
        jobs.length
          ? h(
              'ol',
              { class: 'queue' },
              jobs.map((j) =>
                h(
                  'li',
                  { key: `${j.index}-${j.recipe.id}`, class: cx(j.index === 0 && 'first') },
                  icon(Object.keys(j.recipe.outputs)[0] ?? '', 'ico ico-md'),
                  h('div', { class: 'q-main' }, h('div', { class: 'q-name', title: j.byNpc ? 'Encargo de un habitante' : false }, j.recipe.name, j.byNpc ? gl('person', 'gl faint') : null), bar(j.progress, 'var(--accent)', 'thin')),
                  j.byNpc ? null : h('button', { type: 'button', class: 'q-x', title: 'Cancelar y recuperar los ingredientes', onclick: () => env.act(sim.cancelCraft(m.id, j.index), 'info') }, gl('close')),
                ),
              ),
            )
          : h('div', { class: 'faint small' }, '—'),
      ),
    );
    if (m.type === 'taller') fold.push(section(h('span', null, gl('power'), 'Electricidad'), powerSwitch(env, m), h('div', { class: 'faint small', title: 'Consumo mientras trabaja · suministro de la red' }, `${num(moduleStat(m, 'powerUse'), 1)} kW · red ${pct(sim.state.utilities.power.satisfaction)}`)));
    const speed = moduleMult(m, 'workSpeed');
    if (speed > 1.001) fold.push(h('div', { class: 'faint small', title: 'Velocidad de trabajo mejorada' }, gl('upgrade'), ` ×${num(speed, 1)}`));
    if (isKitchen) {
      fold.push(fuelBox(env, m, 'Fogón'));
      fold.push(
        btn(
          'Despensa y fogón',
          () => {
            env.ps.tab = 'despensa';
            env.refresh();
          },
          { small: true, glyph: 'box' },
        ),
      );
    }
  }
  const moreBtn = h(
    'button',
    {
      type: 'button',
      class: cx('btn', 'small', 'st-more', more && 'open'),
      'aria-expanded': more ? 'true' : 'false',
      title: more ? 'Menos detalles' : 'Cola, nivel, estado y fogón',
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        env.ps.more = !more;
        env.refresh();
      },
    },
    gl(more ? 'minus' : 'plus'),
    more ? 'Menos' : 'Más',
  );

  // Mientras martilleas (o guisas) lo tuyo, «Fabricar ×1» no se aconseja: ya lo estás haciendo.
  const tip = tut && !busy ? h('div', { class: 'st-tut' }, gl('star'), h('span', null, richKeys(tut.text))) : null;
  if (focus) {
    return {
      tabs: null,
      body: h(
        'div',
        { class: 'station-quick st-focus' },
        working,
        ready,
        h(
          'div',
          { class: 'st-focus-foot' },
          btn(
            'Otra receta',
            () => {
              ps.pick = true;
              env.tip.hide();
              env.refresh();
            },
            { small: true, cls: 'st-other', glyph: 'plus' },
          ),
        ),
      ),
    };
  }
  return {
    tabs,
    body: h(
      'div',
      { class: cx('station-quick', more && 'with-more', busy && 'busy') },
      list,
      h('div', { class: 'st-detail' }, tip, detail),
      isKitchen ? fuelQuick(env, m) : null,
      working,
      ready,
      h('div', { class: 'st-fold' }, moreBtn, more ? h('div', { class: 'st-fold-body' }, fold) : null),
    ),
  };
}

/* ---------- Ronda 5: el banco se martillea y el guiso se voltea ---------- */

/** Lo último que pasó en el minijuego: el «¡Bien!» y la chispa viven unos instantes. */
let skillFx: { id: number; moduleId: number; cls: 'bien' | 'flojo' | 'perfecto'; at: number } | null = null;
let skillFxSeq = 0;
/** Instante real del último martillazo: durante la espera el botón no golpea. */
let lastStrikeAt = -Infinity;
/** Espera de la interfaz entre golpes (un pelo más que `HAMMER_COOLDOWN_MIN` a velocidad normal). */
export const STRIKE_GAP_MS = 480;
/** Lo que dura el «¡Bien!» / «¡Perfecto!» con su chispa. */
const SKILL_FX_MS = 750;

const nowMs = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** ¿La marca del ritmo está sobre la zona dorada? Se mira lo que se ve: la marca y la zona dibujadas. */
export function beatOnGold(card: Element | null): boolean {
  const mark = card?.querySelector('.st-beat-mark');
  const zone = card?.querySelector('.st-beat-zone');
  if (!mark || !zone) return false;
  const a = mark.getBoundingClientRect();
  const z = zone.getBoundingClientRect();
  if (z.width <= 0) return false;
  const c = a.left + a.width / 2;
  return c >= z.left - 2 && c <= z.right + 2;
}

/** Golpe (banco) o vuelta (cocina): la simulación solo sabe si fue bueno, flojo o a tiempo. */
function playSkill(env: UiEnv, moduleId: number, kind: 'martillo' | 'vuelta', card: Element | null): void {
  const sim = env.ctx.sim;
  const t = nowMs();
  if (!skillLive(env)) return;
  if (kind === 'martillo') {
    if (t - lastStrikeAt < STRIKE_GAP_MS) return;
    const good = beatOnGold(card);
    if (!sim.hammerStrike(moduleId, good).ok) return;
    lastStrikeAt = t;
    skillFx = { id: ++skillFxSeq, moduleId, cls: good ? 'bien' : 'flojo', at: t };
  } else {
    if (!sim.flipFood(moduleId).ok) return;
    skillFx = { id: ++skillFxSeq, moduleId, cls: 'perfecto', at: t };
  }
  env.refresh();
}

/**
 * «Martillar [Clic]» o «¡Dale la vuelta! [Clic]» dentro de la ficha «En marcha». En la vista centrada
 * en el trabajo (`big`), con las dos teclas que sirven dibujadas: Espacio y Clic.
 */
function skillButton(env: UiEnv, moduleId: number, skill: StationSkill | null, big = false): VNode | null {
  if (!skill) return null;
  const go = (kind: 'martillo' | 'vuelta') => (e: MouseEvent) => {
    e.stopPropagation();
    const el = e.currentTarget as Element | null;
    playSkill(env, moduleId, kind, el?.closest?.('.st-now') ?? null);
  };
  const keys = big ? h('span', { class: 'st-skill-keys' }, kbd('Espacio'), kbd('Clic')) : kbd('Clic');
  if (skill.kind === 'martillo') {
    const cool = nowMs() - lastStrikeAt < STRIKE_GAP_MS || skill.coolLeft > 0;
    // En la vista centrada, el aro de latón empieza aquí (`data-nav`): Intro también martillea.
    return h('button', { key: 'skill', type: 'button', class: cx('st-skill', 'hammer', cool && 'cool'), 'data-skill': 'martillo', 'data-nav': big ? '' : false, onclick: go('martillo') }, gl('hammer'), h('span', { class: 'st-skill-t' }, 'Martillar'), keys);
  }
  if (skill.state === 'abierta') {
    return h('button', { key: 'skill', type: 'button', class: cx('st-skill', 'flip'), 'data-skill': 'vuelta', 'data-nav': big ? '' : false, onclick: go('vuelta') }, gl('pot'), h('span', { class: 'st-skill-t' }, '¡Dale la vuelta!'), keys);
  }
  // Ya volteado: una estrellita dorada hasta que sale («en su punto»).
  if (skill.state === 'hecha') return h('span', { key: 'skill', class: 'st-skill-done', 'aria-label': 'En su punto' }, gl('star'));
  return null;
}

/** El «¡Bien!» o «¡Perfecto!» con su chispa (el golpe flojo, solo un soplo gris y sin palabras). */
function skillFxNode(moduleId: number): VNode | null {
  const fx = skillFx;
  if (!fx || fx.moduleId !== moduleId || nowMs() - fx.at > SKILL_FX_MS) return null;
  const text = fx.cls === 'bien' ? '¡Bien!' : fx.cls === 'perfecto' ? '¡Perfecto!' : null;
  return h('span', { key: `fx${fx.id}`, class: cx('st-skill-fx', fx.cls), 'aria-hidden': 'true' }, h('i', { class: 'st-spark' }), text ? h('b', null, text) : null);
}

/**
 * Espacio o Intro sirven igual que el clic mientras se ve el minijuego (antes de que el panel use
 * la tecla para su cursor y de que el juego salte). Se engancha una sola vez.
 */
let skillKeysBound = false;
let skillKeyEnv: UiEnv | null = null;
/** Última vez que Espacio o Intro jugaron (o se tragaron tras acabar el trabajo), en ms. */
let skillKeyAt = -Infinity;
/**
 * Al acabar el trabajo vuelve la vista completa con el aro de latón en «Fabricar»: la tecla que seguía
 * el ritmo del martillo no debe encargar otro sin querer. Hasta este tiempo sin pulsar, se traga.
 */
const SKILL_KEY_GRACE_MS = 900;

/** ¿Se puede jugar ahora? Ni en pausa, ni con un menú encima, ni fuera del modo de juego. */
function skillLive(env: UiEnv | null): boolean {
  const c = env?.ctx as { paused?: boolean; mode?: string; ui?: { menuOpen?: boolean } } | undefined;
  return !!c && !c.paused && !c.ui?.menuOpen && (!c.mode || c.mode === 'play');
}

function bindSkillKeys(env: UiEnv): void {
  skillKeyEnv = env;
  if (skillKeysBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  if (typeof window.addEventListener !== 'function' || typeof document.querySelector !== 'function') return;
  skillKeysBound = true;
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.isContentEditable)) return;
      let el: HTMLElement | null = null;
      try {
        el = document.querySelector<HTMLElement>('.ui-panels .st-now .st-skill[data-skill]');
      } catch {
        return;
      }
      if (!el) {
        // Recién acabado (o ya volteado), con la estación aún abierta: la pulsación de más no cae en el aro.
        if (nowMs() - skillKeyAt < SKILL_KEY_GRACE_MS && document.querySelector('.ui-panels .station-quick')) {
          skillKeyAt = nowMs();
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      if (!skillLive(skillKeyEnv)) return;
      // Intro respeta el aro de latón si lo llevaste a otro botón del panel (Fabricar, Cancelar, Más,
      // la leña…): si no, con un trabajo tuyo en marcha no se podían pulsar con el teclado. Sobre la
      // receta elegida (donde se abre el panel), Intro juega; Espacio juega siempre.
      if (e.code !== 'Space') {
        const cur = document.querySelector('.ui-panels .pn .nav-on');
        if (cur && !cur.closest('.st-now') && !cur.matches('.rc-row')) return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) {
        skillKeyAt = nowMs();
        el.click();
      }
    },
    true,
  );
}

/**
 * Fogón en una línea (vista rápida de la cocina): llama, autonomía y un botón para echar leña.
 * Si no llevas madera ni bidones, lo dice tal cual: «Tu mochila no tiene madera».
 */
function fuelQuick(env: UiEnv, m: ModuleInstance): VNode {
  const pinv = env.ctx.sim.state.player.inventory;
  const mins = fuelMinutes(m);
  const lit = m.fuelBurn > 0.01 && m.powered;
  const wood = countItem(pinv, 'madera');
  const cans = countItem(pinv, 'combustible');
  const id = wood > 0 ? 'madera' : cans > 0 ? 'combustible' : null;
  return h(
    'div',
    { class: cx('st-fuel', lit && 'lit', mins <= 0 && 'empty') },
    h('span', { class: 'st-fuel-art', 'aria-hidden': 'true', html: FUEL_ART }),
    mins > 0
      ? h('span', { class: 'st-fuel-bar', title: `Fuego en el fogón · ≈ ${duration(mins)}` }, bar(Math.min(1, mins / FUEL_BAR_MIN), 'var(--warn)', 'thin'))
      : h('b', { class: 'st-fuel-t warn', title: 'Fuego que queda en el fogón' }, 'Apagado'),
    id
      ? btn(`Echar ${id === 'madera' ? 'madera' : 'un bidón'}`, () => addFuel(env, m, id, 1), { small: true, glyph: 'fire', title: `Echa 1 al fogón (llevas ${id === 'madera' ? wood : cans})` })
      : h('span', { class: 'st-fuel-none' }, gl('bag'), NO_WOOD_TEXT),
  );
}

/** Minutos de fuego con los que la barra del fogón se ve llena. */
const FUEL_BAR_MIN = 180;

/** Aviso del fogón sin leña en la mochila (antes «Sin madera ni bidones», que parecía hablar del fogón). */
export const NO_WOOD_TEXT = 'Tu mochila no tiene madera';

/** Pasos del tutorial que se hacen dentro de un panel de estación: receta que se preselecciona y consejo. */
const STATION_TUTORIAL: Record<string, { step: string; recipe: string; text: string }> = {
  banco_trabajo: { step: 'fabricar', recipe: 'cana', text: 'Fabricar ×1' },
  cocina: { step: 'cocinar', recipe: 'pescado_asado', text: 'Madera al fogón · Cocinar ×1' },
};

/** Consejo del tutorial pendiente para esta estación (null si ya se hizo o los consejos están ocultos). */
export function stationTutorial(env: UiEnv, m: ModuleInstance): { recipe: string; text: string } | null {
  const t = STATION_TUTORIAL[m.type];
  const st = env.ctx.sim.state;
  if (!t || !env.ctx.settings.tutorial || st.tutorial.dismissed || st.tutorial.done.includes(t.step)) return null;
  return t;
}

/** Fila compacta de la bandeja/despensa: clic coge la pila. */
function trayRow(env: UiEnv, m: ModuleInstance, max: number, cols = max): VNode {
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'inventory' };
  const inv = m.inventory;
  if (!inv) return empty('Sin bandeja');
  const slots = inv.slots.slice(0, max);
  const more = inv.slots.slice(max).filter((s) => !!s).length;
  return h(
    'div',
    { class: 'tray' },
    h(
      'div',
      { class: 'slot-grid', style: `--cols:${cols}` },
      slots.map((s, i) => slot(env, { ref, index: i, stack: s, ...moveSlotOpts(env, ref, i, { kind: 'player' }, 'coger') })),
    ),
    more ? h('div', { class: 'faint small' }, `+${more}`) : null,
  );
}

/** Dibujo de la boca del fogón: dos leños cruzados y una llama (que se anima al arder). */
const FUEL_ART =
  '<svg viewBox="0 0 56 46"><g class="fa-flame"><path d="M28 6c6 8 12 12 12 22a12 12 0 0 1-24 0c0-6 4-9 5-14 2 4 4 5 5 6 1-5 0-9 2-14z" fill="#ffb02e" stroke="#12233a" stroke-width="2.5"/><path d="M28 20c3 4 5 6 5 10a5 5 0 0 1-10 0c0-3 2-5 5-10z" fill="#fff1a8"/></g>' +
  '<g stroke="#12233a" stroke-width="2.5"><rect x="6" y="32" width="44" height="9" rx="4.5" fill="#a2652f" transform="rotate(-10 28 36)"/><rect x="6" y="32" width="44" height="9" rx="4.5" fill="#c27a3c" transform="rotate(10 28 36)"/></g>' +
  '<g fill="#f1c48c"><circle cx="9" cy="39" r="2.5"/><circle cx="47" cy="39" r="2.5"/></g></svg>';

/** Unidades que echa el botón de combustible con Mayús (o el botón ×5). */
export const FUEL_BATCH = 5;

/**
 * Echa `n` unidades de `id` (madera o bidones) de tu inventario a la ranura de combustible.
 * Toma de varias pilas si hace falta y nunca mueve más de lo pedido. Devuelve las unidades echadas.
 */
export function addFuel(env: UiEnv, m: ModuleInstance, id: string, n: number): number {
  const sim = env.ctx.sim;
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'fuel' };
  const pinv = sim.state.player.inventory;
  let left = Math.max(0, Math.floor(n));
  let fail: { ok: boolean; msg?: string } | null = null;
  // Primero las pilas de la mochila (las últimas): la barra rápida se queda como está.
  for (let i = pinv.slots.length - 1; i >= 0 && left > 0; i--) {
    const s = pinv.slots[i];
    if (!s || s.id !== id) continue;
    const before = s.qty;
    const take = Math.min(left, before);
    const r = sim.moveItem({ kind: 'player' }, i, ref, undefined, take);
    if (!r.ok) {
      fail = r;
      break;
    }
    const after = pinv.slots[i];
    const moved = after && after.id === id ? before - after.qty : before;
    left -= moved;
    if (moved < take) {
      fail = r;
      break;
    }
  }
  const done = Math.max(0, Math.floor(n) - left);
  if (done > 0) {
    const where = m.type === 'cocina' ? 'al fogón' : 'al generador';
    const extra = fail ? ': no cabe más' : '';
    env.act({ ok: true, msg: `Echas ${qtyName(id, done)} ${where}${extra}` }, 'info');
  } else env.act(fail ?? { ok: false, msg: `No llevas ${id === 'madera' ? 'madera' : 'bidones'} encima` }, 'info');
  return done;
}

/** Ranura(s) de combustible con su autonomía y botones para echar leña o un bidón. */
function fuelBox(env: UiEnv, m: ModuleInstance, title: string): VNode {
  const sim = env.ctx.sim;
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'fuel' };
  const inv = m.fuelInv;
  const mins = fuelMinutes(m);
  const pinv = sim.state.player.inventory;
  const fuels = ['madera', 'combustible'].filter((id) => countItem(pinv, id) > 0);
  // Con la mejora (fuelEfficiency) cada unidad da más minutos de fuego.
  const eff = moduleMult(m, 'fuelEfficiency');
  const each = (id: string): string => duration((ITEMS[id]?.fuel ?? 0) * eff);
  return section(
    h('span', { class: 'sec-row' }, h('span', null, gl('fire'), title), m.fuelBurn > 0.01 && m.powered ? chip('Encendido', 'good', 'fire') : null),
    h(
      'div',
      { class: cx('fuel', m.fuelBurn > 0.01 && m.powered && 'lit') },
      // La boca del fogón con sus leños (y la llama, si arde).
      h('span', { class: 'fuel-art', 'aria-hidden': 'true', html: FUEL_ART }),
      inv
        ? h(
            'div',
            { class: 'slot-grid', style: `--cols:${inv.slots.length}` },
            inv.slots.map((s, i) =>
              slot(env, {
                ref,
                index: i,
                stack: s,
                placeholder: 'fire',
                emptyTitle: 'Arrastra aquí madera o un bidón de combustible',
                ...moveSlotOpts(env, ref, i, { kind: 'player' }, 'sacar'),
                hints: ['Clic: sacar todo · Clic derecho: la mitad · Mantén pulsado: de una en una'],
              }),
            ),
          )
        : null,
      h('div', { class: 'fuel-info', title: `Cada madera: ${each('madera')} · cada bidón: ${each('combustible')}${eff > 1.001 ? ` (mejorado ×${num(eff, 1)})` : ''}. Lo que eches al fuego ya no cuenta para fabricar ni construir.` }, h('b', { class: mins > 0 ? '' : 'warn' }, gl('clock'), mins > 0 ? ` ${duration(mins)}` : ' Sin combustible')),
    ),
    h(
      'div',
      { class: 'fuel-btns' },
      fuels.length
        ? fuels.map((id) =>
            h(
              'span',
              { key: id, class: 'fuel-add' },
              btn(`Echar ${id === 'madera' ? 'madera' : 'un bidón'} (${countItem(pinv, id)})`, (e) => addFuel(env, m, id, e.shiftKey ? FUEL_BATCH : 1), {
                small: true,
                title: `Echa 1 (${each(id)})`,
              }),
              btn(`×${FUEL_BATCH}`, () => addFuel(env, m, id, FUEL_BATCH), { small: true, title: `Echa ${FUEL_BATCH} de golpe` }),
            ),
          )
        : h('span', { class: 'faint small' }, NO_WOOD_TEXT),
    ),
  );
}

/* ================================================================== */
/* Huerto                                                              */
/* ================================================================== */

const SEEDS = ['semilla_hortaliza', 'semilla_lino'];

function gardenBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const sky = moduleHasSky(sim, m);
  const lamps = hasGrowLamps(sim, m);
  const light = plotLight(sim, m);
  const u = sim.state.utilities;
  const pinv = sim.state.player.inventory;
  const seeds = SEEDS.filter((id) => countItem(pinv, id) > 0);
  const picking = env.ps.seedFor ?? null;

  const cards = m.plots.map((p, i) => {
    const crop = p.crop ? CROPS[p.crop] : undefined;
    const ready = !!crop && !p.dead && p.growth >= 1;
    const cropIcon = crop ? (ready ? crop.yield[0]?.id : crop.seed) : null;
    const actions: VInput[] = [];
    if (p.dead) actions.push(btn('Retirar plantas secas', () => env.act(sim.tendPlot(m.id, i), 'info'), { small: true, glyph: 'trash' }));
    else if (p.pest && !ready) actions.push(btn('Quitar la plaga', () => env.act(sim.tendPlot(m.id, i), 'good'), { small: true, glyph: 'bug', primary: true }));
    if (ready) actions.push(btn('Cosechar', () => env.act(sim.harvest(m.id, i), 'good'), { small: true, primary: true, glyph: 'sprout' }));
    if (!p.crop && !p.pest && !p.dead) {
      actions.push(
        btn(picking === i ? 'Cancelar' : 'Plantar', () => {
          env.ps.seedFor = picking === i ? null : i;
          env.refresh();
        }, { small: true, primary: picking !== i, glyph: 'sprout', disabled: !seeds.length, title: seeds.length ? 'Elige la semilla' : 'No llevas semillas: cógelas del almacén' }),
      );
    }
    const dryFrac = crop && p.dryHours > 0 ? Math.min(1, p.dryHours / crop.dryHoursToDie) : 0;
    return h(
      'div',
      { key: i, class: cx('plot', ready && 'ready', p.dead && 'dead', p.pest && 'pest', !p.crop && 'vacant') },
      h('div', { class: 'plot-head' }, h('span', { class: 'plot-n' }, `Bancal ${i + 1}`), p.pest ? chip('Plaga', 'danger', 'bug') : null, ready ? chip('¡Listo!', 'good', 'check') : null),
      h(
        'div',
        { class: 'plot-main' },
        cropIcon ? icon(cropIcon, 'ico plot-ico') : h('div', { class: 'plot-soil' }, gl('sprout')),
        h(
          'div',
          { class: 'plot-info' },
          h('b', null, crop ? crop.name : 'Vacío'),
          h('div', { class: 'faint small' }, sim.plotStatus(m.id, i)),
          crop && !p.dead ? meter('Crecimiento', `${Math.floor(p.growth * 100)} %`, p.growth, 'var(--good)') : null,
          crop && !p.dead && !ready ? meter([gl('drop'), 'Sin agua'], p.dryHours > 0.05 ? `${num(p.dryHours, 1)} / ${crop.dryHoursToDie} h` : 'Regado', dryFrac, dryFrac > 0.5 ? 'var(--danger)' : 'var(--thirst)') : null,
        ),
      ),
      picking === i
        ? h(
            'div',
            { class: 'seed-pick' },
            seeds.map((id) => btn([icon(id, 'ico ico-sm'), `${itemName(id)} (${countItem(pinv, id)})`], () => {
              env.ps.seedFor = null;
              env.act(sim.plant(m.id, i, id), 'good');
            }, { small: true, key: id })),
          )
        : null,
      actions.length ? h('div', { class: 'plot-actions' }, actions) : null,
    );
  });

  const lightText = sky ? `A cielo abierto: ${pct(light)} de luz (de noche crecen al 30 %)` : lamps ? (m.on && m.powered ? `Lámparas de cultivo: ${pct(light)}` : 'Lámparas apagadas o sin energía: no crecen') : 'Interior sin luz: necesita el plano de lámparas de cultivo';
  return h(
    'div',
    { class: 'garden' },
    h(
      'div',
      { class: 'garden-info' },
      h('span', { class: cx('gi', light > 0 ? 'good' : 'warn') }, gl('sun'), lightText),
      h('span', { class: cx('gi', u.waterL > 1 ? '' : 'warn') }, gl('drop'), `Agua de la red: ${Math.floor(u.waterL)}/${Math.round(u.water.capacityL)} L${sky && sim.state.weather.rain > 0.2 ? ' · la lluvia riega' : ''}`),
      lamps ? powerSwitch(env, m, 'Lámparas de cultivo') : null,
    ),
    h('div', { class: 'plots' }, cards),
    h('div', { class: 'help-line' }, helpTip('Las semillas se toman de tu inventario y los cultivos beben de los depósitos. E sobre un bancal: cosechar o limpiar; mantén E: este panel.')),
  );
}

/* ================================================================== */
/* Agua                                                                */
/* ================================================================== */

function tankGauge(env: UiEnv): VNode {
  const u = env.ctx.sim.state.utilities;
  const frac = u.water.capacityL > 0 ? u.waterL / u.water.capacityL : 0;
  return h(
    'div',
    { class: 'gauge' },
    h('div', { class: 'gauge-tube' }, h('i', { style: { height: `${Math.round(Math.min(1, frac) * 1000) / 10}%` } }), h('span', null, `${Math.floor(u.waterL)} L`)),
    h('div', { class: 'gauge-cap faint small' }, `de ${Math.round(u.water.capacityL)} L`),
  );
}

function waterKv(env: UiEnv): VNode {
  const u = env.ctx.sim.state.utilities;
  const net = u.water.inPerHour - u.water.outPerHour;
  return h('div', { class: 'kv' }, kvRow('Entrada', `${num(u.water.inPerHour, 1)} L/h`), kvRow('Consumo y pérdidas', `${num(u.water.outPerHour, 1)} L/h`), kvRow('Balance', h('span', { class: net < -0.05 ? 'warn' : net > 0.05 ? 'good' : '' }, `${net >= 0 ? '+' : '−'}${num(Math.abs(net), 1)} L/h`)));
}

/**
 * Aviso de lo que se perdería al desmontar el módulo ahora (agua que ya no cabe en el resto de
 * depósitos o carga que no cabe en el resto de baterías), o null si no se pierde nada.
 */
export function demolishLossNote(env: UiEnv, m: ModuleInstance): VNode | null {
  let l: ReturnType<typeof demolishLosses>;
  try {
    l = demolishLosses(env.ctx.sim, m);
  } catch {
    return null;
  }
  const parts: string[] = [];
  if (l.waterLossL >= 0.5) parts.push(`se perderían ${Math.round(l.waterLossL)} L de agua (${l.waterCapacityAfterL > 0 ? `la capacidad bajaría a ${Math.round(l.waterCapacityAfterL)} L` : 'no quedaría ningún depósito para beber'})`);
  if (l.batteryLossKWh >= 0.5) parts.push(`se perderían ${Math.round(l.batteryLossKWh)} kWh de carga (${l.batteryCapacityAfterKWh > 0 ? `la capacidad bajaría a ${Math.round(l.batteryCapacityAfterKWh)} kWh` : 'no quedaría ninguna batería'})`);
  if (!parts.length) return null;
  // A la vista, solo la cifra que se perdería; la frase completa, al pasar el ratón.
  const short = [l.waterLossL >= 0.5 ? `−${Math.round(l.waterLossL)} L` : null, l.batteryLossKWh >= 0.5 ? `−${Math.round(l.batteryLossKWh)} kWh` : null].filter(Boolean).join(' · ');
  return h('span', { class: 'faint small demolish-loss', title: `Si lo desmontas ahora, ${parts.join(' y ')}.` }, gl('trash'), ` ${short}`);
}

/** Atajos del depósito sin pasar por este panel (los mismos que da el aviso de interacción). */
const TANK_SHORTCUTS = 'E ante el depósito: beber · R: llenar una botella · Mantén E: abrir este panel.';

function tankBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const u = sim.state.utilities;
  const p = sim.state.player;
  const bottles = countItem(p.inventory, 'agua_potable');
  const empty0 = u.waterL < WATER_PER_DRINK;
  return h(
    'div',
    { class: 'utility' },
    tankGauge(env),
    h(
      'div',
      { class: 'util-main' },
      waterKv(env),
      m.leak ? h('div', { class: 'note warn' }, gl('leak'), 'Fuga: −6 L/h') : null,
      h(
        'div',
        { class: 'util-actions' },
        btn('Beber', () => env.act(sim.drinkFromTank(), 'good'), { primary: true, glyph: 'thirst', disabled: empty0 || p.needs.thirst >= 99, title: p.needs.thirst >= 99 ? 'No tienes sed' : '1 L: sed +40' }),
        btn(`Llenar botella${bottles ? ` (tienes ${bottles})` : ''}`, () => env.act(sim.fillBottle(), 'good'), { glyph: 'drop', disabled: empty0, title: '1 L del depósito → 1 Botella de agua' }),
      ),
      empty0 ? h('div', { class: 'note warn', title: 'Recoge lluvia, destila agua de mar en la cocina o construye una potabilizadora' }, gl('alert'), 'Depósitos vacíos') : null,
      h(
        'div',
        { class: 'help-line' },
        helpTip(`Todos los depósitos y colectores comparten la red de agua potable del barco. Este depósito aporta ${Math.round(moduleStat(m, 'waterCapacity'))} L de capacidad. ${TANK_SHORTCUTS}`),
        demolishLossNote(env, m),
      ),
    ),
  );
}

function collectorBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const rain = sim.state.weather.rain;
  const sky = moduleHasSky(sim, m);
  const rate = sky && m.status === 'active' && m.fire <= 0 ? moduleStat(m, 'waterGen') * rain : 0;
  return h(
    'div',
    { class: 'utility' },
    tankGauge(env),
    h(
      'div',
      { class: 'util-main' },
      h('div', { class: 'big-stat' }, gl('rain'), h('b', null, `${num(rate, 1)} L/h`), h('span', { class: 'muted' }, rate > 0 ? 'recogiendo lluvia' : rain > 0 ? 'no le llega la lluvia' : 'esperando lluvia')),
      h('div', { class: 'kv' }, kvRow('Lluvia', pct(rain)), kvRow('A cielo abierto', sky ? 'Sí' : 'No (algo lo cubre)'), kvRow('Capacidad extra', `${Math.round(moduleStat(m, 'waterCapacity'))} L`), kvRow('Con lluvia fuerte', `${num(moduleStat(m, 'waterGen'), 1)} L/h`)),
      waterKv(env),
      demolishLossNote(env, m),
    ),
  );
}

function purifierBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const u = sim.state.utilities;
  const full = u.waterL >= u.water.capacityL - 0.05;
  const working = m.on && m.powered && m.status === 'active' && m.fire <= 0 && !full;
  const rate = working ? moduleStat(m, 'waterGen') * conditionFactor(m) * u.power.satisfaction : 0;
  return h(
    'div',
    { class: 'utility' },
    tankGauge(env),
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('filter'), h('b', null, `${num(rate, 1)} L/h`), h('span', { class: 'muted' }, working ? 'potabilizando agua de mar' : full ? 'depósitos llenos: en espera' : !m.on ? 'apagada' : 'parada')),
      h('div', { class: 'kv' }, kvRow('Máximo', `${num(moduleStat(m, 'waterGen'), 1)} L/h`), kvRow('Consumo', `${num(moduleStat(m, 'powerUse'), 1)} kW al trabajar`), kvRow('Suministro eléctrico', pct(u.power.satisfaction))),
      waterKv(env),
    ),
  );
}

/* ================================================================== */
/* Energía                                                             */
/* ================================================================== */

function genKw(env: UiEnv, m: ModuleInstance): number {
  return env.ctx.sim.powerBreakdown().find((b) => b.moduleId === m.id)?.kw ?? 0;
}

function gridKv(env: UiEnv): VNode {
  const u = env.ctx.sim.state.utilities;
  return h(
    'div',
    { class: 'kv' },
    kvRow('Generación total', `${num(u.power.generation, 1)} kW`),
    kvRow('Demanda total', `${num(u.power.demand, 1)} kW`),
    u.power.capacityKWh > 0 ? kvRow('Baterías', `${num(u.batteryKWh, 1)} / ${Math.round(u.power.capacityKWh)} kWh`) : null,
  );
}

function generatorBody(env: UiEnv, m: ModuleInstance): VNode {
  const kw = genKw(env, m);
  return h(
    'div',
    { class: 'utility two' },
    h('div', { class: 'util-main' }, powerSwitch(env, m), h('div', { class: 'big-stat' }, gl('power'), h('b', null, `${num(kw, 1)} kW`), h('span', { class: 'muted' }, m.powered ? 'en marcha' : m.on ? 'en reposo: arranca cuando falta energía o hay baterías por cargar' : 'apagado')), h('div', { class: 'faint small' }, `Máximo ${num(moduleStat(m, 'powerGen') * conditionFactor(m), 1)} kW${m.condition < 50 ? ' (dañado: −30 %)' : ''}.`), gridKv(env)),
    h('div', { class: 'util-side' }, fuelBox(env, m, 'Combustible')),
  );
}

function batteryBody(env: UiEnv, m: ModuleInstance): VNode {
  const u = env.ctx.sim.state.utilities;
  const frac = u.power.capacityKWh > 0 ? u.batteryKWh / u.power.capacityKWh : 0;
  const flow = u.power.generation - u.power.demand;
  return h(
    'div',
    { class: 'utility' },
    h('div', { class: 'gauge battery' }, h('div', { class: 'gauge-tube' }, h('i', { style: { height: `${Math.round(Math.min(1, frac) * 1000) / 10}%` } }), h('span', null, pct(frac))), h('div', { class: 'gauge-cap faint small' }, `${num(u.batteryKWh, 1)} kWh`)),
    h(
      'div',
      { class: 'util-main' },
      h('div', { class: 'big-stat' }, gl('battery'), h('b', null, flow > 0.05 && frac < 0.999 ? 'Cargando' : flow < -0.05 && u.batteryKWh > 0.01 ? 'Descargando' : 'En reposo'), h('span', { class: 'muted' }, `${num(Math.abs(flow), 1)} kW de ${flow >= 0 ? 'excedente' : 'déficit'}`)),
      helpTip(`Este banco guarda ${Math.round(moduleStat(m, 'batteryKWh'))} kWh y entrega hasta 10 kW.${m.status === 'broken' ? ' Averiado: desconectado de la red.' : ''}`),
      gridKv(env),
      demolishLossNote(env, m),
    ),
  );
}

function solarBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const kw = genKw(env, m);
  return h(
    'div',
    { class: 'utility two' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('solar'), h('b', null, `${num(kw, 2)} kW`), h('span', { class: 'muted' }, `de ${num(moduleStat(m, 'powerGen'), 1)} kW máximos`)),
      h('div', { class: 'kv' }, kvRow('Luz del día', pct(daylight(sim.state.time))), kvRow('Nubes', pct(sim.state.weather.cloudiness)), kvRow('A cielo abierto', moduleHasSky(sim, m) ? 'Sí' : 'No')),
    ),
    h('div', { class: 'util-side' }, section('Red eléctrica', gridKv(env))),
  );
}

function motorBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const active = m.on && m.powered && m.status === 'active' && m.fire <= 0;
  return h(
    'div',
    { class: 'utility two' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('propeller'), h('b', null, active ? `+${num(moduleStat(m, 'speedBonus'), 1)} nudos` : 'Parado'), h('span', { class: 'muted' }, `Velocidad actual: ${num(sim.state.voyage.speed, 1)} nudos`)),
      helpTip(`Consume ${num(moduleStat(m, 'powerUse'), 1)} kW mientras navegamos (no al estar fondeados). A pleno rendimiento da +${num(moduleStat(m, 'speedBonus'), 1)} nudos.`),
    ),
    h('div', { class: 'util-side' }, section('Red eléctrica', gridKv(env))),
  );
}

/* ================================================================== */
/* Otros módulos                                                       */
/* ================================================================== */

function genericBody(env: UiEnv, m: ModuleInstance, _def: ModuleDef): VNode {
  const sim = env.ctx.sim;
  const comfort = moduleStat(m, 'comfort');
  const heal = moduleMult(m, 'healMult');
  // Las camas solo descansan más por encima del confort de una cama básica (`bedComfortBonus`).
  const rest = moduleDef(m.type).healingBeds ? 0 : bedComfortBonus(m);
  const comfortTitle =
    rest > 0
      ? `Confort ${comfort}: mejora el ánimo de quien duerme o pasa aquí su tiempo libre, y sus camas dan +${num(rest, 0)} de energía por hora durmiendo`
      : `Confort ${comfort}: mejora el ánimo de quien duerme o pasa aquí su tiempo libre`;
  const beds = m.beds.map((b, i) => {
    const who = b === 'player' ? 'Tú' : b ? (sim.state.npcs.find((n) => n.id === b)?.name ?? '—') : 'Libre';
    return h('li', { key: i }, gl('bed'), h('span', { class: 'ml-name' }, `Cama ${i + 1}`), h('span', { class: cx('ml-val', !b && 'faint') }, who));
  });
  return h(
    'div',
    { class: 'generic' },
    beds.length ? section('Camas', h('ul', { class: 'mini-list' }, beds)) : null,
    comfort
      ? h(
          'div',
          { class: 'faint small comfort-line', title: comfortTitle },
          'Confort: ',
          h('span', { class: 'comfort-stars' }, Array.from({ length: Math.min(6, Math.round(comfort)) }, (_, i) => h('span', { key: `s${i}`, class: 'gl', html: glyph('star') }))),
          ` (${num(comfort, 0)})`,
        )
      : null,
    heal > 1.001 ? h('div', { class: 'faint small', title: `Se cura ×${num(heal, 1)} más rápido en sus camillas` }, gl('medical'), ` ×${num(heal, 1)}`) : null,
    powerSwitch(env, m),
  );
}

/* ================================================================== */
/* Producción automática: vivero de peces y grúa de rescate            */
/* ================================================================== */

/** Bandeja de salida con «Recoger» (vivero, grúa), como en el banco. */
function outputTray(env: UiEnv, m: ModuleInstance, note: string, max = 6, cols = 6): VNode {
  const ref: InvRef = { kind: 'module', id: m.id, slot: 'inventory' };
  const used = m.inventory ? m.inventory.slots.filter((s) => !!s).length : 0;
  return section(
    h('span', { class: 'sec-row', title: note }, h('span', null, gl('box'), 'Bandeja'), btn('Recoger', () => takeAllFrom(env, ref), { small: true, disabled: used === 0 })),
    trayRow(env, m, max, cols),
  );
}

function viveroBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const vs = viveroStatus(sim, m.id);
  const u = sim.state.utilities;
  const tone = !vs ? 'dim' : vs.working ? 'good' : /llena/i.test(vs.status) ? 'info' : 'warn';
  return h(
    'div',
    { class: 'utility two' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('fish'), h('b', null, vs?.status ?? '—'), h('span', { class: 'muted' }, vs ? `un pescado cada ${duration(vs.minutesPerItem)} a pleno rendimiento` : '')),
      vs ? meter('Siguiente pescado', vs.working && vs.etaMin !== null ? `${pct(vs.progress)} · ≈ ${duration(vs.etaMin)}` : pct(vs.progress), vs.progress, tone === 'good' ? 'var(--sea)' : 'var(--ink-faint)') : null,
      h(
        'div',
        { class: 'kv' },
        kvRow('En la bandeja', vs ? `${vs.stock} / ${vs.capacity} pescados` : '—'),
        kvRow('Consumo', `${num(moduleStat(m, 'powerUse'), 1)} kW mientras cría`),
        kvRow('Suministro eléctrico', pct(u.power.satisfaction)),
      ),
      vs && vs.stock >= vs.capacity && vs.capacity > 0 ? h('div', { class: 'note warn' }, gl('alert'), 'Bandeja llena') : null,
    ),
    h('div', { class: 'util-side' }, outputTray(env, m, 'Clic para coger el pescado; los habitantes también lo llevan al almacén.')),
  );
}

/** Texto de la fase de la grúa para la barra de progreso. */
const GRUA_PHASE: Record<string, string> = {
  izando: 'Izando la carga',
  recargando: 'Recogiendo cable',
  enganchando: 'Lanzando el gancho',
  esperando: 'Lista para lanzar',
  llena: 'Sin sitio para la carga',
  tormenta: 'Recogida por la tormenta',
  parada: 'Parada',
};

/**
 * Línea «Objetivo» del panel de la grúa: el resto que engancha y a qué distancia; mientras sube una
 * carga o recoge el cable no hay objetivo, pero si quedan restos a su alcance se dice que irá a por
 * el más cercano (y no «ninguno», que contradiría la fila de restos a su alcance).
 */
export function gruaObjective(gs: Pick<GruaStatus, 'phase' | 'target' | 'inRange'>, dist: number | null, working: boolean): string {
  if (gs.target) return `${DEBRIS_NAMES[gs.target.kind]} a ${Math.round(dist ?? 0)} m`;
  if (!working) return '—';
  if (gs.phase === 'izando') return 'Subiendo la carga a bordo';
  if (gs.inRange > 0) return gs.phase === 'recargando' ? 'El más cercano, en cuanto recoja el cable' : 'El más cercano de su costado';
  return 'Ninguno a su alcance';
}

function gruaBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const gs = sim.gruaStatus(m.id);
  if (!gs) return empty('Esta grúa no responde.');
  const side = gs.side < 0 ? 'babor' : 'estribor';
  const target = gs.target;
  const dist = target ? Math.hypot(target.pos.x - gs.origin.x, target.pos.z - gs.origin.z) : null;
  const working = gs.phase !== 'parada' && gs.phase !== 'tormenta' && gs.phase !== 'llena';
  const showBar = gs.phase === 'izando' || gs.phase === 'recargando' || gs.phase === 'enganchando';
  return h(
    'div',
    { class: 'utility two' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('crane'), h('b', null, gs.status), h('span', { class: 'muted' }, `trabaja por ${side} · alcance ${Math.round(gs.range)} m`)),
      showBar ? meter(GRUA_PHASE[gs.phase] ?? gs.phase, gs.etaMin !== null && gs.etaMin > 0.5 ? `≈ ${duration(gs.etaMin)}` : pct(gs.progress), gs.progress, 'var(--accent)') : null,
      h(
        'div',
        { class: 'kv' },
        kvRow('Objetivo', gruaObjective(gs, dist, working)),
        kvRow(`Restos a su alcance (${side})`, String(gs.inRange)),
        kvRow('Ritmo', gs.rate > 0 ? `×${num(gs.rate, 2)}` : 'Parada'),
        kvRow('Consumo', `${num(moduleStat(m, 'powerUse'), 1)} kW encendida`),
      ),
      gs.phase === 'tormenta' ? h('div', { class: 'note warn' }, gl('storm'), 'Recogida por la tormenta') : null,
      gs.phase === 'llena' ? h('div', { class: 'note warn' }, gl('alert'), 'Todo lleno: solo náufragos') : null,
      helpTip('Engancha sola el resto más cercano de su costado, y antes que nada las balsas con náufragos.'),
    ),
    h('div', { class: 'util-side' }, outputTray(env, m, 'Lo que rescata espera aquí (si no cabe, va al almacén); los habitantes también lo llevan allí.', 12, 6)),
  );
}

/* ================================================================== */
/* Radar y radio                                                       */
/* ================================================================== */

function radarBody(env: UiEnv, m: ModuleInstance): VNode {
  const sim = env.ctx.sim;
  const st = sim.state;
  const active = m.status === 'active' && m.fire <= 0 && m.on && m.powered;
  const status = m.status === 'broken' ? 'Averiado' : m.fire > 0 ? '¡Ardiendo!' : !m.on ? 'Apagado' : !m.powered ? 'Sin energía' : 'Vigilando el horizonte';
  const baro = barometer(sim);
  const sightings = [...st.voyage.sightings].filter((s) => s.expiresAt > st.time).sort((a, b) => a.distance - b.distance);
  const radio = radioMessages(st.log, 5);
  return h(
    'div',
    { class: 'utility two radar-panel' },
    h(
      'div',
      { class: 'util-main' },
      powerSwitch(env, m),
      h('div', { class: 'big-stat' }, gl('radar'), h('b', { class: active ? '' : 'warn' }, status), h('span', { class: 'muted' }, active ? 'avistamientos 1 h antes · tormentas 3 h antes' : 'encendido y con energía avisa antes')),
      h('div', { class: 'kv' }, kvRow('Barómetro', baro.text), kvRow('Consumo', `${num(moduleStat(m, 'powerUse'), 1)} kW encendido`)),
      section(
        h('span', null, gl('eye'), 'Avistamientos'),
        sightings.length
          ? h(
              'ul',
              { class: 'mini-list' },
              sightings.map((s) =>
                h(
                  'li',
                  { key: s.id },
                  gl(SIGHTING_GLYPH[s.kind] ?? 'eye'),
                  h('span', { class: 'ml-name' }, s.name),
                  h('span', { class: 'ml-val muted' }, `${s.side < 0 ? 'babor' : 'estribor'} · ${Math.round(s.distance)} m · ${duration(s.expiresAt - st.time)} a la vista`),
                ),
              ),
            )
          : empty(active ? 'Nada a la vista' : 'Radar apagado', 'eye'),
      ),
    ),
    h(
      'div',
      { class: 'util-side' },
      section(
        h('span', null, gl('radio'), 'Radio'),
        radio.length
          ? h(
              'ol',
              { class: 'radio-list' },
              radio.map((r, i) => h('li', { key: `${r.at}-${i}` }, h('span', { class: 'log-at' }, agoText(r.at, st.time)), h('span', { class: 'radio-text' }, r.text))),
            )
          : empty(active ? 'Estática…' : 'Radio apagada', 'radio'),
      ),
    ),
  );
}
