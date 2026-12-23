"""
Modelos de ICONO de la categoría «planos»: los 11 planos de módulo y las 7 páginas del cuaderno del
Albatros, para el estudio «juguete» (scripts/blender/icons/studio.py). Solo se usan para los iconos:
no tienen límite de triángulos y no tocan los modelos del juego (models/herramientas.py).

PLANOS: lámina de plano azul con retícula y marco en relieve, un DISCO DE EMBLEMA grande del color de
acento del módulo (el mismo de la interfaz: items.ts / icons.ts) con el emblema blanco extruido
(engranaje, rayo, gota, sol, cruz, barco, hoja, pez, grúa, antena, hélice) sobre un ribete del acento
oscurecido, y el resto del plano enrollado a la derecha, atado con una cinta del mismo acento. Los
emblemas son los de EMBLEMS de src/ui/icons.ts (mismas coordenadas SVG, centro (19, 25), disco de
radio 8,5), algo más gruesos para que se lean a 48 px; el sol pasa a disco + rayos (para no
confundirse con el engranaje) y la grúa a grúa torre con cabeza en punta y una caja colgando (con
gancho en J se leía «TJ»). Las piezas blancas del emblema (y las del ribete) se unen con un
booleano antes de renderizar (_union): si no, el Bevel del sombreado marcaba costuras donde se
cruzan los trazos.

PÁGINAS: hoja de diario envejecida con el borde derecho rasgado, el lomo y los agujeros de la
encuadernación, renglones de tinta en relieve y un sello de lacre grande con el número de página
en relieve (tipografía serif negrita). Cada hoja se inclina un poco distinto (como en icons.ts).

Cada función crea el objeto en la escena actual (Z arriba, apoyado en z = 0, centrado) y no
renderiza; la pose de presentación va en ICONS (la cámara y las luces no cambian).
"""
import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector

_BLENDER = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _BLENDER not in sys.path:
    sys.path.insert(0, _BLENDER)
import cf  # noqa: E402

# ---------------------------------------------------------------- colores (los del icono SVG)
BLUEPRINT = '#2f6aa8'        # papel de plano
BLUEPRINT_DARK = '#25588f'   # el rollo (vueltas de fuera, algo más oscuras)
BLUEPRINT_LINE = '#9cc0e6'   # líneas del dibujo
PAPER_BACK = '#e8eef3'       # revés del papel (espiral de las testas)
EMBLEM_WHITE = '#f8f5ee'
EDGE = 0.75                  # ribete del emblema (unidades SVG del icono, disco de radio 8,5)
EDGE_EMBLEM = {'crane': 0.55, 'sun': 0.45}  # ribete más fino donde las piezas o los huecos del emblema son pequeños (en los rayos del sol el ribete de 0,75 ensuciaba)

PAGE = '#f1e7c9'             # papel del cuaderno (#e9d8a6 en items.ts, compensado para la saturación ×1,3)
PAGE_EDGE = '#cdb78a'        # lomo rasgado
PAGE_HOLE = '#6e5a38'
INK = '#3d4f73'
WAX = '#9b2f24'
WAX_RING = '#c4574a'
WAX_TEXT = '#fff4dc'

FONT_PATHS = (
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf',
    '/usr/share/fonts/dejavu/DejaVuSerif-Bold.ttf',
    '/usr/share/fonts/TTF/DejaVuSerif-Bold.ttf',
)


# ================================================================ geometría 2D

def _bez(p0, p1, p2, p3, n=10):
    """Cúbica de Bézier muestreada (n + 1 puntos)."""
    out = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        out.append(tuple(u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d for a, b, c, d in zip(p0, p1, p2, p3)))
    return out


