// Hablar con cualquiera, siendo otro. Lo que podés decir no está escrito: sale de lo que les pasó a los dos ese día (ver
// topics.ts) y se ordena por lo que pesa ahora (lo urgente, lo fresco, lo que te toca). El otro abre la charla según lo
// que vivió, contesta según quién sos para él y cómo anda, te pregunta cosas, y se cansa: con un desconocido se habla poco,
// con un amigo un rato largo; el que está trabajando te despacha rápido.
import type { Sim } from './sim';
import { Agent, ageYears, isAdult, opinion, peekOp, nudge, feel } from './agent';
import { clamp, dayOf } from './core';
import { gx, lo, pick, seedOf } from './speech';
import { Topic, Ctx, topicsFor, leave, opener, asleep, working, theirTurn } from './topics';
export { yo, doing } from './speech';

/** Quién es el otro para vos (para quien vivís). */
export function relation(s: Sim, a: Agent, b: Agent): string {
  if (a.partner === b.id) return `tu ${gx(b, 'compañero', 'compañera')}`;
  if (a.children.includes(b.id)) return `tu ${gx(b, 'hijo', 'hija')}`;
  if (a.parents.includes(b.id)) return `tu ${gx(b, 'padre', 'madre')}`;
  if (a.parents.length && b.parents.some(p => a.parents.includes(p))) return `tu ${gx(b, 'hermano', 'hermana')}`;
  if (b.children.some(c => a.parents.includes(c))) return `tu ${gx(b, 'abuelo', 'abuela')}`;
  if (a.children.some(c => b.parents.includes(c))) return `tu ${gx(b, 'nieto', 'nieta')}`;
  const o = peekOp(a, b.id);
  if (a.grudge === b.id || o.aff < -0.4) return 'alguien que no soportás';
  if (o.aff > 0.45) return gx(b, 'tu amigo', 'tu amiga');
  if (o.known > 0.12 || o.aff > 0.1) return gx(b, 'un conocido', 'una conocida');
  return gx(b, 'un desconocido', 'una desconocida');
}

export interface TalkLine { who: 'a' | 'b' | 'n'; text: string; }     // vos, el otro, lo que pasa (narración)
export interface TalkOpt { id: string; label: string; }

/** De qué ya se habló, entre quién y quién: lo del día se olvida al otro día; las noticias y las deudas, no. */
const DISCUSSED = new Map<string, number>();
const LONG = /^(n|pago|gracias|mio|fuego|perdido|naufrago|reunion|juntos|oido|declara):/;
const MAX_OPTS = 6;

export class Talk implements Ctx {
  lines: TalkLine[] = [];
  done = false;
  woke = false;
  turns = 0;
  private asked = false;          // el otro ya preguntó lo suyo
  private used = new Set<string>();
  private pending: Topic[] | null = null;     // lo que te preguntó: lo próximo es la respuesta
  private follow: Topic[] = [];               // lo que se abrió con lo último que se dijo
  private cache: Topic[] | null = null;
  private cacheAt = 0;
  private patience: number;
  constructor(readonly s: Sim, readonly a: Agent, readonly b: Agent) {
    const o = peekOp(b, a.id), y = ageYears(b);
    this.patience = this.hostile() ? 2 : Math.max(2, 3 + (this.close() ? 4 : 0) + Math.round(Math.max(0, o.aff) * 4)
      - (working(b) ? 2 : 0) - (b.needs.sueno > 0.8 ? 1 : 0) + (y < 12 ? 2 : 0));
    if (asleep(b)) { this.nar(`${b.name} duerme${b.needs.sueno > 0.5 ? ' profundamente' : ''}.`); return; }
    if (y >= 3) this.met();
    opener(this);
  }

