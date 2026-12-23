"""
Modelos de ICONO de la categoría «comida» (y la bebida y el cubo de agua de mar), para el estudio
«Juguete pulido» (scripts/blender/icons/studio.py). Solo sirven para los iconos: no tienen límite de
triángulos y no los usa el juego (los de la mano y el mundo siguen en models/herramientas.py).

    ICONS = {'<id del objeto>': construir, …}

Cada `construir()` crea el objeto en la escena actual (Z arriba, apoyado en z = 0, centrado en X/Y),
ya girado en su pose de presentación (el estudio no cambia cámara ni luces por objeto), y no
renderiza. El estudio normaliza el tamaño, así que las medidas son relativas.

Reglas del estilo que se aplican aquí:
- Proporciones de juguete (rechonchas) para que el objeto llene la celda y se lea a 48 px.
- Sin variación de color por cara: los detalles son geometría (marcas de parrilla en relieve, pez de
  la etiqueta extruido, gota de la botella, nervios, escamas de la piña…).
- Crudo, asado y ahumado se distinguen por la forma y el contexto, no solo por el color: el crudo
  va suelto y «vivo» (ojo con pupila y brillo, cuerpo arqueado), el asado en un plato con marcas de
  parrilla y vapor, y el ahumado colgado de un palo con bramante, más oscuro.
- Sopa: cuenco de loza con caldo claro, verduras flotando y cuchara. Guiso: olla de hierro con asas,
  espeso y colmado de tropezones (pescado, patata, zanahoria, gamba, mejillón) y cucharón de madera.
"""
import math
import os
import sys

import bmesh
from mathutils import Matrix, Vector

_BLENDER_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _BLENDER_DIR not in sys.path:
    sys.path.insert(0, _BLENDER_DIR)

import cf  # noqa: E402


# ================================================================ utilidades

def _tube(points, radii, seg=16, color='#ffffff', caps=(True, True), up=(0, 0, 1), name='tubo'):
    """Tubo de sección elíptica variable por `points` (radio o (rx, ry) por punto). Marco por
    transporte paralelo; `up` orienta el eje rx de la primera sección."""
    pts = [Vector(p) for p in points]
    rad = [(r, r) if isinstance(r, (int, float)) else r for r in radii]
    n = len(pts)
    tans = [(pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized() for i in range(n)]
    ref = Vector(up)
    if abs(ref.dot(tans[0])) > 0.95:
        ref = Vector((1, 0, 0)) if abs(tans[0].x) < 0.9 else Vector((0, 1, 0))
    nrm = (ref - tans[0] * ref.dot(tans[0])).normalized()
    bm = bmesh.new()
    rings = []
    for i in range(n):
        t = tans[i]
        nrm = (nrm - t * nrm.dot(t)).normalized()
        b = t.cross(nrm)
        rx, ry = rad[i]
        rings.append([bm.verts.new(pts[i] + nrm * (math.cos(2 * math.pi * k / seg) * rx) + b * (math.sin(2 * math.pi * k / seg) * ry))
                      for k in range(seg)])
    for i in range(n - 1):
        a, c = rings[i], rings[i + 1]
        for k in range(seg):
            bm.faces.new((a[k], a[(k + 1) % seg], c[(k + 1) % seg], c[k]))
    if caps[0]:
        bm.faces.new(list(reversed(rings[0])))
    if caps[1]:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf.paint(cf._link(name, bm), color)


def _spline(ctrl, n):
    """Catmull-Rom por los puntos de control `ctrl` con `n` muestras (curvas suaves de tubos)."""
    P = [Vector(p) for p in ctrl]
    P = [P[0] * 2 - P[1]] + P + [P[-1] * 2 - P[-2]]
    out = []
    segs = len(P) - 3
    for i in range(n):
        t = i / (n - 1) * segs
        k = min(int(t), segs - 1)
        u = t - k
        p0, p1, p2, p3 = P[k], P[k + 1], P[k + 2], P[k + 3]
        out.append(0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u))
    return out


def _lerp_list(xs, ys, x):
    """Interpolación lineal de ys en x (xs creciente)."""
    if x <= xs[0]:
        return ys[0]
    for i in range(len(xs) - 1):
        if x <= xs[i + 1]:
            t = (x - xs[i]) / (xs[i + 1] - xs[i])
            return ys[i] * (1 - t) + ys[i + 1] * t
    return ys[-1]


def _rbox(size, at, color, r=0.25, rot=(0, 0, 0), seg=3):
    """Caja de cantos redondeados (tropezones, trozos): `r` = fracción del lado menor."""
    ob = cf.box(size, at=at, color=color, rot=rot, base=False)
    cf.bevel(ob, min(size) * r, seg, 30)
    return ob


def _blob(r, at, color, scale=(1, 1, 1), subdiv=3):
    return cf.sphere(r, at=at, color=color, subdiv=subdiv, scale=scale)


def _relief(points, depth, R, phi0, z0, color, d0=0.0, name='relieve'):
    """Silueta 2D `points` [(u, z), …] extruida `depth` hacia fuera y enrollada sobre un cilindro
    de radio R (eje Z) centrada en el ángulo `phi0` (grados): etiquetas y emblemas en relieve."""
    ob = cf.prism(points, depth, color=color, name=name)
    # Triangula en plano y subdivide para que la silueta siga la curva del cilindro (si no, las
    # caras largas cortan por dentro de la lata y se hunden).
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=4, use_grid_fill=True)
    bm.to_mesh(ob.data)
    bm.free()
    ph = math.radians(phi0)
    for v in ob.data.vertices:
        u, zz, e = v.co
        a = ph + u / R
        rr = R + d0 + e
        v.co = Vector((rr * math.cos(a), rr * math.sin(a), z0 + zz))
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    return ob


