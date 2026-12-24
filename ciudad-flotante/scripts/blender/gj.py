"""
Kit de piezas EN COORDENADAS DEL JUEGO para muebles, máquinas y enseres (scripts/blender/models/
muebles.py, maquinas.py, taller.py, enseres.py): x a la derecha, y arriba, frente = −z. Todo sale con
los lados que pide su tamaño (`sides`) y las cajas con el canto redondeado, para que nada redondo
enseñe facetas. `B(x, y, z)` pasa un punto del juego a Blender (x, −z, y).
"""
import math

import bmesh
from mathutils import Matrix, Vector

import cf

# Colores del procedimental (props.ts) para que el resto del barco siga casando.
WOOD = '#a56e40'
WOOD_DARK = '#74492b'
WOOD_LIGHT = '#d3a164'
IRON = '#3a3f44'
CAST = '#2b2f33'
BRASS = '#d9a93f'
CLOTH_WHITE = '#f4efe2'
CANVAS = 'canvas'
STEEL = '#a9b6c0'
STEEL_DARK = '#66757f'
STEEL_LIGHT = '#d8dfe4'
RED = '#cf3f3a'
RED_DARK = '#9e2b2e'
BLACK = '#1d1f22'
CREAM = '#f6ecd6'
INK = '#2b2d42'


def B(x, y, z):
    """Punto del juego → Blender."""
    return (x, -z, y)


_LOD = 1.0


def lod(k):
    """Factor de lados para lo que venga después (muebles con muchísimas piezas: 0,8…); 1 = normal."""
    global _LOD
    _LOD = k


def sides(r, seg=0):
    """Lados de un círculo de radio r (m): los que hacen falta para que la silueta sea redonda."""
    auto = 32 if r > 0.5 else 28 if r > 0.25 else 20 if r > 0.12 else 14 if r > 0.045 else 10 if r > 0.025 else 8 if r > 0.009 else 6
    return max(6, round(max(seg, auto) * _LOD))


def _segs(bev, dims):
    """Segmentos del canto. Con las normales lisas del juego (48°) un solo corte ya se ve redondo;
    dos, donde el canto es gordo y se nota en la silueta."""
    return 2 if bev >= 0.018 else 1


def gbox(x0, y0, z0, x1, y1, z1, color, bev=None, seg=None, name='caja'):
    """Caja del juego entre dos esquinas. Sin `bev`, el canto sale solo del tamaño (0 = arista viva)."""
    x0, x1 = min(x0, x1), max(x0, x1)
    z0, z1 = min(z0, z1), max(z0, z1)
    d = (x1 - x0, y1 - y0, z1 - z0)
    ob = cf.box((d[0], d[2], d[1]), at=((x0 + x1) / 2, -(z0 + z1) / 2, y0), color=color, name=name)
    if bev is None:
        bev = 0.0 if min(d) < 0.012 else min(0.014, min(d) * 0.28)
    if bev:
        cf.bevel(ob, bev, seg or _segs(bev, d))
    return ob


def gcyl(x, y0, z, r, h, seg=0, color=STEEL, r2=None, bev=None):
    """Cilindro vertical (eje y del juego) desde y0, con el canto redondeado."""
    return _round_cyl(r, h, seg, color, r2, bev, at=(x, -z, y0), ends=(False, True))   # la base va apoyada


def _round_cyl(r, h, seg, color, r2, bev, at=(0, 0, 0), rot=(0, 0, 0), ends=(True, True)):
    r2 = r if r2 is None else r2
    if bev is None:
        bev = min(0.012, r * 0.25, h * 0.3) if min(r, h) > 0.012 else 0.0
    prof = [(0.0, 0.0), (r, 0.0), (r2, h), (0.0, h)]
    if bev:
        prof = cf.rounded(prof, [0, bev * ends[0], bev * ends[1], 0], 2 if bev > 0.011 else 1)
    return cf.lathe(prof, seg=sides(max(r, r2), seg), at=at, color=color, rot=rot)


def gcylx(x0, x1, y, z, r, seg=0, color=STEEL, bev=None):
    """Cilindro a lo largo del eje x del juego."""
    return _round_cyl(r, x1 - x0, seg, color, None, bev, at=(x0, -z, y), rot=(0, 90, 0))


def gcylz(x, y, z0, z1, r, seg=0, color=STEEL, bev=None):
    """Cilindro a lo largo del eje z del juego (de z0 a z1)."""
    return _round_cyl(r, z1 - z0, seg, color, None, bev, at=(x, -z0, y), rot=(90, 0, 0), ends=(True, False))   # la espalda no se ve


