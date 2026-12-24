"""
Muebles de las habitaciones del barco (props de src/render/ship/props.ts): cama, litera, baúl,
sofá, silla, mesa, barril y fogón. Cada modelo se llama `prop_<kind>` y sustituye solo la
geometría sólida «base» del procedimental (props.ts los ajusta a las medidas del layout y añade
encima, procedimentales, los detalles de cada nivel de mejora, el contenido, los cristales y las
luces).

Se modelan en COORDENADAS DEL JUEGO con las medidas del colisionador de data/modules.ts (las
mismas que usa el procedimental) para que los anclajes, alturas de colchón y asiento y puntos de
uso coincidan: `gbox(x0, y0, z0, x1, y1, z1)` es una caja del juego (y arriba, frente = −z) que
se crea en Blender en (x, −z, y). Origen en el centro de la planta, a ras de suelo.
"""
import math

import bmesh

from mathutils.kdtree import KDTree

import cf
from gj import *  # noqa: F401,F403

MAX_TRIS = 6000

extrude_x = slab_x
ORANGE = '#c98445'   # madera barnizada clara (cuarterones, cajones)


def turned_leg(x, z, h, r, color=WOOD_DARK, seg=8, light=False):
    """Pata torneada: pie, cuello, bulbo, anillo y collarín (perfil de abajo arriba). `light`:
    perfil de menos anillos para piezas pequeñas (sillas, sofá)."""
    if light:
        p = [(0.0, 0.0), (r * 0.8, 0.0), (r * 1.1, h * 0.3), (r * 0.65, h * 0.6), (r * 0.95, h * 0.8), (r * 0.8, h), (0.0, h)]
    else:
        p = [
            (0.0, 0.0), (r * 0.75, 0.0), (r * 0.85, h * 0.06), (r * 0.6, h * 0.12), (r * 1.05, h * 0.3),
            (r * 1.1, h * 0.42), (r * 0.7, h * 0.55), (r * 0.62, h * 0.7), (r * 0.95, h * 0.78),
            (r * 0.95, h * 0.84), (r * 0.7, h * 0.88), (r * 0.8, h), (0.0, h),
        ]
    return glathe(x, 0, z, p, seg=seg, color=color)


def wood_jitter(objs, amount=0.06, seed=1):
    for i, o in enumerate(objs):
        cf.jitter_colors(o, amount, seed=seed + i)
    return objs


# ---------------------------------------------------------------- piezas de cama

def mattress(x0, x1, z0, z1, y0, y1, color=CANVAS, rim=True, seg=3):
    ob = gbox(x0, y0, z0, x1, y1, z1, color, 0.04, seg)
    if not rim:
        return cf.mate(ob)
    # vivo a media altura del canto
    ym = (y0 + y1) / 2
    e = 0.004
    rim = cf.rounded([(x0 - e, z0 - e), (x1 + e, z0 - e), (x1 + e, z1 + e), (x0 - e, z1 + e)], 0.05, 3, closed=True)
    return cf.mate(ob, slab_y(rim, ym - 0.007, ym + 0.007, '#d8c9a6', 0.003))


def pillow(x0, x1, z0, z1, y0, y1, color=CLOTH_WHITE, piping='#7fb7dd', n=8, m=12, flat=4, k=0.45):
    """Almohada gordita: esquinas en pico, barriga y vivo de color."""
    cx, cz, cy = (x0 + x1) / 2, (z0 + z1) / 2, (y0 + y1) / 2 + 0.008
    hx, hz, hy = (x1 - x0) / 2, (z1 - z0) / 2, (y1 - y0) / 2 + 0.018
    k_ = k
    bm = bmesh.new()
    top, bot = [], []
    for i in range(n + 1):
        u = -1 + 2 * i / n
        ra, rb = [], []
        for k in range(m + 1):
            v = -1 + 2 * k / m
            # los lados se meten un poco entre los picos
            px = cx + hx * u * (1 - 0.07 * (1 - v * v))
            pz = cz + hz * v * (1 - 0.05 * (1 - u * u))
            t = max(0.0, (1 - abs(u) ** flat) * (1 - abs(v) ** flat)) ** k_
            a = bm.verts.new(B(px, cy + hy * t, pz))
            ra.append(a)
            rb.append(a if t == 0.0 else bm.verts.new(B(px, cy - hy * t * 0.8, pz)))
        top.append(ra)
        bot.append(rb)
    for i in range(n):
        for k in range(m):
            for g, sgn in ((top, 1), (bot, -1)):
                f = bm.faces.new((g[i][k], g[i + 1][k], g[i + 1][k + 1], g[i][k + 1]))
                f.normal_update()
                if f.normal.z * sgn < 0:
                    f.normal_flip()
    if not piping:
        return cf.mate(cf.paint(cf._link('almohada', bm), color))
    rim = [top[i][0].co for i in range(n + 1)] + [top[n][k].co for k in range(1, m + 1)] + [top[i][m].co for i in range(n - 1, -1, -1)] + [top[0][k].co for k in range(m - 1, -1, -1)]
    rim = [tuple(p) for p in rim]
    ob = cf.paint(cf._link('almohada', bm), color)
    # vivo de color en la costura
    return cf.mate(ob, cf.sweep(rim, 0.008, seg=5, color=piping, caps=False, name='vivo'))