def _arc(c, r, a0, a1, n=12):
    """Arco de circunferencia (grados, en coordenadas SVG: y hacia abajo)."""
    return [(c[0] + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), c[1] + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def _circle(c, r, n=24):
    return [(c[0] + r * math.cos(2 * math.pi * i / n), c[1] + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def _clean(pts, eps=1e-4):
    """Quita puntos repetidos (consecutivos y el de cierre)."""
    out = []
    for p in pts:
        if not out or math.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) > eps:
            out.append(p)
    if len(out) > 2 and math.hypot(out[0][0] - out[-1][0], out[0][1] - out[-1][1]) <= eps:
        out.pop()
    return out


def _grow(pts, f, c=(19, 25)):
    return [(c[0] + (x - c[0]) * f, c[1] + (y - c[1]) * f) for x, y in pts]


def _offset(pts, d):
    """Desplaza un polígono `d` hacia fuera (ingletes limitados): el ribete oscuro del emblema."""
    pts = _clean(pts)
    n = len(pts)
    area = sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n)) / 2
    sgn = 1 if area > 0 else -1
    out = []
    for i in range(n):
        p0, p1, p2 = Vector(pts[i - 1]), Vector(pts[i]), Vector(pts[(i + 1) % n])
        e0 = (p1 - p0).normalized()
        e1 = (p2 - p1).normalized()
        n0 = Vector((e0.y, -e0.x)) * sgn
        n1 = Vector((e1.y, -e1.x)) * sgn
        m = n0 + n1
        m = n0 if m.length < 1e-6 else m.normalized()
        m = m / max(0.4, m.dot(n0))
        q = p1 + m * d
        out.append((q.x, q.y))
    return out


def _stroke(pts, w, cap_seg=6):
    """Contorno (polígono) de un trazo de grosor `w` a lo largo de la polilínea, con ingletes y
    remates redondos."""
    P = [Vector(p) for p in pts]
    hw = w / 2
    n = len(P)
    left, right = [], []
    for i in range(n):
        if i == 0:
            d = (P[1] - P[0]).normalized()
            m = Vector((-d.y, d.x))
        elif i == n - 1:
            d = (P[-1] - P[-2]).normalized()
            m = Vector((-d.y, d.x))
        else:
            d0 = (P[i] - P[i - 1]).normalized()
            d1 = (P[i + 1] - P[i]).normalized()
            n0 = Vector((-d0.y, d0.x))
            n1 = Vector((-d1.y, d1.x))
            m = (n0 + n1).normalized()
            m = m / max(0.35, m.dot(n0))
        left.append(P[i] + m * hw)
        right.append(P[i] - m * hw)
    d1 = (P[-1] - P[-2]).normalized()
    nr1 = Vector((-d1.y, d1.x))
    d0 = (P[1] - P[0]).normalized()
    nr0 = Vector((-d0.y, d0.x))
    end = [P[-1] + (nr1 * math.cos(t) + d1 * math.sin(t)) * hw for t in (math.pi * k / cap_seg for k in range(1, cap_seg))]
    start = [P[0] + (-nr0 * math.cos(t) - d0 * math.sin(t)) * hw for t in (math.pi * k / cap_seg for k in range(1, cap_seg))]
    poly = left + end + list(reversed(right)) + start
    return [(p.x, p.y) for p in poly]


# ================================================================ geometría 3D

def _prism(pts, h, z, color, name='pieza'):
    """Prisma de altura `h` desde `z` con la planta 2D `pts` (modelo, metros)."""
    return cf.prism(_clean(pts), h, at=(0, 0, z), color=color, name=name)