def glathe(x, y0, z, profile, seg=0, color=WOOD, round=0.0, n=2):
    """Torno vertical; `round` redondea las esquinas del perfil."""
    if round:
        profile = cf.rounded(profile, round, n)
    return cf.lathe(profile, seg=sides(max(p[0] for p in profile), seg), at=(x, -z, y0), color=color)


def gsphere(x, y, z, r, color, subdiv=None, scale=None):
    """Bola; `scale` en ejes de Blender (x, −z, y). Las pequeñas (pomos, remates), torneadas: pocos triángulos."""
    if r <= 0.06 and (subdiv or 0) < 3:
        n, m = (max(8, round(12 * _LOD)), 6) if r > 0.022 else (8, 4) if r > 0.012 else (6, 3)
        prof = [(r * math.sin(math.pi * k / m), -r * math.cos(math.pi * k / m)) for k in range(m + 1)]
        prof[0], prof[-1] = (0.0, -r), (0.0, r)
        ob = cf.lathe(prof, seg=n, color=color, name='bola')
        if scale:
            ob.data.transform(_scale(*scale))
        ob.data.transform(_tr(*B(x, y, z)))
        ob.data.update()
        return ob
    if subdiv is None or subdiv < 2:
        subdiv = 3 if r > 0.14 else 2
    return cf.sphere(r, at=B(x, y, z), color=color, subdiv=subdiv, scale=scale)


def gtube(points, r, seg=0, color=STEEL, cap=True, sub=4):
    """Tubo curvo suave que pasa por los puntos (del juego)."""
    pts = [B(*p) for p in points]
    if sub > 1 and len(pts) > 2:
        pts = cf.smooth_path(pts, sub)
    rr = max(r) if isinstance(r, (list, tuple)) else r
    if isinstance(r, (list, tuple)):      # radio por punto de control → interpolado
        m = len(points) - 1
        r = [_lerp(r, i * m / (len(pts) - 1)) for i in range(len(pts))]
    return cf.sweep(pts, r, seg=sides(rr, seg), color=color, caps=cap)


def _lerp(vals, u):
    i = min(int(u), len(vals) - 2)
    return vals[i] + (vals[i + 1] - vals[i]) * (u - i)


def gring(x, y, z, R, r, axis='y', seg=0, tube_seg=0, color=STEEL):
    """Aro (toro) con su eje a lo largo de x, y o z del juego."""
    rot = {'y': (0, 0, 0), 'x': (0, 90, 0), 'z': (90, 0, 0)}[axis]
    return cf.torus(R, r, seg=sides(R, seg), tube_seg=tube_seg or (10 if r > 0.03 else 8 if r > 0.008 else 6), at=B(x, y, z), rot=rot, color=color)


def orient(ob, start, direction):
    """Gira el eje Z de Blender del objeto a `direction` (del juego) y lo lleva a `start`."""
    d = Vector(B(*direction))
    ob.rotation_mode = 'QUATERNION'
    ob.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
    ob.location = Vector(B(*start))
    return cf.bake_transform(ob)


def between(a, b, r, seg=0, color=STEEL, bev=None):
    """Cilindro entre dos puntos del juego."""
    d = Vector(b) - Vector(a)
    return orient(_round_cyl(r, d.length, seg, color, None, bev), a, tuple(d))


def lathe_along(a, b, profile, seg=0, color=WOOD, round=0.0):
    """Sólido de revolución entre a y b: `profile` [(radio, t), …] con t de 0 a 1 a lo largo."""
    d = Vector(b) - Vector(a)
    prof = [(r, t * d.length) for r, t in profile]
    if round:
        prof = cf.rounded(prof, round, 2)
    return orient(cf.lathe(prof, seg=sides(max(p[0] for p in prof), seg), color=color), a, tuple(d))


def slab_z(outline, z0, z1, color, bev=0.0, seg=1, name='silueta'):
    """Silueta [(x, y), …] del juego extruida de z0 a z1 (una chapa o herramienta vista de frente)."""
    ob = cf.prism(outline, z1 - z0, rot=(90, 0, 0), color=color, name=name)
    ob.data.transform(_tr(0, -z0, 0))
    ob.data.update()
    if bev:
        cf.bevel(ob, bev, seg, 30)
    return ob


def slab_y(outline, y0, y1, color, bev=0.0, seg=1, name='planta'):
    """Silueta en planta [(x, z), …] del juego extruida de y0 a y1 (tableros, bandejas)."""
    ob = cf.prism([(x, -z) for x, z in outline], y1 - y0, at=(0, 0, y0), color=color, name=name)
    if bev:
        cf.bevel(ob, bev, seg, 30)
    return ob


