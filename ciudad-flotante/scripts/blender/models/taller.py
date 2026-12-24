"""
Taller de cubierta: banco de trabajo (`prop_banco`), panel de herramientas con su cajonera
(`prop_herramientas`) y el tornillo de banco suelto (`prop_banco_tornillo`, que props.ts añade en el
nivel 2). Coordenadas del juego y medidas del colisionador (ver muebles.py y scripts/blender/gj.py).

Las herramientas tienen las mismas formas que sus iconos (scripts/blender/icons/items/equipo.py):
martillo de orejas con puño rojo, llave inglesa con la boca abierta y su sinfín, serrucho con
dientes… Se modelan colgadas (plano XY, de cara a −z, con la espalda en z = 0) y se colocan
girándolas.
"""
import math

import cf
from gj import *  # noqa: F401,F403

MAX_TRIS = 6000

ORANGE = '#e08a35'
VISE = '#2f86ad'
VISE_DARK = '#1f5f80'
BOARD = '#dfbd80'


# ---------------------------------------------------------------- herramientas (colgadas, 1:1)

def martillo():
    """Martillo de orejas: 0,38 m, cabeza arriba, boca hacia −x."""
    z = -0.034
    p = [
        glathe(0, -0.2, z, [(0.0, 0.0), (0.021, 0.0), (0.025, 0.2), (0.021, 0.33), (0.0, 0.33)], seg=10, color=WOOD),
        glathe(0, -0.21, z, [(0.0, 0.0), (0.03, 0.0), (0.033, 0.02), (0.029, 0.045), (0.032, 0.075), (0.029, 0.105), (0.028, 0.15), (0.0, 0.155)], seg=12, color=RED),
        gbox(-0.036, 0.095, z - 0.032, 0.036, 0.175, z + 0.032, STEEL, 0.012),
        lathe_along((-0.03, 0.137, z), (-0.118, 0.137, z), [(0.0, 0.0), (0.027, 0.0), (0.025, 0.4), (0.037, 0.62), (0.038, 0.92), (0.032, 1.0), (0.0, 1.0)], seg=16, color=STEEL),
    ]
    for s in (-1, 1):
        p.append(gtube([(0.02, 0.145, z + s * 0.013), (0.06, 0.148, z + s * 0.014), (0.1, 0.132, z + s * 0.018), (0.128, 0.095, z + s * 0.022)], [0.03, 0.027, 0.018, 0.005], seg=8, color=STEEL, sub=2))
    return p


def llave():
    """Llave inglesa: 0,42 m, boca arriba, sinfín estriado y puño rojo con su agujero."""
    R, hw, cy, zb = 0.078, 0.027, 0.13, 0.115
    a0 = math.degrees(math.acos(hw / R))
    pts = []
    for i in range(17):
        a = math.radians(180 - a0 + (180 + 2 * a0) * i / 16)
        pts.append((R * math.cos(a), cy + R * math.sin(a)))
    pts += [(hw, zb + 0.008), (hw - 0.008, zb), (-hw + 0.008, zb), (-hw, zb + 0.008)]
    z0, z1 = -0.052, -0.012
    pts = [(x * 0.94 + y * 0.0, y) for x, y in pts]
    p = [
        slab_z(pts, z0, z1, STEEL, 0.009, 1),
        gbox(-0.023, -0.12, -0.046, 0.023, 0.075, -0.018, STEEL, 0.008),
        gcylx(-0.05, 0.0, 0.085, -0.05, 0.018, 12, STEEL_DARK),
    ]
    for k in range(3):
        p.append(gring(-0.041 + k * 0.014, 0.085, -0.05, 0.018, 0.004, 'x', seg=10, tube_seg=4, color=STEEL_DARK))
    p.append(gtube([(0, -0.215, -0.032), (0, -0.205, -0.032), (0, -0.16, -0.032), (0, -0.08, -0.032), (0, -0.06, -0.032)], [0.012, 0.025, 0.03, 0.028, 0.017], seg=10, color=RED, sub=2))
    p.append(gcylz(0, -0.18, -0.066, -0.058, 0.011, 10, RED_DARK))
    return p