def _rotate(objs, axis, deg, center=(0, 0, 0)):
    M = Matrix.Translation(center) @ Matrix.Rotation(math.radians(deg), 4, axis) @ Matrix.Translation(-Vector(center))
    for o in objs:
        o.data.transform(M)
        o.data.update()
    return objs


def _move(objs, d):
    M = Matrix.Translation(d)
    for o in objs:
        o.data.transform(M)
        o.data.update()
    return objs


# Ángulo (grados, polar en XY) de la cara de un cilindro que mira a la cámara del estudio
# (acimut −28°, la cámara está en −Y algo a la izquierda).
FRONT = -118.0


def _steam(base, height=0.11, phase=0.0, r0=0.0085, sway=0.016, color='#fbf7f0'):
    """Voluta de vapor: tubo en S que adelgaza hacia arriba (el «caliente» de los iconos)."""
    bx, by, bz = base
    ctrl = [(bx + sway * math.sin(phase + k * 1.9), by, bz + height * k / 4) for k in range(5)]
    pts = _spline(ctrl, 14)
    radii = [r0 * (1.0 - 0.75 * (i / 13)) * (0.7 + 0.3 * min(1.0, i / 3)) for i in range(14)]
    return _tube(pts, radii, seg=12, color=color, name='vapor')


# ================================================================ pez

# Perfil de un pez rechoncho: x (cola → morro), semialto (Z) y semigrueso (Y).
FX = [-0.112, -0.1, -0.08, -0.05, -0.015, 0.02, 0.05, 0.075, 0.093, 0.104, 0.11]
FH = [0.011, 0.016, 0.03, 0.048, 0.059, 0.061, 0.055, 0.042, 0.027, 0.014, 0.004]
FW = [0.007, 0.01, 0.017, 0.025, 0.03, 0.031, 0.029, 0.024, 0.017, 0.009, 0.003]


def _pez(back, flank, belly, fin, *, eye='vivo', bend=0.0, grill=None, name='pez', mouth='#3a2418', hs=1.0, ws=1.0):
    """Pez de juguete a lo largo de X (morro en +X), de canto (lomo en +Z) y con la cara que ve la
    cámara en −Y. `bend` arquea la cola hacia arriba (pez «vivo» que salta). `grill` = color de
    las marcas de parrilla en relieve (asado). Devuelve la lista de piezas."""
    FH_ = [h * hs for h in FH]
    FW_ = [w * ws for w in FW]

    def zc(x):
        return bend * max(0.0, -x / 0.112) ** 2 * 0.05

    xs = []
    for i in range(len(FX) - 1):
        for k in range(3):
            xs.append(FX[i] + (FX[i + 1] - FX[i]) * k / 3)
    xs.append(FX[-1])
    pts = [(x, 0, zc(x)) for x in xs]
    radii = [(_lerp_list(FX, FH_, x), _lerp_list(FX, FW_, x)) for x in xs]
    body = _tube(pts, radii, seg=24, color=flank, name=name + '_cuerpo')
    # Lomo oscuro y vientre claro (la línea lateral la marca la geometría lisa: corte limpio).
    cf.paint(body, back, lambda p: (p.center.z - zc(p.center.x)) > 0.38 * _lerp_list(FX, FH_, p.center.x))
    cf.paint(body, belly, lambda p: (p.center.z - zc(p.center.x)) < -0.3 * _lerp_list(FX, FH_, p.center.x))
    parts = [body]

    def surf_y(x, z, side=-1):
        h, w = _lerp_list(FX, FH_, x), _lerp_list(FX, FW_, x)
        q = (z - zc(x)) / h
        return side * w * math.sqrt(max(0.0, 1 - q * q))

    # Cola en abanico (ahorquillada) y aletas: láminas con grosor y canto redondo.
    zt = zc(-0.1)
    tail = cf.prism([(-0.096, zt - 0.012 * hs), (-0.168, zt - 0.072 * hs), (-0.186, zt - 0.05 * hs), (-0.157, zt), (-0.186, zt + 0.05 * hs), (-0.168, zt + 0.072 * hs), (-0.096, zt + 0.012 * hs)],
                    0.009, rot=(90, 0, 0), color=fin, name=name + '_cola')
    tail.data.transform(Matrix.Translation((0, 0.0045, 0)))
    cf.bevel(tail, 0.0035, 2, 30)
    dorsal = cf.prism([(-0.055, 0.045 * hs), (0.035, 0.055 * hs), (0.012, 0.082 * hs), (-0.035, 0.078 * hs)], 0.007, rot=(90, 0, 0), color=fin, name=name + '_dorsal')
    dorsal.data.transform(Matrix.Translation((0, 0.0035, 0)))
    cf.bevel(dorsal, 0.003, 2, 30)
    anal = cf.prism([(-0.07, -0.03 * hs), (-0.025, -0.048 * hs), (-0.045, -0.066 * hs), (-0.078, -0.05 * hs)], 0.006, rot=(90, 0, 0), color=fin, name=name + '_anal')
    anal.data.transform(Matrix.Translation((0, 0.003, 0)))
    cf.bevel(anal, 0.0025, 2, 30)
    parts += [tail, dorsal, anal]
    # Aleta pectoral (lado de la cámara), pegada al costado.
    pec = cf.prism([(0.04, -0.012), (0.004, -0.008), (-0.004, -0.032), (0.022, -0.03)], 0.005, rot=(90, 0, 0), color=fin, name=name + '_pectoral')
    pec.data.transform(Matrix.Translation((0, surf_y(0.02, -0.02) + 0.0005, 0)))
    cf.bevel(pec, 0.002, 2, 30)
    parts.append(pec)
    # Opérculo: arco en relieve (geometría, no pintura).
    gpts = [(0.058 - 0.012 * math.sin(math.pi * t), 0, (-0.03 + 0.06 * t) * hs) for t in [i / 8 for i in range(9)]]
    gpts = [(x, surf_y(x, z + zc(x)) - 0.0012, z + zc(x)) for x, _, z in gpts]
    parts.append(_tube(gpts, [0.0028] * len(gpts), seg=8, color=fin, name=name + '_agalla'))
    # Ojo grande.
    ex, ez = 0.074, 0.016 * hs + zc(0.074)
    ey = surf_y(ex, ez)
    if eye == 'vivo':
        sclera = cf.cylinder(0.0155, 0.006, seg=28, at=(ex, ey + 0.0015, ez), rot=(90, 0, 0), color='#fbfbf7', name=name + '_ojo')
        cf.bevel(sclera, 0.002, 2, 30)
        pupil = cf.cylinder(0.0095, 0.004, seg=24, at=(ex + 0.002, ey - 0.0035, ez), rot=(90, 0, 0), color='#14181c', name=name + '_pupila')
        cf.bevel(pupil, 0.0015, 2, 30)
        shine = _blob(0.0034, (ex + 0.006, ey - 0.0085, ez + 0.0045), '#ffffff', subdiv=2)
        parts += [sclera, pupil, shine]
    else:
        # Ojo cocido: disco blanco opaco, sin pupila.
        sclera = cf.cylinder(0.0135, 0.005, seg=28, at=(ex, ey + 0.0015, ez), rot=(90, 0, 0), color=eye, name=name + '_ojo')
        cf.bevel(sclera, 0.002, 2, 30)
        parts.append(sclera)
    # Boca: pequeña curva oscura en el morro.
    mpts = [(0.1 + 0.006 * t, 0, -0.006 - 0.003 * math.sin(math.pi * t)) for t in (0, 0.33, 0.66, 1.0)]
    mpts = [(x, surf_y(x, z + zc(x)) - 0.0008, z + zc(x)) for x, _, z in mpts]
    parts.append(_tube(mpts, [0.0019] * 4, seg=6, color=mouth, name=name + '_boca'))
    if grill:
        # Marcas de parrilla: tiras en relieve que siguen la piel, en diagonal.
        for k in range(5):
            x0 = -0.07 + k * 0.03
            line = []
            for t in [i / 12 for i in range(13)]:
                x = x0 + 0.026 * (t - 0.5)
                z = zc(x) + (t - 0.5) * 0.085 * hs
                h = _lerp_list(FX, FH_, x)
                if abs(z - zc(x)) > 0.86 * h:
                    continue
                line.append((x, surf_y(x, z) - 0.0008, z))
            if len(line) >= 3:
                parts.append(_tube(line, [0.0048] * len(line), seg=8, color=grill, name=name + '_parrilla'))
    return parts


