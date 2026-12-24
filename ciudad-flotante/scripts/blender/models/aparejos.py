"""Aparejos sueltos de cubierta: barril, caja de madera, salvavidas y rollo de cuerda."""
import importlib.util
import math
import os

import cf
from gj import *  # noqa: F401,F403

_spec = importlib.util.spec_from_file_location('models.muebles_piezas', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'muebles.py'))
_muebles = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_muebles)


def barril():
    """Barril de duelas abombadas (0,31 × 0,84), aros con remaches y tapa hundida con su tapón."""
    lod(0.85)
    prof = [(0.25, 0.0), (0.29, 0.2), (0.312, 0.42), (0.29, 0.64), (0.25, 0.84)]
    parts = _muebles.barrel_staves(prof, 12, 'deckWoodDark', 3)
    parts.append(glathe(0, 0.8, 0, [(0.235, 0.0), (0.235, 0.006), (0.0, 0.006)], seg=26, color='deckWood'))
    for z, w in ((0.1, 0.05), (0.31, 0.05), (0.53, 0.05), (0.74, 0.05)):
        r = _muebles.barrel_radius(prof, z) + 0.006
        parts.append(glathe(0, z - w / 2, 0, [(r - 0.01, 0.0), (r + 0.007, 0.006), (r + 0.007, w - 0.006), (r - 0.01, w)], seg=28, color=STEEL_DARK))
        parts.append(rivet(0, z, -r - 0.006, 0.014, '-z', STEEL))
    parts.append(gcyl(0.09, 0.805, 0.05, 0.035, 0.03, 12, WOOD_LIGHT))
    lod(1)
    return cf.model(parts, 'barril')


def caja_madera():
    """Caja de tablas (0,62 m) con marco gordo de cantos redondos, diagonal y tornillos."""
    s, t = 0.62, 0.065
    h = s / 2
    parts = []
    # tablas de los laterales y de la tapa (cada una con su tono), un poco metidas
    core = gbox(-h + 0.03, 0.02, -h + 0.03, h - 0.03, s - 0.03, h - 0.03, 'deckWoodDark', 0.0)
    parts.append(core)
    n = 3
    w = (s - 2 * t + 0.01) / n
    for k in range(n):
        a = -h + t - 0.005 + k * w
        for sz in (-1, 1):
            z0, z1 = sorted((sz * (h - 0.034), sz * (h - 0.016)))
            parts.append(cf.jitter_colors(gbox(-h + 0.03, a + h + 0.002, z0, h - 0.03, a + h + w - 0.002, z1, 'deckWood', 0.0), 0.1, 40 + k))
            parts.append(cf.jitter_colors(gbox(z0, a + h + 0.002, -h + 0.03, z1, a + h + w - 0.002, h - 0.03, 'deckWood', 0.0), 0.1, 50 + k))
        parts.append(cf.jitter_colors(gbox(-h + 0.03, s - 0.034, a + 0.002, h - 0.03, s - 0.016, a + w - 0.002, 'deckWood', 0.0), 0.1, 60 + k))
    # marco: montantes y listones
    for x in (-1, 1):
        for z in (-1, 1):
            parts.append(gbox(x * h, 0, z * h, x * (h - t), s, z * (h - t), 'deckWoodDark', 0.012))
    for y in (0.0, s - t):
        for z in (-1, 1):
            parts.append(gbox(-h + t - 0.004, y, z * (h - 0.003), h - t + 0.004, y + t, z * (h - t), 'deckWoodDark', 0.01))
        for x in (-1, 1):
            parts.append(gbox(x * (h - 0.003), y, -h + t - 0.004, x * (h - t), y + t, h - t + 0.004, 'deckWoodDark', 0.01))
    # diagonal en cada lateral y tornillos en las esquinas
    L = (s - 2 * t) * math.sqrt(2) * 0.95
    for k in range(4):
        d = gbox(-L / 2, s / 2 - 0.028, -h - 0.002, L / 2, s / 2 + 0.028, -h + 0.022, 'deckWoodDark', 0.008)
        side = [rot_g(d, 'z', 45, (0, s / 2, 0))]
        for x in (-1, 1):
            for y in ((t / 2,) if x > 0 else (s - t / 2,)):
                side.append(rivet(x * (h - t / 2), y, -h + 0.001, 0.014, '-z', STEEL))
        parts += rot_g(side, 'y', 90 * k)
    return cf.model(parts, 'caja_madera')


def salvavidas():
    """Salvavidas gordo de pie en el plano XY, mirando a −z: cuatro bandas rojas con reborde y cabo."""
    R, r = 0.3, 0.075
    y = R + r
    ring = cf.torus(R, r, seg=36, tube_seg=11, at=B(0, y, 0), rot=(90, 0, 0), color=CREAM)
    parts = [ring]
    for q in range(4):
        # banda: funda algo más gruesa que el aro, con los bordes redondos
        a0 = math.pi / 4 + q * math.pi / 2
        pts, rad = [], []
        for i in range(7):
            a = a0 + (i / 6 - 0.5) * 0.62
            pts.append(B(R * math.cos(a), y + R * math.sin(a), 0))
            rad.append(r + (0.003 if i in (0, 6) else 0.0075))
        parts.append(cf.sweep(pts, rad, seg=12, color=RED, caps=True))
    # cabo por fuera, sujeto en las bandas y con comba entre ellas
    line = []
    for i in range(41):
        a = math.pi / 4 + i / 40 * 2 * math.pi
        comba = abs(math.sin(2 * (a - math.pi / 4)))
        d = R + r + 0.002 + 0.022 * comba
        line.append((d * math.cos(a) * 0.985, y + d * math.sin(a) * 0.985, -0.012))
    parts.append(cf.sweep([B(*p) for p in line], 0.0125, seg=5, color='rope', caps=False))
    for o in parts[-1:]:
        o.data.update()
    low = min(v.co.z for p in parts for v in p.data.vertices)
    move_g(parts, 0, -low, 0)
    return cf.model(parts, 'salvavidas')


def rollo_cuerda():
    """Rollo de cabo colchado: espiral de abajo, dos vueltas encima y la punta con su falcaceo."""
    rr = 0.036
    base = coil_pts(0, rr, 0, 0.115, 0.262, 2.2, 0.0, 'y', 24)
    top = coil_pts(0, rr * 2.75, 0, 0.235, 0.165, 1.25, 0.0, 'y', 24, a0=0.6)
    end = top[-1]
    top += [(end[0] + 0.05, end[1] + 0.012, end[2] + 0.03), (end[0] + 0.12, end[1] + 0.005, end[2] + 0.025)]
    parts = [cord(base, rr, twist=0.5, step=5.5), cord(top, rr, twist=0.5, step=5.5)]
    a, b = top[-2], top[-1]
    parts.append(between(tuple(a[i] + (b[i] - a[i]) * 0.55 for i in range(3)), tuple(a[i] + (b[i] - a[i]) * 1.05 for i in range(3)), rr * 1.12, 10, RED))
    return cf.model(parts, 'rollo_cuerda')


def build():
    barril()
    caja_madera()
    salvavidas()
    rollo_cuerda()