def serrucho():
    """Serrucho: 0,62 m, hoja con dientes hacia abajo y mango de madera con ojo, a +x."""
    n = 16
    x0, x1 = -0.3, 0.17
    low = [(x0 + (x1 - x0) * i / n, 0) for i in range(n + 1)]
    pts = []
    for i in range(n):
        xa, xb = low[i][0], low[i + 1][0]
        ya = 0.0 - 0.055 * (xa - x0) / (x1 - x0)
        yb = 0.0 - 0.055 * (xb - x0) / (x1 - x0)
        pts += [(xa, ya), ((xa * 0.35 + xb * 0.65), (ya + yb) / 2 - 0.016)]
    pts += [(x1, -0.055), (x1 + 0.04, -0.055), (x1 + 0.04, 0.09), (x0 + 0.02, 0.055), (x0, 0.03)]
    p = [slab_z(pts, -0.022, -0.012, STEEL_LIGHT)]
    # lomo reforzado
    p.append(between((x0 + 0.03, 0.058, -0.017), (x1 + 0.02, 0.092, -0.017), 0.009, 8, STEEL_DARK))
    hx = x1 + 0.085
    loop = [(hx - 0.045, 0.085, -0.017), (hx + 0.03, 0.105, -0.017), (hx + 0.072, 0.07, -0.017), (hx + 0.06, 0.0, -0.017), (hx + 0.075, -0.07, -0.017), (hx + 0.01, -0.09, -0.017), (hx - 0.045, -0.06, -0.017), (hx - 0.05, 0.01, -0.017), (hx - 0.045, 0.085, -0.017)]
    p.append(gtube(loop, 0.024, seg=8, color=ORANGE, sub=3))
    p.append(gbox(hx - 0.075, -0.05, -0.036, hx - 0.03, 0.08, 0.0, ORANGE, 0.012))
    for y in (-0.02, 0.045):
        p.append(rivet(hx - 0.052, y, -0.036, 0.011, '-z', BRASS))
    return p


def destornillador(color=RED, h=0.4):
    z = -0.026
    k = h / 0.4
    return [
        glathe(0, 0.03, z, [(0.0, 0.0), (0.018, 0.0), (0.02, 0.012), (0.014, 0.024), (0.026, 0.045), (0.028, 0.1), (0.026, 0.145), (0.016, 0.165), (0.0, 0.168)], seg=12, color=color),
        glathe(0, 0.075, z, [(0.029, 0.0), (0.0305, 0.01), (0.029, 0.02)], seg=12, color=CREAM),
        gcyl(0, -0.17 * k, z, 0.0085, 0.21 * k, 8, STEEL),
        gbox(-0.013, -0.195 * k, z - 0.005, 0.013, -0.15 * k, z + 0.005, STEEL, 0.0),
    ]


def rollo(R=0.108, r=0.024):
    """Rollo de cabo colgado, con su atadura."""
    p = [cord(coil_pts(0, 0, -0.03, R - 0.012, R + 0.012, 1.9, -0.034, 'z', 24, a0=1.2), r, twist=0.24, step=8)]
    p.append(gbox(-0.03, -R - 0.052, -0.1, 0.03, -R + 0.05, 0.002, '#b9793f', 0.014))
    return p


def tornillo_banco():
    """
    Tornillo de banco (origen: centro de su base, sobre el tablero; la mordaza móvil mira a −z):
    plato giratorio, cuerpo con cola redondeada y yunque, mordaza móvil, quijadas de acero, husillo y
    manivela con bolas.
    """
    w = 0.066
    p = [
        gcyl(0, 0, 0.0, 0.1, 0.028, 20, VISE_DARK),
        gcyl(0, 0.02, 0.0, 0.07, 0.04, 16, VISE),
    ]
    for a in (45, 135, 225, 315):
        p.append(rivet(math.cos(math.radians(a)) * 0.084, 0.028, math.sin(math.radians(a)) * 0.084, 0.013, 'y', STEEL))
    # cuerpo fijo: perfil (z, y) con la mordaza delante y el yunque detrás
    body = cf.rounded([(-0.04, 0.05), (0.1, 0.05), (0.15, 0.09), (0.15, 0.135), (0.055, 0.135), (0.04, 0.215), (-0.04, 0.215)], [0.01, 0.03, 0.025, 0.02, 0.03, 0.014, 0.01], 2, closed=True)
    p.append(slab_x(body, -w, w, VISE, 0.011, 1))
    # mordaza móvil en forma de L, corredera y quijadas
    jaw = cf.rounded([(-0.175, 0.055), (-0.075, 0.055), (-0.075, 0.215), (-0.13, 0.215), (-0.175, 0.13)], [0.03, 0.01, 0.01, 0.03, 0.03], 2, closed=True)
    p.append(slab_x(jaw, -w, w, VISE, 0.011, 1))
    p.append(gbox(-0.034, 0.06, -0.12, 0.034, 0.118, 0.0, STEEL_DARK, 0.008))
    p.append(gbox(-w - 0.007, 0.168, -0.055, w + 0.007, 0.219, -0.036, STEEL_LIGHT, 0.005))
    p.append(gbox(-w - 0.007, 0.168, -0.08, w + 0.007, 0.219, -0.062, STEEL_LIGHT, 0.005))
    # husillo con su collarín y manivela
    p.append(gcylz(0, 0.092, -0.255, -0.16, 0.017, 12, STEEL))
    p.append(gcylz(0, 0.092, -0.198, -0.17, 0.034, 16, STEEL_DARK))
    p.append(gcylz(0, 0.092, -0.262, -0.222, 0.028, 14, STEEL))
    a, b = (-0.085, 0.03, -0.242), (0.085, 0.154, -0.242)
    p.append(between(a, b, 0.0095, 8, STEEL_LIGHT))
    p += [gsphere(*a, 0.019, RED, 1), gsphere(*b, 0.019, RED, 1)]
    return p