def pescado_crudo():
    """Pez fresco suelto, azul y plata, con el ojo vivo (pupila y brillo) y la cola arqueada como
    si acabara de saltar del cubo."""
    parts = _pez('#2b6f9e', '#86c5e4', '#f2f8f6', '#5b9cc4', eye='vivo', bend=1.0, name='crudo')
    # Pose: morro algo levantado y un poco girado hacia la cámara.
    _rotate(parts, 'Y', -14)
    _rotate(parts, 'Z', 8)
    return parts


def _plato(R=0.165, color='#f6efe0', band='#3d8fb5'):
    prof = [(0.0, 0.0), (R * 0.62, 0.0), (R * 0.66, 0.004), (R * 0.7, 0.008), (R * 0.9, 0.016), (R * 0.98, 0.024), (R, 0.028),
            (R * 0.995, 0.032), (R * 0.975, 0.032), (R * 0.88, 0.022), (R * 0.68, 0.014), (0.0, 0.014)]
    plate = cf.lathe(prof, seg=64, color=color, name='plato')
    cf.paint(plate, band, lambda p: Vector((p.center.x, p.center.y, 0)).length > R * 0.93 and p.normal.z > 0.2)
    return plate


def pescado_asado():
    """Pez a la brasa sobre un platito de loza (el pez lo desborda un poco, como en los dibujos):
    dorado y tostado, con marcas de parrilla en relieve, ojo cocido, media rodaja de limón y vapor."""
    plate = _plato(R=0.145)
    fish = _pez('#b5601f', '#eda14d', '#f8d084', '#c0702a', eye='#f6eedc', bend=0.0, grill='#5c2a0e', name='asado')
    _move(fish, (0.02, 0.0, 0.014 + 0.061 - 0.014))
    # Media rodaja de limón de pie, delante a la derecha.
    lem = cf.cylinder(0.03, 0.011, seg=32, color='#f7d046', name='limon')
    for v in lem.data.vertices:
        if v.co.y < 0:
            v.co.y = 0.0
    lem.data.update()
    cf.paint(lem, '#fff1a8', lambda p: p.normal.z > 0.8 or p.normal.z < -0.8)
    cf.paint(lem, '#f2c230', lambda p: abs(p.normal.z) < 0.5 and p.normal.y > -0.5)
    _rotate([lem], 'X', 90)
    _rotate([lem], 'Z', 25)
    _move([lem], (0.085, -0.055, 0.012))
    steam = [_steam((-0.03, 0.02, 0.15), height=0.085, phase=0.0, r0=0.0085), _steam((0.035, 0.02, 0.15), height=0.10, phase=2.2, r0=0.0085)]
    return [plate, *fish, lem, *steam]


