"""
Genera los ICONOS 3D de los objetos (src/data/items.ts) con el estudio «juguete» (studio.py) y los
escribe en src/assets/icons/<id>.webp (256 px), más src/assets/icons/manifest.json (de dónde salió
cada uno). El juego los importa en src/ui/icons.ts.

Uso (mejor con `npm run icons`, que busca el Python con bpy):
    npm run icons                                   # los 51
    npm run icons -- sopa guiso                     # solo esos (el resto se queda como está)
    npm run icons -- --threads 2 sopa guiso         # limitando los hilos de Cycles
    npm run icons -- --preview --threads 2 sopa     # vista previa rápida (256 px, 10 muestras) a
                                                    # /tmp/cf-iconos/, sin tocar src/assets/icons
    npm run icons -- --out DIR --hoja DIR/hoja.png sopa guiso   # a otra carpeta + hoja de revisión

  --png DIR   guarda además los PNG (256 px) en DIR (para hojas de revisión).
  --hoja F    compone una hoja de revisión (madera 48 px, kraft 72 px, papel 150 px) en F.
  --solo-respaldo  ignora icons/items/ y usa solo los modelos existentes (herramientas.py).
  --muestras N     muestras de Cycles del objeto (24 por defecto; 12 con OIDN apenas se nota).

DE DÓNDE SALE CADA ICONO (en este orden):
  1. scripts/blender/icons/items/<categoría>.py con `ICONS = {id: construir | (construir, pose) |
     (construir, pose, estilo)}` (ver studio.py). Un id en dos archivos es un error.
  2. Respaldo: el modelo de mano/mundo de scripts/blender/models/herramientas.py (respaldo.py).
Si un constructor de icons/items/ falla, se avisa y el proceso acaba con error; se usa el respaldo
salvo en src/assets/icons cuando ya hay un icono de ese objeto (se deja el que había).
"""
import importlib.util
import json
import os
import re
import sys
import tempfile
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
BLENDER_DIR = os.path.dirname(HERE)
ROOT = os.path.normpath(os.path.join(BLENDER_DIR, '..', '..'))
OUT = os.path.join(ROOT, 'src', 'assets', 'icons')
ITEMS_DIR = os.path.join(HERE, 'items')
for _p in (BLENDER_DIR, HERE):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import studio  # noqa: E402

ITEM_RE = re.compile(r"\{\s*id:\s*'([a-z0-9_]+)',\s*name:\s*'([^']*)',.*?category:\s*'([a-z]+)',.*?color:\s*'(#[0-9a-fA-F]{6})'")


def read_items():
    """id → {name, category, color} en el orden de src/data/items.ts."""
    with open(os.path.join(ROOT, 'src', 'data', 'items.ts'), encoding='utf-8') as f:
        src = f.read()
    items = {}
    for m in ITEM_RE.finditer(src):
        items[m.group(1)] = {'name': m.group(2), 'category': m.group(3), 'color': m.group(4).lower()}
    if len(items) < 10:
        raise RuntimeError('no se pudo leer la lista de objetos de src/data/items.ts')
    return items


def _entry(value):
    """Normaliza una entrada de ICONS a (construir, pose, estilo)."""
    if callable(value):
        return value, getattr(value, 'pose', []), getattr(value, 'style', None)
    if isinstance(value, dict):
        return value['build'], value.get('pose', []), value.get('style')
    if isinstance(value, (tuple, list)):
        build = value[0]
        pose = value[1] if len(value) > 1 else []
        style = value[2] if len(value) > 2 else None
        return build, pose, style
    raise TypeError(f'entrada de ICONS no válida: {value!r}')


def load_icon_modules():
    """id → (construir, pose, estilo, fuente) de icons/items/*.py."""
    found, errors = {}, []
    if not os.path.isdir(ITEMS_DIR):
        return found, errors
    for f in sorted(os.listdir(ITEMS_DIR)):
        if not f.endswith('.py') or f.startswith('_'):
            continue
        rel = f'icons/items/{f}'
        try:
            spec = importlib.util.spec_from_file_location(f'icon_items.{f[:-3]}', os.path.join(ITEMS_DIR, f))
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            icons = getattr(mod, 'ICONS', {})
        except Exception:
            errors.append(f'{rel}: no carga\n{traceback.format_exc()}')
            continue
        for i, v in icons.items():
            if i in found:
                errors.append(f'{i}: está en {found[i][3]} y en {rel}')
                continue
            try:
                found[i] = (*_entry(v), rel)
            except Exception as e:  # noqa: BLE001
                errors.append(f'{rel}: {i}: {e}')
    return found, errors


