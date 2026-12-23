"""
Hoja de revisión de iconos (python3 del sistema con PIL). Cada objeto a los tamaños del juego sobre
los fondos de la interfaz: madera de la barra rápida (48 px), kraft de las baldosas (72 px) y papel
del pedestal (150 px).

    python3 scripts/blender/icons/hoja.py DIR_PNG salida.png [--ids a,b,c] [--items '{"id": "Nombre"}']

DIR_PNG tiene <id>.png (o <id>.webp) de 256 px; build.py la llama con --hoja.
"""
import argparse
import json
import os

from PIL import Image, ImageDraw, ImageFont

WOOD, WOOD_EDGE = (0x7a, 0x4f, 0x2c), (0x3d, 0x26, 0x14)
KRAFT, PAPER, INK = (0xe9, 0xd8, 0xb4), (0xf6, 0xec, 0xd4), (0x1b, 0x22, 0x27)
BG = (0x5a, 0x3d, 0x22)
CELL_W, CELL_H = 330, 196


def font(sz):
    for f in ('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
        if os.path.exists(f):
            return ImageFont.truetype(f, sz)
    return ImageFont.load_default()


def tile(icon, px, bg, edge, pad):
    s = px + pad * 2
    t = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(t)
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=max(6, s // 9), fill=bg, outline=edge, width=2)
    t.alpha_composite(icon.resize((px, px), Image.LANCZOS), (pad, pad))
    return t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('dir')
    ap.add_argument('out')
    ap.add_argument('--ids', default='')
    ap.add_argument('--items', default='{}')
    ap.add_argument('--cols', type=int, default=4)
    a = ap.parse_args()
    names = json.loads(a.items)
    # Sin --ids, todos los <id>.png / <id>.webp de la carpeta (no los intermedios <id>.obj.png).
    stems = (os.path.splitext(f)[0] for f in os.listdir(a.dir) if f.endswith(('.png', '.webp')))
    ids = [i for i in a.ids.split(',') if i] or sorted({s for s in stems if '.' not in s})
    cols = min(a.cols, max(1, len(ids)))
    rows = (len(ids) + cols - 1) // cols
    sheet = Image.new('RGBA', (cols * CELL_W + 12, rows * CELL_H + 12), BG + (255,))
    f = font(13)
    d = ImageDraw.Draw(sheet)
    for k, i in enumerate(ids):
        path = next((p for p in (os.path.join(a.dir, i + '.png'), os.path.join(a.dir, i + '.webp')) if os.path.exists(p)), None)
        x, y = 6 + (k % cols) * CELL_W, 6 + (k // cols) * CELL_H
        d.text((x + 6, y + 4), names.get(i, i), fill=(0xf6, 0xec, 0xd4), font=f)
        if not path:
            d.text((x + 6, y + 40), 'sin icono', fill=(255, 120, 100), font=f)
            continue
        icon = Image.open(path).convert('RGBA')
        sheet.alpha_composite(tile(icon, 48, WOOD, WOOD_EDGE, 5), (x + 4, y + 30))
        sheet.alpha_composite(tile(icon, 72, KRAFT, (0xb8, 0x9a, 0x6a), 6), (x + 4, y + 96))
        sheet.alpha_composite(tile(icon, 150, PAPER, (0xd8, 0xc4, 0x9c), 6), (x + 92, y + 26))
    sheet.convert('RGB').save(a.out, optimize=True)


if __name__ == '__main__':
    main()