def bote(x, y, z, r, h, lid, what):
    """Tornillería de un bote (el cristal lo pone props.ts) con su tapa de rosca de color."""
    p = [gcyl(x, y + 0.004, z, r * 0.82, h * 0.5, 12, what, bev=0), gcyl(x, y + h, z, r * 0.92, h * 0.22, 14, lid)]
    for k in range(3):
        a = k * 2.4 + x * 9
        q = r * (0.2 if k == 0 else 0.52)
        p.append(gcyl(x + math.cos(a) * q, y + h * 0.44, z + math.sin(a) * q, r * 0.24, h * (0.16 + 0.05 * (k % 3)), 6, STEEL_LIGHT if k % 2 else STEEL_DARK, bev=0))
    return p


# ---------------------------------------------------------------- banco de trabajo

def banco():
    """Banco (1,0 × 0,45 × 0,95; tablero a 0,95, 9 cm de grueso)."""
    lod(0.8)
    hx, hz, h = 1.0, 0.45, 0.95
    p = []
    # tablero de tres tablones gordos y testeros
    w = (2 * hz + 0.01) / 3
    for k in range(3):
        z0 = -hz - 0.01 + k * w
        p += plank(-hx + 0.05, h - 0.09, z0 + 0.0015, hx - 0.05, h, z0 + w - 0.0015, WOOD_LIGHT, 11 + k, 0.014, 0.05, 3)
    for s in (-1, 1):
        p += plank(s * hx if s < 0 else hx - 0.052, h - 0.095, -hz - 0.012, -hx + 0.052 if s < 0 else hx, h + 0.002, hz, WOOD, 17 + s, 0.014, 0.03, 1, 'z')
        for z in (-0.3, 0.0, 0.3):
            p.append(rivet(s * hx, h - 0.045, z, 0.016, (s, 0, 0), WOOD_DARK))
    # patas con zapata, faldón y tornillos
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = sx * (hx - 0.1), sz * (hz - 0.09)
            p.append(gbox(x - 0.055, 0.05, z - 0.055, x + 0.055, h - 0.09, z + 0.055, WOOD, 0.014))
            p.append(gbox(x - 0.075, 0.0, z - 0.075, x + 0.075, 0.075, z + 0.075, WOOD_DARK, 0.016))
        p.append(gbox(sx * (hx - 0.1) - 0.03, h - 0.2, -hz + 0.1, sx * (hx - 0.1) + 0.03, h - 0.09, hz - 0.1, WOOD_DARK, 0.008))
    p.append(gbox(-hx + 0.15, h - 0.2, hz - 0.12, hx - 0.15, h - 0.09, hz - 0.07, WOOD_DARK, 0.008))
    p.append(gbox(-hx + 0.15, h - 0.2, -hz + 0.05, hx - 0.15, h - 0.09, -hz + 0.1, WOOD, 0.01))
    for sx in (-1, 1):
        for y in (h - 0.14, 0.27):
            p.append(rivet(sx * (hx - 0.1), y, -hz + 0.035, 0.02, '-z', STEEL))
    # cajón con marco y pomo de latón (a la derecha de quien trabaja)
    x0, x1 = -0.66, -0.08
    p.append(gbox(x0, h - 0.3, -hz + 0.075, x1, h - 0.09, hz - 0.16, WOOD_DARK, 0.01))
    p.append(gbox(x0 + 0.015, h - 0.285, -hz + 0.022, x1 - 0.015, h - 0.105, -hz + 0.08, ORANGE, 0.014))
    p.append(gbox(x0 + 0.06, h - 0.25, -hz + 0.013, x1 - 0.06, h - 0.14, -hz + 0.03, '#eda252', 0.008))
    xc = (x0 + x1) / 2
    p.append(lathe_along((xc, h - 0.195, -hz + 0.016), (xc, h - 0.195, -hz - 0.045), [(0.0, 0.0), (0.026, 0.0), (0.026, 0.12), (0.012, 0.25), (0.014, 0.45), (0.03, 0.62), (0.03, 0.85), (0.018, 1.0), (0.0, 1.0)], seg=14, color=BRASS))
    # balda de tablas con dos tablones y una caja de herramientas
    for k in range(2):
        z0 = -hz + 0.1 + k * 0.35
        p += plank(-hx + 0.09, 0.2, z0, hx - 0.09, 0.25, z0 + 0.345, WOOD, 31 + k, 0.01, 0.06, 2)
    p += plank(-hx + 0.2, 0.25, -hz + 0.13, 0.42, 0.305, -hz + 0.34, WOOD_LIGHT, 35, 0.012, 0.05, 2)
    p += plank(-hx + 0.28, 0.305, -hz + 0.15, 0.3, 0.355, -hz + 0.32, ORANGE, 36, 0.012, 0.05, 1)
    # caja roja de herramientas con asa
    bx, bz = 0.66, 0.02
    p.append(gbox(bx - 0.19, 0.25, bz - 0.13, bx + 0.19, 0.42, bz + 0.13, RED, 0.02))
    lid = cf.rounded([(bz - 0.135, 0.42), (bz + 0.135, 0.42), (bz + 0.07, 0.5), (bz - 0.07, 0.5)], 0.02, 3, closed=True)
    p.append(slab_x(lid, bx - 0.195, bx + 0.195, RED_DARK, 0.008, 3))
    p.append(gtube([(bx - 0.08, 0.49, bz), (bx - 0.075, 0.545, bz), (bx + 0.075, 0.545, bz), (bx + 0.08, 0.49, bz)], 0.012, seg=10, color=STEEL, sub=4))
    for s in (-1, 1):
        p.append(gbox(bx + s * 0.1 - 0.02, 0.385, bz - 0.146, bx + s * 0.1 + 0.02, 0.445, bz - 0.125, STEEL_LIGHT, 0.006))
    # tornillo de banco en la esquina
    p += move_g(tornillo_banco(), hx - 0.21, h, -hz + 0.14)
    # sobre el tablero: martillo, serrucho a medio cortar una tabla, lápiz y virutas
    p += move_g(rot_g(rot_g(martillo(), 'x', 90), 'y', 28), -0.42, h, -0.12)
    p += plank(-0.2, h, -0.05, 0.42, h + 0.045, 0.14, ORANGE, 41, 0.01, 0.0, 2)
    p += move_g(rot_g(rot_g(serrucho(), 'x', 90), 'y', -14), 0.12, h + 0.045, 0.06)
    p.append(lathe_along((-0.12, h + 0.011, -0.24), (0.06, h + 0.011, -0.29), [(0.0, 0.0), (0.004, 0.02), (0.011, 0.16), (0.011, 0.92), (0.009, 1.0), (0.0, 1.0)], seg=6, color='#f2c230'))
    for k in range(3):     # virutas rizadas
        vx, vz = 0.26 + (k % 2) * 0.1 + k * 0.035, -0.2 - (k % 3) * 0.055
        pts = [(vx + math.cos(a) * 0.026 * (1 + a * 0.06), h + 0.027 + math.sin(a) * 0.022, vz + a * 0.009) for a in [i * 0.7 - 1.5 for i in range(9)]]
        p.append(cf.sweep([B(*q) for q in pts], [(0.0035, 0.017)], seg=4, color='#f0b45c', up=(1, 0, 0)))
    # botes de tornillería (cristal en props.ts: BENCH_JARS)
    for i, (x, z) in enumerate(((-0.84, 0.24), (-0.68, 0.3), (-0.8, 0.08))):
        p += bote(x, h, z, 0.062, 0.13, (RED, '#f2b632', '#2f9d8f')[i], (STEEL, BRASS, STEEL_DARK)[i])
    lod(1)
    return cf.model(p, 'prop_banco')