def pescado_ahumado():
    """Dos peces ahumados, de piel cobriza y oscura, colgados de un palo por la cola con
    bramante (como en el ahumadero)."""
    parts = []
    stick_z = 0.245
    for k, (x, dz) in enumerate(((-0.072, 0.0), (0.072, -0.012))):
        fish = _pez('#4a220b', '#b8652a', '#e3a552', '#5c2f12', eye='#efe2c0', bend=0.0, name=f'ahumado{k}', mouth='#2a160b', hs=0.88, ws=0.92)
        _rotate(fish, 'Y', 90)          # cabeza abajo, cola arriba
        _rotate(fish, 'Y', 5 if k == 0 else -6, center=(0.0, 0.0, 0.1))
        _move(fish, (x, 0.0, 0.0 + dz))
        parts += fish
        # Bramante: nudo en el pedúnculo de la cola y lazada hasta el palo.
        knot = cf.torus(0.014, 0.0035, seg=24, tube_seg=8, at=(x, 0, 0.1 + dz), color='#e2c17c', name='nudo')
        loop = _tube(_spline([(x - 0.012, -0.004, 0.1 + dz), (x - 0.02, -0.006, 0.17 + dz), (x - 0.008, -0.004, stick_z + 0.012), (x + 0.012, -0.004, stick_z + 0.012), (x + 0.02, -0.006, 0.17 + dz), (x + 0.012, -0.004, 0.1 + dz)], 22),
                     [0.0032] * 22, seg=8, color='#e2c17c', name='bramante')
        wrap = cf.torus(0.0145, 0.0034, seg=24, tube_seg=8, at=(x, 0, stick_z), rot=(0, 90, 0), color='#e2c17c', name='vuelta')
        parts += [knot, loop, wrap]
    stick = _tube(_spline([(-0.175, 0, stick_z - 0.004), (0.0, 0, stick_z + 0.004), (0.175, 0, stick_z - 0.002)], 12), [0.0125] * 12, seg=16, color='#8a5a36', name='palo')
    cf.paint(stick, '#a8744a', lambda p: p.normal.z > 0.5)
    parts.append(stick)
    # Nudos de la corteza en relieve.
    for x in (-0.13, 0.02, 0.135):
        parts.append(_blob(0.0055, (x, -0.009, stick_z + 0.004), '#6b4226', scale=(1.0, 0.6, 1.0)))
    return parts


# ================================================================ huerto y fruta

def _lettuce_leaf(a, R, w, th_top, color, rib, ruffle=0.012, z0=0.07, open_=0.18):
    """Hoja de lechuga ahuecada (casquete esférico con borde rizado y grosor) en el acimut `a`."""
    bm = bmesh.new()
    nu, nv = 12, 12
    grid = []
    for j in range(nv + 1):
        v = j / nv
        th = math.radians(165 - (165 - th_top) * v)
        row = []
        for i in range(nu + 1):
            u = (i / nu) * 2 - 1
            ph = a + u * w * (1 - 0.2 * v)
            r = R * (1 + open_ * v * v) + ruffle * v ** 3 * math.sin(u * 9.0 + a * 3)
            r -= 0.01 * abs(u) ** 2 * (1 - v)
            row.append(bm.verts.new((r * math.sin(th) * math.cos(ph), r * math.sin(th) * math.sin(ph), z0 + r * math.cos(th) + ruffle * 0.5 * v ** 3 * math.cos(u * 7 + a))))
        grid.append(row)
    for j in range(nv):
        for i in range(nu):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        c = f.calc_center_median()
        if f.normal.dot(Vector((c.x, c.y, c.z - z0))) < 0:
            f.normal_flip()
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.004)
    ob = cf._link('hoja_lechuga', bm)
    cf.paint(ob, color)
    # Nervio central en relieve.
    rpts = []
    for j in range(0, nv + 1):
        v = j / nv * 0.92
        th = math.radians(165 - (165 - th_top) * v)
        r = R * (1 + open_ * v * v) + 0.0025
        rpts.append((r * math.sin(th) * math.cos(a), r * math.sin(th) * math.sin(a), z0 + r * math.cos(th)))
    ribo = _tube(rpts, [0.0045 * (1 - 0.6 * j / nv) for j in range(nv + 1)], seg=8, color=rib, name='nervio')
    return [ob, ribo]


def hortaliza():
    """Lechuga redonda de hojas rizadas y una zanahoria gorda cruzada delante, con su penacho."""
    parts = []
    core = _blob(0.062, (0, 0, 0.072), '#c4df7f', scale=(1, 1, 0.95))
    parts.append(core)
    for k in range(5):
        a = k / 5 * 2 * math.pi + 0.4
        parts += _lettuce_leaf(a, 0.066, 0.85, 30, '#9ccc5a', '#cfe79a', ruffle=0.012, open_=0.12)
    for k in range(6):
        a = k / 6 * 2 * math.pi + 0.05
        parts += _lettuce_leaf(a, 0.074, 0.8, 56, '#5f9e3a', '#b9dc86', ruffle=0.018, open_=0.2)
    # Zanahoria: del hombro (arriba a la derecha, detrás) a la punta (abajo a la izquierda, delante).
    sh = Vector((0.07, -0.035, 0.115))
    tip = Vector((-0.085, -0.1, 0.018))
    n = 18
    cpts, crad = [], []
    for i in range(n):
        t = i / (n - 1)
        p = sh.lerp(tip, t) + Vector((0, 0, 0.012 * math.sin(math.pi * t)))
        r = 0.031 * (1 - t) ** 0.8 + 0.003
        if i in (4, 8, 12):
            r *= 0.9          # anillos marcados
        cpts.append(p)
        crad.append(r)
    carrot = _tube(cpts, crad, seg=20, color='#f3722c', name='zanahoria')
    cf.paint(carrot, '#f99442', lambda p: p.normal.z > 0.65)
    parts.append(carrot)
    # Penacho: hojas planas y puntiagudas en abanico, hacia arriba a la derecha.
    for k, (dx, dy, dz, L) in enumerate(((0.3, 0.2, 1.0, 0.12), (0.85, 0.15, 0.7, 0.115), (-0.05, 0.45, 1.0, 0.105), (1.0, 0.35, 0.25, 0.095), (0.55, 0.55, 0.9, 0.11))):
        d = Vector((dx, dy, dz)).normalized()
        base = sh + (sh - tip).normalized() * 0.006
        side = d.cross(Vector((0, 0, 1)))
        if side.length < 1e-3:
            side = Vector((1, 0, 0))
        side.normalize()
        ctrl = [base, base + d * L * 0.5 + Vector((0, 0, 0.012)), base + d * L + Vector((0, 0, -0.004))]
        pts = _spline(ctrl, 12)
        widths = [0.004, 0.005, 0.007, 0.01, 0.0125, 0.0135, 0.0135, 0.0125, 0.011, 0.008, 0.005, 0.0012]
        col = '#3f8a2a' if k % 2 == 0 else '#5fa83f'
        parts.append(_tube(pts, [(w, 0.0026) for w in widths], seg=10, color=col, up=tuple(side), name='hoja_zanahoria'))
    return parts


