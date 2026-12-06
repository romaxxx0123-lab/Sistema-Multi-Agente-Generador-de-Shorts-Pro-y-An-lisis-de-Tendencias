// Qué piezas hay que sumar (y cuáles sobran) para pasar de un modelo a otro.
// Sirve para remodelar algo que ya está armado: el "antes" son las piezas que
// ya tenés y el "después" el modelo nuevo. Usa los report.json de cada modelo
// (correr antes `npm run model -- <id>` en los dos).
//
// Uso: npm run diff -- <antes> <después> [--md=archivo.md]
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
const md = lines.join('\n') + '\n';
if (opt.md) {
  fs.writeFileSync(path.resolve(opt.md), md);
  console.log(`Lista guardada en ${opt.md}`);
}
console.log(md);