def slab_x(outline, x0, x1, color, bev=0.0, seg=1, name='perfil'):
    """Sección [(z, y), …] del juego extruida a lo largo de x."""
    # en el plano (−z, y) de Blender, visto desde +x
    pts = [(-z, y) for z, y in outline]
    if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, [*pts[1:], pts[0]])) < 0:
        pts.reverse()
    bm = bmesh.new()
    low = [bm.verts.new((x0, p, q)) for p, q in pts]
    top = [bm.verts.new((x1, p, q)) for p, q in pts]
    bm.faces.new(list(reversed(low)))
    bm.faces.new(top)
    for i in range(len(pts)):
        j = (i + 1) % len(pts)
        bm.faces.new((low[i], low[j], top[j], top[i]))
    ob = cf.paint(cf._link(name, bm), color)
    if bev:
        cf.bevel(ob, bev, seg, 30)
    return ob


def _tr(x, y, z):
    return Matrix.Translation((x, y, z))


def _scale(x, y, z):
    return Matrix.Diagonal((x, y, z, 1.0))


def rot_g(objs, axis, deg, pivot=(0, 0, 0)):
    """Gira piezas alrededor de un eje del juego ('x', 'y', 'z') que pasa por `pivot` (sentido del juego)."""
    ax = {'x': Vector((1, 0, 0)), 'y': Vector((0, 0, 1)), 'z': Vector((0, -1, 0))}[axis]
    p = Vector(B(*pivot))
    m = Matrix.Translation(p) @ Matrix.Rotation(math.radians(deg), 4, ax) @ Matrix.Translation(-p)
    for o in objs if isinstance(objs, (list, tuple)) else [objs]:
        o.data.transform(m)
        o.data.update()
    return objs


def move_g(objs, x=0, y=0, z=0):
    """Traslada piezas (coordenadas del juego)."""
    for o in objs if isinstance(objs, (list, tuple)) else [objs]:
        o.data.transform(_tr(x, -z, y))
        o.data.update()
    return objs


def scale_g(objs, k, pivot=(0, 0, 0)):
    p = Vector(B(*pivot))
    m = Matrix.Translation(p) @ Matrix.Scale(k, 4) @ Matrix.Translation(-p)
    for o in objs if isinstance(objs, (list, tuple)) else [objs]:
        o.data.transform(m)
        o.data.update()
    return objs


def deform(ob, fn):
    """Desplaza cada vértice: fn(x, y, z) del juego → (x, y, z) del juego."""
    for v in ob.data.vertices:
        x, y, z = v.co.x, v.co.z, -v.co.y
        nx, ny, nz = fn(x, y, z)
        v.co = (nx, -nz, ny)
    ob.data.update()
    return ob


def soft(ob, bev=0.03, levels=2):
    """Cojín o almohada: canto y subdivisión (bulto blando y liso)."""
    cf.bevel(ob, bev, 1, angle=30)
    m = ob.modifiers.new('blando', 'SUBSURF')
    m.levels = levels
    m.render_levels = levels
    return cf.apply_modifiers(ob)


def rivet(x, y, z, r=0.012, axis='-z', color=STEEL_DARK):
    """Remache redondo (media bola aplastada) que asoma hacia `axis`."""
    d = {'-z': (0, 0, -1), 'z': (0, 0, 1), 'x': (1, 0, 0), '-x': (-1, 0, 0), 'y': (0, 1, 0)}[axis] if isinstance(axis, str) else axis
    ob = cf.lathe([(r, 0.0), (r * 0.72, r * 0.48), (0.0, r * 0.68)], seg=6 if r < 0.03 else 8, color=color)
    return orient(ob, (x, y, z), d)


def plank(x0, y0, z0, x1, y1, z1, color, seed=1, bev=0.012, amount=0.05, grain=2, axis='x', face='y'):
    """
    Tabla con canto redondeado y vetas anchas en relieve hundido (surcos oscuros en la cara de
    arriba `y` o en la de delante `-z`), con su propio tono.
    """
    b = gbox(x0, y0, z0, x1, y1, z1, color, bev)
    cf.jitter_colors(b, amount, seed)
    out = [b]
    r = cf.rng(seed * 131 + 7)
    if face == 'y':
        a0, a1, b0, b1 = (x0, x1, z0, z1) if axis == 'x' else (z0, z1, x0, x1)
    else:
        a0, a1, b0, b1 = (x0, x1, y0, y1) if axis == 'x' else (y0, y1, x0, x1)
    L, W = a1 - a0, b1 - b0
    for k in range(grain):
        ln = L * (0.22 + 0.3 * r.random())
        c = a0 + L * 0.06 + ln / 2 + r.random() * (L * 0.88 - ln)
        w = b0 + W * (0.2 + 0.6 * (k + r.random() * 0.7) / max(1, grain))
        t = min(0.007, W * 0.05)
        n = 6
        amp = W * 0.05 * (1 if r.random() < 0.5 else -1)
        up, lo = [], []
        for i in range(n + 1):
            f = i / n
            v = w + amp * math.sin(math.pi * f)
            hw = t * math.sin(math.pi * f) ** 0.6
            up.append((c - ln / 2 + ln * f, v + hw))
            lo.append((c - ln / 2 + ln * f, v - hw))
        poly = up + lo[-2:0:-1]
        e = 0.0012
        if axis != 'x':
            poly = [(q, p) for p, q in poly]
        g = flat_y(poly, y1 + e, color) if face == 'y' else flat_z(poly, z0 - e, color)
        cf.paint(g, color, f=0.66)
        out.append(g)
    return out


