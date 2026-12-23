// HUD: dossier del alma, crónica del pueblo y mandos de tiempo.
import { Sim } from './sim';
import { HITOS } from './hitos';
import { Agent, ageYears, isAdult, Part, PARTS, INJ_LABEL, worstInjury } from './agent';
import { ITEMS, Item, KNOW, Know, SKILL_LABEL, Skill, SKILL_LIST, BUILD, SKind, SKIND_LIST, askPrice } from './economy';
import { fmtDate, clamp, TICKS_PER_DAY } from './core';
import { stateText, dutyText } from './events';
import { moodText, projectOf, explain } from './cognition';
import { promisesText } from './conscience';
import { heardList } from './news';
import { identity, lifeLines, pastimeText, spotOf } from './life';
import { hourOf } from './core';

const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV'];
const el = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const esc = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));
const pct = (v: number) => Math.round(clamp(v, 0, 1) * 100);

/** El nombre de la meta, en palabras de la isla (y el compromiso concreto, si es uno). */
export const GOAL_NAME: Record<string, string> = {
  sed: 'Sed', hambre: 'Hambre', dolor: 'Dolor', sueno: 'Sueño', miedo: 'Miedo', cobijo: 'Techo', perro: 'El perro', viaje: 'Viaje',
  escuela: 'Escuela', guardar: 'La carga', oficio: 'Oficio', fundar: 'Obra', compania: 'Compañía', pareja: 'Pareja', hijo: 'Familia',
  venganza: 'Venganza', poder: 'Poder', orden: 'Orden', robar: 'Robo', vagar: 'Descanso', perdido: 'Perdido', deber: 'Compromiso',
  jugar: 'Juego', ocio: 'Rato libre', cena: 'Cena', reconocer: 'Conocer la isla', campamento: 'El fuego', refugio: 'Tormenta',
};
const DUTY_NAME: Record<string, string> = {
  socorro: 'Socorro', avisar: 'Aviso', atender: 'Cuidar', buscar: 'Búsqueda', llevar: 'De vuelta a casa', devolver: 'La bolsa ajena',
  bolsa: 'La bolsa perdida', reclamar: 'Reclamo', visita: 'Visita', tumba: 'Cementerio', apagar: 'Fuego', agradecer: 'Gratitud',
  disculpa: 'Pedir perdón', ayudar: 'Palabra dada', ensenar: 'Palabra dada', acompanar: 'Palabra dada',
};
function goalName(s: Sim, a: Agent): string {
  const g = a.plan ? a.plan.goal : a.lastGoal;
  if (!g) return '—';
  const d = a.plan?.duty;
  if (g === 'deber' && d) {
    if (d.kind === 'reunion') { const k = s.gatherings.find(x => x.id === d.ref)?.kind; return k === 'boda' ? 'Boda' : k === 'fiesta' ? 'Fiesta' : 'Velorio'; }
    return DUTY_NAME[d.kind] ?? 'Compromiso';
  }
  return GOAL_NAME[g] ?? g;
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** Hace cuánto, en palabras de la isla. */
const ago = (now: number, t: number) => {
  const d = Math.floor(now / TICKS_PER_DAY) - Math.floor(t / TICKS_PER_DAY);
  return d <= 0 ? `hoy ${hhmm(hourOf(t))}` : d === 1 ? 'ayer' : `hace ${d} días`;
};
const hhmm = (h: number) => { const m = Math.round(h * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const beliefText = (text: string, kind: string) => kind === 'falta' && (BUILD as Record<string, { fem: boolean; label: string }>)[text]
  ? `hace falta ${BUILD[text as SKind].fem ? 'una' : 'un'} ${BUILD[text as SKind].label.toLowerCase()}` : text;

const BODY_XY: Record<Part, [number, number]> = {
  'cabeza': [50, 15], 'torso': [50, 46], 'espalda': [50, 58], 'brazo izq': [27, 42], 'brazo der': [73, 42],
  'codo izq': [22, 57], 'codo der': [78, 57], 'mano der': [80, 73], 'pierna izq': [41, 90], 'pierna der': [59, 90],
};

export class UI {
  root = document.getElementById('hud') as HTMLElement;
  top = el('div', 'panel', ''); dossier = el('div', 'panel'); chron = el('div', 'panel');
  town = el('div', 'panel'); foot = el('div', 'panel'); tag = el('div', '', '');
  tabs = el('div', '', '');                    // en pantallas chicas: un panel por vez, desde abajo
  selected = 0; private lastSel = 0;
  onSpeed: (n: number) => void = () => {};
  onFollow: () => void = () => {};
  onHelp: () => void = () => {};
  onSound: () => void = () => {};
  onLive: (id: number) => void = () => {};
  soundOn: () => boolean = () => true;
  musicOn: () => boolean = () => true;
  hitos: { got: Set<string> } | null = null;
  speed = 1; paused = false; followOn = false;

  constructor(private sim: Sim) {
    this.top.id = 'top'; this.dossier.id = 'dossier'; this.chron.id = 'chron'; this.town.id = 'town'; this.foot.id = 'foot';
    this.tag.id = 'tag';
    this.top.innerHTML = `<div class="bd"></div>`;
    this.chron.innerHTML = `<div class="hd"><span class="dot"></span>Crónica<span class="r" id="cr-n"></span></div><div class="bd"></div>`;
    this.town.innerHTML = `<div class="hd"><span class="dot"></span>El pueblo</div><div class="bd"></div>`;
    this.foot.innerHTML = `<div class="bd">
      <span><b>arrastrar</b> girar</span><span><b>rueda</b> acercar</span><span><b>clic</b> elegir alma</span>
      <span><b>WASD</b> mover</span><span><b>F</b> seguir</span><span><b>M</b> mapa</span><span><b>espacio</b> pausa</span><span><b>1-6</b> tiempo</span></div>`;
    const right = el('div'); right.id = 'right';
    right.append(this.chron, this.town);
    this.tabs.id = 'tabs';
    this.tabs.innerHTML = `<span class="btn" data-tab="alma">Alma</span><span class="btn" data-tab="pueblo">Pueblo</span>`;
    this.tabs.addEventListener('click', e => {
      const t = (e.target as HTMLElement).closest('[data-tab]') as HTMLElement | null;
      if (t) this.sheet(t.dataset.tab as 'alma' | 'pueblo');
    });
    for (const p of [this.top, this.dossier, right, this.tag, this.tabs]) this.root.appendChild(p);
    this.buildTop();
    this.root.addEventListener('click', e => {
      const t = (e.target as HTMLElement).closest('[data-aid]') as HTMLElement | null;
      if (t) this.selected = +(t.dataset.aid ?? 0);
    });
    // la ficha se rehace a cada rato: el botón responde al apoyar el dedo, no al soltarlo
    this.root.addEventListener('pointerdown', e => {
      const t = (e.target as HTMLElement).closest('[data-live]') as HTMLElement | null;
      if (t) { e.preventDefault(); this.onLive(+(t.dataset.live ?? 0)); }
    });
  }

  private buildTop() {
    const bd = this.top.querySelector('.bd') as HTMLElement;
    bd.innerHTML = `
      <div class="cell"><div class="k">Edad</div><div class="v era" id="t-era">—</div></div>
      <div class="cell"><div class="k">Calendario</div><div class="v" id="t-date">—</div></div>
      <div class="cell"><div class="k">Almas</div><div class="v" id="t-pop">—</div></div>
      <div class="cell"><div class="k">Casas</div><div class="v" id="t-bld">—</div></div>
      <div class="spd" id="t-spd"></div>`;
    const spd = bd.querySelector('#t-spd') as HTMLElement;
    const mk = (label: string, fn: () => void, id = '') => {
      const b = el('div', 'btn', label); if (id) b.id = id;
      b.addEventListener('click', fn); spd.appendChild(b); return b;
    };
    mk('❙❙', () => { this.paused = !this.paused; this.onSpeed(this.paused ? 0 : this.speed); }, 'b-pause');
    for (const [lab, v] of [['I', 1], ['II', 2], ['III', 3], ['IV', 4], ['V', 5], ['VI', 6]] as [string, number][]) {
      mk(lab, () => { this.speed = v; this.paused = false; this.onSpeed(v); }, `b-s${v}`);
    }
    mk('⌖', () => this.onFollow(), 'b-fol');
    mk('♫', () => { this.onSound(); this.syncSnd(); }, 'b-snd');
    mk('?', () => this.onHelp(), 'b-help');
  }

  /** El botón del sonido: ♫ con música, ♪ sólo sonido, tachado en silencio. */
  syncSnd() {
    const snd = document.getElementById('b-snd');
    if (!snd) return;
    const on = this.soundOn(), mus = this.musicOn();
    snd.classList.toggle('mute', !on);
    const txt = mus ? '♫' : '♪';
    if (snd.textContent !== txt) snd.textContent = txt;
    snd.title = mus ? 'Música y sonido' : on ? 'Sólo sonido' : 'Silencio';
  }
  /** Abre (o cierra, si ya estaba abierto) el panel de abajo en pantallas chicas. */
  sheet(name: 'alma' | 'pueblo' | '') {
    const b = document.body.classList, open = name && !b.contains(`sheet-${name}`);
    b.remove('sheet-alma', 'sheet-pueblo');
    if (open) b.add(`sheet-${name}`);
    this.tabs.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('on', !!open && (x as HTMLElement).dataset.tab === name));
  }
  update(renderer: { project: (x: number, y: number, z: number) => { x: number; y: number; vis: boolean } }) {
    const s = this.sim;
    if (this.selected !== this.lastSel) {                // tocó a alguien: se abre su ficha
      this.lastSel = this.selected;
      if (this.selected && !document.body.classList.contains('sheet-alma')) this.sheet('alma');
    }
    const d = fmtDate(s.tick);
    (document.getElementById('t-era') as HTMLElement).textContent = `${ROMAN[s.era]} · ${s.eraName()}`;
    (document.getElementById('t-date') as HTMLElement).textContent = d.label.replace('AÑO ', 'Año ').replace(' · DÍA', ' · Día');
    (document.getElementById('t-pop') as HTMLElement).textContent = String(s.living());
    (document.getElementById('t-bld') as HTMLElement).textContent = String(s.structs.filter(x => x.built).length);
    for (const v of [1, 2, 3, 4, 5, 6]) document.getElementById(`b-s${v}`)?.classList.toggle('on', !this.paused && this.speed === v);
    document.getElementById('b-pause')?.classList.toggle('on', this.paused);
    document.getElementById('b-fol')?.classList.toggle('on', this.followOn);
    this.syncSnd();

    this.renderChron();
    this.renderTown();
    this.renderDossier();

    const a = this.selected ? s.byId(this.selected) : undefined;
    if (a && a.alive) {
      const p = renderer.project(a.rx, a.ry + 2.1, a.rz);
      this.tag.style.display = p.vis ? 'block' : 'none';
      this.tag.style.left = `${p.x}px`; this.tag.style.top = `${p.y}px`;
      this.tag.textContent = a.name;
    } else this.tag.style.display = 'none';
  }

  private renderChron() {
    const s = this.sim;
    const bd = this.chron.querySelector('.bd') as HTMLElement;
    (document.getElementById('cr-n') as HTMLElement).textContent = `${s.chron.entries.length} hechos`;
    const rows = s.chron.recent(30).map(e => {
      const dd = fmtDate(e.t);
      return `<div class="ev ${e.tone}"><span class="d">${dd.y}·${String(dd.d).padStart(2, '0')}</span><span class="x">${esc(e.text)}</span></div>`;
    }).join('');
    bd.innerHTML = rows || '';
  }

  private renderTown() {
    const s = this.sim, g = s.gov;
    const bd = this.town.querySelector('.bd') as HTMLElement;
    const pres = g.president ? s.byId(g.president) : null;
    const counts = SKIND_LIST.map(k => [k, s.structs.filter(x => x.kind === k && x.built).length] as [SKind, number]).filter(([, n]) => n > 0);
    const sites = s.sites().length;
    const know = (k: Know) => s.agents.filter(a => a.alive && a.know.has(k)).length;
    const techs = (Object.keys(KNOW) as Know[]).filter(k => know(k) > 0);
    const res = s.researchProgress();
    const got = this.hitos?.got ?? new Set<string>();
    const hitos = `<div class="sub">Hitos · ${got.size} de ${HITOS.length}</div>
      <div class="hitos">${HITOS.map(h => got.has(h.id) ? `<span class="pill y">${h.name}</span>` : '<span class="pill lock">◇</span>').join('')}</div>`;
    bd.innerHTML = `${hitos}
      <div class="kv"><span>Presidente</span><b>${pres ? `${esc(pres.name)} ${esc(pres.house)}` : '—'}</b></div>
      <div class="kv"><span>Tesoro · impuesto</span><b>${g.treasury} ⦿ · ${Math.round(g.tax * 100)}%</b></div>
      <div class="kv"><span>Guardias · proscritos</span><b>${g.guards.length} · ${g.outlaws.size}</b></div>
      <div class="kv"><span>Conjuras activas</span><b>${s.plots.filter(p => !p.done).length}</b></div>
      <div class="kv"><span>Perros · sueltos</span><b>${s.dogs.filter(d => d.alive && d.owner).length} · ${s.dogs.filter(d => d.alive && !d.owner).length}</b></div>
      ${s.graves.length ? `<div class="kv"><span>${s.cemetery ? 'Tumbas en el cementerio' : 'Tumbas'}</span><b>${s.graves.length}</b></div>` : ''}
      <div class="sub">Edificado${sites ? ` · ${sites} en obra` : ''}</div>
      <div class="grid">${counts.map(([k, n]) => `<div class="kv"><span>${BUILD[k].label}</span><b>${n}</b></div>`).join('') || '<div class="kv"><span>nada todavía</span><b>—</b></div>'}</div>
      <div class="sub">Arquitectura · ${s.designs.length} diseños</div>
      ${[...s.designs].sort((x, y) => y.uses - x.uses).slice(0, 5).map(d => `<div class="kv"><span>${esc(d.name)}</span><b>${d.uses}</b></div>`).join('')}
      <div class="sub">Saberes difundidos</div>
      <div>${techs.map(k => `<span class="pill ${know(k) > s.living() / 2 ? 'y' : ''}">${KNOW[k].label} ${know(k)}</span>`).join('') || '<span class="pill">—</span>'}</div>
      ${res.length ? `<div class="sub">Se investiga</div>${res.slice(0, 3).map(([k, p]) => `<div class="kv"><span>${KNOW[k].label}</span><b>${Math.round(p * 100)}%</b></div>`).join('')}` : ''}
      <div class="sub">Registro de la especie</div>
      <div class="grid">
        <div class="kv"><span>Nacidos</span><b>${s.counters.births}</b></div>
        <div class="kv"><span>Muertos</span><b>${s.counters.deaths}</b></div>
        <div class="kv"><span>Conversaciones</span><b>${s.counters.talks}</b></div>
        <div class="kv"><span>Mentiras</span><b>${s.counters.lies}</b></div>
        <div class="kv"><span>Peleas</span><b>${s.counters.fights}</b></div>
        <div class="kv"><span>Robos</span><b>${s.counters.thefts}</b></div>
        <div class="kv"><span>Tratos</span><b>${s.counters.trades}</b></div>
        <div class="kv"><span>Enseñanzas</span><b>${s.counters.taught}</b></div>
      </div>`;
  }

  // ------------------------------------------------------------------ dossier
  private renderDossier() {
    const s = this.sim;
    const a = this.selected ? s.byId(this.selected) : undefined;
    if (!a) { this.dossier.innerHTML = this.notables(); return; }

    const y = Math.floor(ageYears(a));
    const w = worstInjury(a);
    const rels = [...a.op.entries()]
      .map(([id, o]) => ({ b: s.byId(id), o }))
      .filter(r => r.b && r.b.alive && (Math.abs(r.o.aff) > 0.1 || r.o.known > 0.3))
      .sort((p, q) => Math.abs(q.o.aff) + q.o.known * 0.2 - (Math.abs(p.o.aff) + p.o.known * 0.2))
      .slice(0, 8);
    const plot = s.plotById(a.plot);
    const inv = (Object.keys(a.inv) as Item[]).filter(i => (a.inv[i] ?? 0) > 0);
    const skills = SKILL_LIST.map(k => [k, a.skills[k]] as [Skill, number]).sort((p, q) => q[1] - p[1]).slice(0, 4);
    const job = a.job ? s.structById(a.job.at) : null;
    const owns = a.owns.map(id => s.structById(id)).filter(Boolean) as { kind: SKind; built: boolean; name: string }[];
    const home = a.home ? s.structById(a.home) : undefined;
    const proj = projectOf(a, s);
    const ident = identity(s, a), lines = lifeLines(a, 8), spot = spotOf(s, a);
    const places = a.places.filter(p => !p.mine).sort((p, q) => Math.abs(q.feel) - Math.abs(p.feel)).slice(0, 3);
    const friend = a.childFriend ? s.byId(a.childFriend) : undefined;
    const promises = promisesText(s, a);
    const heard = heardList(s, a, 3);

    const bar = (label: string, v: number, bad = true) => {
      const col = bad ? (v > 0.75 ? 'var(--blood)' : v > 0.45 ? '#c99a4e' : 'var(--moss)')
        : (v > 0.6 ? 'var(--moss)' : v > 0.3 ? '#c99a4e' : 'var(--blood)');
      return `<div class="bar"><span class="l">${label}</span><span class="t"><i class="f" style="width:${pct(v)}%;background:${col}"></i></span><span class="n">${pct(v)}</span></div>`;
    };

    this.dossier.innerHTML = `
      <div class="hd"><span class="dot"></span>Alma nº${a.id}<span class="r">${a.pregnant ? '🤰 ' : ''}${a.sex === 'f' ? '♀' : '♂'} ${y} años</span></div>
      <div class="bd">
        <div class="who">
          ${this.portrait(a)}
          <div>
            <div class="nm">${esc(a.name)}</div>
            <div class="hs">Casa ${esc(a.house)}</div>
            ${a.alive ? `<div class="btn live" data-live="${a.id}">Vivir su vida</div>` : ''}
            ${ident.length ? `<div class="idn">${esc(ident.join(' · '))}</div>` : ''}
            <div class="rl">${a.role === 'presidente' ? '<span class="pill y">PRESIDENTE</span>' : a.role === 'guardia' ? '<span class="pill">Guardia</span>' : ''}
              ${stateText(s, a) ? `<span class="pill r">${esc(stateText(s, a))}</span>` : ''}
              ${dutyText(s, a) ? `<span class="pill y">${esc(dutyText(s, a))}</span>` : ''}
              ${s.gov.outlaws.has(a.id) ? '<span class="pill r">Proscrito</span>' : ''}
              ${plot ? `<span class="pill r">Conjura: ${plot.kind}</span>` : ''}
              ${a.partner ? `<span class="pill g">Pareja: ${esc(s.byId(a.partner)?.name ?? '?')}</span>` : ''}
              ${a.children.length ? `<span class="pill">${a.children.length} hijos</span>` : ''}
              ${job ? `<span class="pill">Empleo: ${BUILD[job.kind].label}</span>` : ''}
              ${home ? `<span class="pill">Vive en: ${esc(home.name)}</span>` : '<span class="pill r">Sin techo</span>'}
              ${owns.length ? `<span class="pill y">Dueño de ${owns.length}: ${owns.slice(0, 2).map(o => esc(o.name) + (o.built ? '' : ' (obra)')).join(', ')}${owns.length > 2 ? '…' : ''}</span>` : ''}
              <span class="pill">Prestigio ${Math.round(a.status)}</span><span class="pill">⦿ ${a.coins}</span>
            </div>
          </div>
        </div>

        <div class="sub">Qué está haciendo</div>
        <div class="goal">${esc(goalName(s, a))}</div>
        <ul class="plan">${(a.plan ? a.plan.steps : []).map((st, i) =>
          `<li class="${i === (a.plan?.i ?? -1) ? 'now' : i < (a.plan?.i ?? 0) ? 'done' : ''}">${esc(st.label)}</li>`).join('') ||
          `<li class="now">${esc(a.thought)}</li>`}</ul>
        ${a.plan ? `<div class="why">${esc(explain(a, s, a.plan.goal))}</div>` : ''}
        ${a.inner.length ? `<div class="sub">Piensa</div>${a.inner.slice(-3).reverse().map((t, i) =>
          `<div class="th${i ? ' old' : ''}">«${esc(t.text)}»<i>${ago(s.tick, t.t)}</i></div>`).join('')}` : ''}

        <div class="sub">Ánimo</div>
        <div class="mood">${esc(moodText(a, s))}</div>
        ${a.lifeWhy && isAdult(a) ? `<div class="why">${esc(a.lifeWhy.charAt(0).toUpperCase() + a.lifeWhy.slice(1))}</div>` : ''}
        ${a.agenda.length ? `<div class="sub">Hoy</div><ul class="plan">${a.agenda.map(it => {
          const h = hourOf(s.tick);
          return `<li class="${it.done ? 'done' : h >= it.from && h < it.to ? 'now' : ''}">${hhmm(it.from)} · ${esc(it.what)}</li>`;
        }).join('')}</ul>` : ''}
        ${a.aspir.length || a.achieved.length ? `<div class="sub">Sueños</div><div>${a.aspir.map(x => `<span class="pill y">${esc(x.label)}</span>`).join('')}${a.achieved.slice(-2).map(x => `<span class="pill g">✓ ${esc(x)}</span>`).join('')}</div>` : ''}
        ${proj ? `<ul class="plan">${proj.steps.map(st => `<li class="${st.done ? 'done' : st === proj.next ? 'now' : ''}">${esc(st.label)}${!st.done && st.prog > 0.02 ? ` · ${pct(st.prog)}%` : ''}</li>`).join('')}</ul>` : ''}
        ${promises.length ? `<div class="sub">Prometió</div><div>${promises.map(t => `<span class="pill y">${esc(t)}</span>`).join('')}</div>` : ''}
        ${a.beliefs.length ? `<div class="sub">Lo que concluyó</div><div>${a.beliefs.slice(0, 5).map(b =>
          `<span class="pill ${b.kind === 'desconfio' || b.kind === 'miedo' || b.kind === 'traba' ? 'r' : b.kind === 'amigo' || b.kind === 'debo' ? 'g' : ''}">${esc(beliefText(b.text, b.kind))}</span>`).join('')}</div>` : ''}
        ${heard.length ? `<div class="sub">Se enteró</div>${heard.map(h => `<div class="news"><b>${esc(cap(h.n.text))}</b> — ${h.from ? `se lo contó ${esc(s.byId(h.from)?.name ?? '?')}` : 'lo supo de primera mano'}, ${ago(s.tick, h.n.t)}</div>`).join('')}` : ''}

        ${lines.length ? `<div class="sub">Su vida</div>${lines.map(l => `<div class="life"><b>${l.age ? `a los ${l.age}` : 'al nacer'}</b>${esc(l.text)}</div>`).join('')}` : ''}
        ${a.pastime || places.length || friend ? `<div>${a.pastime ? `<span class="pill y">le gusta ${esc(pastimeText(a))}${spot && a.pastime !== 'historias' && a.pastime !== 'cantar' && a.pastime !== 'dados' ? ` · ${esc(spot.name)}` : ''}</span>` : ''}${friend ? `<span class="pill g">amig${a.sex === 'f' ? 'a' : 'o'} de la infancia: ${esc(friend.name)}</span>` : ''}${places.map(p => `<span class="pill ${p.feel > 0 ? 'g' : 'r'}">${esc(s.placeName(p.x, p.z))}: ${esc(p.why)}</span>`).join('')}</div>` : ''}

        <div class="sub">Estado</div>
        ${bar('hambre', a.needs.hambre)}${bar('sed', a.needs.sed)}${bar('sueño', a.needs.sueno)}
        ${bar('dolor', a.needs.dolor)}${bar('soledad', a.needs.social)}${bar('miedo', a.needs.miedo)}
        ${bar('salud', a.health, false)}

        <div class="sub">Cuerpo${w ? ` · ${INJ_LABEL[w.kind].toLowerCase()} en ${w.part}` : ' · intacto'}</div>
        ${bodySvg(a)}
        ${a.body.injuries.length ? `<div>${a.body.injuries.map(i =>
          `<span class="pill r">${INJ_LABEL[i.kind]} ${i.part} ${pct(i.severity)}%${i.treated ? ' ⚕' : ''}</span>`).join('')}</div>` : ''}

        <div class="sub">Carácter</div>
        <div>${(Object.entries(a.traits) as [string, number][]).map(([k, v]) => {
          const d = a.base ? v - a.base[k as keyof typeof a.base] : 0;
          return `<span class="pill ${v > 0.66 ? 'y' : ''}">${k} ${pct(v)}${d >= 0.05 ? ' ↑' : d <= -0.05 ? ' ↓' : ''}</span>`;
        }).join('')}</div>

        <div class="sub">Vínculos</div>
        ${rels.map(r => {
          const b = r.b!;
          const tags = [
            a.partner === b.id ? 'pareja' : '', a.children.includes(b.id) ? 'hijo' : '', a.parents.includes(b.id) ? 'padre' : '',
            a.grudge === b.id ? 'rencor' : '', (a.suspects.get(b.id) ?? 0) > 0.5 ? 'sospecha' : '',
            r.o.debt > 6 ? 'le debo' : r.o.debt < -6 ? 'me debe' : '', r.o.fear > 0.4 ? 'temor' : '',
          ].filter(Boolean).join(' · ');
          return `<div class="rel" data-aid="${b.id}"><span>${esc(b.name)} <span style="color:var(--ink-low)">${tags}</span></span>
            <span class="m"><i style="left:${clamp(r.o.aff * 0.5 + 0.5, 0, 1) * 100}%;background:${r.o.aff > 0.2 ? 'var(--moss)' : r.o.aff < -0.2 ? 'var(--blood)' : 'var(--bronze)'}"></i></span></div>`;
        }).join('') || ''}

        <div class="sub">Memoria</div>
        ${a.mem.slice(-7).reverse().map(m => {
          const dd = fmtDate(m.t);
          return `<div class="mem ${m.secret ? 'secret' : ''}"><b>Año ${dd.y}·${dd.d}</b> — ${esc(m.text)}${m.secret ? ' 🤫' : ''}</div>`;
        }).join('') || ''}

        <div class="sub">Haber y saber</div>
        <div>${inv.map(i => `<span class="pill">${ITEMS[i].glyph} ${ITEMS[i].label} ${a.inv[i]}</span>`).join('') || ''}</div>
        <div>${s.dogs.filter(d => d.alive && (d.owner === a.id || d.keeper === a.id)).map(d => `<span class="pill">🐕 ${esc(d.name)}${d.owner !== a.id ? ` de ${esc(s.byId(d.owner)?.name ?? '?')}` : d.keeper ? ` con ${esc(s.byId(d.keeper)?.name ?? '?')}` : ''} · hambre ${pct(d.hunger)}</span>`).join('')}${a.trip ? `<span class="pill y">De viaje: ${esc(a.trip.place)}</span>` : ''}</div>
        <div>${[...a.know].map(k => `<span class="pill y">${KNOW[k as Know].label}</span>`).join('')}${[...a.learning].map(([k, v]) => `<span class="pill">${KNOW[k].label} ${pct(v)}</span>`).join('')}</div>
        <div>${skills.map(([k, v]) => `<span class="pill ${v > 0.5 ? 'g' : ''}">${SKILL_LABEL[k]} ${pct(v)}</span>`).join('')}</div>
      </div>`;
  }

  private notables(): string {
    const s = this.sim;
    const top = s.agents.filter(a => a.alive).sort((x, y) => y.status - x.status).slice(0, 12);
    return `<div class="hd"><span class="dot"></span>Notables</div>
      <div class="bd">
        ${top.map(a => `<div class="rel" data-aid="${a.id}"><span>${esc(a.name)} <span style="color:var(--ink-low)">${a.role !== 'plebeyo' ? a.role : ''} ${esc(a.house)}</span></span>
          <span class="m"><i style="left:${clamp(a.status / 60, 0, 1) * 100}%"></i></span></div>`).join('')}
      </div>`;
  }

  private portrait(a: Agent): string { return portrait(this.sim, a); }
}

/** La cara de alguien, en chiquito (para la ficha, la charla y la pantalla de quien vivís). */
export function portrait(s: Sim, a: Agent, w = 46, h = 56): string {
  const skin = ['#e0bb97', '#cfa278', '#ad7f58', '#8a5f3f', '#6b4830'][a.skin];
  const hair = ['#2b1d14', '#4d3122', '#7a5230', '#a98a5c', '#d9d2c4', '#1a1a1a'][a.hair];
  const y = ageYears(a);
  const beard = a.sex === 'm' && y > 20 && a.hair % 2 === 0;
  const hurt = a.needs.dolor > 0.25;
  return `<svg width="${w}" height="${h}" viewBox="0 0 46 56" style="flex:0 0 auto;box-shadow:inset 0 0 0 1px rgba(176,141,79,.4);background:linear-gradient(170deg,#241f19,#120f0c)">
    <ellipse cx="23" cy="34" rx="13" ry="15" fill="${skin}"/>
    <path d="M10 30 Q23 ${y < 14 ? 12 : 14} 36 30 Q36 20 23 ${y > 58 ? 20 : 18} Q10 20 10 30Z" fill="${y > 62 ? '#cfc7bb' : hair}"/>
    ${beard ? `<path d="M12 38 Q23 54 34 38 Q31 48 23 49 Q15 48 12 38Z" fill="${hair}" opacity=".9"/>` : ''}
    <ellipse cx="18" cy="33" rx="1.6" ry="${hurt ? 1 : 1.9}" fill="#1b1410"/>
    <ellipse cx="28" cy="33" rx="1.6" ry="${hurt ? 1 : 1.9}" fill="#1b1410"/>
    <path d="M19 ${hurt ? 43 : 41} Q23 ${hurt ? 40 : 44} 27 ${hurt ? 43 : 41}" stroke="#6b4030" stroke-width="1.1" fill="none"/>
    ${a.role === 'presidente' ? '<path d="M8 14 L14 6 L23 12 L32 6 L38 14 Z" fill="#e8c678"/>' : ''}
    ${s.gov.outlaws.has(a.id) ? '<path d="M4 50 L42 50" stroke="#b4493c" stroke-width="2"/>' : ''}
  </svg>`;
}

/** El cuerpo con sus heridas. */
function bodySvg(a: Agent): string {
  const dots = PARTS.map(p => {
    const [x, y] = BODY_XY[p];
    const inj = a.body.injuries.filter(i => i.part === p).reduce((m, i) => Math.max(m, i.severity), 0);
    if (inj <= 0.02) return '';
    return `<circle cx="${x}" cy="${y}" r="${4 + inj * 7}" fill="#b4493c" opacity="${0.25 + inj * 0.5}"/>
            <circle cx="${x}" cy="${y}" r="2.4" fill="#e8b3ac"/>`;
  }).join('');
  const c = '#8d7f66';
  return `<svg width="100%" height="104" viewBox="0 0 100 120" style="display:block;margin:2px 0 4px">
    <g stroke="${c}" stroke-width="2.2" fill="none" stroke-linecap="round">
      <circle cx="50" cy="15" r="9"/>
      <path d="M50 24 L50 66"/>
      <path d="M50 32 L28 44 L22 60 L26 72"/>
      <path d="M50 32 L72 44 L78 60 L74 72"/>
      <path d="M50 66 L41 88 L39 110"/>
      <path d="M50 66 L59 88 L61 110"/>
    </g>
    <g stroke="rgba(176,141,79,.35)" stroke-width="1" stroke-dasharray="2 3">
      <path d="M22 60 L26 72" /><path d="M78 60 L74 72"/>
    </g>
    ${dots}
  </svg>`;
}
