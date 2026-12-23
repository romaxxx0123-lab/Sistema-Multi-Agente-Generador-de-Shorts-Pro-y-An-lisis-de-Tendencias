/**
 * npm run icons [-- [--preview] [--threads N] [--out DIR] [--png DIR] [--hoja F] [id ...]]
 * Renderiza los iconos 3D de los objetos con Blender (scripts/blender/icons/build.py, estudio
 * «juguete» de studio.py) y los deja en src/assets/icons/<id>.webp + manifest.json.
 * Busca el Python con bpy en $BLENDER_PY o en el entorno de scripts/blender/setup.sh (lo instala
 * si falta), igual que `npm run models`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BLENDER = resolve(HERE, '..');
const ROOT = resolve(BLENDER, '..', '..');

const venv = process.env.BLENDER_VENV ?? join(homedir(), '.cache/ciudad-flotante/blender');
let py = process.env.BLENDER_PY ?? join(venv, 'bin/python');
if (process.env.BLENDER_PY && !existsSync(py)) {
  // Una ruta explícita que no existe es un error, no una invitación a usar (o instalar) otro Python.
  console.error(`BLENDER_PY=${py} no existe. Quítala para usar el Blender de ${venv} (setup.sh lo instala) o apúntala a un Python con bpy.`);
  process.exit(1);
}
if (!existsSync(py)) {
  const r = spawnSync('bash', [join(BLENDER, 'setup.sh')], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  py = join(venv, 'bin/python');
}
if (!existsSync(join(BLENDER, 'palette.json'))) {
  console.error('Falta scripts/blender/palette.json: ejecuta antes `npm run models` (la exporta).');
  process.exit(1);
}
const r = spawnSync(py, [join(HERE, 'build.py'), '--', ...process.argv.slice(2)], { stdio: 'inherit', cwd: ROOT });
process.exit(r.status ?? 1);
