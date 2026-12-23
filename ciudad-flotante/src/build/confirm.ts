/**
 * Textos de los diálogos de confirmación del modo construcción (lógica pura, sin DOM): desmontar
 * o cancelar una obra, encargar una mejora, cancelar una mejora en obras y ampliar el casco.
 */
import type { NotifyKind } from '../core/EventBus';
import { durationText } from '../sim/construction';
import type { Simulation } from '../sim/Simulation';
import { withArticle } from '../sim/utilities';
import { demolishPreview, expansionInfo, stock, upgradePreview, type DemolishPreview, type ExpansionInfo, type UpgradePreview } from './catalog';
import type { ConfirmModel } from './hud';

/**
 * Qué pregunta el diálogo abierto. En «desmontar», `obra` dice si se abrió para cancelar una obra
 * (si la obra termina mientras tanto, la pregunta ya no es la misma).
 */
export type ConfirmTarget =
  | { kind: 'demolish'; moduleId: number; obra: boolean }
  | { kind: 'expand' }
  | { kind: 'upgrade'; moduleId: number }
  | { kind: 'cancelUpgrade'; moduleId: number };

/** El diálogo sigue al día con este modelo, o ya no tiene sentido y se cierra con este aviso. */
export type ConfirmRefresh = { model: ConfirmModel } | { close: string; kind: NotifyKind };

/**
 * Diálogo de confirmación abierto, con los datos de ahora: la simulación sigue mientras se lee, así
 * que la obra avanza (o se para si arde), la mejora puede terminar, el módulo desaparecer o dejar de
 * poder pagarse. Si la pregunta ya no tiene sentido, devuelve el aviso con el que cerrarlo: nunca se
 * deja un diálogo que diga algo falso ni que, al confirmar, haga otra cosa de la que pregunta.
 */
export function refreshConfirm(sim: Simulation, c: ConfirmTarget): ConfirmRefresh {
  if (c.kind === 'expand') {
    const info = expansionInfo(sim, stock(sim));
    return info.ok ? { model: expandConfirmModel(info) } : { close: info.reason ?? 'Ya no se puede ampliar el casco', kind: 'warn' };
  }
  const m = sim.state.ship.modules.find((mm) => mm.id === c.moduleId);
  if (!m) return { close: 'Ese módulo ya no está en el barco', kind: 'info' };
  if (c.kind === 'demolish') {
    const obra = m.status === 'construction';
    if (c.obra && !obra) return { close: 'La obra ya ha terminado', kind: 'info' };
    const p = demolishPreview(sim, m);
    if (!p.ok) return { close: `${p.name}: ${p.reason ?? 'ya no se puede desmontar'}`, kind: 'warn' };
    return { model: demolishConfirmModel(p) };
  }
  const u = upgradePreview(sim, m);
  if (c.kind === 'cancelUpgrade') {
    if (u.state !== 'busy') return { close: `Mejora terminada: ya es ${withArticle(u.name)}`, kind: 'info' };
    return { model: cancelUpgradeConfirmModel(u) };
  }
  if (u.state === 'busy') return { close: `La mejora de ${withArticle(u.name)} ya está en obras`, kind: 'info' };
  if (u.state !== 'ok') return { close: `${u.name}: ${u.reason ?? 'ya no se puede mejorar'}${u.hint ? `. ${u.hint}` : ''}`, kind: 'warn' };
  return { model: upgradeConfirmModel(u) };
}

/*
 * Carteles de juego, no párrafos: título corto, iconos con cifras (tiempo, efectos, coste o lo que
 * recuperas) y los dos botones con su tecla dibujada (hud.showConfirm). Como mucho una línea corta.
 */

/** Agua y carga que se pierden al desmontar, en pocas palabras (las cifras vienen del avance). */
function lossWarnings(p: DemolishPreview): string[] {
  const out: string[] = [];
  if (p.waterLossL >= 0.5) out.push(`Pierdes ${Math.round(p.waterLossL)} L de agua`);
  if (p.batteryLossKWh >= 0.5) out.push(`Pierdes ${Math.round(p.batteryLossKWh)} kWh de carga`);
  return out.length ? out : [...p.losses];
}

