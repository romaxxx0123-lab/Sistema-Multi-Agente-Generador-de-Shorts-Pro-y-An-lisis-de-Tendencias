// La pantalla de quien vive una vida: quién sos y cómo estás, dónde, qué estás haciendo y qué se te pasa por la cabeza;
// lo que podés hacer acá (E), lo que haría esta persona en tu lugar (Q) y, si hablás con alguien, la charla.
// En el teléfono: un mando para caminar, correr y las acciones a mano.
import type { Sim } from './sim';
import type { Avatar, Act, Idea } from './avatar';
import { Agent, ageYears } from './agent';
import { relation } from './talk';
import { looks, secretOf } from './topics';
import { gerund } from './speech';
import { moodText, projectOf, Project } from './cognition';
import { GOAL_NAME, portrait } from './ui';
import { clamp, dist, hourOf } from './core';
import { BUILD, ITEMS, Item } from './economy';
import { startDay, noteStep, diaryHtml, type Day } from './diary';

const el = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const hhmm = (h: number) => { const m = Math.round(h * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const pct = (v: number) => Math.round(clamp(v, 0, 1) * 100);
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** El sueño y sus pasos, dichos a vos: "tener tu propia casa", "mudarte", "quién te enseñe". */
const tuyo = (t: string) => t.replace(/\bsus\b/g, 'tus').replace(/\bsu\b/g, 'tu').replace(/\bque (lo|la) (respeten|conozca)/g, 'que te $2')
  .replace(/\ble enseñe\b/g, 'te enseñe').replace(/\bganarse\b/g, 'ganarte').replace(/\bmudarse\b/g, 'mudarte').replace(/\(tiene (\d+)\)/, '(tenés $1)');
const bar = (label: string, v: number, bad = true) => {
  const col = bad ? (v > 0.75 ? 'var(--blood)' : v > 0.45 ? '#c99a4e' : 'var(--moss)') : (v > 0.6 ? 'var(--moss)' : v > 0.3 ? '#c99a4e' : 'var(--blood)');
  return `<div class="bar"><span class="l">${label}</span><span class="t"><i class="f" style="width:${pct(v)}%;background:${col}"></i></span><span class="n">${pct(v)}</span></div>`;
};

const isAdultish = (a: Agent) => ageYears(a) >= 14;

export class Play {
  root = el('div');
  private card = el('div', 'panel pl-card');
  private say = el('div', 'pl-say', '<div class="now"></div><div class="voice"></div>');
  private acts = el('div', 'pl-acts');
  private ideas = el('div', 'panel pl-ideas');
  private talk = el('div', 'panel pl-talk');
  private sleep = el('div', 'pl-sleep', '<div class="dz"><b>z z z</b><span class="hora"></span></div>');
  private diary = el('div', 'pl-diary');   // la hoja del día: queda abierta (y la isla quieta) hasta que la cerrás
  private day: Day | null = null;          // el día de quien vivís: lo que hizo, para escribir su diario al dormirse
  private dayOf = 0;
  private wasAsleep = false;
  private note = el('div', 'pl-note');
  private stick = el('div', 'pl-stick', '<i></i>');
  private runB = el('div', 'btn pl-run', 'Correr');
  private ideasB = el('div', 'btn pl-q', '¿Qué haría?');
  private keysHint = el('div', 'pl-keys', '<span><b>WASD</b> caminar</span><span><b>Shift</b> correr</span><span><b>E</b> hacer</span><span><b>Q</b> qué haría</span><span><b>G</b> tu gente</span><span><b>M</b> mapa</span><span><b>clic</b> hablar con alguien</span><span><b>Esc</b> salir</span>');
  private tab: 'ideas' | 'gente' = 'ideas';
  private sig = { card: '', say: '', acts: '', ideas: '', talk: '' };
  private shown: Act[] = [];
  private ideaList: Idea[] = [];
  private opts: { id: string; label: string }[] = [];
  private lastIdeas = 0;
  private doneAt = 0;
  private talkEnded = 0;               // recién terminó una charla: el Esc de más no te saca de la vida
  private proj: Project | null = null; private projAt = 0; private projOf = 0;
  private stepsDone = new Set<string>(); private dreamsSeen = 0; private lastDream = ''; private aspNow = '';
  /** Cumpliste un sueño (lo celebra el juego) o un paso de él (un aviso corto). */
  onDream: (label: string) => void = () => {};
  onStep: (label: string) => void = () => {};
  ideasOpen = !matchMedia('(max-width: 820px)').matches;
  stickOn = false;
  on = false;
  onExit: () => void = () => {};

  constructor(private sim: Sim, private av: Avatar) {
    this.root.id = 'play';
    this.diary.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); this.closeDiary(); });
    this.root.append(this.sleep, this.diary, this.card, this.ideas, this.say, this.note, this.acts, this.talk, this.stick, this.runB, this.ideasB, this.keysHint);
    document.getElementById('hud')!.appendChild(this.root);
    // los botones responden al apoyar (la lista cambia sola cuando te movés: no hay que esperar al soltar)
    this.root.addEventListener('pointerdown', e => {
      const t = (e.target as HTMLElement).closest('[data-act],[data-idea],[data-opt],[data-x],[data-q],[data-tab],[data-seek]') as HTMLElement | null;
      if (!t) return;
      e.preventDefault();
      const d = t.dataset;
      if (d.act !== undefined) this.runAct(this.shown.find(x => x.label === d.act));
      else if (d.idea !== undefined) { this.av.follow(d.idea); this.sig.say = ''; }
      else if (d.opt !== undefined) this.pickOpt(d.opt);
      else if (d.x !== undefined) this.onExit();
      else if (d.q !== undefined) this.toggleIdeas();
      else if (d.tab !== undefined) this.setTab(d.tab === 'gente' ? 'gente' : 'ideas');
      else if (d.seek !== undefined) { const b = this.sim.byId(+d.seek); if (b) this.av.seek(b); this.sig.ideas = ''; this.lastIdeas = 0; }
    });
    this.runB.addEventListener('pointerdown', e => { e.preventDefault(); this.av.run = !this.av.run; this.runB.classList.toggle('on', this.av.run); });
    this.ideasB.addEventListener('pointerdown', e => { e.preventDefault(); this.toggleIdeas(); });
    // el mando: arrastrar desde el centro es caminar hacia allá (arriba es adelante, según mira la cámara)
    const knob = this.stick.querySelector('i') as HTMLElement;
    const move = (e: PointerEvent) => {
      const r = this.stick.getBoundingClientRect(), R = r.width / 2 - 16;
      let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy); if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(${dx}px,${dy}px) rotate(45deg)`;
      this.av.move.x = dx / R; this.av.move.z = -dy / R;
    };
    this.stick.addEventListener('pointerdown', e => { e.preventDefault(); this.stick.setPointerCapture(e.pointerId); this.stickOn = true; move(e); });
    this.stick.addEventListener('pointermove', e => { if (this.stickOn) move(e); });
    const end = () => { this.stickOn = false; this.av.move.x = this.av.move.z = 0; knob.style.transform = 'rotate(45deg)'; };
    this.stick.addEventListener('pointerup', end);
    this.stick.addEventListener('pointercancel', end);
  }

  show(on: boolean) {
    this.on = on;
    document.body.classList.toggle('play', on);
    document.body.classList.remove('talking', 'ideas', 'asleep');
    this.closeDiary();
    if (on && this.ideasOpen) document.body.classList.add('ideas');
    this.sig = { card: '', say: '', acts: '', ideas: '', talk: '' };
    this.lastIdeas = 0; this.doneAt = 0;
    this.av.run = false; this.runB.classList.remove('on');
  }
  private setTab(t: 'ideas' | 'gente') {
    this.tab = t;
    if (!this.ideasOpen) this.toggleIdeas();
    this.lastIdeas = 0; this.sig.ideas = '';
  }
  private toggleIdeas() {
    this.ideasOpen = !this.ideasOpen;
    document.body.classList.toggle('ideas', this.ideasOpen);
    this.lastIdeas = 0; this.sig.ideas = '';
  }
  private runAct(x: Act | undefined) {
    if (!x) return;
    x.run();
    this.sig.acts = ''; this.sig.say = '';
  }
  private pickOpt(id: string) {
    const t = this.av.talk; if (!t) return;
    if (t.done) { this.av.talk = null; return; }
    t.pick(id);
    this.sig.talk = '';
  }

  /** Teclas: E hace lo primero, Q muestra lo que haría, 1-9 elige qué decir, Esc vuelve a mirar la isla desde arriba. */
  /** Leyendo el diario: la isla espera. */
  get reading() { return this.diary.classList.contains('on'); }
  closeDiary() { this.diary.classList.remove('on'); }

  key(k: string): boolean {
    if (!this.on) return false;
    if (this.reading) { this.closeDiary(); return !(k === 'w' || k === 'a' || k === 's' || k === 'd' || k.startsWith('arrow')); }
    const t = this.av.talk;
    if (t) {
      const n = Number(k);
      if (n >= 1 && n <= 9) { const o = t.options()[n - 1]; if (o) this.pickOpt(o.id); return true; }
      if (k === 'escape') { if (t.done) this.av.talk = null; else this.pickOpt('chau'); this.talkEnded = performance.now(); return true; }
      if (k === 'e' || k === 'q') return true;
      return false;
    }
    if (k === 'e') { this.runAct(this.shown[0]); return true; }
    if (k === 'q') { if (this.ideasOpen && this.tab !== 'ideas') this.setTab('ideas'); else { this.tab = 'ideas'; this.toggleIdeas(); } return true; }
    if (k === 'g') { if (this.ideasOpen && this.tab === 'gente') this.toggleIdeas(); else this.setTab('gente'); return true; }
    if (k === 'escape') { if (performance.now() - this.talkEnded > 1500) this.onExit(); return true; }
    return false;
  }

  update(now: number) {
    if (!this.on) return;
    const a = this.av.agent;
    if (!a) return;
    const s = this.sim, b = document.body.classList;
    const t = this.av.talk;
    // la charla terminada se cierra sola al rato
    if (t && t.done) { if (!this.doneAt) this.doneAt = now + 1700; else if (now > this.doneAt) { this.av.talk = null; this.doneAt = 0; this.talkEnded = now; } }
    else this.doneAt = 0;
    b.toggle('talking', !!this.av.talk);
    const asleep = this.av.asleep;
    b.toggle('asleep', asleep);
    this.sleep.classList.toggle('on', asleep);
    if (asleep) (this.sleep.querySelector('.hora') as HTMLElement).textContent = hhmm(hourOf(s.tick));
    // el diario: lo que hizo hoy se va anotando; al acostarse de noche, lo escribe; al despertarse, empieza otro día
    if (this.dayOf !== a.id || !this.day) { this.day = startDay(a, s); this.dayOf = a.id; this.wasAsleep = asleep; }
    if (!asleep) { noteStep(this.day, a, s); if (t && t.b !== a) this.day.talked.add(t.b.id); }
    if (asleep && !this.wasAsleep) {
      const h = hourOf(s.tick), night = h >= 18 || h < 4;
      if (night && ageYears(a) >= 5) { this.diary.innerHTML = diaryHtml(this.day, a, s); this.diary.classList.add('on'); }
    }
    if (!asleep && this.reading) this.closeDiary();                 // se levantó (lo moviste): la hoja se cierra
    if (!asleep && this.wasAsleep) { const h = hourOf(s.tick); if (h >= 4 && h < 13) this.day = startDay(a, s); }
    this.wasAsleep = asleep;
    if (now - this.projAt > 700 || this.projOf !== a.id) this.watchDream(a, now);
    this.renderCard(a);
    this.renderSay();
    this.renderActs();
    if (this.ideasOpen && !this.av.talk && now - this.lastIdeas > 800) { this.lastIdeas = now; this.renderIdeas(a); }
    this.renderTalk();
    const n = now < this.av.noteUntil ? this.av.note : '';
    this.note.classList.toggle('on', !!n);
    if (n && this.note.textContent !== n) this.note.textContent = n;
  }

  /** El sueño de esta vida: qué pasos van, y si se cumplió algo desde la última vez. */
  private watchDream(a: Agent, now: number) {
    const fresh = this.projOf !== a.id;
    this.projAt = now; this.projOf = a.id;
    const p = isAdultish(a) ? projectOf(a, this.sim) : null;
    const last = a.achieved[a.achieved.length - 1] ?? '';
    const keys = (q: Project | null) => new Set(q ? q.steps.filter(x => x.done).map(x => x.label) : []);
    if (fresh) { this.dreamsSeen = a.achieved.length; this.lastDream = last; this.aspNow = p?.asp.label ?? ''; this.stepsDone = keys(p); this.proj = p; return; }
    // un sueño cumplido (la lista guarda los últimos seis: también cuenta si cambió el último)
    if (last && (a.achieved.length > this.dreamsSeen || last !== this.lastDream)) this.onDream(tuyo(last));
    this.dreamsSeen = a.achieved.length; this.lastDream = last;
    // un paso del sueño de ahora; si el sueño cambió, lo que ya estaba hecho no se anuncia
    const asp = p?.asp.label ?? '';
    if (asp !== this.aspNow) { this.aspNow = asp; this.stepsDone = keys(p); }
    else if (p) for (const x of p.steps) if (x.done && !this.stepsDone.has(x.label)) { this.stepsDone.add(x.label); this.onStep(tuyo(x.label)); }
    this.proj = p;
  }
  /** Dónde estás, como lo diría uno. */
  private where(a: Agent): string {
    const s = this.sim, ins = this.av.inside;
    if (ins) {
      const st = s.structById(ins.st);
      if (st) {
        const up = ins.f === 1 ? ' · arriba' : ins.f > 1 ? ` · piso ${ins.f + 1}` : '';
        if (st.id === a.home) return `En tu casa${up}`;
        const own = s.byId(st.owner);
        const B = BUILD[st.kind];
        if (st.kind === 'choza') return `En la casa de ${own?.name ?? 'alguien'}${up}`;
        return `En ${B.fem ? 'la' : 'el'} ${B.label.toLowerCase()}${own && !B.public ? ` de ${own.name}` : ''}${up}`;
      }
    }
    if (dist(a.x, a.z, s.town.x, s.town.z) < 30 && s.structs.some(st => st.built && dist(st.x, st.z, a.x, a.z) < 14)) return 'En el pueblo';
    return `En ${s.placeName(a.x, a.z)}`;
  }
  private renderCard(a: Agent) {
    const s = this.sim, n = a.needs, y = Math.floor(ageYears(a));
    const bars: [string, number, boolean][] = [['hambre', n.hambre, true], ['sed', n.sed, true], ['sueño', n.sueno, true]];
    if (n.dolor > 0.15) bars.push(['dolor', n.dolor, true]);
    if (n.social > 0.45) bars.push(['soledad', n.social, true]);
    if (a.health < 0.8) bars.push(['salud', a.health, false]);
    const where = this.where(a), mood = moodText(a, s);
    const inv = (Object.keys(a.inv) as Item[]).filter(i => (a.inv[i] ?? 0) > 0).slice(0, 6);
    const p = this.proj;
    const psig = p ? `${p.asp.label}:${p.blocked}:${p.steps.map(x => `${x.done ? 1 : 0}${Math.round(x.prog * 20)}`).join('.')}:${a.achieved.length}` : `-${a.achieved.length}`;
    const sig = [a.id, y, where, mood, a.coins, psig, inv.map(i => `${i}${a.inv[i]}`).join(), ...bars.map(x => `${x[0]}${Math.round(x[1] * 40)}`)].join('|');
    if (sig === this.sig.card) return;
    this.sig.card = sig;
    const job = a.job ? s.structById(a.job.at) : null;
    const tags = [a.role === 'presidente' ? 'presidente' : a.role === 'guardia' ? 'guardia' : '', job ? BUILD[job.kind].label.toLowerCase() : '',
      a.partner ? `con ${s.byId(a.partner)?.name ?? '?'}` : '', a.children.length ? `${a.children.length} ${a.children.length === 1 ? 'hijo' : 'hijos'}` : ''].filter(Boolean);
    this.card.innerHTML = `
      <div class="who">${portrait(s, a, 40, 49)}
        <div class="id"><div class="nm">${esc(a.name)}</div><div class="hs">${y} años · Casa ${esc(a.house)}</div>
          <div class="loc">${esc(where)}</div></div>
        <div class="btn x" data-x title="Volver a mirar la isla (Esc)">✕</div>
      </div>
      <div class="mood">${esc(cap(mood))}${tags.length ? ` · <span>${esc(tags.join(' · '))}</span>` : ''}</div>
      <div class="bars">${bars.map(x => bar(x[0], x[1], x[2])).join('')}</div>
      ${this.goalHtml(a, p)}
      <div class="inv"><span class="pill y">⦿ ${a.coins}</span>${inv.map(i => `<span class="pill">${ITEMS[i].glyph} ${a.inv[i]}</span>`).join('')}</div>`;
  }
  /** Tu sueño y sus pasos (el que sigue, resaltado), o los que ya cumpliste. */
  private goalHtml(a: Agent, p: Project | null): string {
    const n = a.achieved.length, got = n ? `<em>${n} ${n === 1 ? 'cumplido' : 'cumplidos'}</em>` : '';
    if (!p) return n ? `<div class="sueno"><div class="gh"><b>Cumpliste</b>${esc(cap(tuyo(a.achieved[n - 1])))}${got}</div></div>` : '';
    const next = p.steps.find(x => !x.done);
    return `<div class="sueno"><div class="gh"><b>Tu sueño</b>${esc(cap(tuyo(p.asp.label)))}${got}</div>
      ${p.steps.map(x => `<div class="gs${x.done ? ' ok' : x === next ? ' now' : ''}"><i style="width:${x.done ? 0 : pct(x.prog)}%"></i><s>${x.done ? '✓' : x === next ? '▸' : '·'}</s><span>${esc(cap(tuyo(x.label)))}</span></div>`).join('')}
      ${p.blocked ? `<div class="gb">${esc(cap(p.blocked))}</div>` : ''}</div>`;
  }
  private renderSay() {
    const now = this.av.now(), voice = this.av.voice();
    const sig = `${now}|${voice}`;
    if (sig === this.sig.say) return;
    this.sig.say = sig;
    (this.say.querySelector('.now') as HTMLElement).textContent = now;
    (this.say.querySelector('.voice') as HTMLElement).textContent = voice ? `«${voice}»` : '';
  }
  private renderActs() {
    const acts = this.av.actions();
    const sig = acts.map(x => x.label).join('|');
    if (sig === this.sig.acts) return;
    this.sig.acts = sig; this.shown = acts;
    this.acts.innerHTML = acts.map((x, i) => `<div class="btn${i === 0 ? ' first' : ''}" data-act="${esc(x.label)}">${i === 0 ? '<kbd>E</kbd>' : ''}${esc(x.label)}</div>`).join('');
    this.say.style.setProperty('--acts-h', `${Math.max(36, this.acts.offsetHeight)}px`);   // dos filas de botones: lo que pensás sube
  }
  private renderIdeas(a: Agent) {
    const first = a.name.split(' ')[0];
    const head = `<div class="hd pl-tabs"><span class="dot"></span><span class="tab${this.tab === 'ideas' ? ' on' : ''}" data-tab="ideas">¿Qué haría ${esc(first)}?</span>
      <span class="tab${this.tab === 'gente' ? ' on' : ''}" data-tab="gente">Tu gente</span><span class="btn x" data-q>✕</span></div>`;
    if (this.tab === 'gente') {
      const rows = this.people(a);
      const sig = 'g|' + rows.map(r => `${r.b.id}:${r.rel}:${r.what}:${r.where}:${r.near}`).join('|') + `|${this.av.seeking}`;
      if (sig === this.sig.ideas) return;
      this.sig.ideas = sig;
      this.ideas.innerHTML = `${head}<div class="bd">${rows.map(r => `<div class="pl-p${this.av.seeking === r.b.id ? ' going' : ''}" data-seek="${r.b.id}">${portrait(this.sim, r.b, 26, 32)}
        <div class="t"><div><b>${esc(r.b.name)}</b><span class="rl">${esc(r.rel)}</span></div><span>${esc(cap(r.what))} · ${esc(r.where)}</span></div>
        <span class="btn">${this.av.seeking === r.b.id ? 'Yendo' : r.near ? 'Hablar' : 'Ir'}</span></div>`).join('')
        || '<div class="pl-i"><span>Todavía no tenés familia ni amigos en la isla.</span></div>'}</div>`;
      return;
    }
    this.ideaList = this.av.ideas(GOAL_NAME);
    const sig = 'i|' + this.ideaList.map(x => `${x.id}:${x.why}`).join('|');
    if (sig === this.sig.ideas) return;
    this.sig.ideas = sig;
    this.ideas.innerHTML = `${head}
      <div class="bd">${this.ideaList.map(x => `<div class="pl-i" data-idea="${esc(x.id)}"><b>${esc(x.name)}</b>${x.why ? `<span>${esc(cap(x.why))}</span>` : ''}</div>`).join('')
        || '<div class="pl-i"><span>Nada lo apura. Puede hacer lo que quiera.</span></div>'}</div>`;
  }
  /** Tu gente: la familia (pareja, hijos, padres, hermanos, nietos, abuelos), los amigos y los que no te quieren; qué hacen y dónde. */
  private people(a: Agent): { b: Agent; rel: string; what: string; where: string; near: boolean }[] {
    const s = this.sim, seen = new Set<number>([a.id]), list: Agent[] = [];
    const add = (id: number) => { const b = id ? s.byId(id) : undefined; if (b && b.alive && !seen.has(id)) { seen.add(id); list.push(b); } };
    add(a.partner); a.children.forEach(add); a.parents.forEach(add);
    if (a.parents.length) for (const b of s.agents) if (b.alive && b.parents.some(p => a.parents.includes(p))) add(b.id);
    for (const c of a.children) for (const g of s.byId(c)?.children ?? []) add(g);
    for (const p of a.parents) for (const g of s.byId(p)?.parents ?? []) add(g);
    const ops = [...a.op.entries()].filter(([id]) => !seen.has(id) && !!s.byId(id)?.alive);
    ops.filter(([, o]) => o.aff > 0.45).sort((x, y) => y[1].aff - x[1].aff).slice(0, 4).forEach(([id]) => add(id));
    add(a.grudge);
    ops.filter(([, o]) => o.aff < -0.4).sort((x, y) => x[1].aff - y[1].aff).slice(0, 2).forEach(([id]) => add(id));
    return list.slice(0, 12).map(b => {
      const st = b.plan?.steps[b.plan.i], d = dist(a.x, a.z, b.x, b.z);
      const what = st?.op === 'dormir' ? 'durmiendo' : secretOf(b) ? 'por ahí' : st ? gerund(st.label) : 'sin hacer nada';
      const town = dist(b.x, b.z, s.town.x, s.town.z) < 30 && s.structs.some(x => x.built && dist(x.x, x.z, b.x, b.z) < 14);
      const where = d < 14 ? 'cerca' : `${town ? 'en el pueblo' : `en ${s.placeName(b.x, b.z)}`} · ${Math.round(d)} m`;
      return { b, rel: relation(s, a, b), what, where, near: d < 3.4 };
    });
  }
  private renderTalk() {
    const t = this.av.talk;
    this.talk.classList.toggle('on', !!t);
    if (!t) { this.sig.talk = ''; this.opts = []; return; }
    const s = this.sim, a = t.a, b = t.b;
    this.opts = t.options();
    const look = looks(s, b);
    const sig = `${b.id}|${t.lines.length}|${t.done}|${look}|${this.opts.map(o => o.label).join('|')}`;
    if (sig === this.sig.talk) return;
    this.sig.talk = sig;
    const y = Math.floor(ageYears(b));
    this.talk.innerHTML = `
      <div class="who">${portrait(s, b, 34, 41)}
        <div class="id"><div class="nm">${esc(b.name)}</div><div class="hs">${esc(relation(s, a, b))} · ${y} años</div>
          <div class="loc">${esc(cap(look))}</div></div>
        <div class="btn x" data-opt="chau" title="Irte (Esc)">✕</div>
      </div>
      <div class="lines">${t.lines.slice(-7).map(l => l.who === 'n'
        ? `<div class="ln n">${esc(l.text)}</div>`
        : `<div class="ln ${l.who}"><b>${l.who === 'a' ? 'Vos' : esc(b.name)}</b>${esc(l.text)}</div>`).join('')}</div>
      <div class="pl-opts">${this.opts.map((o, i) => `<div class="btn" data-opt="${esc(o.id)}"><kbd>${i + 1}</kbd>${esc(o.label)}</div>`).join('')}</div>`;
  }
}