def flat_y(poly, y, color):
    """Dibujo plano mirando arriba: polígono [(x, z), …] a la altura y."""
    bm = bmesh.new()
    f = bm.faces.new([bm.verts.new((p, -q, y)) for p, q in poly])
    f.normal_update()
    if f.normal.z < 0:
        f.normal_flip()
    return cf.paint(cf._link('dibujo', bm), color)


def flat_z(poly, z, color):
    """Dibujo plano mirando al frente (−z): polígono [(x, y), …] en el plano z."""
    bm = bmesh.new()
    f = bm.faces.new([bm.verts.new((p, -z, q)) for p, q in poly])
    f.normal_update()
    if f.normal.y < 0:
        f.normal_flip()
    return cf.paint(cf._link('dibujo', bm), color)


def circle(cx, cy, r, n=10, a0=0.0):
    return [(cx + r * math.cos(a0 + 2 * math.pi * k / n), cy + r * math.sin(a0 + 2 * math.pi * k / n)) for k in range(n)]


def cord(points, R, color='#e6c684', color2='#c99e58', twist=0.16, step=8, sub=1, cap=True):
    """
    Cabo colchado barato: UNA malla con sección de tres lóbulos que gira a lo largo de la línea (los
    cordones y sus surcos son geometría; un cordón va algo más oscuro). Puntos del juego.
    """
    pts = [Vector(B(*p)) for p in points]
    if sub > 1:
        pts = [Vector(p) for p in cf.smooth_path(pts, sub)]
    L = [0.0]
    for a, b in zip(pts, pts[1:]):
        L.append(L[-1] + (b - a).length)
    n = max(3, int(L[-1] / (twist / step)) + 1)
    res, j = [], 0
    for i in range(n):
        s = L[-1] * i / (n - 1)
        while j < len(L) - 2 and L[j + 1] < s:
            j += 1
        res.append(pts[j].lerp(pts[j + 1], (s - L[j]) / max(1e-9, L[j + 1] - L[j])))
    ref = Vector((0, 0, 1)) if abs((res[1] - res[0]).normalized().z) < 0.9 else Vector((1, 0, 0))
    bm = bmesh.new()
    rings = []
    nrm = None
    for i, p in enumerate(res):
        t = (res[min(n - 1, i + 1)] - res[max(0, i - 1)]).normalized()
        nrm = (ref - t * ref.dot(t)).normalized() if nrm is None else (nrm - t * nrm.dot(t)).normalized()
        b = t.cross(nrm)
        ph = 2 * math.pi * (L[-1] * i / (n - 1)) / twist
        ring = []
        for k in range(12):
            q = R * (0.7, 0.96, 1.08, 0.96)[k % 4]
            a = ph + 2 * math.pi * (k // 4) / 3 + (0, 0.42, 1.047, 1.675)[k % 4]
            ring.append(bm.verts.new(p + nrm * (math.cos(a) * q) + b * (math.sin(a) * q)))
        rings.append(ring)
    dark = []
    for a, b in zip(rings, rings[1:]):
        for k in range(12):
            m = (k + 1) % 12
            f = bm.faces.new((a[k], a[m], b[m], b[k]))
            if k < 4:
                dark.append(f)
    if cap:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    keys = {tuple(round(c, 5) for c in f.calc_center_median()) for f in dark}
    ob = cf.paint(cf._link('cabo', bm), color)
    return cf.paint(ob, color2, lambda p: tuple(round(c, 5) for c in p.center) in keys)


def coil_pts(x, y, z, R0, R1, turns, rise=0.0, axis='y', n=28, a0=0.0):
    """Línea en espiral (rollos de cabo), en el plano perpendicular a `axis`."""
    out = []
    m = int(turns * n)
    for i in range(m + 1):
        t = i / m
        a = a0 + t * turns * 2 * math.pi
        r = R0 + (R1 - R0) * t
        u, v = r * math.cos(a), r * math.sin(a)
        out.append((x + u, y + rise * t, z + v) if axis == 'y' else (x + u, y + v, z + rise * t))
    return out