# ---------------------------------------------------------------- panel de herramientas

def herramientas():
    """Cajonera baja y panel perforado (0,9 × 0,12 × 1,8; el fondo en z = +hz)."""
    lod(0.78)
    hx, hz, h = 0.9, 0.12, 1.8
    zb = hz
    p = []
    # cajonera: cuerpo, encimera y seis cajones con pomo
    p.append(gbox(-hx, 0.05, zb - 0.45, hx, 0.85, zb, WOOD, 0.012, 1))
    p.append(gbox(-hx + 0.03, 0.0, zb - 0.42, hx - 0.03, 0.06, zb, WOOD_DARK))
    p += plank(-hx - 0.025, 0.85, zb - 0.485, hx + 0.025, 0.91, zb, WOOD_DARK, 51, 0.014, 0.0, 3)
    for c in range(2):
        for k in range(3):
            xa = -hx + 0.05 + c * (hx - 0.03)
            xb = xa + hx - 0.07
            y0 = 0.09 + k * 0.255
            p.append(gbox(xa, y0, zb - 0.468, xb, y0 + 0.225, zb - 0.44, ORANGE, 0.0))
            p.append(gcylz((xa + xb) / 2, y0 + 0.112, zb - 0.49, zb - 0.46, 0.02, 8, BRASS))
    # panel perforado con marco redondeado
    bz = zb - 0.055
    p.append(gbox(-hx, 0.95, bz, hx, h - 0.03, zb - 0.01, BOARD, 0.0))
    for y0, y1 in ((0.93, 0.985), (h - 0.05, h + 0.005)):
        p.append(gbox(-hx - 0.035, y0, bz - 0.03, hx + 0.035, y1, zb, WOOD, 0.013))
    for s in (-1, 1):
        xa, xb = sorted((s * (hx - 0.02), s * (hx + 0.034)))
        p.append(gbox(xa, 0.94, bz - 0.027, xb, h - 0.005, zb, WOOD, 0.013))
        for y in (0.957, h - 0.022):
            p.append(rivet(s * (hx + 0.006), y, bz - 0.03, 0.014, '-z', BRASS))
    for i in range(15):
        for k in range(7):
            p.append(flat_z(circle(-0.805 + i * 0.115, 1.045 + k * 0.108, 0.0115, 6), bz - 0.0015, '#8a6233'))
    zf = bz

    def cuelga(objs, x, y, giro=0.0, hook=None):
        out = move_g(rot_g(objs, 'z', giro), x, y, zf - 0.004)
        if hook:
            for dx, dy in hook:
                out.append(gtube([(x + dx, y + dy, zf + 0.004), (x + dx, y + dy, zf - 0.05), (x + dx, y + dy + 0.022, zf - 0.072)], 0.006, seg=6, color=STEEL_LIGHT, sub=1))
        return out
    p += cuelga(martillo(), -hx * 0.75, 1.33, 0, [(-0.045, 0.085), (0.045, 0.085)])
    p += cuelga(llave(), -hx * 0.44, 1.33, 0, [(-0.05, 0.075), (0.05, 0.075)])
    p += cuelga(serrucho(), 0.0, 1.56, 0, [(-0.14, -0.05), (0.16, -0.09)])
    p += cuelga(destornillador(RED), hx * 0.42, 1.36, 0, [(-0.028, 0.015), (0.028, 0.015)])
    p += cuelga(rollo(), hx * 0.72, 1.5, 0, [(0.0, 0.07)])
    # repisa con cuatro botes de tornillería (cristal en props.ts: PANEL_JARS)
    p.append(gbox(-0.24, 1.055, zf - 0.105, 0.24, 1.085, zf + 0.005, WOOD, 0.01))
    for s in (-1, 1):
        p.append(slab_x([(zf, 0.985), (zf, 1.058), (zf - 0.08, 1.058)], s * 0.17 - 0.012, s * 0.17 + 0.012, WOOD_DARK))
    for k in range(4):
        p += bote(-0.171 + k * 0.114, 1.085, zf - 0.052, 0.045, 0.1, (RED, '#2f9d8f', '#f2b632', '#4d7fc4')[k], (STEEL, BRASS, STEEL_DARK, '#c9803a')[k])
    lod(1)
    return cf.model(p, 'prop_herramientas')


def build():
    banco()
    herramientas()
    cf.model(tornillo_banco(), 'prop_banco_tornillo')
