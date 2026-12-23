"""
Iconos 3D de la categoría «equipo» (estilo «juguete»): martillo, llave_inglesa, gancho, cana, cubo,
vendaje, botiquin, abrigo, semilla_hortaliza y semilla_lino.

Modelos SOLO para los iconos (no los usa el juego): proporciones de juguete (mangos gruesos,
cabezas grandes), más segmentos y biseles, y los detalles en GEOMETRÍA (estrías, costuras,
cordones, relieves), nunca en caras pintadas. Cada constructor crea el objeto en la escena actual
con Z arriba, apoyado en z = 0 y centrado; no renderiza. La pose de presentación va en ICONS (la
aplica el estudio, scripts/blender/icons/studio.py, sin tocar cámara ni luces).

Prueba rápida (Python de Blender, con scripts/blender e icons/ en sys.path):
    npm run icons -- --preview --threads 2 martillo gancho      # o, desde Python:
    studio.render_icon(construir, 'x.png', pose=pose, threads=2, preview=True)
"""
import math
import os
import sys

_BLENDER = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _BLENDER not in sys.path:
    sys.path.insert(0, _BLENDER)

import bpy  # noqa: E402  (primero: con bpy como módulo, bmesh y mathutils existen tras importarlo)
import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import cf  # noqa: E402

# ---------------------------------------------------------------- colores (sRGB; el estudio satura ×1,3)
STEEL = '#9aa8b4'
STEEL_DARK = '#5d6d7e'
STEEL_LIGHT = '#dfe5ea'
WOOD = '#c08552'
WOOD_DARK = '#8f5b33'
RUBBER = '#2f3140'
RED = '#e0453b'
RED_DARK = '#a8282f'
WHITE = '#f7f4ec'
ROPE = '#e2c17c'
ROPE_DARK = '#cfa65f'
BRASS = '#e3b448'
LEAF = '#69bd45'
STEM = '#4e9a37'


# ================================================================ ayudas de geometría

def _link(name, bm):
    return cf._link(name, bm)


def _xform(objs, M):
    """Aplica la matriz M a los vértices de varias mallas."""
    for o in objs if isinstance(objs, (list, tuple)) else [objs]:
        o.data.transform(M)
        o.data.update()
    return objs


def _rot(axis, deg):
    return Matrix.Rotation(math.radians(deg), 4, axis)