  // ------------------------------------------------------------------ lo que necesitan los temas
  say(text: string) { if (text) this.lines.push({ who: 'b', text: `—${text}` }); }
  me(text: string) { if (text) this.lines.push({ who: 'a', text: `—${text}` }); }
  nar(text: string) { if (text) this.lines.push({ who: 'n', text }); }
  ask(q: string, answers: Topic[]) { if (q) this.say(q); this.pending = answers.length ? answers : null; this.cache = null; }
  then(...ts: (Topic | null | undefined | false)[]) { for (const x of ts) if (x && !this.used.has(x.key)) this.follow.push(x); this.cache = null; }
  end() { this.done = true; this.pending = null; this.cache = null; }
  private dkey(key: string) { return `${this.a.id}>${this.b.id}:${key}`; }
  mark(key: string) {
    DISCUSSED.set(this.dkey(key), this.s.tick);
    if (DISCUSSED.size > 4000) { const old = this.s.tick - 40 * 96; for (const [k, t] of DISCUSSED) if (t < old) DISCUSSED.delete(k); }
  }
  seen(key: string): boolean {
    const t = DISCUSSED.get(this.dkey(key));
    if (t === undefined) return false;
    return LONG.test(key) ? this.s.tick - t < 40 * 96 : dayOf(t) === dayOf(this.s.tick);
  }
  hostile() { const o = peekOp(this.b, this.a.id); return this.b.grudge === this.a.id || o.aff < -0.4; }
  afraid() { return peekOp(this.b, this.a.id).fear > 0.5; }
  kin() {
    const { a, b } = this;
    return a.partner === b.id || a.children.includes(b.id) || a.parents.includes(b.id) || (a.parents.length > 0 && b.parents.some(p => a.parents.includes(p)));
  }
  open() { const o = peekOp(this.b, this.a.id); return this.kin() || o.trust > 0.15 || o.aff > 0.35; }
  close() { const o = peekOp(this.b, this.a.id); return this.kin() || o.aff > 0.5 || this.b.childFriend === this.a.id; }
  /** Cómo le dice a quien vivís. */
  callYou() {
    const { a, b } = this;
    if (b.partner === a.id) return b.emo.enojo > 0.45 && b.emo.about.enojo === a.id ? a.name : pick(['amor', 'mi vida', a.name], a.id, b.id);
    if (b.parents.includes(a.id)) return gx(a, 'pa', 'ma');
    if (b.children.includes(a.id)) return gx(a, 'hijo', 'hija');
    return a.name;
  }
  /** Al primer cruce: se conocen un poco más, y se les van las ganas de estar solos. */
  private met() {
    const { s, a, b } = this;
    const oa = opinion(a, b.id), ob = opinion(b, a.id);
    oa.known = Math.min(1, oa.known + 0.2); ob.known = Math.min(1, ob.known + 0.2);
    a.needs.social = clamp(a.needs.social - 0.2, 0, 1); b.needs.social = clamp(b.needs.social - 0.15, 0, 1);
    a.lastTalk = s.tick; b.lastTalk = s.tick; a.lastTalkWith = b.id; b.lastTalkWith = a.id;
    if (!this.hostile()) { nudge(a, b.id, { aff: 0.02, trust: 0.01 }); nudge(b, a.id, { aff: 0.02, trust: 0.01 }); }
  }

  // ------------------------------------------------------------------ lo que podés decir ahora
  options(): TalkOpt[] { return this.current().map(t => ({ id: t.key, label: t.label })); }
  private current(): Topic[] {
    if (this.done) return [];
    // lo que hay para decir cambia con lo que pasa (un incendio, la lluvia): se rehace cada tanto, no a cada cuadro
    if (!this.cache || (!this.pending && this.s.tick - this.cacheAt > 8)) { this.cache = this.build(); this.cacheAt = this.s.tick; }
    return this.cache;
  }
  private build(): Topic[] {
    const { a, b } = this;
    const lv = leave(this);
    if (this.pending) return [...this.pending.filter(x => !this.used.has(x.key)), lv];
    const y = ageYears(b);
    if (asleep(b) && !this.woke) return [this.wake(), lv];
    if (y < 3) return [...(this.kin() || isAdult(a) ? [this.upa()] : []).filter(x => !this.used.has(x.key)), lv];
    if (this.afraid()) return [this.calm(), lv].filter(x => !this.used.has(x.key));
    const fresh = (x: Topic) => !this.used.has(x.key) && (x.again || !this.seen(x.key));
    const pool = new Map<string, { t: Topic; sc: number }>();
    const jitter = (k: string) => (seedOf(this.s.day, a.id, b.id, k) % 1000) / 4000;   // de un día a otro, salen otros
    for (const x of topicsFor(this)) if (fresh(x) && !pool.has(x.key)) pool.set(x.key, { t: x, sc: x.w + jitter(x.key) });
    for (const x of this.follow) if (!this.used.has(x.key)) pool.set(x.key, { t: x, sc: x.w + 1.5 });   // lo que se acaba de abrir, primero
    const all = [...pool.values()].sort((p, q) => q.sc - p.sc);
    const per = new Map<string, number>(), out: Topic[] = [];
    for (const { t } of all) {
      const n = per.get(t.g) ?? 0;
      if (n >= (t.g === 'noticia' || t.g === 'mundo' ? 3 : 2)) continue;
      per.set(t.g, n + 1); out.push(t);
      if (out.length >= MAX_OPTS) break;
    }
    return [...out, lv];
  }