export function demolishConfirmModel(p: DemolishPreview): ConfirmModel {
  const obra = p.inConstruction;
  return {
    kind: 'demolish',
    title: obra ? `¿Cancelar la obra: ${p.name}?` : `¿Desmontar ${withArticle(p.name)}?`,
    glyph: 'trash',
    lines: !obra && p.upgradeInProgress ? ['Su mejora en obras se devuelve entera.'] : [],
    items: p.refund.map((r) => ({ id: r.id, name: r.name, qty: r.qty })),
    itemsLabel: obra ? 'Recuperas todo' : p.tier > 1 ? 'Recuperas la mitad, mejoras incluidas' : 'Recuperas la mitad',
    // El agua y la carga no caben en la caja: se avisa antes, no después.
    warnings: lossWarnings(p),
    note: p.contents > 0 ? `Lo de dentro (${p.contents}) va a una caja.` : 'Va todo a una caja.',
    confirmLabel: obra ? 'Cancelar obra' : 'Desmontar',
    danger: true,
  };
}

export function upgradeConfirmModel(u: UpgradePreview): ConfirmModel {
  const to = u.toTier ?? u.tier + 1;
  const time = u.timeText ?? '—';
  return {
    kind: 'upgrade',
    title: u.nextName ?? `¿Mejorar ${withArticle(u.name)}?`,
    glyph: 'star',
    lines: [],
    chips: [
      { glyph: 'upgrade', text: `Nivel ${to}`, tone: 'info', title: `Mejora a nivel ${to}` },
      { glyph: 'clock', text: time, tone: 'dim', title: `Obra de ${time}: se sigue usando` },
      ...u.effects,
    ],
    items: u.cost.map((c) => ({ id: c.id, name: c.name, qty: c.need, have: c.have })),
    itemsLabel: '',
    confirmLabel: 'Mejorar',
    danger: false,
  };
}

/** Cómo va la obra de mejora, en una línea: «40 % · faltan 25 min» o «40 % · parada: apaga el fuego». */
export function upgradeStateLine(u: UpgradePreview): string {
  const p = Math.floor((u.progress ?? 0) * 100);
  // Parada mientras arde: sin cuenta atrás (no baja) y con lo que hay que hacer para que siga.
  const state = u.paused ? ' · parada: apaga el fuego' : u.etaMin !== null ? ` · faltan ${durationText(u.etaMin)}` : '';
  return `${p} %${state}`;
}

export function cancelUpgradeConfirmModel(u: UpgradePreview): ConfirmModel {
  return {
    kind: 'cancelUpgrade',
    title: '¿Cancelar la mejora?',
    glyph: 'trash',
    lines: [upgradeStateLine(u)],
    progress: u.progress ?? 0,
    progressTone: u.paused ? 'bad' : 'work',
    items: u.cost.map((c) => ({ id: c.id, name: c.name, qty: c.need })),
    itemsLabel: 'Recuperas todo',
    confirmLabel: 'Cancelar mejora',
    danger: true,
  };
}

export function expandConfirmModel(info: ExpansionInfo): ConfirmModel {
  return {
    kind: 'expand',
    title: '¿Ampliar el casco?',
    glyph: 'ship',
    lines: info.done > 0 ? ['Cada ampliación cuesta más.'] : [],
    chips: [
      { glyph: 'ship', text: `${info.lengthNowM} → ${info.lengthAfterM} m`, tone: 'good', title: 'Eslora' },
      { glyph: 'clock', text: info.timeText, tone: 'dim', title: `Obra de ${info.timeText}` },
      { glyph: 'hammer', text: 'Ayuda en la proa', tone: 'dim', title: 'Con el martillo, en la proa, va más rápido' },
    ],
    items: info.cost.map((c) => ({ id: c.id, name: c.name, qty: c.need, have: c.have })),
    itemsLabel: '',
    confirmLabel: 'Ampliar',
    danger: false,
  };
}