def fruta():
    """Piña tropical: cuerpo dorado con escamas en rombo (relieve real) y corona de hojas en
    roseta."""
    parts = []
    H, R = 0.15, 0.063
    nseg, nring = 72, 64
    N, Q = 8, 6.0           # rombos alrededor y en altura
    bm = bmesh.new()
    rings = []
    for j in range(nring + 1):
        t = j / nring
        z = H * t
        base_r = R * (math.sin(math.pi * (0.04 + 0.92 * t)) ** 0.55) * (1.0 - 0.12 * t)
        ring = []
        for i in range(nseg):
            a = 2 * math.pi * i / nseg
            p = a * N / (2 * math.pi)
            q = t * Q
            s, d = p + q, p - q
            fs = abs((s % 1.0) - 0.5) * 2
            fd = abs((d % 1.0) - 0.5) * 2
            bump = (1 - fs * fs) * (1 - fd * fd)
            rr = base_r * (0.93 + 0.1 * bump ** 0.6)
            ring.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), z)))
        rings.append(ring)
    for j in range(nring):
        for i in range(nseg):
            bm.faces.new((rings[j][i], rings[j][(i + 1) % nseg], rings[j + 1][(i + 1) % nseg], rings[j + 1][i]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = cf._link('pina', bm)
    cf.paint(body, '#f2b134')

    def groove(poly):
        c = poly.center
        t = c.z / H
        a = math.atan2(c.y, c.x)
        p = a * N / (2 * math.pi)
        q = t * Q
        fs = abs(((p + q) % 1.0) - 0.5) * 2
        fd = abs(((p - q) % 1.0) - 0.5) * 2
        return (1 - fs * fs) * (1 - fd * fd) < 0.16
    cf.paint(body, '#a8641c', groove)
    cf.paint(body, '#c9a13a', lambda p: p.center.z < 0.012)
    parts.append(body)
    # Corona: hojas planas y puntiagudas en tres pisos, de dentro (altas, claras) a fuera.
    top = Vector((0, 0, H - 0.004))
    tiers = [(5, 78, 0.12, '#7fb24a', 0.0), (7, 58, 0.105, '#5a9438', 0.3), (8, 34, 0.085, '#3f7a2c', 0.15)]
    for n, elev, L, col, off in tiers:
        for k in range(n):
            a = 2 * math.pi * (k + off) / n
            e = math.radians(elev)
            d = Vector((math.cos(a) * math.cos(e), math.sin(a) * math.cos(e), math.sin(e)))
            out = Vector((math.cos(a), math.sin(a), 0))
            ctrl = [top + out * 0.008, top + out * 0.01 + d * L * 0.5, top + d * L + out * 0.018 + Vector((0, 0, -0.012 * (1 - math.sin(e))))]
            pts = _spline(ctrl, 10)
            radii = [(0.0165 * (1 - (i / 9) ** 1.4) + 0.0008, 0.003) for i in range(10)]
            parts.append(_tube(pts, radii, seg=10, color=col, up=(-math.sin(a), math.cos(a), 0), name='hoja_pina'))
    _rotate(parts, 'Y', 8)
    return parts


# ================================================================ conservas y bebida

def _fish_silhouette(a=0.026, b=0.015, gap=0.42, n=14):
    """Silueta de pez mirando a la derecha (cuerpo elíptico + cola ahorquillada), antihoraria."""
    pts = []
    for i in range(n + 1):
        t = (math.pi - gap) * i / n
        pts.append((a * math.cos(t), b * math.sin(t) * (1 - 0.15 * math.cos(t))))
    pts += [(-a * 1.55, b * 1.15), (-a * 1.3, 0.0), (-a * 1.55, -b * 1.15)]
    for i in range(n + 1):
        t = math.pi + gap + (math.pi - gap) * i / n
        if i == n:
            break
        pts.append((a * math.cos(t), b * math.sin(t) * (1 - 0.15 * math.cos(t))))
    return pts


def _circle(r, n=12, at=(0.0, 0.0)):
    return [(at[0] + r * math.cos(2 * math.pi * i / n), at[1] + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def conserva():
    """Lata de conserva rechoncha: bordes engatillados, tapa plateada con anilla, etiqueta roja con
    filetes crema y un pez crema EN RELIEVE (se lee a 48 px)."""
    R, H = 0.05, 0.078
    prof = [(0.0, 0.0), (R - 0.006, 0.0), (R - 0.001, 0.002), (R + 0.002, 0.005), (R + 0.0015, 0.008), (R, 0.0095),
            (R, H - 0.0095), (R + 0.0015, H - 0.008), (R + 0.002, H - 0.005), (R + 0.0005, H - 0.0015), (R - 0.003, H),
            (R - 0.0045, H - 0.002), (R - 0.006, H - 0.003), (R - 0.009, H - 0.0035), (R - 0.0105, H - 0.0028), (R - 0.012, H - 0.0035),
            (R - 0.02, H - 0.0035), (R - 0.0215, H - 0.0028), (R - 0.023, H - 0.0035), (0.0, H - 0.0035)]
    can = cf.lathe(prof, seg=64, color='#b8c0c8', name='lata')
    cf.paint(can, '#e4e8ec', lambda p: p.normal.z > 0.5)
    # Etiqueta: banda algo más gruesa que la chapa (relieve) roja, con filetes crema.
    lab = cf.lathe([(R + 0.0006, 0.012), (R + 0.0016, 0.0125), (R + 0.0016, H - 0.0125), (R + 0.0006, H - 0.012)], seg=64, color='#d4472f', name='etiqueta')
    parts = [can, lab]
    for z in (0.0165, H - 0.0165):
        parts.append(cf.torus(R + 0.0018, 0.0016, seg=64, tube_seg=8, at=(0, 0, z), color='#f5ead2', name='filete'))
    sil = [(x + 0.005, z) for x, z in _fish_silhouette()]
    fish = _relief(sil, 0.0026, R + 0.0016, FRONT + 4, H / 2, '#f5ead2', name='pez_etiqueta')
    eye = _relief(_circle(0.0032, 12, (0.0195, 0.004)), 0.0014, R + 0.0016 + 0.0026, FRONT + 4, H / 2, '#22384a', name='ojo_etiqueta')
    parts += [fish, eye]
    # Anilla del abrefácil y su remache.
    ring = cf.torus(0.0125, 0.0028, seg=32, tube_seg=10, at=(0.0, -0.016, H - 0.0018), color='#d5dbe0', name='anilla')
    rivet = cf.cylinder(0.0048, 0.003, seg=20, at=(0.0, -0.002, H - 0.0035), color='#9aa4ae', name='remache')
    tabp = cf.box((0.011, 0.016, 0.0022), at=(0.0, -0.007, H - 0.0035), color='#d5dbe0', name='lengueta')
    cf.bevel(tabp, 0.001, 2, 30)
    parts += [ring, rivet, tabp]
    return parts


DROP = [(0.0, -0.0125), (0.0085, -0.007), (0.0105, 0.0), (0.007, 0.008), (0.0, 0.019), (-0.007, 0.008), (-0.0105, 0.0), (-0.0085, -0.007)]


def agua_potable():
    """Botella de agua rechoncha de plástico azul: nervios de agarre, etiqueta crema con una gota
    azul en relieve, hombros y tapón blanco estriado."""
    R = 0.052
    prof = [(0.0, 0.0), (R - 0.008, 0.0), (R - 0.002, 0.003), (R, 0.009),
            (R, 0.022), (R - 0.004, 0.026), (R, 0.03),            # nervio 1
            (R, 0.038), (R - 0.004, 0.042), (R, 0.046),           # nervio 2
            (R, 0.11), (R - 0.004, 0.114), (R, 0.118),            # nervio 3
            (R - 0.001, 0.124), (R - 0.008, 0.138), (R - 0.02, 0.152), (0.024, 0.16), (0.021, 0.163), (0.021, 0.17), (0.0, 0.17)]
    body = cf.lathe(prof, seg=64, color='#3fbde9', name='botella')
    cf.paint(body, '#8ad9f4', lambda p: p.center.z > 0.12 and p.normal.z > 0.25)
    label = cf.lathe([(R + 0.0002, 0.052), (R + 0.0022, 0.0535), (R + 0.0022, 0.1015), (R + 0.0002, 0.103)], seg=64, color='#f5ecd7', name='etiqueta')
    drop = _relief(DROP, 0.0026, R + 0.0022, FRONT + 2, 0.077, '#1f8fd0', name='gota')
    # Tapón estriado (estrías de verdad) con borde.
    seg = 48
    cap = cf.lathe([(0.0, 0.166), (0.027, 0.166), (0.028, 0.169), (0.028, 0.192), (0.026, 0.196), (0.0, 0.196)], seg=seg, color='#fbfbf8', name='tapon')
    for v in cap.data.vertices:
        r = math.hypot(v.co.x, v.co.y)
        if r > 0.0275 and 0.1695 < v.co.z < 0.1915:
            a = math.atan2(v.co.y, v.co.x)
            k = round(a / (2 * math.pi) * seg)
            if k % 2 == 0:
                s = (r - 0.0018) / r
                v.co.x *= s
                v.co.y *= s
    cap.data.update()
    collar = cf.torus(0.0245, 0.0025, seg=48, tube_seg=8, at=(0, 0, 0.164), color='#e9eef2', name='collarin')
    return [body, label, drop, cap, collar]


def cubo_agua():
    """Cubo de chapa galvanizada lleno hasta el borde de agua de mar verdeazulada, con ondas y
    espuma blanca, y el asa de alambre levantada con su empuñadura de madera."""
    parts = []
    prof = [(0.0, 0.0), (0.072, 0.0), (0.078, 0.004), (0.08, 0.012), (0.081, 0.018), (0.0835, 0.02), (0.0825, 0.024),
            (0.093, 0.075), (0.096, 0.077), (0.095, 0.081), (0.1035, 0.122), (0.107, 0.124), (0.111, 0.13), (0.108, 0.136),
            (0.103, 0.134), (0.1, 0.128), (0.082, 0.03), (0.0, 0.03)]
    body = cf.lathe(prof, seg=64, color='#aab3bc', name='cubo')
    cf.paint(body, '#d3d9de', lambda p: p.center.z > 0.12)
    cf.paint(body, '#8d97a1', lambda p: 0.072 < p.center.z < 0.083 or 0.016 < p.center.z < 0.026)
    parts.append(body)
    # Agua: superficie con oleaje suave, hasta casi el borde.
    bm = bmesh.new()
    zc = 0.118
    nr, ns = 24, 96
    center = bm.verts.new((0, 0, zc + 0.003))
    rings = []
    for i in range(1, nr + 1):
        r = 0.1 * i / nr
        ring = []
        for k in range(ns):
            a = 2 * math.pi * k / ns
            x, y = r * math.cos(a), r * math.sin(a)
            h = 0.0042 * math.sin(x * 55 + y * 20) + 0.0026 * math.sin(y * 70 - x * 30)
            ring.append(bm.verts.new((x, y, zc + h * (1 - (i / nr) ** 4))))
        rings.append(ring)
    for k in range(ns):
        bm.faces.new((center, rings[0][k], rings[0][(k + 1) % ns]))
    for i in range(nr - 1):
        for k in range(ns):
            bm.faces.new((rings[i][k], rings[i + 1][k], rings[i + 1][(k + 1) % ns], rings[i][(k + 1) % ns]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        if f.normal.z < 0:
            f.normal_flip()
    water = cf._link('agua', bm)
    cf.paint(water, '#0e6f66')       # un solo color: las ondas las dibuja la luz, no la pintura
    parts.append(water)
    # Espuma: grumos blancos aplastados junto al borde y una cresta.
    for a, s in ((205, 1.0), (240, 0.75), (330, 0.8)):
        ar = math.radians(a)
        parts.append(_blob(0.012 * s, (0.088 * math.cos(ar), 0.088 * math.sin(ar), zc + 0.002), '#f4fbfa', scale=(1.4, 1.0, 0.45)))
    # Orejas remachadas y asa levantada (inclinada hacia atrás para no tapar el agua).
    tilt = math.radians(22)
    for sx in (-1, 1):
        ear = cf.box((0.012, 0.028, 0.034), at=(sx * 0.106, 0, 0.108), color='#9aa4ae', name='oreja')
        cf.bevel(ear, 0.003, 2, 30)
        parts.append(ear)
        parts.append(_blob(0.0055, (sx * 0.113, 0, 0.112), '#6c7781', scale=(0.6, 1, 1)))
    hpts = []
    for i in range(25):
        t = i / 24
        a = math.pi * t
        x = -0.113 * math.cos(a)
        h = 0.115 * math.sin(a) ** 0.85
        hpts.append((x, h * math.sin(tilt), 0.112 + h * math.cos(tilt)))
    parts.append(_tube(hpts, [0.0042] * 25, seg=10, color='#5d6b78', name='asa'))
    gz = 0.112 + 0.115 * math.cos(tilt)
    gy = 0.115 * math.sin(tilt)
    grip = cf.lathe([(0.0, -0.036), (0.008, -0.036), (0.011, -0.03), (0.0115, 0.0), (0.011, 0.03), (0.008, 0.036), (0.0, 0.036)], seg=24, rot=(0, 90, 0), color='#9c6644', name='empunadura')
    _move([grip], (0, gy, gz))
    parts.append(grip)
    return parts


# ================================================================ platos de cuchara

def _cuenco():
    prof = [(0.0, 0.0), (0.05, 0.0), (0.054, 0.004), (0.052, 0.01), (0.07, 0.022), (0.088, 0.04), (0.1, 0.06), (0.106, 0.074),
            (0.108, 0.08), (0.105, 0.084), (0.099, 0.082), (0.094, 0.074), (0.082, 0.052), (0.064, 0.034), (0.0, 0.026)]
    bowl = cf.lathe(prof, seg=64, color='#f6efe0', name='cuenco')
    band = cf.lathe([(0.0935, 0.05), (0.0965, 0.052), (0.1015, 0.062), (0.1035, 0.068), (0.1005, 0.069)], seg=64, color='#3d8fb5', name='franja')
    return [bowl, band]


def sopa():
    """Sopa de verduras: cuenco de loza con franja azul, caldo claro dorado con rodajas de
    zanahoria, guisantes y perejil flotando, cuchara metida y vapor."""
    parts = _cuenco()
    zb = 0.068
    broth = cf.cylinder(0.0935, 0.004, seg=64, at=(0, 0, zb - 0.004), color='#e8902f', name='caldo')
    cf.paint(broth, '#ee9a3a', lambda p: p.normal.z > 0.5)
    parts.append(broth)
    for (x, y, s, rx) in ((-0.035, -0.03, 1.0, 8), (0.02, -0.05, 0.9, -10), (0.045, 0.02, 1.0, 6), (-0.01, 0.045, 0.85, -6), (-0.06, 0.02, 0.8, 10)):
        c = cf.cylinder(0.014 * s, 0.006, seg=24, at=(x, y, zb - 0.0025), rot=(rx, 0, 0), color='#f3722c', name='zanahoria')
        cf.paint(c, '#ffa463', lambda p: p.normal.z > 0.5)
        cf.bevel(c, 0.0015, 2, 30)
        parts.append(c)
    for (x, y) in ((0.0, -0.015), (-0.05, -0.05), (0.06, -0.03), (0.03, 0.055), (-0.035, 0.065), (0.01, 0.02), (-0.07, -0.01)):
        parts.append(_blob(0.0075, (x, y, zb + 0.001), '#6fbf3a', subdiv=2))
    for (x, y, a) in ((-0.015, -0.06, 30), (0.06, 0.045, 160)):
        lf = cf.prism([(0.0, 0.0), (0.012, 0.008), (0.024, 0.0), (0.012, -0.008)], 0.003, color='#3f8f2f', name='perejil')
        _rotate([lf], 'Z', a)
        _move([lf], (x, y, zb))
        parts.append(lf)
    # Cuchara: el cazo hundido en el caldo y el mango saliendo hacia arriba a la derecha.
    spoon_bowl = _blob(0.024, (0.0, 0.0, 0.0), '#cfd6dc', scale=(1.3, 1.0, 0.35))
    _rotate([spoon_bowl], 'Y', -30)
    _move([spoon_bowl], (0.035, 0.01, zb + 0.002))
    handle = _tube(_spline([(0.05, 0.012, zb + 0.008), (0.1, 0.02, zb + 0.04), (0.14, 0.03, zb + 0.085)], 12),
                   [(0.0055, 0.0034)] * 11 + [(0.0085, 0.0045)], seg=12, color='#cfd6dc', name='mango')
    parts += [spoon_bowl, handle]
    # Vapor flotando por encima del borde (se recorta con su contorno, como en el asado).
    parts += [_steam((-0.04, 0.0, 0.15), height=0.075, phase=0.0, r0=0.0085, sway=0.014), _steam((0.005, 0.03, 0.155), height=0.085, phase=2.2, r0=0.0085, sway=0.014)]
    return parts


def guiso():
    """Guiso marinero: olla de hierro con asas y patitas, colmada de un guiso espeso con trozos de
    pescado, patata, zanahoria, una gamba y un mejillón, cucharón de madera y vapor."""
    parts = []
    prof = [(0.0, 0.012), (0.06, 0.012), (0.075, 0.016), (0.092, 0.03), (0.102, 0.05), (0.104, 0.07), (0.1, 0.09), (0.096, 0.1),
            (0.1, 0.104), (0.104, 0.108), (0.1, 0.113), (0.093, 0.11), (0.088, 0.1), (0.0, 0.1)]
    pot = cf.lathe(prof, seg=64, color='#3c4249', name='olla')
    cf.paint(pot, '#59616a', lambda p: p.center.z > 0.1)
    parts.append(pot)
    for k in range(3):
        a = 2 * math.pi * k / 3 + 0.5
        parts.append(_blob(0.013, (0.06 * math.cos(a), 0.06 * math.sin(a), 0.01), '#2e3338', scale=(1, 1, 0.9)))
    for sx in (-1, 1):
        h = cf.torus(0.018, 0.0055, seg=32, tube_seg=10, at=(sx * 0.108, 0, 0.088), rot=(90, 0, 0), color='#4a5159', name='asa')
        parts.append(h)
    # Guiso espeso: cúpula que rebosa el borde.
    dome = cf.lathe([(0.0, 0.128), (0.03, 0.126), (0.06, 0.12), (0.08, 0.112), (0.092, 0.105), (0.095, 0.1), (0.0, 0.1)], seg=64, color='#b8521f', name='salsa')
    cf.paint(dome, '#cc6a2c', lambda p: p.normal.z > 0.9)
    parts.append(dome)

    def zs(x, y):
        r = math.hypot(x, y)
        return 0.128 - 0.25 * r * r * 2.2

    # Tropezones: pescado (blanco), patata (amarilla), zanahoria (naranja), hierbas.
    for (x, y, s, c, rot) in ((-0.035, -0.035, 0.026, '#f6ead2', (10, 20, 25)), (0.03, 0.035, 0.024, '#f6ead2', (-15, 10, 60)),
                              (0.04, -0.03, 0.022, '#f2c94c', (20, -10, 15)), (-0.045, 0.03, 0.021, '#f2c94c', (-10, 15, 40)),
                              (0.0, 0.0, 0.02, '#f6ead2', (5, 5, 10))):
        parts.append(_rbox((s, s * 0.85, s * 0.75), (x, y, zs(x, y) + 0.004), c, r=0.28, rot=rot))
    for (x, y, rx) in ((-0.06, -0.005, 20), (0.065, 0.0, -18), (0.0, -0.06, 15)):
        c = cf.cylinder(0.012, 0.006, seg=24, at=(x, y, zs(x, y) - 0.001), rot=(rx, 10, 0), color='#f3722c', name='zanahoria')
        cf.bevel(c, 0.0015, 2, 30)
        parts.append(c)
    for (x, y) in ((0.02, -0.055), (-0.02, 0.06), (0.06, 0.04), (-0.065, -0.04), (0.015, 0.02)):
        parts.append(_blob(0.0055, (x, y, zs(x, y) + 0.003), '#4f9a3a', scale=(1.4, 0.9, 0.5), subdiv=2))
    # Gamba curvada (rosa) encima, delante a la derecha.
    gp = []
    for i in range(12):
        t = i / 11
        a = math.radians(-30 + 220 * t)
        gp.append((0.025 + 0.022 * math.cos(a), -0.012 + 0.022 * math.sin(a) * 0.6, 0.142 + 0.016 * math.sin(a)))
    gr = [0.0105 * (1 - 0.75 * t) + 0.002 for t in [i / 11 for i in range(12)]]
    shrimp = _tube(gp, gr, seg=14, color='#ff8a65', name='gamba')
    cf.paint(shrimp, '#ffb199', lambda p: p.normal.z > 0.6)
    parts.append(shrimp)
    # Mejillón abierto (concha negro azulada con la carne naranja).
    shell = _blob(0.022, (0, 0, 0), '#273042', scale=(1.0, 0.55, 0.32))
    meat = _blob(0.016, (0, 0, 0.004), '#f08a3c', scale=(1.0, 0.5, 0.22))
    _rotate([shell, meat], 'Z', 35)
    _rotate([shell, meat], 'X', 18)
    _move([shell, meat], (-0.045, -0.02, zs(-0.045, -0.02) + 0.01))
    parts += [shell, meat]
    # Cucharón de madera apoyado, saliendo hacia arriba a la derecha (detrás).
    ladle = _tube(_spline([(0.02, 0.03, 0.115), (0.07, 0.045, 0.16), (0.115, 0.06, 0.205)], 12), [(0.0075, 0.0055)] * 12, seg=12, color='#b07a52', name='cucharon')
    parts.append(ladle)
    parts += [_steam((-0.045, 0.02, 0.165), height=0.07, phase=0.0, r0=0.0085, sway=0.014), _steam((-0.005, 0.05, 0.17), height=0.08, phase=2.2, r0=0.0085, sway=0.014)]
    return parts


ICONS = {
    'pescado_crudo': pescado_crudo,
    'pescado_asado': pescado_asado,
    'hortaliza': hortaliza,
    'fruta': fruta,
    'pescado_ahumado': pescado_ahumado,
    'conserva': conserva,
    'sopa': sopa,
    'guiso': guiso,
    'agua_potable': agua_potable,
    'cubo_agua': cubo_agua,
}