def loft_x(rows, color, name='tela'):
    """Superficie que pasa por filas de puntos [(x, y, z), …] del juego (telas)."""
    bm = bmesh.new()
    vs = [[bm.verts.new(B(*p)) for p in row] for row in rows]
    for a, b in zip(vs, vs[1:]):
        for k in range(len(a) - 1):
            bm.faces.new((a[k], b[k], b[k + 1], a[k + 1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf.paint(cf._link(name, bm), color)


def outward(ob, up=True):
    """Asegura que la tela mira hacia arriba (recalc_face_normals no siempre acierta con una lámina)."""
    s = sum(p.normal.z * p.area for p in ob.data.polygons)
    if (s < 0) == up:
        ob.data.flip_normals()
        ob.data.update()
    return ob


def blanket(xa, xb, half_w, top, drop, color, cuff=CLOTH_WHITE, front_only=True, seed=1, fine=4, cell=0.235):
    """
    Edredón mullido sobre el colchón de xa a xb: acolchado en rombos anchos (bultos y pespuntes en la
    forma), cae por el frente (z−) hasta y = `drop` con el borde ondulado y se remete por detrás.
    Embozo blanco, gordo y doblado, en xa. Devuelve [edredón, embozo].
    """
    zf, zb = -half_w, half_w
    back_drop = drop if not front_only else top - 0.08
    base = top - 0.006
    prof = cf.rounded([(zb + 0.008, back_drop), (zb + 0.012, base), (zf - 0.014, base), (zf - 0.026, drop)], [0, 0.05, 0.05, 0], 3)
    # remuestreo uniforme de la sección (unas 20 columnas)
    L = [0.0]
    for p, q in zip(prof, prof[1:]):
        L.append(L[-1] + math.dist(p, q))
    lanes = max(2, round(L[-1] / cell))
    m = lanes * fine        # las costuras caen justo en una columna de vértices
    sec = []
    for i in range(m + 1):
        s = L[-1] * i / m
        j = max(k for k in range(len(L) - 1) if L[k] <= s + 1e-9)
        t = (s - L[j]) / max(1e-9, L[j + 1] - L[j])
        p, q = prof[j], prof[j + 1]
        d = math.dist(p, q) or 1
        sec.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, (q[1] - p[1]) / d, -(q[0] - p[0]) / d, s))
    cols = max(2, round((xb - xa) / cell))
    n = cols * fine
    rows = []
    for i in range(n + 1):
        f = i / n
        x = xa + (xb - xa) * f
        row = []
        for z, y, nz, ny, s in sec:
            g = s / L[-1]
            puff = 0.03 * (abs(math.sin(math.pi * cols * f)) ** 0.75) * (abs(math.sin(math.pi * lanes * g)) ** 0.75) * (1 - 0.7 * max(0.0, g - 0.85) / 0.15) - 0.003
            hem = max(0.0, g - 0.8) / 0.2
            wave = (0.02 * math.sin(x * 9 + seed) + 0.008 * math.sin(x * 19 + 2 * seed)) * hem
            row.append((x, y + ny * puff + wave * 0.5, z - abs(nz) * puff - abs(wave) * 0.6))
        # vuelta del dobladillo
        lx, ly, lz = row[-1]
        row.append((lx, ly + 0.004, lz + 0.022))
        rows.append(row)
    x0, x1 = rows[0], rows[-1]
    rows = [[(x - 0.004, y - 0.03, z + 0.01) for x, y, z in x0], *rows, [(x + 0.012, y - 0.03, z + 0.008) for x, y, z in x1]]
    quilt = outward(loft_x(rows, color, 'edredon'))
    # pespuntes hondos y centros claros: la tela es mate y el acolchado se tiene que leer por color
    wide = len(rows[0])
    # por posición (la más cercana): cf._link puede reordenar los vértices
    grid = [(i - 1, j, B(*p)) for i, row in enumerate(rows) for j, p in enumerate(row)]
    tree = KDTree(len(grid))
    for k, (_, _, p) in enumerate(grid):
        tree.insert(p, k)
    tree.balance()
    attr = cf._color_layer(quilt.data)
    for loop in quilt.data.loops:
        i, j, _ = grid[tree.find(quilt.data.vertices[loop.vertex_index].co)[1]]
        seam = i % fine == 0 or (j < wide - 1 and j % fine == 0)
        mid = i % fine == fine // 2 and j % fine == fine // 2
        q = attr.data[loop.index].color
        k = 0.6 if seam else 1.12 if mid else 1.0
        attr.data[loop.index].color = (min(1, q[0] * k), min(1, q[1] * k), min(1, q[2] * k), q[3])
    # embozo: rollo blando de sábana a lo ancho, con caída por delante
    cprof = cf.rounded([(zb + 0.004, top - 0.05), (zb + 0.006, top), (zf - 0.02, top), (zf - 0.034, top - 0.13)], [0, 0.04, 0.05, 0], 3)
    crow = []
    w = 0.15
    for i in range(7):
        a = math.pi * i / 6
        dx, dy = -w / 2 * math.cos(a), 0.026 * math.sin(a) ** 0.7
        row = []
        for z, y in cprof:
            side = z < zf - 0.012
            row.append((xa - w / 2 + 0.02 + dx, y + (0 if side else dy) + 0.003 * math.sin(z * 14), z - (dy if side else 0)))
        crow.append(row)
    return cf.mate(quilt, outward(loft_x(crow, cuff, 'embozo')))


def post(x, z, h, r, color=WOOD_DARK, finial=True, seg=12, subdiv=1):
    """Poste de cama torneado con anillos y remate de bola."""
    p = [(0.0, 0.0), (r * 1.2, 0.0), (r * 1.25, 0.03), (r * 1.1, 0.07), (r * 0.85, 0.1), (r * 0.95, h * 0.5), (r * 0.85, h - 0.14), (r * 1.2, h - 0.11), (r * 1.25, h - 0.085), (r * 1.15, h - 0.06), (r * 0.6, h - 0.035)]
    if finial:
        R = r * 1.3
        for k in range(1, 7):
            a = -math.pi / 2 + 0.45 + (math.pi - 0.45) * k / 6
            p.append((max(0.0, R * math.cos(a)), h + 0.02 + R * math.sin(a)))
        p[-1] = (0.0, p[-1][1])
    else:
        p.append((0.0, h - 0.03))
    return [glathe(x, 0, z, p, seg=seg, color=color)]


# ---------------------------------------------------------------- modelos

def bed_frame(hx, hz, y0, seed):
    return [
        *plank(-hx + 0.04, y0, -hz + 0.0, hx - 0.04, y0 + 0.13, -hz + 0.055, WOOD, seed, 0.014, 0.03, 2, 'x', '-z'),
        gbox(-hx + 0.04, y0, hz - 0.07, hx - 0.04, y0 + 0.12, hz - 0.02, WOOD),
        gbox(-hx + 0.08, y0 + 0.06, -hz + 0.05, hx - 0.08, y0 + 0.1, hz - 0.07, WOOD_DARK, 0.0),
    ]


def arch(z, y0, side, top, n=12):
    """Tablero de cabecero (z, y): recto a los lados y con la parte de arriba en arco."""
    pts = [(-z, y0), (z, y0)]
    for i in range(n + 1):
        t = math.pi * i / n
        pts.append((z * math.cos(t), side + (top - side) * math.sin(t) ** 0.8))
    return pts


def cama():
    """Cama del camarote (colisionador 1,0 × 0,5 × 0,55; colchón a 0,41; edredón a 0,45)."""
    lod(0.85)
    hx, hz = 1.0, 0.5
    y0 = 0.14
    parts = bed_frame(hx, hz, y0, 11)
    # cabecero en arco con dos cuarterones en relieve y piecero bajo, entre postes torneados
    head = slab_x(arch(hz - 0.035, 0.12, 0.8, 0.96), -hx - 0.015, -hx + 0.05, WOOD, 0.016, 2)
    foot = slab_x(arch(hz - 0.035, 0.12, 0.52, 0.61), hx - 0.065, hx, WOOD, 0.016, 2)
    parts += [head, foot]
    for zc in (-0.21, 0.21):
        parts.append(gbox(-hx + 0.045, 0.5, zc - 0.17, -hx + 0.066, 0.77, zc + 0.17, ORANGE, 0.01, 2))
        parts.append(gbox(hx - 0.012, 0.24, zc - 0.17, hx + 0.012, 0.48, zc + 0.17, ORANGE, 0.01, 2))
    for zc in (-hz + 0.03, hz - 0.03):
        parts += post(-hx + 0.02, zc, 0.98, 0.042)
        parts += post(hx - 0.03, zc, 0.62, 0.04)
    # colchón (arriba en 0,41), edredón (0,45) con embozo y almohada gordita
    parts += mattress(-hx + 0.07, hx - 0.07, -hz + 0.05, hz - 0.05, y0 + 0.11, y0 + 0.27)
    parts += blanket(-hx * 0.25, hx - 0.075, hz - 0.044, y0 + 0.31, y0 + 0.03, '#23a596', seed=1)
    parts += (pillow(-hx + 0.09, -hx + 0.5, -hz * 0.72, hz * 0.72, y0 + 0.27, y0 + 0.41))
    lod(1)
    return cf.model(parts, 'prop_cama')


def mesita():
    """
    Mesilla (0,25 × 0,25; tablero a 0,58): cajón con pomo, balda con libros, farolillo de latón (la
    llama la pone props.ts en (−0,06, 0,63, 0,02)) y dos libros encima.
    """
    hx, hz, h = 0.25, 0.25, 0.58
    p = []
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * (hx - 0.03), sz * (hz - 0.03)
            p.append(glathe(x, 0, z, [(0.0, 0.0), (0.018, 0.0), (0.027, 0.03), (0.02, 0.07), (0.026, 0.12), (0.0, 0.12)], seg=12, color=WOOD_DARK))
            p.append(gbox(x - 0.026, 0.11, z - 0.026, x + 0.026, h - 0.03, z + 0.026, WOOD_DARK, 0.008))
    p.append(gbox(-hx + 0.02, 0.12, -hz + 0.02, hx - 0.02, 0.15, hz - 0.02, WOOD, 0.008))
    p.append(gbox(-hx + 0.02, 0.33, -hz + 0.025, hx - 0.02, h - 0.03, hz - 0.01, WOOD, 0.0))
    p.append(gbox(-hx + 0.03, 0.14, hz - 0.03, hx - 0.03, 0.34, hz - 0.015, WOOD, 0.0))
    p.append(gbox(-hx + 0.055, 0.35, -hz - 0.012, hx - 0.055, h - 0.05, -hz + 0.03, ORANGE, 0.012, 2))
    p.append(lathe_along((0, 0.45, -hz - 0.008), (0, 0.45, -hz - 0.055), [(0.0, 0.0), (0.02, 0.0), (0.02, 0.14), (0.01, 0.28), (0.011, 0.45), (0.024, 0.65), (0.022, 0.88), (0.0, 1.0)], seg=12, color=BRASS))
    p += plank(-hx - 0.015, h - 0.035, -hz - 0.02, hx + 0.015, h, hz + 0.01, WOOD_LIGHT, 71, 0.013, 0.0, 2)
    # libros de pie en la balda
    for k, (c, t, ht) in enumerate((('#3f7fc0', 0.045, 0.15), ('#e2b13c', 0.035, 0.135), (RED, 0.05, 0.155))):
        p += book(-0.16 + k * 0.058, 0.15, -hz + 0.06, t, ht, 0.15, c, True)
    # libros tumbados y farolillo
    p += rot_g(book(0.115, h, 0.0, 0.17, 0.04, 0.22, '#3f7fc0'), 'y', 8, (0.115, 0, 0))
    p += rot_g(book(0.115, h + 0.04, 0.0, 0.15, 0.032, 0.19, RED), 'y', -14, (0.115, 0, 0))
    lx, lz = -0.06 - 0.0, 0.02
    p.append(glathe(lx, h, lz, [(0.0, 0.0), (0.066, 0.0), (0.07, 0.012), (0.058, 0.024), (0.05, 0.03), (0.056, 0.045), (0.05, 0.054), (0.0, 0.054)], seg=18, color=BRASS))
    p.append(glathe(lx, h + 0.155, lz, [(0.0, 0.004), (0.058, 0.0), (0.066, 0.008), (0.045, 0.035), (0.024, 0.045), (0.024, 0.06), (0.03, 0.066), (0.0, 0.074)], seg=18, color=BRASS))
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        c, s_ = math.cos(a), math.sin(a)
        p.append(gtube([(lx + c * 0.052, h + 0.045, lz + s_ * 0.052), (lx + c * 0.068, h + 0.1, lz + s_ * 0.068), (lx + c * 0.055, h + 0.165, lz + s_ * 0.055)], 0.0045, seg=6, color=BRASS, sub=3))
    p.append(gtube([(lx - 0.05, h + 0.18, lz), (lx - 0.045, h + 0.235, lz), (lx, h + 0.265, lz), (lx + 0.045, h + 0.235, lz), (lx + 0.05, h + 0.18, lz)], 0.005, seg=6, color=BRASS, sub=3))
    lod(1)
    return cf.model(p, 'prop_mesita')


def book(cx, y0, cz, w, h, d, color, standing=False):
    """Libro: tapas con canto redondeado, lomo y páginas crema (lomo hacia −z si está de pie; a −x tumbado)."""
    x0, x1, z0, z1 = cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2
    if standing:
        z0, z1 = cz - 0.02, cz - 0.02 + d
        t = 0.007
        return [
            gbox(x0, y0, z0, x1, y0 + h, z0 + 0.016, color, 0.006),
            gbox(x0, y0, z0 + 0.008, x0 + t, y0 + h, z1, color, 0.0),
            gbox(x1 - t, y0, z0 + 0.008, x1, y0 + h, z1, color, 0.0),
            gbox(x0 + t, y0 + 0.004, z0 + 0.01, x1 - t, y0 + h - 0.008, z1 - 0.006, CREAM, 0.0),
            gbox(x0 - 0.001, y0 + h * 0.68, z0 - 0.002, x1 + 0.001, y0 + h * 0.78, z0 + 0.012, CREAM, 0.0),
        ]
    t = 0.007
    return [
        gbox(x0, y0, z0, x1, y0 + t, z1, color, 0.0),
        gbox(x0, y0 + h - t, z0, x1, y0 + h, z1, color, 0.0),
        gbox(x0 - 0.004, y0, z0, x0 + 0.014, y0 + h, z1, color, 0.006),
        gbox(x0 + 0.01, y0 + t, z0 + 0.006, x1 - 0.006, y0 + h - t, z1 - 0.006, CREAM, 0.0),
    ]


def litera():
    """Litera del dormitorio (1,0 × 0,5 × 1,9; colchones a 0,49 y 1,49)."""
    hx, hz, h = 1.0, 0.5, 1.9
    lod(0.5)
    parts = []
    # cuatro postes torneados de suelo a remate
    for sx in (-1, 1):
        for sz in (-1, 1):
            parts += post(sx * (hx - 0.04), sz * (hz - 0.04), h - 0.02, 0.042, seg=10)
    for y0, color, seed in ((0.22, '#457b9d', 4), (1.22, '#bc4749', 7)):
        parts += bed_frame(hx, hz, y0, seed)
        parts += mattress(-hx + 0.08, hx - 0.07, -hz + 0.05, hz - 0.05, y0 + 0.11, y0 + 0.27, rim=False, seg=1)
        parts += blanket(-hx * 0.25, hx - 0.07, hz - 0.044, y0 + 0.31, y0 + 0.05, color, seed=seed, fine=3, cell=0.36)
        parts += (pillow(-hx + 0.1, -hx + 0.48, -hz * 0.6, hz * 0.6, y0 + 0.25, y0 + 0.39, piping=None, n=6, m=8))
        # cabecero de lamas entre los postes (x = −hx)
        for k in range(4):
            zc = -hz + 0.16 + k * (2 * hz - 0.32) / 3
            parts.append(gbox(-hx + 0.01, y0 + 0.28, zc - 0.05, -hx + 0.05, y0 + 0.5, zc + 0.05, ORANGE, 0.0))
        parts.append(gbox(-hx + 0.0, y0 + 0.5, -hz + 0.04, -hx + 0.06, y0 + 0.57, hz - 0.04, WOOD_DARK, 0.01, 1))
    # piecero de la cama alta y barandilla con barrotes
    parts.append(gbox(hx - 0.06, 1.55, -hz + 0.04, hx, 1.62, hz - 0.04, WOOD_DARK, 0.01, 1))
    parts.append(gbox(hx - 0.06, 1.74, -hz + 0.04, hx, 1.8, hz - 0.04, WOOD_DARK, 0.01, 1))
    parts.append(gcylx(-hx + 0.08, hx * 0.38, 1.71, -hz + 0.015, 0.025, 6, WOOD_DARK))
    for k in range(5):
        x = -hx + 0.25 + k * 0.25
        if x < hx * 0.36:
            parts.append(gcyl(x, 1.5, -hz + 0.015, 0.014, 0.21, 5, WOOD))
    # escalerilla en el pie, por el frente, con peldaños redondos
    lx0, lx1 = hx - 0.42, hx - 0.08
    for x in (lx0, lx1):
        parts.append(gbox(x - 0.024, 0, -hz - 0.08, x + 0.024, h - 0.1, -hz - 0.03, WOOD_LIGHT, 0.008))
    for k in range(1, 6):
        parts.append(gcylx(lx0, lx1, k * 0.3 + 0.02, -hz - 0.055, 0.018, 6, WOOD_LIGHT))
    lod(1)
    return cf.model(parts, 'prop_litera')


def baul():
    """Baúl del camarote (0,5 × 0,3 × 0,55): caja de tablas, tapa en bóveda, flejes y cerradura."""
    hx, hz, h = 0.5, 0.3, 0.55
    body = 0.36
    parts = []
    # tres tablas por cara (las juntas se leen gracias al bisel)
    for k in range(3):
        y0 = 0.02 + k * (body - 0.02) / 3
        parts += plank(-hx + 0.01, y0, -hz + 0.01, hx - 0.01, y0 + (body - 0.02) / 3, hz - 0.01, WOOD, 20 + k, 0.012, 0.07, 2, 'x', '-z')
    parts.append(gbox(-hx + 0.03, 0, -hz + 0.03, hx - 0.03, 0.03, hz - 0.03, WOOD_DARK))
    # tapa en bóveda (media elipse) con testeros más oscuros
    n = 14
    rise = h - body - 0.01
    arc = [(hz * math.cos(math.pi * i / n), body + 0.01 + rise * math.sin(math.pi * i / n)) for i in range(n + 1)]
    lid = extrude_x(arc, -hx + 0.005, hx - 0.005, WOOD, 0.012, 1)
    cf.paint(lid, WOOD_DARK, lambda p: abs(p.normal.x) > 0.9)
    cf.jitter_colors(lid, 0.05, 30)
    parts.append(lid)
    parts.append(gbox(-hx, body - 0.01, -hz - 0.005, hx, body + 0.015, hz + 0.005, WOOD_DARK, 0.006))
    # flejes de hierro: rodean la caja y la tapa
    for x in (-hx * 0.62, hx * 0.62):
        parts.append(gbox(x - 0.035, 0.0, -hz - 0.012, x + 0.035, body, hz + 0.012, IRON))
        band = [(1.035 * hz * math.cos(math.pi * i / n), body + 0.01 + (rise + 0.012) * math.sin(math.pi * i / n)) for i in range(n + 1)]
        inner = [(z * 0.94, body + 0.01 + (y - body - 0.01) * 0.9) for z, y in reversed(band)]
        parts.append(extrude_x(band + inner, x - 0.035, x + 0.035, IRON))
    # cantoneras de latón en las esquinas de la caja
    for sx in (-1, 1):
        for sz in (-1, 1):
            parts.append(gbox(sx * hx - 0.045 * (sx > 0) - 0.006 * (sx < 0), 0.0, sz * hz - 0.045 * (sz > 0) - 0.006 * (sz < 0), sx * hx + 0.006 * (sx > 0) + 0.045 * (sx < 0), 0.07, sz * hz + 0.006 * (sz > 0) + 0.045 * (sz < 0), BRASS))
        for k in range(3):
            parts.append(rivet(x, 0.06 + k * 0.12, -hz - 0.012, 0.012, '-z', STEEL))
    # cerradura con su aldaba y bocallave
    parts.append(gbox(-0.07, body - 0.15, -hz - 0.022, 0.07, body - 0.01, -hz, BRASS, 0.006))
    parts.append(gbox(-0.03, body - 0.04, -hz - 0.03, 0.03, body + 0.06, -hz - 0.012, BRASS, 0.004))
    parts.append(gbox(-0.008, body - 0.12, -hz - 0.024, 0.008, body - 0.07, -hz - 0.02, '#2b2118'))
    # asas laterales
    for sx in (-1, 1):
        ring = gring(sx * (hx + 0.012), 0.24, 0, 0.05, 0.011, 'x', color=IRON)
        parts.append(ring)
        parts.append(gbox(sx * hx - 0.004, 0.25, -0.04, sx * hx + 0.012 * sx, 0.31, 0.04, IRON))
    lod(1)
    return cf.model(parts, 'prop_baul')


def sofa():
    """Sofá de la sala común (1,1 × 0,45 × 0,9; asientos a 0,44 en x = ±0,55; respaldo en +z)."""
    hx, hz = 1.1, 0.45
    fabric = '#9b4a3c'
    parts = []
    for sx in (-1, 1):
        for sz in (-1, 1):
            parts.append(gcyl(sx * (hx - 0.12), 0, sz * (hz - 0.1), 0.03, 0.1, 6, WOOD_DARK, r2=0.04))
    base = gbox(-hx + 0.03, 0.1, -hz + 0.04, hx - 0.03, 0.27, hz, fabric, 0.03, 2)
    cf.paint(base, fabric, f=0.62)
    parts.append(base)
    # cojines de asiento (dos plazas), mullidos
    for sx in (-1, 1):
        x0 = -hx + 0.21 if sx < 0 else 0.01
        x1 = -0.01 if sx < 0 else hx - 0.21
        c = gbox(x0, 0.25, -hz + 0.01, x1, 0.45, hz - 0.17, fabric, 0.0)
        soft(c, 0.05, 2)
        parts.append(c)
    # respaldo con rulo superior y dos cojines inclinados
    back = gbox(-hx + 0.04, 0.26, hz - 0.2, hx - 0.04, 0.8, hz, fabric, 0.03, 2)
    cf.paint(back, fabric, f=0.62)
    parts.append(back)
    # rulo del respaldo: arriba a 0,9 m, donde se apoya la manta de ganchillo del nivel 2
    roll = gcylx(-hx + 0.06, hx - 0.06, 0.8, hz - 0.1, 0.1, 10, fabric)
    cf.paint(roll, fabric, f=0.7)
    parts.append(roll)
    for sx in (-1, 1):
        x0 = -hx + 0.22 if sx < 0 else 0.02
        x1 = -0.02 if sx < 0 else hx - 0.22
        c = gbox(x0, 0.44, hz - 0.33, x1, 0.8, hz - 0.18, fabric, 0.0)
        soft(c, 0.05, 2)
        cf.paint(c, fabric, f=0.94)
        # inclinado hacia atrás
        deform(c, lambda x, y, z: (x, y, z + (y - 0.44) * 0.18))
        parts.append(c)
        # botones del capitoné
        for k in range(2):
            xb = (x0 + x1) / 2 + (k - 0.5) * 0.36
            parts.append(gsphere(xb, 0.66, hz - 0.31 + (0.66 - 0.44) * 0.18 - 0.012, 0.016, fabric, subdiv=0, scale=None))
    # brazos con rulo (el frente del rulo es el círculo que se ve de frente)
    for sx in (-1, 1):
        xa = sx * hx - (0.2 if sx > 0 else 0)
        xb = sx * hx + (0.2 if sx < 0 else 0)
        xa, xb = min(xa, xb), max(xa, xb)
        arm = gbox(xa, 0.26, -hz + 0.03, xb, 0.58, hz - 0.02, fabric, 0.025, 2)
        cf.paint(arm, fabric, f=0.62)
        parts.append(arm)
        r = gcylz((xa + xb) / 2 + sx * 0.005, 0.6, -hz + 0.0, hz - 0.02, 0.115, 10, fabric)
        parts.append(r)
        # botón del frente del rulo
        parts.append(gcylz((xa + xb) / 2 + sx * 0.005, 0.6, -hz - 0.012, -hz + 0.002, 0.04, 8, fabric))
        cf.paint(parts[-1], fabric, f=0.6)
    # vivo inferior
    parts.append(gbox(-hx + 0.02, 0.1, -hz + 0.02, hx - 0.02, 0.13, hz + 0.005, fabric))
    cf.paint(parts[-1], fabric, f=0.5)
    cf.mate(parts[4:])  # todo tapizado menos las cuatro patas
    lod(1)
    return cf.model(parts, 'prop_sofa')


def silla():
    """Silla de cocina y comedor (0,22 × 0,22; asiento a 0,45; respaldo en +z)."""
    lod(0.75)
    hx = hz = 0.22
    seat = 0.45
    parts = []
    for sx in (-1, 1):
        parts.append(turned_leg(sx * (hx - 0.035), -hz + 0.035, seat - 0.04, 0.028, WOOD_DARK, seg=12, light=True))
        parts.append(turned_leg(sx * (hx - 0.035), hz - 0.035, seat - 0.04, 0.028, WOOD_DARK, seg=12, light=True))
        # poste del respaldo: torneado, algo echado hacia atrás y con remate de bola
        parts.append(lathe_along((sx * (hx - 0.035), seat - 0.04, hz - 0.035), (sx * (hx - 0.03), seat + 0.56, hz + 0.025), [(0.0, 0.0), (0.024, 0.0), (0.022, 0.3), (0.024, 0.6), (0.019, 0.86), (0.013, 0.895), (0.024, 0.925), (0.029, 0.955), (0.024, 0.985), (0.0, 1.0)], seg=12, color=WOOD_DARK))
    for z in (-hz + 0.035, hz - 0.035):
        parts.append(gcylx(-hx + 0.035, hx - 0.035, 0.14, z, 0.013, 8, WOOD_DARK, bev=0))
    for sx in (-1, 1):
        parts.append(gcylz(sx * (hx - 0.035), 0.2, -hz + 0.035, hz - 0.035, 0.013, 8, WOOD_DARK, bev=0))
    # asiento con las esquinas redondeadas
    s = cf.rounded([(-hx, -hz), (hx, -hz), (hx - 0.01, hz), (-hx + 0.01, hz)], 0.06, 4, closed=True)
    parts.append(slab_y(s, seat - 0.05, seat, WOOD, 0.014, 2))
    # respaldo curvo: travesaño alto con copete y tres barrotes
    def rail(y0, y1, t, crest=0.0):
        n = 8
        out, inn = [], []
        rows = []
        for i in range(n + 1):
            u = -1 + 2 * i / n
            x = u * (hx - 0.03)
            z = hz + 0.045 * (1 - u * u) + (y0 - seat) * 0.09 - 0.012
            yt = y1 + crest * (1 - u * u)
            b = min(0.012, t * 0.4)
            rows.append([(x, y0 + b, z), (x, yt - b, z), (x, yt, z + b), (x, yt, z + t - b), (x, yt - b, z + t), (x, y0 + b, z + t), (x, y0, z + t - b), (x, y0, z + b)])
        bm = bmesh.new()
        vs = [[bm.verts.new(B(*q)) for q in r] for r in rows]
        for a, b in zip(vs, vs[1:]):
            for k in range(8):
                j = (k + 1) % 8
                bm.faces.new((a[k], b[k], b[j], a[j]))
        bm.faces.new(vs[0])
        bm.faces.new(list(reversed(vs[-1])))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return cf.paint(cf._link('travesano', bm), WOOD)
    parts.append(rail(seat + 0.36, seat + 0.46, 0.034, 0.045))
    parts.append(rail(seat + 0.13, seat + 0.17, 0.028))
    for u in (-0.5, 0.0, 0.5):
        x = u * (hx - 0.03)
        zz = hz + 0.045 * (1 - u * u)
        parts.append(lathe_along((x, seat + 0.16, zz + 0.012), (x, seat + 0.37, zz + 0.034), [(0.0, 0.0), (0.011, 0.0), (0.016, 0.5), (0.011, 1.0), (0.0, 1.0)], seg=8, color=ORANGE))
    # cojín rojo gordito con botón
    parts += pillow(-hx + 0.022, hx - 0.022, -hz + 0.02, hz - 0.05, seat, seat + 0.036, RED, RED_DARK, 8, 8, 2, 0.62)
    parts.append(gsphere(0, seat + 0.0525, -0.015, 0.016, RED_DARK, 1, scale=(1, 1, 0.5)))
    lod(1)
    return cf.model(parts, 'prop_silla')


def mesa():
    """Mesa de cocina y comedor (0,9 × 0,6 × 0,8): tablero de tablones gordos y patas torneadas."""
    hx, hz, top = 0.9, 0.6, 0.8
    parts = []
    n = 4
    w = 2 * hz / n
    for k in range(n):
        z0 = -hz + k * w
        parts += plank(-hx + 0.055, top - 0.06, z0 + 0.0015, hx - 0.055, top, z0 + w - 0.0015, WOOD_LIGHT, 50 + k, 0.013, 0.05, 2)
    # testeros con tacos
    for sx in (-1, 1):
        parts += plank(min(sx * hx, sx * (hx - 0.056)), top - 0.066, -hz - 0.004, max(sx * hx, sx * (hx - 0.056)), top - 0.001, hz + 0.004, WOOD, 56 + sx, 0.014, 0.0, 0, 'z')
        for z in (-0.45, -0.15, 0.15, 0.45):
            parts.append(gcyl(sx * (hx - 0.028), top - 0.004, z, 0.013, 0.006, 8, WOOD_DARK, bev=0))
    # faldón con el canto de abajo redondeado
    for sz in (-1, 1):
        parts.append(gbox(-hx + 0.1, top - 0.17, sz * (hz - 0.08) - 0.018, hx - 0.1, top - 0.055, sz * (hz - 0.08) + 0.018, WOOD, 0.01))
    for sx in (-1, 1):
        parts.append(gbox(sx * (hx - 0.08) - 0.018, top - 0.17, -hz + 0.1, sx * (hx - 0.08) + 0.018, top - 0.055, hz - 0.1, WOOD, 0.01))
    # patas torneadas con dado cuadrado arriba
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * (hx - 0.1), sz * (hz - 0.1)
            parts.append(turned_leg(x, z, top - 0.17, 0.052, WOOD_DARK, seg=12))
            parts.append(gbox(x - 0.052, top - 0.185, z - 0.052, x + 0.052, top - 0.055, z + 0.052, WOOD_DARK, 0.012))
            parts.append(rivet(x, top - 0.115, z + sz * 0.052, 0.014, 'z' if sz > 0 else '-z', WOOD_LIGHT))
    lod(1)
    return cf.model(parts, 'prop_mesa')


def taza(x, y, z, r=0.042, h=0.088, color='#4d93c9', giro=0.0, drink='#5b2f17'):
    """Taza gorda con asa, borde redondo y bebida dentro."""
    p = [glathe(x, y, z, [(0.0, 0.0), (r * 0.72, 0.0), (r * 0.9, 0.008), (r, h * 0.35), (r, h - 0.006), (r * 0.94, h), (r * 0.86, h - 0.006), (r * 0.84, h * 0.72), (0.0, h * 0.72)], seg=16, color=color)]
    cf.paint(p[0], drink, lambda q: q.normal.z > 0.9 and q.center.z > y + h * 0.5 and q.center.z < y + h * 0.8)
    cf.paint(p[0], CREAM, lambda q: q.center.z > y + h * 0.9)
    p.append(gtube([(x + r * 0.85, y + h * 0.8, z), (x + r * 1.6, y + h * 0.78, z), (x + r * 1.72, y + h * 0.45, z), (x + r * 1.35, y + h * 0.2, z), (x + r * 0.85, y + h * 0.2, z)], 0.0085, seg=6, color=color, sub=2))
    return rot_g(p, 'y', giro, (x, 0, z))


def plato(x, y, z, r=0.115, color=CREAM, rim='#3f7fc0'):
    p = glathe(x, y, z, [(0.0, 0.0), (r * 0.62, 0.0), (r * 0.7, 0.004), (r, 0.018), (r, 0.024), (r * 0.94, 0.0245), (r * 0.68, 0.011), (0.0, 0.01)], seg=24, color=color)
    cf.paint(p, rim, lambda q: q.center.z > y + 0.0215 and q.normal.z > 0.2 and math.hypot(q.center.x - x, -q.center.y - z) > r * 0.9)
    return p


def mesa_servicio():
    """Lo de encima de la mesa (origen en el tablero): camino con ondas, jarra, dos tazas y un plato de galletas."""
    lod(0.7)
    p = []
    # camino de mesa: ondas suaves, dos franjas rojas y flecos
    L, W, n = 0.64, 0.17, 20
    def y(xx, zz):
        return 0.012 + 0.005 * math.sin(xx * 17) * (0.4 + 0.6 * abs(zz) / W) + 0.0035 * math.sin(xx * 31 + 1)
    zs = [-W, -W + 0.022, -W + 0.044, -0.06, 0.06, W - 0.044, W - 0.022, W]
    rows = []
    for i in range(n + 1):
        xx = -L + 2 * L * i / n
        rows.append([(xx, 0.0, -W - 0.002), *[(xx, y(xx, q), q + 0.004 * math.sin(xx * 23 + (1 if q > 0 else 0))) for q in zs], (xx, 0.0, W + 0.002)])
    cloth = outward(loft_x(rows, '#f3c95a', 'camino'))
    cf.paint(cloth, RED, lambda q: 0.105 < 0.0 + abs(-q.center.y) and W - 0.045 < abs(q.center.y) < W - 0.02)
    p += cf.mate(cloth)
    for s in (-1, 1):
        for k in range(8):
            zz = -W + 0.02 + k * (2 * W - 0.04) / 7
            p.append(gbox(s * L if s > 0 else -L - 0.035, 0.0, zz - 0.007, L + 0.035 if s > 0 else -L, 0.009, zz + 0.007, CREAM, 0.0))
    # jarra esmaltada con pico, asa y franja crema
    prof = [(0.0, 0.0), (0.062, 0.0), (0.07, 0.006), (0.086, 0.05), (0.088, 0.085), (0.072, 0.135), (0.052, 0.165), (0.05, 0.19), (0.062, 0.222), (0.056, 0.224), (0.044, 0.19), (0.0, 0.185)]
    j = glathe(0, 0.004, 0, prof, seg=18, color='#1f9aa8')
    cf.paint(j, CREAM, lambda q: 0.09 < q.center.z < 0.135 and abs(q.normal.z) < 0.7)
    def spout(x, yy, z):
        k = max(0.0, (yy - 0.17) / 0.055)
        a = math.atan2(z, x)
        f = max(0.0, math.cos(a - math.pi)) ** 5 * k
        return x * (1 + 0.62 * f), yy + 0.014 * f, z * (1 - 0.3 * f)
    p.append(deform(j, spout))
    p.append(gtube([(0.05, 0.2, 0), (0.1, 0.212, 0), (0.137, 0.165, 0), (0.122, 0.1, 0), (0.078, 0.07, 0)], 0.0125, seg=10, color='#1f9aa8', sub=4))
    p += taza(-0.4, 0.0, -0.25, color=RED, giro=200)
    p += taza(0.42, 0.0, 0.24, color='#4d93c9', giro=20)
    # plato con galletas
    p.append(plato(0.33, 0.004, -0.06 - 0.22, 0.12))
    for k, (dx, dz) in enumerate(((-0.035, -0.02), (0.04, -0.03), (0.0, 0.045))):
        gx, gz, gy = 0.33 + dx, -0.28 + dz, 0.014 + k * 0.004
        p.append(gcyl(gx, gy, gz, 0.042, 0.02, 14, '#d9923f', bev=0.007))
        for m in range(4):
            a = m * 1.9 + k
            p.append(rivet(gx + math.cos(a) * 0.022, gy + 0.0195, gz + math.sin(a) * 0.022, 0.0075, 'y', '#5b2f17'))
    lod(1)
    return cf.model(p, 'prop_mesa_servicio')


def mesa_cubierto():
    """Servicio para uno (origen en el tablero, comensal hacia −z): plato con pescado, tenedor, cuchillo y taza."""
    p = [plato(0, 0, 0, 0.13)]
    fish = gsphere(0.006, 0.026, 0, 0.05, '#e08a35', 2, scale=(1.45, 0.62, 0.42))
    p.append(fish)
    p.append(slab_y([(-0.06, 0.0), (-0.1, -0.034), (-0.092, 0.0), (-0.1, 0.034)], 0.019, 0.031, '#c06a22', 0.004))
    p.append(gsphere(0.055, 0.041, -0.012, 0.006, INK, 1))
    for k in range(3):
        p.append(gsphere(-0.03 + k * 0.028, 0.02, 0.062 - (k % 2) * 0.012, 0.014, '#6cbf4a', 1))
    for s, c in ((-1, 'tenedor'), (1, 'cuchillo')):
        x = s * 0.165
        p.append(gbox(x - 0.008, 0.001, -0.09, x + 0.008, 0.01, 0.02, STEEL_LIGHT, 0.0))
        p.append(gbox(x - 0.0135, 0.001, 0.015, x + 0.0135, 0.01, 0.045, STEEL_LIGHT, 0.0))
        if s < 0:
            for m in (-1, 0, 1):
                p.append(gbox(x + m * 0.0095 - 0.0032, 0.001, 0.04, x + m * 0.0095 + 0.0032, 0.01, 0.09, STEEL_LIGHT, 0.0))
        else:
            p.append(gbox(x - 0.0135, 0.001, 0.04, x + 0.006, 0.01, 0.1, STEEL_LIGHT, 0.0))
    p += taza(0.12, 0, 0.17, color='#4d93c9', giro=-30)
    lod(1)
    return cf.model(p, 'prop_mesa_cubierto')


def barrel_radius(prof, y):
    for (r0, y0), (r1, y1) in zip(prof, prof[1:]):
        if y0 <= y <= y1:
            return r0 + (r1 - r0) * (y - y0) / (y1 - y0)
    return prof[-1][0]


def barrel_staves(prof, n, color, seed):
    """Duelas de barril, una a una: cada tabla abombada, con su tono y su junta hundida."""
    pts = [(x, y) for x, y, _ in cf.smooth_path([(r, y, 0) for r, y in prof], 2 if len(prof) < 5 else 1)]
    out = []
    for k in range(n):
        rows = []
        for r, y in pts:
            row = []
            for i, (f, dr) in enumerate(((0.0, -0.012), (0.1, 0.0), (0.5, 0.003), (0.9, 0.0), (1.0, -0.012))):
                a = 2 * math.pi * (k + f) / n
                row.append((math.cos(a) * (r + dr), y, math.sin(a) * (r + dr)))
            rows.append(row)
        # canto de arriba: vuelve hacia dentro
        r, y = pts[-1]
        rows.append([(math.cos(2 * math.pi * (k + f) / n) * (r - 0.035), y, math.sin(2 * math.pi * (k + f) / n) * (r - 0.035)) for f in (0.0, 0.1, 0.5, 0.9, 1.0)])
        rows.append([(x, y - 0.04, z) for x, y, z in rows[-1]])
        ob = loft_x(rows, color, 'duela')
        a = 2 * math.pi * (k + 0.5) / n
        s = sum((q.normal.x * math.cos(a) - q.normal.y * math.sin(a)) * q.area for q in ob.data.polygons if q.center.z < pts[-1][1] - 0.05)
        if s < 0:
            ob.data.flip_normals()
            ob.data.update()
        out.append(cf.jitter_colors(ob, 0.12, seed + k))
    return out


def barril():
    """Barril de agua (0,35 × 0,35 × 0,9): duelas abombadas, aros, tapa de tablas y grifo al frente."""
    r = 0.33
    h = 0.9
    prof = [(0.0, 0.02), (r * 0.82, 0.0), (r * 0.92, h * 0.2), (r, h * 0.5), (r * 0.92, h * 0.8), (r * 0.82, h), (r * 0.74, h), (r * 0.74, h - 0.025), (0.0, h - 0.025)]
    parts = barrel_staves(prof[1:6], 12, WOOD, 60)
    parts.append(glathe(0, h - 0.03, 0, [(r * 0.78, 0.0), (r * 0.78, 0.005), (0.0, 0.005)], seg=28, color=WOOD_LIGHT))
    for f, w in ((0.1, 0.045), (0.33, 0.05), (0.67, 0.05), (0.9, 0.045)):
        y = h * f
        rr = barrel_radius(prof[1:6], y) + 0.007
        parts.append(glathe(0, y - w / 2, 0, [(rr - 0.01, 0.0), (rr + 0.008, 0.005), (rr + 0.008, w - 0.005), (rr - 0.01, w)], seg=24, color=STEEL_DARK))
        parts.append(rivet(0.0, y, -rr - 0.006, 0.013, '-z', STEEL))
    # juntas de la tapa
    for k in (-1, 1):
        parts.append(gbox(-r * 0.7, h - 0.025, k * 0.09 - 0.006, r * 0.7, h - 0.02, k * 0.09 + 0.006, WOOD_DARK))
    parts.append(gcyl(r * 0.4, h - 0.02, 0, 0.04, 0.03, 6, WOOD_DARK))
    # grifo de latón en el frente (−z)
    parts.append(gcylz(0, 0.2, -r - 0.07, -r + 0.03, 0.022, 6, BRASS))
    parts.append(gcyl(0, 0.155, -r - 0.065, 0.016, 0.05, 6, BRASS))
    parts.append(gbox(-0.035, 0.235, -r - 0.07, 0.035, 0.25, -r - 0.045, BRASS))
    lod(1)
    return cf.model(parts, 'prop_barril')


def fogon():
    """
    Fogón de la cocina (0,8 × 0,45 × 1,0; encimera a 0,96). Hogar a la izquierda con su puerta en
    x = −0,384 (anclaje firebox), olla en (−0,4, −0,02) y tetera en (0,12, −0,02) como el
    procedimental; tubo de humos en (0,58, 0,33) hasta el techo. Hierro negro azulado, satinado, con
    herrajes de latón; horno con ventanita y brasas.
    """
    lod(0.7)
    hx, hz = 0.8, 0.45
    top = 0.9
    BODY, DARK, TRIM = '#454f5a', '#323a43', '#2a3037'
    POT, POT2 = '#3f86c4', CREAM
    parts = []
    # patas torneadas de garra
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * (hx - 0.08), sz * (hz - 0.08)
            parts.append(glathe(x, 0, z, [(0.0, 0.0), (0.05, 0.0), (0.06, 0.02), (0.05, 0.04), (0.028, 0.06), (0.032, 0.09), (0.055, 0.13), (0.0, 0.13)], seg=10, color=BRASS))
    # cuerpo, zócalo y encimera gorda
    parts.append(gbox(-hx, 0.12, -hz, hx, top, hz, BODY, 0.035, 2))
    parts.append(gbox(-hx - 0.018, 0.12, -hz - 0.018, hx + 0.018, 0.18, hz + 0.01, TRIM, 0.018, 2))
    parts.append(gbox(-hx - 0.045, top - 0.005, -hz - 0.045, hx + 0.045, top + 0.06, hz + 0.02, TRIM, 0.02, 2))
    # barandilla de latón al frente con soportes y bolas
    yr, zr = top - 0.055, -hz - 0.095
    parts.append(gcylx(-hx + 0.0, hx - 0.0, yr, zr, 0.0155, 12, BRASS))
    for s in (-1, 1):
        parts.append(gsphere(s * hx, yr, zr, 0.026, BRASS, 2))
        parts.append(gcylz(s * (hx - 0.05), yr, zr, -hz + 0.01, 0.012, 8, BRASS))
        parts.append(gcylz(s * (hx - 0.05), yr, -hz - 0.012, -hz + 0.01, 0.026, 14, BRASS))
    # fuegos: plato hundido, aros concéntricos y parrilla en cruz
    for x in (-hx * 0.5, hx * 0.15):
        parts.append(glathe(x, top + 0.056, -0.02, [(0.205, 0.0), (0.2, 0.012), (0.16, 0.013), (0.15, 0.003), (0.13, 0.003), (0.12, 0.013), (0.0, 0.013)], seg=22, color='#66717c'))
        cf.paint(parts[-1], DARK, lambda q: q.center.z < top + 0.0605 + 0.004)
    # puerta del hogar (izquierda): marco, portezuela abombada, rejilla con brasas, bisagras y pestillo
    fx = -hx * 0.48
    parts.append(gbox(fx - 0.285, 0.26, -hz - 0.022, fx + 0.285, 0.7, -hz + 0.01, TRIM, 0.016, 2))
    parts.append(gbox(fx - 0.245, 0.3, -hz - 0.045, fx + 0.245, 0.66, -hz - 0.01, BODY, 0.016, 2))
    parts.append(gbox(fx - 0.19, 0.34, -hz - 0.049, fx + 0.19, 0.47, -hz - 0.03, '#ff8a2a', 0.0))
    for k in range(6):
        x = fx - 0.19 + k * 0.076
        parts.append(gbox(x - 0.016, 0.33, -hz - 0.062, x + 0.016, 0.48, -hz - 0.04, DARK, 0.008))
    for y in (0.325, 0.485):
        parts.append(gbox(fx - 0.215, y - 0.014, -hz - 0.064, fx + 0.215, y + 0.014, -hz - 0.04, DARK, 0.008))
    for y in (0.36, 0.6):
        parts.append(gcyl(fx - 0.258, y - 0.035, -hz - 0.045, 0.016, 0.07, 10, BRASS))
    parts.append(gtube([(fx + 0.12, 0.585, -hz - 0.03), (fx + 0.12, 0.585, -hz - 0.08), (fx + 0.21, 0.585, -hz - 0.08), (fx + 0.21, 0.585, -hz - 0.03)], 0.012, seg=8, color=BRASS, sub=3))
    # horno (derecha): marco, puerta y ventanita redondeada con las brasas al fondo
    ox0, ox1 = hx * 0.12, hx - 0.07
    oc = (ox0 + ox1) / 2
    parts.append(gbox(ox0, 0.22, -hz - 0.022, ox1, 0.73, -hz + 0.01, TRIM, 0.016, 2))
    parts.append(gbox(ox0 + 0.035, 0.255, -hz - 0.045, ox1 - 0.035, 0.695, -hz - 0.01, BODY, 0.018, 2))
    wx, wy0, wy1 = 0.185, 0.335, 0.555
    frame = cf.rounded([(oc - wx - 0.03, wy0 - 0.03), (oc + wx + 0.03, wy0 - 0.03), (oc + wx + 0.03, wy1 + 0.03), (oc - wx - 0.03, wy1 + 0.03)], 0.06, 4, closed=True)
    glass = cf.rounded([(oc - wx, wy0), (oc + wx, wy0), (oc + wx, wy1), (oc - wx, wy1)], 0.045, 4, closed=True)
    parts.append(slab_z(frame, -hz - 0.062, -hz - 0.04, BRASS, 0.008))
    parts.append(slab_z(glass, -hz - 0.0645, -hz - 0.055, '#4a1d12'))
    zg = -hz - 0.0655
    low = [(oc - wx + 0.012, wy0 + 0.05)] + [(oc - wx + 0.03 + i * 0.054, wy0 + 0.085 + (0.026 if i % 2 else 0.0) - 0.004 * abs(i - 3)) for i in range(7)] + [(oc + wx - 0.012, wy0 + 0.05), (oc + wx - 0.035, wy0 + 0.012), (oc - wx + 0.035, wy0 + 0.012)]
    parts.append(flat_z(low, zg, '#e8531f'))
    for i in range(5):
        bx, r = oc - 0.13 + i * 0.065, 0.03 if i % 2 else 0.036
        parts.append(flat_z([(bx - r * 0.8, wy0 + 0.02), (bx + r * 0.8, wy0 + 0.02), (bx + r * 0.75, wy0 + 0.045), (bx + 0.004, wy0 + 0.055 + r * 1.35), (bx - r * 0.75, wy0 + 0.045)], zg - 0.0012, '#ffc23d'))
    parts.append(flat_z([(oc + wx - 0.085, wy1 - 0.018), (oc + wx - 0.055, wy1 - 0.018), (oc + wx - 0.115, wy0 + 0.11), (oc + wx - 0.145, wy0 + 0.11)], zg - 0.0012, '#8a4a34'))
    # tirador del horno y tres mandos encima
    yh = 0.635
    parts.append(gcylx(ox0 + 0.09, ox1 - 0.09, yh, -hz - 0.1, 0.0155, 12, BRASS))
    for x in (ox0 + 0.12, ox1 - 0.12):
        parts.append(gcylz(x, yh, -hz - 0.1, -hz - 0.035, 0.011, 8, BRASS))
    for k in range(3):
        x = oc - 0.17 + k * 0.17
        parts.append(gcylz(x, 0.785, -hz - 0.012, -hz + 0.01, 0.044, 18, TRIM))
        parts.append(gcylz(x, 0.785, -hz - 0.052, -hz - 0.005, 0.034, 16, RED if k == 1 else CREAM, bev=0.01))
        parts.append(gbox(x - 0.005, 0.79, -hz - 0.056, x + 0.005, 0.816, -hz - 0.045, INK, 0.0))
    # olla esmaltada azul con borde crema, asas y tapa con pomo (anclaje pot a 1,26)
    px, py, pz = -hx * 0.5, top + 0.074, -0.02
    parts.append(glathe(px, py, pz, [(0.0, 0.0), (0.15, 0.0), (0.178, 0.012), (0.19, 0.045), (0.194, 0.19), (0.0, 0.19)], seg=22, color=POT))
    parts.append(glathe(px, py + 0.186, pz, [(0.0, 0.0), (0.196, 0.0), (0.206, 0.01), (0.206, 0.022), (0.196, 0.032), (0.0, 0.032)], seg=22, color=POT2))
    parts.append(glathe(px, py + 0.216, pz, [(0.0, 0.0), (0.192, 0.0), (0.194, 0.012), (0.17, 0.034), (0.11, 0.052), (0.04, 0.06), (0.0, 0.061)], seg=22, color=POT))
    parts.append(glathe(px, py + 0.272, pz, [(0.0, 0.0), (0.02, 0.0), (0.016, 0.014), (0.034, 0.026), (0.036, 0.038), (0.024, 0.05), (0.0, 0.053)], seg=16, color=POT2))
    for s in (-1, 1):
        x = px + s * 0.188
        parts.append(gtube([(x, py + 0.14, pz - 0.05), (x + s * 0.05, py + 0.146, pz - 0.05), (x + s * 0.066, py + 0.15, pz), (x + s * 0.05, py + 0.146, pz + 0.05), (x, py + 0.14, pz + 0.05)], 0.0135, seg=8, color=POT2, sub=2))
    # tetera roja redonda: panza, tapa con bola, pitorro curvo y asa (anclaje kettle en la punta)
    kx, ky, kz = hx * 0.15, top + 0.074, -0.02
    RK = '#d93a2f'
    parts.append(glathe(kx, ky, kz, [(0.0, 0.0), (0.09, 0.0), (0.118, 0.014), (0.142, 0.048), (0.146, 0.082), (0.13, 0.122), (0.098, 0.152), (0.07, 0.164), (0.0, 0.166)], seg=20, color=RK))
    parts.append(gring(kx, ky + 0.164, kz, 0.066, 0.007, seg=16, tube_seg=5, color=BRASS))
    parts.append(glathe(kx, ky + 0.163, kz, [(0.0, 0.0), (0.06, 0.0), (0.05, 0.018), (0.02, 0.028), (0.011, 0.036), (0.0, 0.037)], seg=18, color=RK))
    parts.append(gsphere(kx, ky + 0.212, kz, 0.02, INK, 2))
    parts.append(gtube([(kx + 0.105, ky + 0.062, kz), (kx + 0.17, ky + 0.08, kz), (kx + 0.198, ky + 0.135, kz), (kx + 0.24, ky + 0.168, kz)], [0.036, 0.029, 0.021, 0.018], seg=10, color=RK, sub=3))
    parts.append(gring(kx + 0.238, ky + 0.1665, kz, 0.018, 0.006, seg=10, tube_seg=4, color=BRASS))
    parts.append(gtube([(kx - 0.095, ky + 0.14, kz), (kx - 0.108, ky + 0.22, kz), (kx - 0.055, ky + 0.282, kz), (kx + 0.03, ky + 0.282, kz), (kx + 0.08, ky + 0.225, kz), (kx + 0.078, ky + 0.15, kz)], 0.0095, seg=8, color=STEEL, sub=3))
    parts.append(lathe_along((kx - 0.066, ky + 0.284, kz), (kx + 0.044, ky + 0.284, kz), [(0.0, 0.0), (0.017, 0.03), (0.021, 0.3), (0.021, 0.7), (0.017, 0.97), (0.0, 1.0)], seg=12, color=INK))
    # tubo de humos liso con collarín, abrazaderas de latón y registro (hasta el techo, 3 m)
    fx2, fz2 = hx - 0.22, hz - 0.12
    parts.append(glathe(fx2, top + 0.055, fz2, [(0.0, 0.0), (0.135, 0.0), (0.138, 0.02), (0.112, 0.045), (0.108, 0.09), (0.0, 0.09)], seg=20, color=TRIM))
    parts.append(cf.lathe([(0.096, top + 0.1), (0.096, 3.0)], seg=20, at=(fx2, -fz2, 0), color=DARK))
    for y, r in ((top + 0.66, 0.112), (2.2, 0.108)):
        parts.append(glathe(fx2, y, fz2, [(0.09, 0.0), (r, 0.0), (r + 0.006, 0.03), (r, 0.06), (0.09, 0.06)], seg=20, color=BRASS))
        parts.append(gbox(fx2 - 0.02, y + 0.008, fz2 - r - 0.03, fx2 + 0.02, y + 0.052, fz2 - r + 0.012, BRASS, 0.007))
        parts.append(rivet(fx2, y + 0.03, fz2 - r - 0.03, 0.011, '-z', STEEL_DARK))
    parts.append(gcylx(fx2 - 0.17, fx2 + 0.02, top + 0.45, fz2, 0.0095, 8, BRASS))
    parts.append(gsphere(fx2 - 0.18, top + 0.45, fz2, 0.026, RED, 2))
    # paño a cuadros colgado de la barandilla, con pliegues hondos
    rows = []
    n = 15
    for i in range(n + 1):
        u = i / n
        x = -0.115 + 0.25 * u
        fold = math.sin(u * math.pi * 5)
        row = []
        for k, (dy, dz) in enumerate(((-0.1, 0.022), (-0.03, 0.021), (0.012, 0.012), (0.0205, 0.0), (0.012, -0.012), (-0.04, -0.022), (-0.1, -0.024), (-0.17, -0.025), (-0.235, -0.025), (-0.275, -0.025), (-0.3, -0.025))):
            g = max(0.0, (-dy - 0.02) / 0.28) if dz < 0 else 0.0
            row.append((x + (u - 0.5) * 0.05 * g, yr + dy, zr + dz - (0.012 + 0.012 * fold) * g))
        rows.append(row)
    cloth = loft_x(rows, '#f6d257', 'pano')
    if sum(q.normal.y * q.area for q in cloth.data.polygons if -q.center.y < zr) < 0:
        cloth.data.flip_normals()
        cloth.data.update()
    # franjas rojas junto al borde de abajo
    cf.paint(cloth, RED, lambda q: yr - 0.236 < q.center.z < yr - 0.17)
    parts += cf.mate(cloth)
    lod(1)
    return cf.model(parts, 'prop_fogon')


def build():
    cama()
    mesita()
    mesa_servicio()
    mesa_cubierto()
    litera()
    baul()
    sofa()
    silla()
    mesa()
    barril()
    fogon()