  // ------------------------------------------------------------------ y lo que pasa
  pick(id: string) {
    const tp = this.current().find(o => o.key === id);
    if (!tp || this.done) return;
    this.used.add(tp.key);
    if (tp.key !== 'chau') this.mark(tp.key);
    const wasPending = !!this.pending;
    this.pending = null;
    this.follow = [];
    this.cache = null;
    if (tp.say !== '') this.me(tp.say ?? tp.label);
    tp.run(this);
    if (tp.key === 'chau' || this.done) return;
    this.turns++;
    // el otro también pregunta: una vez por charla, cuando ya están hablando
    if (!this.pending && !this.asked && this.turns >= 2 && seedOf(this.s.tick, this.a.id, this.b.id, 'turno') % 100 < 55) this.asked = theirTurn(this);
    // se cansa: con un desconocido se habla poco; el que trabaja, te despacha
    if (!this.pending && !wasPending && this.follow.length === 0 && this.turns >= this.patience) this.tired();
    else if (!this.pending && this.turns >= this.patience + 3) this.tired();
  }
  private tired() {
    const { s, b } = this;
    this.say(ageYears(b) < 12 ? '¡Me voy a jugar!' : working(b) ? 'Bueno, te dejo, que tengo que seguir.'
      : this.hostile() ? 'Bueno, basta.' : pick(['Bueno, me voy yendo.', 'Bueno, te dejo. Nos vemos.', 'Bueno… sigo con lo mío.'], s.tick, b.id));
    this.end();
  }
  private wake(): Topic {
    const { s, a, b } = this;
    return { key: 'despertar', label: `Despertar${lo(b)}`, say: '', w: 1, g: 'el', run: () => {
      this.woke = true;
      this.nar(`${gx(b, 'Lo', 'La')} sacudís despacio. ${b.name} abre los ojos.`);
      if (b.plan) b.plan = null;
      b.holdUntil = s.tick + 4;
      const close = a.partner === b.id || b.parents.includes(a.id) || b.children.includes(a.id);
      if (!close) { nudge(b, a.id, { aff: -0.04 }); this.say('¿Qué pasa? ¿Se quema algo?'); }
      else this.say(b.needs.sueno > 0.5 ? 'Mmm… ¿qué hora es?' : '¿Qué pasó?');
      this.met();
    } };
  }
  private upa(): Topic {
    const { s, a, b } = this;
    return { key: 'upa', label: 'Hacerle upa', say: '', w: 1, g: 'dar', run: () => {
      b.needs.social = clamp(b.needs.social - 0.4, 0, 1);
      feel(a, 'alegria', 0.08, `tuvo a ${b.name} a upa`);
      this.nar(pick([`${gx(b, 'Lo', 'La')} levantás. ${b.name} se te agarra del pelo y se ríe.`, `${gx(b, 'Lo', 'La')} alzás. ${b.name} te mira seri${gx(b, 'o', 'a')} y después se ríe.`], s.tick, b.id));
    } };
  }
  private calm(): Topic {
    const { a, b } = this;
    return { key: 'calma', label: `Tranquil${gx(b, 'o', 'a')}, no te voy a hacer nada`, w: 1, g: 'el', run: () => {
      const o = peekOp(b, a.id);
      nudge(b, a.id, { fear: -0.15, aff: 0.02 });
      this.say(o.fear > 0.5 ? 'Bueno… si vos lo decís.' : 'Está bien.');
    } };
  }
}

/** Para que el otro se quede quieto mirándote mientras charlan. */
export function holdFace(s: Sim, a: Agent, b: Agent) {
  b.holdUntil = Math.max(b.holdUntil, s.tick + 2);
  if (b.plan?.steps[b.plan.i]?.op !== 'dormir') { b.facing = Math.atan2(a.z - b.z, a.x - b.x); b.moving = 0; }
  a.facing = Math.atan2(b.z - a.z, b.x - a.x);
}
export const TALK_RANGE = 2.6;