def write_manifest(path, items, size, update):
    """Mezcla `update` en el manifiesto del disco y lo escribe (tras cada icono: si se corta la
    ejecución, lo hecho queda apuntado). Se relee cada vez porque otra ejecución con otros ids
    puede escribirlo a la vez. Orden estable: el de items.ts, solo objetos que existen."""
    manifest = {'estilo': 'juguete', 'size': size, 'items': {}}
    if os.path.exists(path):
        try:
            with open(path, encoding='utf-8') as f:
                manifest['items'] = json.load(f).get('items', {})
        except (OSError, ValueError):
            pass
    manifest['items'].update(update)
    manifest['items'] = {i: manifest['items'][i] for i in items if i in manifest['items']}
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write('\n')
    os.replace(tmp, path)
    return manifest


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    import argparse
    ap = argparse.ArgumentParser(description='Iconos 3D de los objetos')
    ap.add_argument('ids', nargs='*')
    ap.add_argument('--preview', action='store_true')
    ap.add_argument('--threads', type=int, default=0)
    ap.add_argument('--out')
    ap.add_argument('--png')
    ap.add_argument('--hoja')
    ap.add_argument('--size', type=int, default=studio.ICON_PX)
    ap.add_argument('--solo-respaldo', action='store_true', help='ignora icons/items/ (solo los modelos de herramientas.py)')
    ap.add_argument('--muestras', type=int, default=0, help='muestras de Cycles del objeto (por defecto las de STYLE)')
    args = ap.parse_args(argv)
    if studio.bpy is None:
        print(f'{sys.executable} no tiene bpy (Blender como módulo de Python). Usa `npm run icons` '
              '(instala Blender con scripts/blender/setup.sh si falta) o BLENDER_PY=<python con bpy>.', file=sys.stderr)
        return 3

    items = read_items()
    unknown = [i for i in args.ids if i not in items]
    if unknown:
        print(f'objetos desconocidos: {", ".join(unknown)}', file=sys.stderr)
        return 2
    ids = args.ids or list(items)
    out = args.out or (os.path.join(tempfile.gettempdir(), 'cf-iconos') if args.preview else OUT)
    official = os.path.abspath(out) == os.path.abspath(OUT)
    os.makedirs(out, exist_ok=True)
    png_dir = args.png or (out if not official else None)
    hoja_tmp = None
    if args.hoja and not png_dir:
        hoja_tmp = png_dir = tempfile.mkdtemp(prefix='cf-iconos-png-')
    # Sin carpeta de PNG, los intermedios (PNG de 256 px y los pases de 512 px de studio.py) van a
    # una carpeta propia de esta ejecución: dos ejecuciones a la vez no se pisan /tmp/<id>.png y, si
    # un render falla a medias, no quedan PNG sueltos en /tmp.
    scratch = None if png_dir else tempfile.mkdtemp(prefix='cf-iconos-tmp-')

    custom, errors = ({}, []) if args.solo_respaldo else load_icon_modules()
    for e in errors:
        print('AVISO', e, file=sys.stderr)
    import respaldo
    fallback = respaldo.catalogo(items)

    manifest_path = os.path.join(out, 'manifest.json')
    done = {}          # lo de esta ejecución; se mezcla con el manifiesto del disco al final

    failed = []
    t_all = time.time()
    for n, i in enumerate(ids, 1):
        webp = os.path.join(out, f'{i}.webp')
        png = os.path.join(png_dir or scratch, f'{i}.png')
        tries = []
        if i in custom:
            b, pose, style, src = custom[i]
            tries.append((b, pose, style, src))
        if i in fallback:
            b, pose = fallback[i]
            tries.append((b, pose, None, respaldo.fuente(i)))
        if not tries:
            print(f'[{n}/{len(ids)}] {i}: SIN MODELO', file=sys.stderr)
            failed.append(i)
            continue
        for k, (b, pose, style, src) in enumerate(tries):
            if k > 0 and official and i in custom and os.path.exists(webp):
                # Un constructor de icons/items/ roto no debe sustituir en src/assets/icons el render
                # bueno que ya había por el del respaldo (los tests lo darían por bueno).
                print(f'[{n}/{len(ids)}] {i}: se deja el icono que había (no se cambia por el respaldo)', file=sys.stderr)
                break
            try:
                if args.muestras:
                    style = dict(style or {}, samples=args.muestras)
                secs = studio.render_icon(b, png, size=args.size, pose=pose, webp=webp, threads=args.threads or None,
                                          preview=args.preview, style=style)
            except Exception:
                print(f'[{n}/{len(ids)}] {i}: FALLA {src}\n{traceback.format_exc()}', file=sys.stderr)
                if src.startswith('icons/items/'):
                    failed.append(i)
                continue
            size = os.path.getsize(webp)
            done[i] = {'fuente': src, 'bytes': size, **({'vista_previa': True} if args.preview else {})}
            write_manifest(manifest_path, items, args.size, {i: done[i]})
            print(f'[{n}/{len(ids)}] {i}: {src} · {secs:.1f} s · {size / 1024:.1f} KB', flush=True)
            if not png_dir:
                os.remove(png)
            break
        else:
            if i not in failed:
                failed.append(i)

    if scratch:
        import shutil
        shutil.rmtree(scratch, ignore_errors=True)
    # Se vuelve a aplicar todo lo de esta ejecución: si otra ejecución escribió el manifiesto entre
    # medias (leer-mezclar-escribir sin cerrojo), sus cambios y los nuestros quedan los dos.
    manifest = write_manifest(manifest_path, items, args.size, done)
    total = sum(v['bytes'] for v in manifest['items'].values())
    print(f'{len(ids) - len(failed)}/{len(ids)} iconos en {time.time() - t_all:.0f} s → {out} '
          f'({len(manifest["items"])} en el manifiesto, {total / 1024:.0f} KB)')
    if args.hoja:
        import subprocess
        subprocess.run([studio._post_python(), os.path.join(HERE, 'hoja.py'), png_dir, args.hoja, '--ids', ','.join(ids),
                        '--items', json.dumps({i: items[i]['name'] for i in ids})], check=False)
        print(f'hoja: {args.hoja}')
    if hoja_tmp:
        import shutil
        shutil.rmtree(hoja_tmp, ignore_errors=True)
    if failed:
        print(f'con problemas: {", ".join(failed)}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