def _ring(outer, r_in, h, z, color, c=(0.0, 0.0), name='anillo'):
    """Prisma con agujero redondo: el contorno exterior (estrellado respecto a `c`) y un círculo de
    radio `r_in` muestreado en los mismos ángulos."""
    outer = _clean(outer)
    inner = []
    for x, y in outer:
        a = math.atan2(y - c[1], x - c[0])
        inner.append((c[0] + r_in * math.cos(a), c[1] + r_in * math.sin(a)))
    bm = bmesh.new()
    n = len(outer)
    ob_ = [bm.verts.new((x, y, z)) for x, y in outer]
    ot = [bm.verts.new((x, y, z + h)) for x, y in outer]
    ib = [bm.verts.new((x, y, z)) for x, y in inner]
    it = [bm.verts.new((x, y, z + h)) for x, y in inner]
    for k in range(n):
        k2 = (k + 1) % n
        bm.faces.new((ot[k], ot[k2], it[k2], it[k]))
        bm.faces.new((ob_[k], ib[k], ib[k2], ob_[k2]))
        bm.faces.new((ob_[k], ob_[k2], ot[k2], ot[k]))
        bm.faces.new((ib[k], it[k], it[k2], ib[k2]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf.paint(cf._link(name, bm), color)


def _rounded_rect(w, d, r, seg=4):
    """Rectángulo de esquinas redondas centrado en el origen."""
    pts = []
    for cx, cy, a0 in ((w / 2 - r, d / 2 - r, 0), (-w / 2 + r, d / 2 - r, 90), (-w / 2 + r, -d / 2 + r, 180), (w / 2 - r, -d / 2 + r, 270)):
        for k in range(seg + 1):
            a = math.radians(a0 + 90 * k / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


# ================================================================ emblemas (coordenadas SVG de icons.ts)
# Cada emblema devuelve [(tipo, datos…, color)], color: 'w' blanco, 'a' acento, 'p' papel de plano.
# Tipos: ('poly', puntos), ('ring', puntos, radio_agujero), ('stroke', puntos, grosor).
# 'lift' sube la pieza sobre el resto (detalles encima del emblema).

def _gear():
    pts = []
    n, ro, ri = 8, 7.0, 5.0
    step = 2 * math.pi / n
    for i in range(n):
        a = i * step - math.pi / 2
        for f, r in ((0.0, ri), (0.12, ro), (0.40, ro), (0.52, ri)):
            pts.append((19 + math.cos(a + step * f) * r, 25 + math.sin(a + step * f) * r))
        for f in (0.68, 0.84):
            pts.append((19 + math.cos(a + step * f) * ri, 25 + math.sin(a + step * f) * ri))
    return [('ring', pts, 2.1, 'w')]


def _bolt():
    return [('poly', _grow([(20.5, 18), (15, 26), (19, 26), (17.5, 32), (23.5, 23.5), (19.5, 23.5)], 1.12), 'w')]


def _drop():
    pts = _bez((19, 18), (22, 22.5), (24, 25), (24, 27.3)) + _arc((19, 27.3), 5, 0, 180, 14) + _bez((14, 27.3), (14, 25), (16, 22.5), (19, 18))
    return [('poly', _grow(pts, 1.1, (19, 26)), 'w')]


def _sun():
    """Sol de dibujo infantil: disco macizo y ocho rayos triangulares separados (no se confunde con
    el engranaje del taller)."""
    out = [('poly', _circle((19, 25), 3.7, 28), 'w')]
    for i in range(8):
        a = i * math.pi / 4 - math.pi / 2
        u = (math.cos(a), math.sin(a))
        v = (-u[1], u[0])
        r0, r1, hw = 5.0, 7.9, 1.35
        out.append(('poly', [(19 + u[0] * r0 + v[0] * hw, 25 + u[1] * r0 + v[1] * hw), (19 + u[0] * r1, 25 + u[1] * r1),
                             (19 + u[0] * r0 - v[0] * hw, 25 + u[1] * r0 - v[1] * hw)], 'w'))
    return out


def _cross():
    pts = [(17, 19), (21, 19), (21, 23), (25, 23), (25, 27), (21, 27), (21, 31), (17, 31), (17, 27), (13, 27), (13, 23), (17, 23)]
    return [('poly', _grow(pts, 1.12), 'w')]


def _hull():
    hull = [(11.2, 25.2), (26.8, 25.2), (24.0, 30.6), (14.0, 30.6)]
    main = [(19.6, 16.4), (19.6, 23.8), (25.6, 23.8)]
    jib = [(18.2, 18.2), (18.2, 23.8), (13.6, 23.8)]
    return [('poly', hull, 'w'), ('stroke', [(18.9, 15.6), (18.9, 25.6)], 1.3, 'w'), ('poly', main, 'w'), ('poly', jib, 'w')]


def _leaf():
    pts = _bez((13.5, 30.5), (13, 22), (18, 18), (25, 18.5)) + _bez((25, 18.5), (25, 26), (21, 30.5), (13.5, 30.5))
    pts = _grow(pts, 1.12, (19, 24.5))
    return [('poly', pts, 'w'), ('stroke', _grow([(14.9, 29.0), (21.4, 22.1)], 1.12, (19, 24.5)), 1.75, 'a', 'lift')]


def _prop():
    blades = [
        _bez((19, 25), (17, 21), (17.5, 18), (19.5, 18)) + _bez((19.5, 18), (21.5, 18), (21, 21.5), (19, 25)),
        _bez((19, 25), (23, 23.5), (25.5, 24.5), (25, 26.5)) + _bez((25, 26.5), (24.5, 28.5), (21.5, 27), (19, 25)),
        _bez((19, 25), (17.8, 28.8), (15.5, 30.7), (14, 29.4)) + _bez((14, 29.4), (12.6, 28), (15.3, 26), (19, 25)),
    ]
    out = [('poly', _grow(b, 1.18), 'w') for b in blades]
    out.append(('poly', _circle((19, 25), 2.4, 20), 'w', 'lift'))
    return out


def _fish():
    body = _bez((12.2, 25), (14.6, 20.8), (19.8, 20.4), (23.4, 25)) + _bez((23.4, 25), (19.8, 29.6), (14.6, 29.2), (12.2, 25))
    tail = [(22.6, 25), (26.8, 21.2), (25.9, 25), (26.8, 28.8)]
    return [('poly', _grow(body, 1.12, (19.5, 25)), 'w'), ('poly', _grow(tail, 1.12, (19.5, 25)), 'w'),
            ('poly', _circle(_grow([(15.4, 24.2)], 1.12, (19.5, 25))[0], 1.15, 14), 'a', 'lift')]


def _crane():
    """Grúa torre levantando una caja: mástil sobre su base, cabeza en punta con los tirantes, pluma
    larga a la derecha con el cable y la caja colgando, y contrapluma corta con el contrapeso. La
    caja colgada (en vez del gancho en J) y la cabeza en punta evitan que se lea como las letras
    «TJ» de la versión anterior; el ribete es más fino (EDGE_EMBLEM) para que no rellene los huecos.
    Todo dentro del disco (radio ≤ 7,7)."""
    mx, jy, top, hx = 15.9, 22.1, 19.5, 23.2
    return [
        ('stroke', [(mx, 29.6), (mx, top)], 2.3, 'w'),                                          # mástil
        ('stroke', [(13.3, jy), (24.7, jy)], 1.9, 'w'),                                         # pluma y contrapluma
        ('stroke', [(mx, top + 0.3), (24.0, jy - 0.5)], 0.95, 'w'),                             # tirante de la pluma
        ('stroke', [(mx, top + 0.3), (13.6, jy - 0.5)], 0.95, 'w'),                             # tirante de la contrapluma
        ('poly', [(13.45 + x, 23.9 + y) for x, y in _rounded_rect(2.1, 2.4, 0.45)], 'w'),       # contrapeso
        ('stroke', [(hx, jy + 0.4), (hx, 25.4)], 1.1, 'w'),                                     # cable
        ('poly', [(hx + x, 27.0 + y) for x, y in _rounded_rect(3.5, 2.8, 0.5)], 'w'),           # caja
        ('stroke', [(hx - 1.1, 27.0), (hx + 1.1, 27.0)], 0.6, 'a', 'lift'),                    # fleje de la caja
        ('poly', [(mx + 0.1 + x, 30.0 + y) for x, y in _rounded_rect(4.0, 1.3, 0.5)], 'w'),     # base
    ]


def _radar():
    c = (19, 24.0)
    out = [('poly', _circle(c, 1.9, 18), 'w')]
    for r, w in ((4.1, 1.5), (7.2, 1.5)):
        out.append(('stroke', _arc(c, r, 180 - 48, 180 + 48, 10), w, 'w'))
        out.append(('stroke', _arc(c, r, -48, 48, 10), w, 'w'))
    out.append(('stroke', [(19, 25.4), (16.8, 32.2)], 1.4, 'w'))
    out.append(('stroke', [(19, 25.4), (21.2, 32.2)], 1.4, 'w'))
    out.append(('stroke', [(17.4, 30.0), (20.6, 30.0)], 1.2, 'w'))
    return out


EMBLEMS = dict(gear=_gear, bolt=_bolt, drop=_drop, sun=_sun, cross=_cross, hull=_hull, leaf=_leaf, prop=_prop,
               fish=_fish, crane=_crane, radar=_radar)


# ================================================================ plano

def _shade(hexcolor, f):
    h = hexcolor.lstrip('#')
    rgb = [min(255, int(int(h[i:i + 2], 16) * f)) for i in (0, 2, 4)]
    return '#%02x%02x%02x' % tuple(rgb)


def _union(objs, name):
    """Une piezas que se solapan en una sola malla sin paredes interiores (booleano EXACT con
    autointersección y sin operando). Sin esto, el Bevel del sombreado marca una costura oscura
    donde un trazo del emblema se mete en otro (grúa, radar, barco, hoja). Si el booleano no deja
    una malla válida, se quedan las piezas unidas tal cual (como antes, con costuras)."""
    if len(objs) < 2:
        return objs
    ob = cf.join(objs, name)
    before = len(ob.data.polygons)
    try:
        mod = ob.modifiers.new('union', 'BOOLEAN')
        mod.operation = 'UNION'
        mod.solver = 'EXACT'
        mod.operand_type = 'COLLECTION'
        mod.use_self = True
        cf.apply_modifiers(ob)
    except Exception as e:  # noqa: BLE001
        print(f'  aviso: unión del emblema fallida ({e}); se queda sin unir')
        ob.modifiers.clear()
    if not ob.data.polygons:
        print('  aviso: la unión del emblema dejó la malla vacía')
    print(f'  unión {name}: {before} → {len(ob.data.polygons)} caras')
    return [ob]


def plano(accent, emblem):
    """Plano de módulo: lámina con retícula y marco, disco de emblema del acento y rollo atado."""
    W, D, T = 0.17, 0.2, 0.006
    parts = []
    sheet = _prism(_rounded_rect(W, D, 0.006), T, 0.0, BLUEPRINT, 'lamina')
    cf.paint(sheet, BLUEPRINT_DARK, lambda p: p.normal.z < -0.5)
    parts.append(sheet)
    z = T
    lh, lw = 0.0012, 0.0036
    # Marco interior y retícula del dibujo (tiras en relieve).
    m = 0.012
    for sy in (-1, 1):
        parts.append(cf.box((W - 2 * m, lw, lh), at=(0, sy * (D / 2 - m), z), color=BLUEPRINT_LINE))
    for sx in (-1, 1):
        parts.append(cf.box((lw, D - 2 * m, lh), at=(sx * (W / 2 - m), 0, z), color=BLUEPRINT_LINE))
    for y in (-0.06, 0.06):
        parts.append(cf.box((W - 2 * m, lw * 0.8, lh), at=(0, y, z), color=BLUEPRINT_LINE))
    for x in (-0.05, 0.05):
        parts.append(cf.box((lw * 0.8, D - 2 * m, lh), at=(x, 0, z), color=BLUEPRINT_LINE))
    # Disco del emblema: grande, del color de acento, con canto redondeado.
    cx, cy, R, hd = -0.006, 0.0, 0.071, 0.009
    disc = cf.cylinder(R, hd, seg=48, at=(cx, cy, z), color=accent)
    cf.bevel(disc, 0.003, 2, 30)
    parts.append(disc)
    ring = _ring(_circle((cx, cy), R + 0.0045, 48), R - 0.0005, 0.0045, z, EMBLEM_WHITE, c=(cx, cy), name='aro')
    parts.append(ring)
    k = R / 8.5
    edge = EDGE_EMBLEM.get(emblem, EDGE)
    whites, rims = [], []
    ze = z + hd
    he = 0.0065
    for item in EMBLEMS[emblem]():
        kind, data = item[0], item[1]
        color = item[2] if kind == 'poly' else item[3]
        off = (0.0, 0.0)
        if 'at' in item:
            off = item[item.index('at') + 1]
        lift = 0.0035 if 'lift' in item else 0.0
        col = {'w': EMBLEM_WHITE, 'a': accent, 'p': BLUEPRINT}[color]

        def tx(p):
            return (cx + (p[0] + off[0] - 19) * k, cy - (p[1] + off[1] - 25) * k)
        dest = whites if (color == 'w' and not lift) else parts
        if kind == 'poly':
            dest.append(_prism([tx(p) for p in data], he + lift, ze - 0.001, col, 'emblema'))
        elif kind == 'ring':
            dest.append(_ring([tx(p) for p in data], item[2] * k, he + lift, ze - 0.001, col, c=(cx, cy), name='emblema'))
        else:
            dest.append(_prism([tx(p) for p in _stroke(data, item[2])], he + lift, ze - 0.001, col, 'emblema'))
        # Ribete del acento oscurecido alrededor de la base del emblema blanco: lo despega del disco
        # (sobre todo en los acentos claros: amarillo, celeste, melocotón) y se lee a 48 px.
        if color == 'w' and not lift:
            dk = _shade(accent, 0.5)
            if kind == 'poly':
                rims.append(_prism([tx(p) for p in _offset(data, edge)], he * 0.5, ze - 0.001, dk, 'ribete'))
            elif kind == 'ring':
                rims.append(_ring([tx(p) for p in _offset(data, edge)], (item[2] - edge) * k, he * 0.5, ze - 0.001, dk, c=(cx, cy), name='ribete'))
            else:
                rims.append(_prism([tx(p) for p in _stroke(data, item[2] + 2 * edge)], he * 0.5, ze - 0.001, dk, 'ribete'))
    parts += _union(whites, 'emblema') + _union(rims, 'ribete')
    # Rollo a la derecha (a lo largo de Y), con la espiral clara en las testas.
    Rr, L = 0.033, D + 0.016
    x0 = W / 2 + 0.014
    roll = cf.cylinder(Rr, L, seg=40, at=(x0, -L / 2, Rr), rot=(-90, 0, 0), color=BLUEPRINT_DARK)
    cf.paint(roll, PAPER_BACK, lambda p: abs(p.normal.y) > 0.8)
    parts.append(roll)
    for sy in (-1, 1):
        # Espiral del papel enrollado en la testa (tira en relieve azul sobre el revés claro).
        sp = []
        for i in range(61):
            t = i / 60
            a = t * 2.6 * 2 * math.pi
            r = 0.006 + (Rr - 0.009) * t
            sp.append((r * math.cos(a), r * math.sin(a)))
        poly = _stroke(sp, 0.0034, 4)
        piece = _prism(poly, 0.0016, 0.0, BLUEPRINT, 'espiral')
        piece.data.transform(_mat_end(x0, sy * L / 2, Rr, sy))
        parts.append(piece)
    # Cinta del acento con lazo.
    ty = -0.035
    tape = cf.cylinder(Rr + 0.003, 0.03, seg=40, at=(x0, ty - 0.015, Rr), rot=(-90, 0, 0), color=accent)
    parts.append(tape)
    knot = cf.box((0.014, 0.02, 0.016), at=(x0 - Rr * 0.55, ty, Rr * 1.85), color=accent, base=False)
    cf.bevel(knot, 0.004, 2, 35)
    parts.append(knot)
    for sy in (-1, 1):
        loop = _loop((x0 - Rr * 0.55, ty, Rr * 1.85), sy)
        parts.append(cf.tube(loop, 0.0042, seg=8, color=accent, name='lazo'))
    return parts


def _mat_end(x0, y, z, sy):
    """Matriz que lleva el plano XY a la testa del rollo (normal ±Y), con la tira hacia fuera."""
    from mathutils import Matrix
    rot = Matrix.Rotation(math.radians(90 if sy < 0 else -90), 4, 'X')
    return Matrix.Translation((x0, y + sy * 0.0002, z)) @ rot


def _loop(c, sy):
    """Lazada de la cinta: una oreja hacia arriba-fuera."""
    x, y, z = c
    pts = []
    for i in range(13):
        a = math.pi * 2 * i / 12
        pts.append((x - 0.006 - 0.011 * (1 - math.cos(a)) * 0.9, y + sy * (0.018 * math.sin(a / 2) ** 1.0), z + 0.012 * math.sin(a)))
    return pts


# ================================================================ página del cuaderno

PAGE_ROT = [-7, 5, -4, 6, -5, 3, -2]
PAGE_LINES = [[17, 14, 18, 11], [16, 18, 12, 15], [18, 12, 17, 9], [13, 18, 15, 16], [18, 16, 10, 13], [15, 17, 18, 8], [17, 13, 16, 12]]


def _font():
    for p in FONT_PATHS:
        if os.path.exists(p):
            return bpy.data.fonts.load(p, check_existing=True)
    return None


def _number(n, height, at, z, depth, color):
    """Número en relieve (texto de Blender pasado a malla) centrado en `at`, de alto de cifra `height`."""
    cu = bpy.data.curves.new('numero', 'FONT')
    cu.body = str(n)
    f = _font()
    if f is not None:
        cu.font = f
    cu.size = 1.0
    cu.extrude = 0.5
    cu.resolution_u = 8
    # Sin bisel de curva (en el «3» de DejaVu el bisel se cruza en la punta central); los cantos los
    # redondea el bisel de sombreado del estudio.
    tmp = bpy.data.objects.new('numero_tmp', cu)
    bpy.context.scene.collection.objects.link(tmp)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp)
    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    zs = [v.co.z for v in me.vertices]
    s = height / (max(ys) - min(ys))
    sz = depth / (max(zs) - min(zs))
    cxm, cym, z0 = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, min(zs)
    for v in me.vertices:
        v.co = Vector(((v.co.x - cxm) * s + at[0], (v.co.y - cym) * s + at[1], (v.co.z - z0) * sz + z))
    me.update()
    ob = bpy.data.objects.new('numero', me)
    bpy.context.scene.collection.objects.link(ob)
    return cf.paint(ob, color)


def pagina(n):
    """Hoja del cuaderno del Albatros con el número `n` en un sello de lacre."""
    s = 0.0054
    T = 0.004

    def tx(p):
        return ((p[0] - 24) * s, -(p[1] - 23.25) * s)
    outline = [(10, 5.5), (36.5, 5.5), (38.4, 9), (36.6, 13.2), (38.5, 18), (36.4, 23.5), (38.3, 29), (36.7, 34.5), (38.2, 41), (10, 41)]
    parts = []
    page = _prism([tx(p) for p in outline], T, 0.0, PAGE, 'hoja')
    cf.paint(page, PAGE_EDGE, lambda p: p.normal.z < -0.5)
    parts.append(page)
    # Lomo rasgado (tira oscura) y agujeros de la encuadernación.
    spine = [(10, 5.5), (12.2, 5.5), (12.2, 41), (10, 41)]
    parts.append(_prism([tx(p) for p in spine], 0.0012, T, PAGE_EDGE, 'lomo'))
    for y in (11, 23, 35):
        parts.append(cf.cylinder(1.25 * s, 0.0009, seg=16, at=(*tx((14.4, y)), T), color=PAGE_HOLE))
    # Renglones manuscritos (trazos ondulados en relieve).
    for k, ln in enumerate(PAGE_LINES[(n - 1) % 7]):
        y0 = 11.5 + k * 5.0
        pts = []
        steps = int(ln * 2)
        for i in range(steps + 1):
            x = 16 + ln * i / steps
            pts.append((x, y0 - 0.32 * math.sin(2 * math.pi * (x - 16) / 3.0)))
        poly = _stroke([tx(p) for p in pts], 1.1 * s, 4)
        parts.append(_prism(poly, 0.0009, T, INK, 'renglon'))
    # Sello de lacre grande con borde ondulado, aro y número en relieve.
    c = (28.0, 31.0)
    Rw = 9.9
    blob = []
    for i in range(72):
        a = 2 * math.pi * i / 72
        r = Rw * (1 + 0.045 * math.sin(7 * a) + 0.02 * math.sin(3 * a + 1.0))
        blob.append(tx((c[0] + r * math.cos(a), c[1] + r * math.sin(a))))
    seal = _prism(blob, 0.0065, T - 0.001, WAX, 'lacre')
    cf.bevel(seal, 0.0022, 2, 30)
    parts.append(seal)
    cc = tx(c)
    zt = T - 0.001 + 0.0065
    parts.append(_ring(_circle(cc, Rw * 0.84 * s, 48), Rw * 0.74 * s, 0.0012, zt - 0.0002, WAX_RING, c=cc, name='aro'))
    parts.append(_number(n, Rw * 1.12 * s, cc, zt - 0.0004, 0.0045, WAX_TEXT))
    return parts


# ================================================================ catálogo

PLANOS = {
    'plano_taller': ('#219ebc', 'gear'),
    'plano_energia': ('#ffb703', 'bolt'),
    'plano_agua': ('#4cc9f0', 'drop'),
    'plano_solar': ('#fb8500', 'sun'),
    'plano_enfermeria': ('#e63946', 'cross'),
    'plano_casco': ('#023047', 'hull'),
    'plano_invernadero': ('#80b918', 'leaf'),
    'plano_acuicultura': ('#2a9d8f', 'fish'),
    'plano_grua': ('#f4a261', 'crane'),
    'plano_radar': ('#8ecae6', 'radar'),
    'plano_motor': ('#6d597a', 'prop'),
}

# Pose de presentación: la lámina se levanta hacia la cámara (el emblema se ve casi de frente) y el
# rollo queda a la derecha.
PLANO_POSE = [('X', 40), ('Z', -14)]


def _plano_builder(accent, emblem):
    return lambda: plano(accent, emblem)


def _pagina_builder(n):
    return lambda: pagina(n)


ICONS = {}
for _id, (_accent, _emblem) in PLANOS.items():
    ICONS[_id] = (_plano_builder(_accent, _emblem), PLANO_POSE)
for _n in range(1, 8):
    ICONS[f'pagina_{_n}'] = (_pagina_builder(_n), [('Z', -PAGE_ROT[_n - 1]), ('X', 42), ('Z', -12)])
