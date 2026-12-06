// Qué piezas hay que sumar (y cuáles sobran) para pasar de un modelo a otro.
// Sirve para remodelar algo que ya está armado: el "antes" son las piezas que
// ya tenés y el "después" el modelo nuevo. Usa los report.json de cada modelo
// (correr antes `npm run model -- <id>` en los dos).
//
// Uso: npm run diff -- <antes> <después> [--md=archivo.md]
//      [--sets] además busca qué sets traen más de lo que hay que sumar
//               [--min-year=2025] [--max=3000] [--top=10] [--check=71837-1,71858-1]
//      [--bricklink=lista.xml] guarda lo que hay que sumar como "Wanted List" de
//               BrickLink (Want → Upload), para comprar todo junto
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const ids = args.filter((a) => !a.startsWith('--'));
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')).map(([k, v]) => [k, v ?? true]));
if (ids.length !== 2) {
  console.error('Uso: npm run diff -- <antes> <después> [--md=archivo.md]');
  process.exit(1);
}
const load = (id) => {
  const file = path.join(root, 'models', id, 'report.json');
  if (!fs.existsSync(file)) throw new Error(`Falta ${file}: corré npm run model -- ${id}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
};
const [before, after] = ids.map(load);
const key = (x) => `${x.part}|${x.color}`;
const minus = (a, b) => {
  const have = new Map(b.bom.map((x) => [key(x), x.qty]));
  return a.bom
    .map((x) => ({ ...x, n: x.qty - (have.get(key(x)) || 0) }))
    .filter((x) => x.n > 0)
    .sort((p, q) => p.category.localeCompare(q.category) || p.name.localeCompare(q.name) || p.colorName.localeCompare(q.colorName));
};
const add = minus(after, before);
const spare = minus(before, after);
const total = (list) => list.reduce((s, x) => s + x.n, 0);

const lines = [];
const table = (list) => {
  lines.push('| Cant. | Pieza | Color | Nombre |', '|---:|---|---|---|');
  for (const x of list) lines.push(`| ${x.n} | ${x.part} | ${x.colorName} | ${x.name} |`);
};
lines.push(`# De "${before.title}" a "${after.title}"`, '');
lines.push(`## Para sumar: ${total(add)} piezas en ${add.length} lotes`, '');
table(add);
lines.push('', `## Sobran: ${total(spare)} piezas (se sacan y quedan para otra cosa)`, '');
if (spare.length) table(spare);
else lines.push('Nada.');
// Qué sets traen más de lo que hay que sumar (misma pieza y mismo color).
if (opt.sets) {
  const { Catalog, defaultIndexDir } = await import('../lib/catalog.mjs');
  const cat = new Catalog(defaultIndexDir(root));
  const prep = cat.prepare(add.map((x) => ({ part: x.part, color: x.color, qty: x.n })));
  const sc = cat.score(prep);
  const minYear = +(opt['min-year'] || 0), max = +(opt.max || 1e9), top = +(opt.top || 10);
  const pct = (n) => `${Math.round((100 * n) / prep.total)} %`;
  const size = (s) => Math.max(s[4], s[5]);
  const idx = [];
  for (let i = 0; i < cat.sets.length; i++) {
    const s = cat.sets[i];
    if (sc.exact[i] && s[2] >= minYear && size(s) <= max) idx.push(i);
  }
  idx.sort((a, b) => sc.exact[b] - sc.exact[a] || size(cat.sets[a]) - size(cat.sets[b]));
  const row = (i) => {
    const s = cat.sets[i];
    return `| ${s[0]} | ${s[1]} | ${s[2]} | ${size(s)} | ${sc.exact[i]} de ${prep.total} (${pct(sc.exact[i])}) |`;
  };
  lines.push('', `## Sets que traen más de lo que hay que sumar${minYear ? ` (desde ${minYear})` : ''}`, '');
  lines.push('| Set | Nombre | Año | Piezas | Trae de la lista |', '|---|---|---:|---:|---|');
  for (const i of idx.slice(0, top)) lines.push(row(i));
  const check = opt.check ? String(opt.check).split(',') : [];
  if (check.length) {
    lines.push('', 'Sets pedidos aparte:', '');
    lines.push('| Set | Nombre | Año | Piezas | Trae de la lista |', '|---|---|---:|---:|---|');
    for (const num of check) {
      const i = cat.sets.findIndex((s) => s[0] === num);
      if (i < 0) lines.push(`| ${num} | (no está en el catálogo) | | | |`);
      else lines.push(row(i));
    }
  }
}
// Lista de deseos de BrickLink: mismos números de pieza salvo excepciones, y
// colores con la numeración de BrickLink.
if (opt.bricklink) {
  const BL_COLOR = {
    White: 1, Tan: 2, Yellow: 3, Orange: 4, Red: 5, Green: 6, Blue: 7, Black: 11, 'Trans-Clear': 12,
    'Trans-Red': 17, 'Trans-Light Blue': 15, 'Trans-Yellow': 19, 'Trans-Green': 20, Lime: 34, 'Bright Green': 36,
    'Dark Orange': 68, 'Bright Pink': 104, 'Olive Green': 155,
    'Dark Tan': 69, 'Dark Green': 80, 'Dark Bluish Gray': 85, 'Light Bluish Gray': 86,
    'Reddish Brown': 88, 'Trans-Orange': 98, 'Medium Azure': 156,
  };
  // Números que BrickLink escribe distinto: plate redondo 1x1, pendiente 2x1 y cono 1x1 con ranura.
  // Además, BrickLink juntó en el número sin "b" el ladrillo redondo 1x1 y las
  // baldosas 1x1, 1x2 y 2x2 con ranura: "3069b" quedó solo como número
  // alternativo y la carga de listas lo rechaza.
  const BL_PART = { 6141: '4073', '3040b': '3040', 4589: '4589b', '3062b': '3062', '3068b': '3068', '3069b': '3069', '3070b': '3070' };
  const items = add.map((x) => {
    const color = BL_COLOR[x.colorName];
    if (color === undefined) throw new Error(`Falta el número de BrickLink del color ${x.colorName}`);
    return `  <ITEM>\n    <ITEMTYPE>P</ITEMTYPE>\n    <ITEMID>${BL_PART[x.part] ?? x.part}</ITEMID>\n    <COLOR>${color}</COLOR>\n    <MINQTY>${x.n}</MINQTY>\n  </ITEM>`;
  });
  fs.writeFileSync(path.resolve(opt.bricklink), `<INVENTORY>\n${items.join('\n')}\n</INVENTORY>\n`);
  console.log(`Lista de BrickLink guardada en ${opt.bricklink} (${items.length} lotes)`);
}
const md = lines.join('\n') + '\n';
if (opt.md) {
  fs.writeFileSync(path.resolve(opt.md), md);
  console.log(`Lista guardada en ${opt.md}`);
}
console.log(md);