def _frames(pts, up=(0, 0, 1)):
    """Marcos (tangente, normal, binormal) por transporte paralelo a lo largo de una polilínea."""
    n = len(pts)
    tans = [(pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized() for i in range(n)]
    ref = Vector(up)
    if abs(ref.dot(tans[0])) > 0.95:
        ref = Vector((1, 0, 0)) if abs(tans[0].x) < 0.9 else Vector((0, 1, 0))
    nrm = (ref - tans[0] * ref.dot(tans[0])).normalized()
    out = []
    for t in tans:
        nrm = (nrm - t * nrm.dot(t)).normalized()
        out.append((t, nrm, t.cross(nrm)))
    return out


def _tube(points, radii, seg=16, color=STEEL, caps=(True, True), up=(0, 0, 1), phase=0.0, name='tubo'):
    """Tubo de sección elíptica por `points` (radio por punto: número o (rx, ry); rx va hacia `up`)."""
    pts = [Vector(p) for p in points]
    rad = [(r, r) if isinstance(r, (int, float)) else r for r in radii]
    if len(rad) == 1:
        rad = rad * len(pts)
    bm = bmesh.new()
    rings = []
    for p, (t, nrm, b), (rx, ry) in zip(pts, _frames(pts, up), rad):
        ring = []
        for k in range(seg):
            a = phase + 2 * math.pi * k / seg
            ring.append(bm.verts.new(p + nrm * (math.cos(a) * rx) + b * (math.sin(a) * ry)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        a, b = rings[i], rings[i + 1]
        for k in range(seg):
            k2 = (k + 1) % seg
            bm.faces.new((a[k], a[k2], b[k2], b[k]))
    if caps[0]:
        bm.faces.new(list(reversed(rings[0])))
    if caps[1]:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf.paint(_link(name, bm), color)


def _lathe_on(profile, p0, axis, seg=32, color=STEEL, name='torno'):
    """Sólido de revolución con el perfil [(radio, t), …] a lo largo del eje que sale de p0."""
    ob = cf.lathe(profile, seg=seg, color=color, name=name)
    q = Vector((0, 0, 1)).rotation_difference(Vector(axis).normalized())
    _xform(ob, Matrix.Translation(Vector(p0)) @ q.to_matrix().to_4x4())
    return ob


def _rbox(size, at, r, color, seg=3, base=True, name='caja'):
    """Caja de cantos redondeados (bisel real de `r`)."""
    ob = cf.box(size, at=at, color=color, base=base, name=name)
    return cf.bevel(ob, r, seg, 30)


def _slab(outline, thickness, color, y=0.0, bevel=0.0, seg=3, name='perfil'):
    """Silueta 2D [(x, z), …] en el plano XZ (de cara a la cámara), extruida en Y y centrada en `y`."""
    ob = cf.prism(outline, thickness, rot=(90, 0, 0), color=color, name=name)
    _xform(ob, Matrix.Translation((0, y + thickness / 2, 0)))
    if bevel:
        cf.bevel(ob, bevel, seg, 30)
    return ob


def _ellipsoid(radii, M=None, color=STEEL, subdiv=3, name='elipsoide'):
    ob = cf.sphere(1.0, color=color, subdiv=subdiv, scale=radii, name=name)
    if M is not None:
        _xform(ob, M)
    return ob


def _cut(ob, cutter):
    """Resta booleana (agujeros de verdad); el corte toma el color del cortador."""
    m = ob.modifiers.new('corte', 'BOOLEAN')
    m.operation = 'DIFFERENCE'
    m.object = cutter
    try:
        m.solver = 'EXACT'
    except TypeError:
        pass
    cf.apply_modifiers(ob)
    bpy.data.objects.remove(cutter, do_unlink=True)
    return ob


def _rope(center, R, color=ROPE, color2=ROPE_DARK, twist=0.26, strands=3, seg=10, name='cabo'):
    """Cabo colchado: `strands` cordones helicoidales alrededor de la línea `center` (radio total R).
    Los surcos entre cordones se leen por la geometría (AO), no por pintura."""
    pts = [Vector(p) for p in center]
    # Remuestreo uniforme por longitud de arco (cordones regulares).
    L = [0.0]
    for a, b in zip(pts, pts[1:]):
        L.append(L[-1] + (b - a).length)
    step = twist / 14.0
    n = max(2, int(L[-1] / step) + 1)
    res, j = [], 0
    for i in range(n):
        s = L[-1] * i / (n - 1)
        while j < len(L) - 2 and L[j + 1] < s:
            j += 1
        u = (s - L[j]) / max(1e-9, L[j + 1] - L[j])
        res.append(pts[j].lerp(pts[j + 1], u))
    fr = _frames(res)
    out = []
    for k in range(strands):
        sp = []
        for i, (p, (t, nrm, b)) in enumerate(zip(res, fr)):
            s = L[-1] * i / (n - 1)
            a = 2 * math.pi * s / twist + 2 * math.pi * k / strands
            sp.append(p + (nrm * math.cos(a) + b * math.sin(a)) * R * 0.42)
        out.append(_tube(sp, [R * 0.62], seg=seg, color=color if k % 3 else color2, name=f'{name}_{k}'))
    return out


def _leaf(L, w, t, color=LEAF, name='hoja'):
    """Hoja de juguete: silueta de almendra (en XZ, base en el origen y punta en +X) con grosor."""
    n = 14
    up = [(L * i / n, w * math.sin(math.pi * i / n) ** 0.85 * (1 - 0.25 * i / n)) for i in range(n + 1)]
    lo = [(x, -z) for x, z in up[-2:0:-1]]
    ob = _slab(up + lo, t, color, bevel=t * 0.45, seg=3, name=name)
    return ob


# ================================================================ herramientas

def martillo():
    """Martillo de carpintero de juguete: mango gordo de madera con empuñadura roja estriada,
    cabeza de acero grande con boca redonda (−X) y uña partida y curva (+X)."""
    handle = cf.lathe([(0.0, 0.0), (0.06, 0.0), (0.078, 0.018), (0.082, 0.05), (0.079, 0.3), (0.074, 0.55), (0.07, 0.8), (0.0, 0.82)],
                      seg=32, color=WOOD, name='mango')
    prof = [(0.0, -0.01), (0.07, -0.01), (0.092, 0.008), (0.097, 0.03)]
    for i in range(4):
        z = 0.07 + i * 0.062
        prof += [(0.095, z - 0.022), (0.104, z - 0.008), (0.104, z + 0.008), (0.095, z + 0.022)]
    prof += [(0.094, 0.3), (0.088, 0.33), (0.0, 0.33)]
    grip = cf.lathe(prof, seg=32, color=RED, name='puño')
    eye = _rbox((0.24, 0.21, 0.27), (0, 0, 0.725), 0.04, STEEL, seg=4, name='ojo')
    face = cf.lathe([(0.0, 0.08), (0.088, 0.08), (0.09, 0.19), (0.108, 0.24), (0.126, 0.262), (0.128, 0.345), (0.118, 0.37), (0.0, 0.372)],
                    seg=40, rot=(0, -90, 0), at=(0, 0, 0.86), color=STEEL, name='boca')
    cf.paint(face, STEEL_LIGHT, lambda p: p.normal.x < -0.9)
    claws = []
    for sy in (-1, 1):
        pts = [(0.05, sy * 0.034, 0.895), (0.16, sy * 0.036, 0.91), (0.26, sy * 0.041, 0.898), (0.345, sy * 0.048, 0.862),
               (0.4, sy * 0.055, 0.805), (0.425, sy * 0.06, 0.748), (0.43, sy * 0.062, 0.728)]
        radii = [(0.078, 0.046), (0.074, 0.045), (0.064, 0.041), (0.052, 0.036), (0.038, 0.029), (0.02, 0.018), (0.006, 0.006)]
        claws.append(_tube(pts, radii, seg=18, color=STEEL, up=(0, 0, 1), name='uña'))
    wedge = cf.cylinder(0.062, 0.014, seg=28, at=(0, 0, 0.985), color=WOOD_DARK, name='cuña')   # testa del mango
    return [handle, grip, eye, face, *claws, wedge]


def _wrench_outline(cz=0.8, R=0.25, hw=0.088, zb=0.77):
    a0 = math.degrees(math.acos(hw / R))
    start, end = 180 - a0, 360 + a0
    n = 44
    pts = []
    for i in range(n + 1):
        a = math.radians(start + (end - start) * i / n)
        pts.append((R * math.cos(a), cz + R * math.sin(a)))
    pts += [(hw, zb + 0.022), (hw - 0.022, zb), (-hw + 0.022, zb), (-hw, zb + 0.022)]
    return pts


def llave_inglesa():
    """Llave inglesa de juguete: cabeza grande con la boca abierta arriba, sinfín estriado,
    barra plana y empuñadura roja con agujero de colgar (agujero de verdad)."""
    head = _slab(_wrench_outline(), 0.11, STEEL, bevel=0.026, seg=3, name='cabeza')
    bar = _rbox((0.15, 0.085, 0.5), (0, 0, 0.22), 0.03, STEEL, seg=3, name='barra')
    prof = [(0.0, 0.0), (0.052, 0.0)]
    for i in range(7):
        t = 0.01 + i * 0.022
        prof += [(0.052, t), (0.062, t + 0.005), (0.062, t + 0.013), (0.052, t + 0.018)]
    prof += [(0.052, 0.17), (0.0, 0.17)]
    worm = cf.lathe(prof, seg=28, rot=(0, 90, 0), at=(-0.085, -0.03, 0.655), color=STEEL_DARK, name='sinfín')
    pts = [(0, 0, z) for z in (0.0, 0.012, 0.04, 0.1, 0.2, 0.3, 0.38, 0.415, 0.43)]
    radii = [(0.05, 0.032), (0.085, 0.052), (0.1, 0.062), (0.104, 0.064), (0.1, 0.062), (0.096, 0.06), (0.094, 0.058), (0.08, 0.05), (0.045, 0.032)]
    grip = _tube(pts, radii, seg=28, color=RED, up=(1, 0, 0), name='puño')
    hole = cf.cylinder(0.034, 0.4, seg=28, at=(0, 0.2, 0.09), rot=(90, 0, 0), color=RED_DARK, name='agujero')
    _cut(grip, hole)
    return [head, bar, worm, grip]


def gancho():
    """Garfio de rescate: caña de acero con argolla y collar rojo, cuatro uñas curvas con punta,
    y el cabo atado a la argolla que baja a un rollo en el suelo (cordones helicoidales)."""
    shank = cf.lathe([(0.0, 0.0), (0.07, 0.0), (0.095, 0.03), (0.1, 0.09), (0.085, 0.15), (0.052, 0.19), (0.046, 0.25), (0.044, 0.82),
                      (0.05, 0.84), (0.05, 0.87), (0.038, 0.885), (0.0, 0.89)], seg=32, color=STEEL, name='caña')
    collar = cf.lathe([(0.0, 0.0), (0.062, 0.0), (0.072, 0.012), (0.072, 0.058), (0.062, 0.07), (0.0, 0.07)], seg=32, at=(0, 0, 0.7),
                      color=RED, name='collar')
    eye = cf.torus(0.115, 0.04, seg=40, tube_seg=14, rot=(90, 0, 0), at=(0, 0, 0.98), color=STEEL, name='argolla')
    claws = []
    for k in range(4):
        phi = math.radians(-28 + 90 * k + 14)
        d = Vector((math.cos(phi), math.sin(phi), 0))
        prof = [(0.05, 0.1), (0.18, 0.065), (0.31, 0.1), (0.405, 0.21), (0.43, 0.34), (0.4, 0.45), (0.365, 0.495)]
        pts = [d * r + Vector((0, 0, z)) for r, z in prof]
        radii = [0.068, 0.064, 0.058, 0.048, 0.036, 0.02, 0.005]
        c = _tube(pts, radii, seg=18, color=STEEL, name='uña')
        cf.paint(c, STEEL_LIGHT, lambda p, tip=pts[-2]: (p.center - tip).length < 0.06)
        claws.append(c)
    # Cabo: rollo de 3 vueltas en el suelo (atrás a la izquierda) que sube hasta la argolla.
    Rr = 0.042
    cx, cy = -0.47, -0.17
    center = []
    turns = 2.25
    for i in range(int(turns * 60) + 1):
        u = i / 60
        a = -2 * math.pi * u + math.radians(200)
        r = 0.235 - 0.012 * u
        center.append((cx + r * math.cos(a), cy + r * math.sin(a), Rr + 0.062 * u))
    p0 = Vector(center[-1])
    t0 = (Vector(center[-1]) - Vector(center[-2])).normalized()
    P = [p0, p0 + t0 * 0.16 + Vector((0, 0, 0.1)), Vector((-0.4, 0.06, 0.9)), Vector((-0.1, 0.0, 0.95))]
    for i in range(1, 41):
        s = i / 40
        q = (1 - s) ** 3 * P[0] + 3 * (1 - s) ** 2 * s * P[1] + 3 * (1 - s) * s ** 2 * P[2] + s ** 3 * P[3]
        center.append(tuple(q))
    rope = _rope(center, Rr, name='cabo')
    knot = cf.torus(0.05, 0.032, seg=24, tube_seg=10, rot=(0, 90, 0), at=(-0.095, 0.0, 0.93), color=ROPE_DARK, name='nudo')
    return [shank, collar, eye, *claws, *rope, knot]


def cana():
    """Caña de pescar: puño de corcho con tacón, caña de bambú con nudos en relieve y la punta algo
    doblada, carrete redondo de cara a la cámara con manivela, y el sedal con su boya roja y blanca."""
    ang = math.radians(52)
    u = Vector((math.cos(ang), 0, math.sin(ang)))
    nrm = Vector((math.sin(ang), 0, -math.cos(ang)))        # «debajo» de la caña (abajo a la derecha)
    B = Vector((-0.52, 0.0, 0.07))
    at = lambda s: B + u * s  # noqa: E731
    parts = []
    parts.append(_lathe_on([(0.0, -0.04), (0.06, -0.04), (0.082, -0.015), (0.084, 0.03), (0.0, 0.03)], B, u, color=RUBBER, name='tacón'))
    cork = [(0.0, 0.03), (0.075, 0.03)]
    for i in range(5):
        s = 0.045 + i * 0.058
        cork += [(0.075, s), (0.08, s + 0.012), (0.08, s + 0.046), (0.075, s + 0.058)]
    cork += [(0.065, 0.35), (0.0, 0.35)]
    parts.append(_lathe_on(cork, B, u, color='#d19a5c', name='corcho'))
    parts.append(_lathe_on([(0.0, 0.34), (0.062, 0.34), (0.07, 0.35), (0.07, 0.44), (0.058, 0.455), (0.0, 0.455)], B, u, color=STEEL, name='portacarrete'))
    # Caña ahusada que se curva un poco hacia abajo al final.
    blank = []
    radii = []
    s0, s1 = 0.44, 1.2
    n = 40
    p = at(s0)
    d = u.copy()
    for i in range(n + 1):
        f = i / n
        blank.append(p.copy())
        radii.append(0.05 + (0.024 - 0.05) * f)
        bend = math.radians(-24) * (f ** 2.2) / n * 2.6
        d = (Matrix.Rotation(-bend, 3, 'Y') @ d).normalized() if i else d
        p = p + d * (s1 - s0) / n
    tip = blank[-1]
    parts.append(_tube(blank, radii, seg=20, color='#e7bd6b', name='caña'))
    fr = _frames([Vector(q) for q in blank])
    for i in (8, 17, 26, 34):
        t, nn, b = fr[i]
        ring = cf.torus(radii[i] + 0.005, 0.012, seg=24, tube_seg=8, color='#b8823e', name='nudo')
        _xform(ring, Matrix.Translation(blank[i]) @ t.to_track_quat('Z', 'Y').to_matrix().to_4x4())
        parts.append(ring)
    tipring = cf.torus(0.02, 0.008, seg=20, tube_seg=8, color=STEEL_LIGHT, name='puntera')
    td = (blank[-1] - blank[-2]).normalized()
    _xform(tipring, Matrix.Translation(tip + td * 0.012) @ td.to_track_quat('Z', 'Y').to_matrix().to_4x4())
    parts.append(tipring)
    # Carrete redondo colgando de la caña, con la cara hacia la cámara (−Y).
    c0 = at(0.395) + nrm * 0.2
    parts.append(_tube([at(0.395) + nrm * 0.03, c0 - nrm * 0.07], [(0.03, 0.022)], seg=12, color=STEEL_DARK, up=(0, 1, 0), name='pie'))
    drum = cf.lathe([(0.0, -0.06), (0.15, -0.06), (0.168, -0.042), (0.168, 0.042), (0.15, 0.06), (0.0, 0.06)], seg=40,
                    rot=(90, 0, 0), at=tuple(c0), color=RED, name='carrete')
    plate = cf.lathe([(0.0, 0.0), (0.118, 0.0), (0.118, 0.014), (0.108, 0.024), (0.0, 0.024)], seg=40, rot=(90, 0, 0),
                     at=(c0.x, c0.y - 0.058, c0.z), color=STEEL_LIGHT, name='tapa')
    hub = cf.cylinder(0.04, 0.035, seg=24, rot=(90, 0, 0), at=(c0.x, c0.y - 0.072, c0.z), color=STEEL_DARK, name='eje')
    arm_end = c0 + Vector((0.09, 0, -0.09))
    arm = _tube([Vector((c0.x, c0.y - 0.095, c0.z)), Vector((arm_end.x, c0.y - 0.095, arm_end.z))], [(0.022, 0.014)], seg=12,
                color=STEEL_DARK, up=(0, 1, 0), name='manivela')
    knob = cf.lathe([(0.0, 0.0), (0.032, 0.0), (0.036, 0.022), (0.032, 0.07), (0.0, 0.072)], seg=20, rot=(90, 0, 0),
                    at=(arm_end.x, c0.y - 0.095, arm_end.z), color=RUBBER, name='pomo')
    parts += [drum, plate, hub, arm, knob]
    # Sedal desde la punta hasta la boya (que descansa en el suelo).
    bob = Vector((tip.x + 0.03, 0.0, 0.11))
    line = [tip + Vector((0, 0, -0.01)), tip.lerp(bob, 0.5) + Vector((0.025, 0, 0)), bob + Vector((0, 0, 0.12))]
    parts.append(_tube(line, [0.011], seg=10, color=WHITE, name='sedal'))
    top = cf.lathe([(0.0, 0.0), (0.11, 0.0), (0.104, 0.045), (0.078, 0.085), (0.04, 0.104), (0.0, 0.108)], seg=36, at=tuple(bob), color=RED, name='boya')
    bot = cf.lathe([(0.0, -0.108), (0.04, -0.104), (0.078, -0.085), (0.104, -0.045), (0.11, 0.0), (0.0, 0.0)], seg=36, at=tuple(bob), color=WHITE, name='boya2')
    stick = cf.cylinder(0.016, 0.08, seg=12, at=(bob.x, bob.y, bob.z + 0.1), color=RED, name='antena')
    parts += [top, bot, stick]
    return parts


def cubo():
    """Cubo de chapa galvanizada (vacío: se ve el fondo oscuro), con dos nervios, borde
    enrollado, orejas remachadas y asa de alambre con empuñadura de madera."""
    H, rb, rt, th = 0.62, 0.33, 0.45, 0.024
    rz = lambda z: rb + (rt - rb) * z / H  # noqa: E731
    prof = [(0.0, 0.0), (rb - 0.04, 0.0), (rb - 0.004, 0.012), (rz(0.03), 0.03)]
    for zc in (0.19, 0.41):
        prof += [(rz(zc - 0.032), zc - 0.032), (rz(zc) + 0.02, zc - 0.012), (rz(zc) + 0.02, zc + 0.012), (rz(zc + 0.032), zc + 0.032)]
    prof += [(rz(H), H), (rz(H) - th, H), (rz(0.07) - th, 0.07), (rz(0.07) - th - 0.03, 0.05), (0.0, 0.05)]
    body = cf.lathe(prof, seg=56, color='#a3b3c2', name='cuerpo')
    cf.paint(body, '#728394', lambda p: Vector((p.center.x, p.center.y, 0)).length < rz(p.center.z) - th * 0.5 and p.center.z > 0.06)
    cf.paint(body, '#5e6a77', lambda p: p.center.z < 0.06 and p.normal.z > 0.5)
    rim = cf.torus(rz(H) - th * 0.4, 0.032, seg=56, tube_seg=14, at=(0, 0, H), color='#d9e0e6', name='borde')
    parts = [body, rim]
    ze = 0.5
    for sx in (-1, 1):
        ear = _rbox((0.04, 0.1, 0.12), (sx * (rz(ze) + 0.012), 0, ze - 0.06), 0.016, '#c3ccd4', seg=2, name='oreja')
        rivet = cf.lathe([(0.0, 0.0), (0.028, 0.0), (0.024, 0.014), (0.0, 0.02)], seg=20, rot=(0, sx * 90, 0),
                         at=(sx * (rz(ze) + 0.03), 0, ze), color=STEEL_DARK, name='remache')
        parts += [ear, rivet]
    tilt = math.radians(24)
    Rw, Hh = rz(ze) + 0.035, 0.44
    wire = []
    for i in range(49):
        a = math.pi * i / 48
        zl = Hh * math.sin(a)
        wire.append((Rw * math.cos(a), zl * math.sin(tilt), ze + zl * math.cos(tilt)))
    parts.append(_tube(wire, [0.018], seg=12, color=STEEL_DARK, name='asa'))
    apex = Vector(wire[24])
    grip = cf.lathe([(0.0, 0.0), (0.03, 0.0), (0.045, 0.02), (0.048, 0.13), (0.045, 0.24), (0.03, 0.26), (0.0, 0.26)], seg=28,
                    rot=(0, 90, 0), at=(apex.x - 0.13, apex.y, apex.z), color=WOOD, name='empuñadura')
    parts.append(grip)
    return parts


def vendaje():
    """Venda enrollada: rollo blanco con las vueltas en relieve en las tapas, canutillo de cartón,
    hilo rojo en los bordes y el extremo desenrollado sobre el suelo."""
    R, W, rc = 0.3, 0.36, 0.085
    prof = [(rc, -W / 2)]
    n = 6
    for i in range(n):
        r0 = rc + (R - 0.02 - rc) * i / n
        r1 = rc + (R - 0.02 - rc) * (i + 1) / n
        prof += [(r0 + 0.006, -W / 2 - 0.008), (r1 - 0.006, -W / 2 - 0.008), (r1, -W / 2)]
    prof += [(R - 0.006, -W / 2 + 0.004), (R, -W / 2 + 0.016), (R, W / 2 - 0.016), (R - 0.006, W / 2 - 0.004)]
    for i in range(n, 0, -1):
        r1 = rc + (R - 0.02 - rc) * i / n
        r0 = rc + (R - 0.02 - rc) * (i - 1) / n
        prof += [(r1, W / 2), (r1 - 0.006, W / 2 + 0.008), (r0 + 0.006, W / 2 + 0.008)]
    prof += [(rc, W / 2)]
    roll = cf.lathe(prof, seg=56, rot=(0, 90, 0), at=(0, 0, R), color=WHITE, name='rollo')
    core = cf.lathe([(rc + 0.004, -W / 2 - 0.012), (rc - 0.022, -W / 2 - 0.012), (rc - 0.022, W / 2 + 0.012), (rc + 0.004, W / 2 + 0.012)],
                    seg=40, rot=(0, 90, 0), at=(0, 0, R), color='#c99a5e', name='canutillo')
    parts = [roll, core]
    for sx in (-1, 1):
        parts.append(cf.torus(R + 0.001, 0.011, seg=56, tube_seg=8, rot=(0, 90, 0), at=(sx * (W / 2 - 0.045), 0, R), color=RED, name='hilo'))
    pts = [(0, 0.06, 0.014), (0, -0.06, 0.014), (0, -0.2, 0.014), (0, -0.34, 0.015), (0, -0.46, 0.02), (0, -0.54, 0.035), (0, -0.585, 0.06)]
    tail = _tube(pts, [(W / 2 - 0.012, 0.014)], seg=20, color=WHITE, up=(1, 0, 0), name='extremo')
    parts.append(tail)
    for sx in (-1, 1):
        edge = [(sx * (W / 2 - 0.045), y, z + 0.012) for _, y, z in pts[1:]]
        parts.append(_tube(edge, [(0.008, 0.006)], seg=8, color=RED, up=(0, 0, 1), name='hilo2'))
    return parts


def botiquin():
    """Botiquín rojo de juguete: caja y tapa redondeadas con la junta en hueco, cruz blanca en
    relieve, cierres metálicos y asa negra."""
    W, D, Hb, Hl, gap = 0.9, 0.46, 0.44, 0.19, 0.014
    base = _rbox((W, D, Hb), (0, 0, 0), 0.075, RED, seg=4, name='caja')
    lid = _rbox((W, D, Hl), (0, 0, Hb + gap), 0.075, RED, seg=4, name='tapa')
    core = cf.box((W - 0.1, D - 0.1, 0.12), at=(0, 0, Hb - 0.05), color=RED_DARK, name='junta')
    yf = -D / 2
    zc = 0.225
    crossh = _rbox((0.3, 0.05, 0.1), (0, yf - 0.006, zc), 0.02, WHITE, seg=3, base=False, name='cruz')
    crossv = _rbox((0.1, 0.05, 0.3), (0, yf - 0.006, zc), 0.02, WHITE, seg=3, base=False, name='cruz2')
    parts = [base, lid, core, crossh, crossv]
    for sx in (-1, 1):
        parts.append(_rbox((0.075, 0.035, 0.11), (sx * 0.3, yf - 0.004, Hb + gap / 2), 0.012, STEEL_LIGHT, seg=2, base=False, name='cierre'))
    top = Hb + gap + Hl
    for sx in (-1, 1):
        parts.append(_rbox((0.07, 0.09, 0.04), (sx * 0.16, 0, top - 0.01), 0.012, RUBBER, seg=2, name='anclaje'))
    handle = _tube([(-0.16, 0, top + 0.01), (-0.15, 0, top + 0.08), (-0.11, 0, top + 0.115), (0.11, 0, top + 0.115), (0.15, 0, top + 0.08),
                    (0.16, 0, top + 0.01)], [(0.03, 0.04)], seg=16, color=RUBBER, up=(0, 0, 1), name='asa')
    parts.append(handle)
    return parts


# ================================================================ ropa y semillas

def abrigo():
    """Abrigo de lona de juguete, de frente: cuerpo acolchado, mangas caídas con puño, cuello
    vuelto con solapas en relieve, botones de latón y bolsillos con tapeta."""
    GREEN, DARK = '#4b8254', '#33603b'
    T = 0.24
    outline = [(-0.3, 0.0), (0.3, 0.0), (0.315, 0.5), (0.3, 0.84), (0.21, 0.94), (0.095, 0.975), (0.0, 0.79),
               (-0.095, 0.975), (-0.21, 0.94), (-0.3, 0.84), (-0.315, 0.5)]
    body = _slab(outline, T, GREEN, bevel=0.06, seg=4, name='cuerpo')
    parts = [body]
    yf = -T / 2
    for sx in (-1, 1):
        sl = [(sx * 0.25, 0.0, 0.85), (sx * 0.34, -0.005, 0.79), (sx * 0.4, -0.01, 0.62), (sx * 0.425, -0.015, 0.42), (sx * 0.435, -0.02, 0.2)]
        parts.append(_tube(sl, [0.1, 0.112, 0.108, 0.104, 0.1], seg=24, color=GREEN, name='manga'))
        parts.append(_tube([(sx * 0.435, -0.02, 0.225), (sx * 0.438, -0.021, 0.17), (sx * 0.44, -0.022, 0.135)],
                           [0.112, 0.112, 0.1], seg=24, color=DARK, name='puño'))
        lap = [(sx * 0.005, 0.6), (sx * 0.17, 0.78), (sx * 0.215, 0.925), (sx * 0.105, 0.965)]
        parts.append(_slab(lap, 0.035, DARK, y=yf - 0.012, bevel=0.012, seg=2, name='solapa'))
        parts.append(_rbox((0.17, 0.035, 0.07), (sx * 0.165, yf - 0.01, 0.3), 0.014, DARK, seg=2, base=False, name='bolsillo'))
    collar = _tube([(-0.22, 0.01, 0.92), (-0.12, 0.03, 0.99), (0.0, 0.045, 1.01), (0.12, 0.03, 0.99), (0.22, 0.01, 0.92)],
                   [(0.055, 0.04)], seg=16, color=DARK, up=(0, 0, 1), name='cuello')
    parts.append(collar)
    parts.append(_rbox((0.03, 0.03, 0.58), (0.0, yf - 0.004, 0.02), 0.01, DARK, seg=2, name='tapeta'))
    for z in (0.47, 0.32, 0.17):
        parts.append(cf.lathe([(0.0, 0.0), (0.042, 0.0), (0.045, 0.012), (0.038, 0.026), (0.0, 0.03)], seg=24, rot=(90, 0, 0),
                              at=(0.0, yf - 0.012, z), color=BRASS, name='botón'))
    return parts


def _saco(prof, color, squash=0.86, ruffle=0.12, neck_z=0.56, seg=56, name='saco'):
    ob = cf.lathe(prof, seg=seg, color=color, name=name)
    for v in ob.data.vertices:
        a = math.atan2(v.co.y, v.co.x)
        if v.co.z > neck_z + 0.02:
            k = 1 + ruffle * math.sin(a * 7)
            v.co.x *= k
            v.co.y *= k
        else:
            v.co.y *= squash
    ob.data.update()
    return ob


def _seed(at, r, color, yaw=0.0):
    M = Matrix.Translation(at) @ _rot('Z', yaw)
    return _ellipsoid((r * 1.4, r, r * 0.75), M, color=color, subdiv=2, name='semilla')


def semilla_hortaliza():
    """Saquito de arpillera panzudo, atado con cordel, con un brote verde de dos hojas grandes que
    sale de la boca, entre semillas claras."""
    r = 0.43
    prof = [(0.0, 0.0), (0.6 * r, 0.0), (0.9 * r, 0.035), (r, 0.15), (0.98 * r, 0.29), (0.83 * r, 0.42), (0.6 * r, 0.51), (0.43 * r, 0.555),
            (0.47 * r, 0.585), (0.66 * r, 0.64), (0.74 * r, 0.68), (0.6 * r, 0.675), (0.0, 0.625)]
    sack = _saco(prof, '#c99358', name='saco')
    tie = cf.torus(0.192, 0.03, seg=40, tube_seg=10, at=(0, 0, 0.555), color=ROPE, name='cordel')
    _xform(tie, Matrix.Diagonal((1.0, 0.88, 1.0, 1.0)))
    ends = [_tube([(-0.07, -0.15, 0.55), (-0.12, -0.2, 0.48), (-0.135, -0.215, 0.4)], [0.022], seg=10, color=ROPE, name='cabo'),
            _tube([(-0.02, -0.158, 0.55), (0.0, -0.22, 0.49), (0.02, -0.235, 0.42)], [0.022], seg=10, color=ROPE, name='cabo2')]
    stem = _tube([(0.0, 0.0, 0.58), (0.0, -0.01, 0.72), (0.015, -0.02, 0.84), (0.02, -0.025, 0.9)], [0.042, 0.04, 0.037, 0.034],
                 seg=16, color=STEM, name='tallo')
    la = _leaf(0.36, 0.145, 0.05, name='hoja')
    _xform(la, Matrix.Translation((0.02, -0.025, 0.9)) @ _rot('Z', 180 + 15) @ _rot('Y', -26))
    lb = _leaf(0.4, 0.155, 0.05, name='hoja2')
    _xform(lb, Matrix.Translation((0.02, -0.025, 0.9)) @ _rot('Z', -12) @ _rot('Y', -32))
    seeds = [_seed(Vector((0.14 * math.cos(a), 0.12 * math.sin(a), 0.632)), 0.036, '#f0d59a', math.degrees(a) + 90) for a in
             (math.radians(x) for x in (200, 250, 300, 340, 30))]
    return [sack, tie, *ends, stem, la, lb, *seeds]


def _flax(at, k=1.0, tilt=-32, roll=0.0):
    """Flor de lino: cinco pétalos azules redondos y el centro amarillo, de cara a la cámara (plano
    XZ, normal −Y) e inclinada hacia arriba `tilt` grados."""
    parts = []
    for i in range(5):
        a = 90 + 72 * i
        M = _rot('Y', -a) @ Matrix.Translation((0.128 * k, 0, 0))
        parts.append(_ellipsoid((0.122 * k, 0.032 * k, 0.094 * k), M, color='#5b93e8', name='pétalo'))
    parts.append(_ellipsoid((0.06 * k, 0.045 * k, 0.06 * k), Matrix.Translation((0, -0.025 * k, 0)), color='#f3c43f', name='centro'))
    _xform(parts, Matrix.Translation(at) @ _rot('Z', roll) @ _rot('X', tilt))
    return parts


def semilla_lino():
    """Bolsita de lino claro atada con cinta azul y lazo, con dos flores de lino azules de cinco
    pétalos (centro amarillo) y hojitas finas; semillas de lino marrones en la boca."""
    prof = [(0.0, 0.0), (0.27, 0.0), (0.335, 0.03), (0.36, 0.12), (0.36, 0.33), (0.335, 0.45), (0.25, 0.53), (0.185, 0.565),
            (0.215, 0.59), (0.29, 0.65), (0.31, 0.69), (0.245, 0.685), (0.0, 0.64)]
    sack = _saco(prof, '#efe4cb', squash=0.8, ruffle=0.1, neck_z=0.565, name='bolsa')
    BLUE = '#3f7fd0'
    ribbon = cf.torus(0.188, 0.032, seg=40, tube_seg=10, at=(0, 0, 0.565), color=BLUE, name='cinta')
    _xform(ribbon, Matrix.Diagonal((1.0, 0.8, 1.0, 1.0)))
    bow = []
    for sx in (-1, 1):
        loop = cf.torus(0.075, 0.026, seg=24, tube_seg=8, rot=(90, 0, 0), color=BLUE, name='lazo')
        _xform(loop, Matrix.Translation((sx * 0.085, -0.17, 0.57)) @ _rot('Y', sx * 25) @ Matrix.Diagonal((1.3, 1.0, 0.8, 1.0)))
        bow.append(loop)
        bow.append(_tube([(sx * 0.01, -0.17, 0.555), (sx * 0.065, -0.19, 0.48), (sx * 0.09, -0.195, 0.4)], [(0.036, 0.012)], seg=10,
                         color=BLUE, up=(1, 0, 0), name='cinta2'))
    knot = _ellipsoid((0.038, 0.032, 0.038), Matrix.Translation((0, -0.175, 0.568)), color=BLUE, name='nudo')
    stem = _tube([(0.03, 0.0, 0.6), (0.04, -0.01, 0.72), (0.05, -0.03, 0.83), (0.055, -0.05, 0.9)], [0.024, 0.022, 0.02, 0.018],
                 seg=14, color=STEM, name='tallo')
    stem2 = _tube([(-0.02, 0.0, 0.6), (-0.06, -0.01, 0.68), (-0.14, -0.02, 0.74), (-0.21, -0.035, 0.77)], [0.022, 0.02, 0.018, 0.016],
                  seg=14, color=STEM, name='tallo2')
    leaves = []
    for M in (Matrix.Translation((0.04, -0.015, 0.74)) @ _rot('Y', -42),
              Matrix.Translation((-0.08, -0.012, 0.69)) @ _rot('Z', 180) @ _rot('Y', -55)):
        lf = _leaf(0.17, 0.042, 0.028, color=LEAF, name='hojita')
        _xform(lf, M)
        leaves.append(lf)
    flower = _flax(Vector((0.06, -0.07, 0.93)), 1.0, -32, -6)
    flower2 = _flax(Vector((-0.23, -0.05, 0.79)), 0.64, -36, 18)
    seeds = [_seed(Vector((0.14 * math.cos(a), 0.11 * math.sin(a), 0.645)), 0.032, '#9a6232', math.degrees(a) + 90) for a in
             (math.radians(x) for x in (200, 250, 300, 340, 30))]
    return [sack, ribbon, *bow, knot, stem, stem2, *leaves, *flower, *flower2, *seeds]


# ================================================================ catálogo
# id → (constructor, pose de presentación [(eje, grados), …], estilo propio opcional)

ICONS = {
    'martillo': (martillo, [('Y', -40)]),
    'llave_inglesa': (llave_inglesa, [('Y', 40)]),
    'gancho': (gancho, [('Z', 0)]),
    'cana': (cana, [('Z', 0)]),
    'cubo': (cubo, [('Z', 0)]),
    'vendaje': (vendaje, [('Z', 35)]),
    'botiquin': (botiquin, [('Z', -8)]),
    'abrigo': (abrigo, [('Z', -18)]),
    'semilla_hortaliza': (semilla_hortaliza, [('Z', -10)]),
    'semilla_lino': (semilla_lino, [('Z', -10)]),
}
