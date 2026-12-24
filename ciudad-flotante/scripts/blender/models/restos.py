"""
RESTOS FLOTANTES que se recogen con el gancho (DebrisKind del juego): 8 tipos × 3 variantes,
modelos `resto_<tipo>_<v>` (v = 0, 1, 2; el juego elige la variante con id % 3).

Convención propia de este archivo (además de las de cf.py): mientras se modela, la superficie del
agua es z = 0 y lo que queda por debajo va sumergido; al terminar, el modelo se sube LIFT = 1 m para
que todo quede por encima de z = 0 (base apoyada, como pide el manifiesto). El juego lo vuelve a
bajar con DEBRIS_LIFT (src/render/ship/debrisModels.ts). Blender (x, y, z) → juego (x, z, −y).
Los restos giran sobre sí mismos en el agua: no tienen frente.

Medidas que respetan las del procedimental: radio en planta ≈ DEBRIS_RADIUS del tipo (tablones 1.3,
barril 0.65, caja 0.6, restos 1.1, red 1.3, bidón 0.45, cofre 0.85, balsa 2.0) y la cubierta de la
balsa a +0.2 m sobre el agua (ahí se sientan los náufragos que saludan).
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

import cf
import juguete as J

LIFT = 1.0

MAX_TRIS = 3000

# Colores vivos y cálidos: tienen que saltar a la vista sobre el turquesa del mar.
WOOD = '#dd9b4c'
WOOD_D = '#a9632d'
WOOD_OLD = '#c9843f'
BARREL = '#cf7a34'
BARREL_D = '#8f4c20'
ROPE = '#f0cf8d'
IRON = '#46586c'
STEEL = '#a9b9c6'
RUST = '#dd6b30'
RUST_D = '#a94c24'
ALGA = '#62b03e'
ALGA_D = '#3f8a36'
BUOY = '#ff6a2b'
WHITE = '#fbf5e8'
TARP = '#e8483c'  # roja: una azul se pierde sobre el turquesa
CHEST = '#b9532a'
CHEST_D = '#7f351b'
GOLD = '#ffd03c'
BRASS = '#f5bf3c'
RED = '#e4443a'
BLUE = '#2b86dd'
CORK = '#dda866'


# ---------------------------------------------------------------- utilidades

def deform(ob, fn):
    """Desplaza cada vértice: fn(Vector) → (x, y, z)."""
    for v in ob.data.vertices:
        v.co = Vector(fn(v.co.copy()))
    ob.data.update()
    return ob


def two_sided(ob, grosor=0.03):
    """Da grosor de verdad a una lámina (lonas, velas, chapas): por los dos lados y con canto."""
    m = ob.modifiers.new('grosor', 'SOLIDIFY')
    m.thickness = grosor
    m.offset = 0
    return cf.apply_modifiers(ob)


def grid(nx, ny, sx, sy, fn=None, color=WOOD, name='rejilla'):
    """Rejilla de nx × ny cuadriláteros en XY (centrada) con las caras hacia +Z; fn(x, y) → (x, y, z)."""
    bm = bmesh.new()
    vs = []
    for i in range(nx + 1):
        row = []
        for j in range(ny + 1):
            x = -sx / 2 + sx * i / nx
            y = -sy / 2 + sy * j / ny
            row.append(bm.verts.new(fn(x, y) if fn else (x, y, 0)))
        vs.append(row)
    for i in range(nx):
        for j in range(ny):
            bm.faces.new((vs[i][j], vs[i + 1][j], vs[i + 1][j + 1], vs[i][j + 1]))
    return cf.paint(cf._link(name, bm), color)


def lattice(nx, ny, sx, sy, bar, fn, color=ROPE, name='red'):
    """Malla de cuerda: rejilla con un agujero en cada celda (marco de ancho `bar`), deformada con fn."""
    bm = bmesh.new()
    vs = [[bm.verts.new((-sx / 2 + sx * i / nx, -sy / 2 + sy * j / ny, 0)) for j in range(ny + 1)] for i in range(nx + 1)]
    faces = [bm.faces.new((vs[i][j], vs[i + 1][j], vs[i + 1][j + 1], vs[i][j + 1])) for i in range(nx) for j in range(ny)]
    bm.normal_update()  # sin normales, el inset no sabe hacia dónde encoger
    bmesh.ops.inset_individual(bm, faces=faces, thickness=bar, depth=0)
    bmesh.ops.delete(bm, geom=faces, context='FACES')
    for v in bm.verts:
        v.co = Vector(fn(v.co.x, v.co.y))
    bm.normal_update()
    for f in bm.faces:
        if f.normal.z < 0:
            f.normal_flip()
    ob = cf.paint(cf._link(name, bm), color)
    return two_sided(ob, 0.045)      # cuerda gorda, no una cinta de papel


def plank(length, width=0.22, thick=0.06, at=(0, 0, 0), rot=(0, 0, 0), color=WOOD, f=1.0, broken=(False, False), seed=0, bev=True):
    """Tablón gordo de cantos redondos (extruido en Z, centrado en su grosor), con dos vetas gruesas en
    relieve; `broken` astilla un extremo."""
    r = cf.rng(seed)
    thick = max(thick, 0.085)
    hl, hw = length / 2, width / 2
    pts = []
    if broken[1]:
        pts += [(hl - 0.05 - r.random() * 0.1, -hw), (hl, -hw * 0.3), (hl - 0.14 - r.random() * 0.06, hw * 0.35), (hl - 0.04, hw)]
    else:
        pts += [(hl, -hw), (hl, hw)]
    if broken[0]:
        pts += [(-hl + 0.06 + r.random() * 0.1, hw), (-hl, hw * 0.15), (-hl + 0.12, -hw * 0.45), (-hl + 0.03, -hw)]
    else:
        pts += [(-hl, hw), (-hl, -hw)]
    ob = cf.prism(pts, thick, color=color)
    deform(ob, lambda c: (c.x, c.y, c.z - thick / 2))
    cf.paint(ob, color, f=f)
    cf.paint(ob, '#f0c27c', lambda p: abs(p.normal.x) > 0.6)
    cf.bevel(ob, 0.024 if bev else 0.016, 2 if bev else 1, 30)
    parts = [ob]
    if bev:
        for k in range(2):
            ln = length * (0.45 + 0.2 * r.random())
            parts.append(cf.box((ln, 0.014, 0.012), at=((r.random() - 0.5) * (length - ln - 0.3), (k - 0.5) * width * 0.42, thick / 2), color=color, base=False))
            cf.paint(parts[-1], color, f=f * 0.55)
    ob = cf.join(parts, 'tablon')
    cf.jitter_colors(ob, 0.1, seed=seed + 11)
    ob.rotation_euler = [math.radians(a) for a in rot]
    ob.location = at
    return cf.bake_transform(ob)


def nail(x, y, z, r=0.026):
    """Cabeza redonda de clavo o remache."""
    return cf.lathe([(0.0, 0.0), (r, 0.0), (r * 0.8, r * 0.5), (0.0, r * 0.75)], seg=10, at=(x, y, z - 0.006), color=IRON)


def lashing(x, half_y, half_z, zc=0.0, r=0.022, color=ROPE, seed=0, vueltas=2):
    """Vueltas de cuerda gorda alrededor de un fardo (sección superelipse en el plano YZ)."""
    r = r * 1.45
    out = []
    n = 16
    for k in range(vueltas):
        pts = []
        for i in range(n + 1):
            a = 2 * math.pi * i / n + math.pi / 8
            c, s = math.cos(a), math.sin(a)
            y = (half_y + r * 0.7) * math.copysign(abs(c) ** 0.4, c)
            z = zc + (half_z + r * 0.7) * math.copysign(abs(s) ** 0.4, s)
            pts.append((x + (k - (vueltas - 1) / 2) * r * 1.9 + 0.012 * math.sin(a + seed), y, z))
        out.append(cf.sweep(pts, r, seg=8, color=color if k % 2 == 0 else '#dcb268', caps=False))
    return cf.join(out, 'atadura')


def strand(points, r=0.02, color=ALGA, seed=0):
    """Alga o cabo suelto: tubo gordo y redondo por una curva suave."""
    return cf.sweep(cf.smooth_path(points, 2), r * 1.5, seg=7, color=color)


def wavy(p0, p1, n=7, amp=0.05, lift=0.0, seed=0):
    """Polilínea ondulada de p0 a p1 (algas, cabos que se hunden)."""
    r = cf.rng(seed)
    out = []
    for i in range(n + 1):
        t = i / n
        x = p0[0] + (p1[0] - p0[0]) * t
        y = p0[1] + (p1[1] - p0[1]) * t
        z = p0[2] + (p1[2] - p0[2]) * t + math.sin(t * math.pi) * lift
        dx, dy = p1[1] - p0[1], -(p1[0] - p0[0])
        ln = math.hypot(dx, dy) or 1
        w = math.sin(t * 9 + seed) * amp + (r.random() - 0.5) * amp * 0.4
        out.append((x + dx / ln * w, y + dy / ln * w, z))
    return out


def float_ball(r, at, color=BUOY, seg=20):
    """Boya redonda de dos colores, con su argolla arriba."""
    r *= 1.12
    n = 10
    prof = [(r * math.sin(math.pi * i / n), -r * math.cos(math.pi * i / n)) for i in range(n + 1)]
    prof[0], prof[-1] = (0.0, -r), (0.0, r)
    otro = WHITE if color != WHITE else RED
    ob = cf.lathe(prof, seg=seg, color=color)
    cf.paint(ob, otro, lambda p: abs(p.center.z) < r * 0.32)
    eye = cf.torus(r * 0.2, r * 0.075, seg=12, tube_seg=6, at=(0, 0, r * 1.1), rot=(90, 0, 0), color=IRON)
    ob = cf.join([ob, eye], 'boya')
    ob.data.transform(Matrix.Translation(at) @ Matrix.Rotation(math.radians(18), 4, 'X') @ Matrix.Rotation(math.radians(-14), 4, 'Y'))
    return ob


def cork(at, rot=(0, 0, 0), color=CORK, length=0.16, r=0.06):
    """Corcho de red gordito, de cantos redondos."""
    h = length / 2
    ob = cf.lathe([(0.0, -h), (r * 0.7, -h), (r, -h * 0.65), (r, h * 0.65), (r * 0.7, h), (0.0, h)], seg=12, color=color)
    ob.rotation_euler = [math.radians(a) for a in rot]
    ob.location = at
    return cf.bake_transform(ob)


def finish_debris(parts, name):
    """Une las piezas, sube el conjunto LIFT (agua a z = LIFT) y lo deja listo."""
    ob = J.limpia(cf.join(parts, name))
    J.aligera(ob, MAX_TRIS)
    J.limpia(ob)
    ob.location = (0, 0, LIFT)
    cf.finish(ob, name)
    lo = min(v.co.z for v in ob.data.vertices)
    assert lo >= -1e-4, f'{name}: baja más de {LIFT} m bajo el agua ({lo - LIFT:.2f})'
    return ob


def rbox(size, at=(0, 0, 0), color=WOOD, r=0.02, seg=2, rot=(0, 0, 0), base=True):
    """Caja de cantos redondeados."""
    return cf.bevel(cf.box(size, at=at, color=color, rot=rot, base=base), r, seg, 30)


def tilt(objs, rx=0.0, ry=0.0, rz=0.0, at=(0, 0, 0)):
    """Gira un grupo de piezas ya colocadas (grados) alrededor de `at`."""
    m = Matrix.Translation(Vector(at)) @ Matrix.Rotation(math.radians(rz), 4, 'Z') @ Matrix.Rotation(math.radians(ry), 4, 'Y') @ Matrix.Rotation(math.radians(rx), 4, 'X') @ Matrix.Translation(-Vector(at))
    for o in objs:
        cf.bake_transform(o)
        o.data.transform(m)
    return objs


# ---------------------------------------------------------------- tablones

def tablones_0():
    """Fardo de tablones: cuatro abajo y dos cruzados encima, dos vueltas de cuerda y clavos."""
    parts = []
    lens = [2.2, 1.9, 2.3, 2.05]
    for i, ln in enumerate(lens):
        y = (i - 1.5) * 0.24
        parts.append(plank(ln, 0.22, 0.06, at=((i % 2 - 0.5) * 0.12, y, -0.02), color=WOOD, f=0.85 + 0.07 * (i % 3), broken=(i == 1, i == 3), seed=i + 1))
    parts.append(plank(1.7, 0.2, 0.05, at=(0.15, 0.08, 0.035), rot=(0, 0, 7), color=WOOD_D, broken=(False, True), seed=7))
    parts.append(plank(1.45, 0.2, 0.05, at=(-0.2, -0.18, 0.035), rot=(0, 0, -5), color=WOOD_OLD, broken=(True, False), seed=8))
    for x, s in ((-0.62, 1), (0.58, 2)):
        parts.append(lashing(x, 0.5, 0.075, zc=0.005, seed=s))
    # Cabo suelto y algas que cuelgan
    parts.append(strand(wavy((0.6, 0.52, 0.02), (1.1, 0.95, -0.12), n=6, amp=0.04, seed=3), 0.018, ROPE))
    parts.append(strand(wavy((-0.9, -0.4, 0.02), (-1.15, -0.75, -0.08), n=5, amp=0.03, seed=4), 0.016, ALGA))
    for x in (-0.55, 0.3, 0.75):
        for y in (0.03, 0.13):
            parts.append(nail(x + 0.15, y, 0.058))
    return finish_debris(parts, 'resto_tablones_0')


def tablones_1():
    """Palé roto: cinco tablas clavadas sobre dos travesaños, una partida; cabo con un corcho."""
    parts = []
    for i in range(5):
        y = (i - 2) * 0.25
        ln = 2.1 if i != 3 else 1.25
        x0 = 0.0 if i != 3 else -0.42
        parts.append(plank(ln, 0.2, 0.045, at=(x0, y, 0.045), color=WOOD, f=0.82 + 0.05 * ((i * 7) % 4), broken=(False, i == 3), seed=20 + i))
    for x in (-0.7, 0.65):
        b = cf.box((0.14, 1.3, 0.1), at=(x, 0, -0.08), color=WOOD_D)
        cf.bevel(b, 0.01)
        cf.jitter_colors(b, 0.06, seed=int(x * 10) + 30)
        parts.append(b)
        for i in range(5):
            if i == 3 and x > 0:
                continue
            parts.append(nail(x, (i - 2) * 0.25, 0.073))
    # Tabla suelta medio hundida en diagonal
    parts.append(plank(1.2, 0.18, 0.045, at=(0.55, 0.6, 0.0), rot=(14, -8, 32), color=WOOD_OLD, broken=(True, False), seed=27))
    rope = wavy((-0.85, -0.55, 0.06), (-1.15, -0.95, -0.02), n=5, amp=0.03, seed=5)
    parts.append(strand(rope, 0.018, ROPE))
    parts.append(cork((-1.17, -0.98, 0.0), rot=(0, 90, 40)))
    return finish_debris(parts, 'resto_tablones_1')


def tablones_2():
    """Tres tablones largos con una riostra en diagonal, atados por el centro y con algas."""
    parts = []
    for i, (ln, y) in enumerate(((2.35, -0.27), (2.1, 0.0), (2.25, 0.27))):
        parts.append(plank(ln, 0.24, 0.07, at=(0.05 * (i - 1), y, -0.015), color=WOOD_OLD if i == 1 else WOOD, f=0.9, broken=(i == 2, i == 0), seed=40 + i))
    parts.append(plank(1.5, 0.16, 0.05, at=(0.1, 0.0, 0.045), rot=(0, 0, 24), color=WOOD_D, seed=44))
    for x, y in ((-0.48, -0.18), (0.66, 0.24)):
        parts.append(nail(x, y, 0.074))
    parts.append(lashing(0.05, 0.42, 0.065, zc=0.01, seed=6))
    parts.append(strand(wavy((-0.95, 0.35, 0.04), (-0.2, 0.5, 0.0), n=6, amp=0.04, seed=8), 0.02, ALGA))
    parts.append(strand(wavy((0.4, -0.38, 0.04), (1.05, -0.62, -0.06), n=6, amp=0.05, seed=9), 0.018, ALGA_D))
    return finish_debris(parts, 'resto_tablones_2')


# ---------------------------------------------------------------- barril

def staves(n=12, lados=3, cortes=None, tapa=True, h=0.9):
    """Cuerpo de barril panzudo con las duelas marcadas (surco entre cada dos) en dos tonos de madera.
    `cortes`: cuánto le falta a cada duela por arriba (barril roto, hueco)."""
    zs = [0.0, 0.03, 0.14, 0.3, 0.45, 0.6, 0.76, h - 0.03, h]
    rad = lambda z: 0.27 + 0.075 * (1 - ((z - 0.45) / 0.45) ** 2)  # noqa: E731
    m = n * lados
    bm = bmesh.new()
    lay_ = bm.faces.layers.int.new('q')      # antes de crear caras: después las invalidaría
    ids = {'fuera': 0, 'canto': 100, 'dentro': 200, 'tapa': 300}

    def anillo(z, dr, baja=None):
        out = []
        for k in range(m):
            a = 2 * math.pi * k / m
            zz = z
            if baja is not None:
                zz = z - baja[(k // lados) % n] * max(0.0, (z - 0.45) / 0.45)
            rr = rad(zz) - (0.016 if k % lados == 0 else 0.0) + dr
            out.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), zz)))
        return out
    R = [anillo(z, -0.02 if i in (0, len(zs) - 1) else 0.0, cortes) for i, z in enumerate(zs)]
    inn = [anillo(z, -0.055, cortes) for z in ((h - 0.0, 0.05) if cortes else (h - 0.0, h - 0.05))]
    base = [anillo(z, -0.055) for z in (0.0, 0.05)]
    tiras = [(a, b, 'fuera') for a, b in zip(R, R[1:])] + [(R[-1], inn[0], 'canto'), (inn[0], inn[1], 'dentro'), (base[0], R[0], 'canto'), (base[1], base[0], 'dentro')]
    for a, b, q in tiras:
        for k in range(m):
            bm.faces.new((a[k], a[(k + 1) % m], b[(k + 1) % m], b[k]))[lay_] = ids[q] + k // lados
    for borde in (inn[1], list(reversed(base[1]))):
        bm.faces.new(borde)[lay_] = ids['tapa']
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = cf._link('duelas', bm)
    q = [d.value for d in ob.data.attributes['q'].data]
    ob.data.attributes.remove(ob.data.attributes['q'])
    cf.paint(ob, BARREL)
    cf.paint(ob, '#bd6829', lambda p: q[p.index] < 100 and q[p.index] % 2 == 1)
    cf.paint(ob, '#e8a860', lambda p: 100 <= q[p.index] < 200)
    cf.paint(ob, BARREL_D if cortes else '#c98343', lambda p: q[p.index] >= 200)
    return ob


def hoop(z, color=IRON, w=0.034, extra=0.0, rot=(0, 0, 0)):
    """Fleje de hierro gordo y redondeado a la altura z del barril."""
    r = 0.27 + 0.075 * (1 - ((z - 0.45) / 0.45) ** 2) + extra
    return cf.lathe([(r - 0.012, z - w), (r + 0.012, z - w), (r + 0.024, z - w * 0.55), (r + 0.024, z + w * 0.55), (r + 0.012, z + w), (r - 0.012, z + w)], seg=28, color=color, rot=rot)


def rivet(a, z, color='#8fa3b5'):
    """Remache de un fleje en el ángulo `a` (grados)."""
    r = 0.27 + 0.075 * (1 - ((z - 0.45) / 0.45) ** 2) + 0.02
    ob = cf.sphere(0.02, color=color, subdiv=1, scale=(1, 1, 1))
    ob.data.transform(Matrix.Translation((r * math.cos(math.radians(a)), r * math.sin(math.radians(a)), z)))
    return ob


def barrel_parts(seed=0):
    """Barril de pie (eje Z de 0 a 0.9): duelas, cuatro flejes con remaches y el tapón."""
    parts = [staves()]
    for z in (0.1, 0.29, 0.61, 0.8):
        parts.append(hoop(z))
    for z in (0.29, 0.61):
        parts += [rivet(a, z) for a in (30, 150, 270)]
    bung = cf.lathe([(0.0, 0.0), (0.05, 0.0), (0.05, 0.03), (0.04, 0.045), (0.0, 0.045)], seg=12, at=(0, 0.33, 0.45), rot=(-90, 0, 0), color='#f0c27c')
    parts.append(bung)
    return parts


def dent(ob, center, radius, depth):
    """Abolladura: hunde los vértices cercanos a `center` hacia el eje del barril."""
    c = Vector(center)

    def fn(co):
        d = (co - c).length
        if d >= radius:
            return co
        axis = Vector((0, 0, co.z))
        n = (co - axis)
        if n.length < 1e-6:
            return co
        k = depth * (1 - d / radius) ** 1.5
        return co - n.normalized() * k
    return deform(ob, fn)


def lay(parts, rx=0.0, ry=90.0, rz=0.0, z=0.0, cx=0.45):
    """Tumba un barril de pie (eje Z, 0..0.9) a lo largo de X con el centro en (0, 0, z)."""
    for o in parts:
        cf.bake_transform(o)
        o.data.transform(Matrix.Translation((0, 0, -cx)))
        o.data.transform(Matrix.Rotation(math.radians(rz), 4, 'Z') @ Matrix.Rotation(math.radians(ry), 4, 'Y') @ Matrix.Rotation(math.radians(rx), 4, 'X'))
        o.data.transform(Matrix.Translation((0, 0, z)))
    return parts


def barril_0():
    """Barril tumbado, con sus flejes, el tapón arriba y un mechón de algas."""
    parts = barrel_parts()
    lay(parts, rx=20, z=0.02)
    parts.append(strand(wavy((-0.2, -0.12, 0.34), (0.16, -0.36, 0.1), n=5, amp=0.03, seed=2), 0.022, ALGA))
    return finish_debris(parts, 'resto_barril_0')


def barril_1():
    """Barril reventado: duelas rotas a distintas alturas y el interior a la vista, con una suelta."""
    r = cf.rng(61)
    parts = [staves(cortes=[r.random() * 0.3 for _ in range(12)])]
    for z in (0.1, 0.29, 0.52):
        parts.append(hoop(z))
    parts += [rivet(a, 0.29) for a in (30, 150, 270)]
    lay(parts, rx=-25, ry=96, z=0.02)
    parts.append(plank(0.75, 0.13, 0.05, at=(0.1, 0.46, 0.02), rot=(0, 6, 18), color=BARREL, seed=63))
    return finish_debris(parts, 'resto_barril_1')


def barril_2():
    """Barril de pie, flotando con la tapa al aire, con una vuelta de cuerda y un corcho atado."""
    parts = barrel_parts()
    for k in range(2):
        parts.append(cf.torus(0.352, 0.026, seg=28, tube_seg=8, at=(0, 0, 0.42 + 0.05 * k), color=ROPE if k else '#dcb268'))
    for o in parts:
        o.data.transform(Matrix.Translation((0, 0, -0.62)))
    tilt(parts, rx=9, ry=-6)
    parts.append(strand(wavy((0.33, 0.1, -0.18), (0.5, 0.3, -0.02), n=4, amp=0.03, lift=0.08, seed=7), 0.02, ROPE))
    parts.append(cork((0.5, 0.3, 0.02), rot=(0, 90, 30), color=BUOY, length=0.18, r=0.075))
    return finish_debris(parts, 'resto_barril_2')


# ---------------------------------------------------------------- caja

def crate_parts(s=0.76, h=0.7, seed=0, open_top=False, missing=()):
    """Caja de listones de juguete (base en z = 0): marco gordo de cantos redondos, tablas en dos tonos,
    una riostra en diagonal por cara y clavos."""
    parts = []
    t = 0.095
    hs = s / 2
    M = '#b56a2f'
    for x in (-hs + t / 2, hs - t / 2):
        for y in (-hs + t / 2, hs - t / 2):
            parts.append(rbox((t, t, h), at=(x, y, 0), color=M, r=0.022))
    for z in (-0.006, h - t + 0.006):
        for y in (-hs + t / 2 - 0.008, hs - t / 2 + 0.008):
            parts.append(rbox((s + 0.02, t, t), at=(0, y, z), color=M, r=0.022))
        for x in (-hs + t / 2 - 0.008, hs - t / 2 + 0.008):
            parts.append(rbox((t, s - 2 * t + 0.03, t), at=(x, 0, z), color=M, r=0.022, seg=1))
    n = 3
    sl = (h - 2 * t) / n
    tonos = (WOOD, '#e8ac5e', '#d28f41')
    for side in range(4):
        for i in range(n):
            z = t + i * sl + 0.005
            size, at = ((s - t, 0.04, sl - 0.01), (0, (-1 if side == 0 else 1) * (hs - 0.045), z)) if side < 2 else ((0.04, s - t, sl - 0.01), ((-1 if side == 2 else 1) * (hs - 0.045), 0, z))
            parts.append(rbox(size, at=at, color=tonos[(i + side + seed) % 3], r=0.012, seg=1))
        # Riostra en diagonal
        ang = math.degrees(math.atan2(h - 2 * t, s - 2 * t))
        ln = math.hypot(h - 2 * t, s - 2 * t) * 0.97
        b = rbox((ln, 0.045, 0.085), color=M, r=0.014, seg=1, base=False)
        b.data.transform(Matrix.Rotation(math.radians(90 * side), 4, 'Z') @ Matrix.Translation((0, -hs + 0.022, h / 2)) @ Matrix.Rotation(math.radians(ang), 4, 'Y'))
        parts.append(b)
    if not open_top:
        for i in range(4):
            if i in missing:
                continue
            y = -hs + t + (i + 0.5) * (s - 2 * t) / 4
            parts.append(rbox((s - t, (s - 2 * t) / 4 - 0.012, 0.045), at=(0, y, h - 0.045), color=tonos[(i + seed) % 3], r=0.012, seg=1))
    for x in (-1, 1):
        for y in (-1, 1):
            parts.append(nail(x * (hs - t / 2), y * (hs - t / 2), h + 0.006))
    parts.append(cf.box((s - 2 * t, s - 2 * t, 0.03), at=(0, 0, 0.03), color=WOOD_D))
    return parts


def caja_0():
    """Caja de listones con una lona roja por encima, atada con cuerda; un pico de lona en el agua."""
    s, h = 0.76, 0.7
    parts = crate_parts(s, h, seed=80)
    hs = s / 2 + 0.03

    def drape(x, y):
        # Arriba plana; por los lados +y y +x cae con pliegues; por −y se queda corta.
        z = h + 0.055 + 0.012 * math.sin(x * 17) * math.cos(y * 13)
        ox, oy = x, y
        if y > hs:
            d = y - hs
            oy = hs + 0.02 + 0.03 * math.sin(x * 14)
            z = h + 0.05 - d * 1.4
            ox = x
        if x > hs:
            d = x - hs
            ox = hs + 0.02 + 0.03 * math.sin(y * 12)
            z = min(z, h + 0.05 - d * 1.4)
        return (ox, oy, max(z, h * 0.3 + 0.08 * math.sin(x * 9)))
    tarp = grid(10, 10, s + 0.5, s + 0.5, lambda x, y: drape(x + 0.12, y + 0.12), color=TARP, name='lona')
    cf.jitter_colors(tarp, 0.1, seed=81)
    parts.append(two_sided(tarp))
    for x in (-0.18, 0.2):
        parts.append(lashing(x, hs + 0.02, h / 2 + 0.05, zc=h / 2, r=0.017, seed=int(x * 100), vueltas=1))
    tilt(parts, rx=7, ry=-5, at=(0, 0, 0))
    for o in parts:
        o.data.transform(Matrix.Translation((0, 0, -0.44)))
    return finish_debris(parts, 'resto_caja_0')


def caja_1():
    """Caja reventada: faltan dos tablas de la tapa, otra levantada, y asoman botellas y paja."""
    s, h = 0.76, 0.7
    parts = crate_parts(s, h, seed=90, missing=(1, 2))
    lifted = rbox((s - 0.06, 0.15, 0.045), at=(0.05, 0, 0), color=WOOD, rot=(0, 0, 8), r=0.014, seg=1)
    lifted.rotation_euler = (math.radians(-35), 0, 0)
    lifted.location = (0, 0.02, h + 0.02)
    parts.append(cf.bake_transform(lifted))
        # Paja y botellas dentro
    straw = cf.box((s - 0.14, s - 0.14, 0.05), at=(0, 0, h - 0.17), color=BRASS)
    deform(straw, lambda c: (c.x, c.y, c.z + 0.025 * math.sin(c.x * 20 + c.y * 13)))
    parts.append(straw)
    for i, (x, y) in enumerate(((-0.14, -0.05), (0.05, 0.08), (0.18, -0.06))):
        bt = cf.lathe([(0.0, 0.0), (0.05, 0.0), (0.06, 0.02), (0.06, 0.16), (0.03, 0.24), (0.034, 0.26), (0.034, 0.3), (0.0, 0.3)], seg=14, color='#3fae5a' if i != 1 else '#e4443a', at=(x, y, h - 0.22))
        bt.rotation_euler = (math.radians(12 * (i - 1)), math.radians(10), 0)
        parts.append(cf.bake_transform(bt))
    tilt(parts, rx=-10, ry=6)
    for o in parts:
        o.data.transform(Matrix.Translation((0, 0, -0.42)))
    return finish_debris(parts, 'resto_caja_1')


def caja_2():
    """Caja de carga cerrada, escorada, con una franja pintada, cantoneras y algas."""
    s, h = 0.76, 0.7
    parts = crate_parts(s, h, seed=100)
    hs = s / 2
    # Sello rojo y blanco en relieve en dos costados
    parts.append(cf.lathe([(0.0, 0.0), (0.13, 0.0), (0.13, 0.02), (0.115, 0.032), (0.0, 0.032)], seg=24, rot=(90, 0, 0), at=(0, -hs - 0.004, 0.35), color=RED))
    parts.append(cf.lathe([(0.0, 0.0), (0.13, 0.0), (0.13, 0.02), (0.115, 0.032), (0.0, 0.032)], seg=24, rot=(0, 90, 0), at=(hs + 0.004, 0, 0.35), color=RED))
    parts.append(cf.lathe([(0.0, 0.0), (0.07, 0.0), (0.06, 0.015), (0.0, 0.015)], seg=20, rot=(90, 0, 0), at=(0, -hs - 0.03, 0.35), color=WHITE))
    parts.append(cf.lathe([(0.0, 0.0), (0.07, 0.0), (0.06, 0.015), (0.0, 0.015)], seg=20, rot=(0, 90, 0), at=(hs + 0.03, 0, 0.35), color=WHITE))
    # Cantoneras de chapa en las esquinas de arriba
    for x in (-1, 1):
        for y in (-1, 1):
            parts.append(rbox((0.13, 0.13, 0.13), at=(x * (hs - 0.05), y * (hs - 0.05), h - 0.11), color=IRON, r=0.025, seg=1))
    tilt(parts, rx=14, ry=-11, rz=20)
    for o in parts:
        o.data.transform(Matrix.Translation((0, 0, -0.45)))
    return finish_debris(parts, 'resto_caja_2')


# ---------------------------------------------------------------- restos metálicos

def corrugated(sx, sy, nx, ny, amp, waves, twist=0.0, bend=0.0, color=RUST, seed=0):
    """Chapa ondulada (ondas a lo largo de X), retorcida `twist` grados de punta a punta y doblada."""
    def fn(x, y):
        z = amp * math.sin(y / sy * 2 * math.pi * waves)
        a = math.radians(twist) * (x / sx)
        yy, zz = y * math.cos(a) - z * math.sin(a), y * math.sin(a) + z * math.cos(a)
        zz += bend * (x / sx) ** 2 * 4
        return (x, yy, zz)
    ob = grid(nx, ny, sx, sy, fn, color=color, name='chapa')
    cf.jitter_colors(ob, 0.08, seed=seed)
    return two_sided(ob)


def pipe(points, r=0.07, color=IRON, seed=0):
    ob = cf.sweep(cf.smooth_path(points, 5), r, seg=14, color=color)
    return cf.jitter_colors(ob, 0.06, seed=seed)


def restos_0():
    """Chapa ondulada retorcida y oxidada, con un tubo doblado con brida y un bidoncillo."""
    parts = [corrugated(1.7, 0.95, 16, 24, 0.045, 4, twist=35, bend=0.12, seed=1)]
    tilt(parts, rx=6, rz=-15)
    parts.append(pipe([(-0.75, 0.55, -0.05), (-0.25, 0.42, 0.07), (0.25, 0.5, 0.06), (0.55, 0.78, -0.02)], 0.06, seed=2))
    parts.append(cf.bevel(cf.cylinder(0.125, 0.05, seg=20, at=(0.55, 0.78, -0.02), rot=(0, 90, 50), color=RED), 0.012, 2, 30))
    for i in range(4):
        a = i * math.pi / 2 + 0.4
        parts.append(cf.sphere(0.022, subdiv=1, at=(0.59, 0.8 + 0.08 * math.cos(a), -0.02 + 0.08 * math.sin(a)), color=RUST_D))
    return finish_debris(parts, 'resto_restos_0')


def gear(r, teeth, h, color=STEEL, at=(0, 0, 0), rot=(0, 0, 0)):
    """Engranaje: prisma con dientes y cubo."""
    pts = []
    for i in range(teeth):
        a0 = 2 * math.pi * i / teeth
        da = 2 * math.pi / teeth
        for f, rr in ((0.0, r), (0.18, r + 0.07), (0.5, r + 0.07), (0.68, r)):
            a = a0 + f * da
            pts.append((rr * math.cos(a), rr * math.sin(a)))
    ob = cf.prism(pts, h, color=color, at=at, rot=rot)
    cf.bevel(ob, 0.012, 1, 40)
    return ob


def restos_1():
    """Engranaje grande sobre una plancha, con un trozo de cadena que se hunde."""
    plate = rbox((1.25, 0.8, 0.07), at=(-0.1, 0.05, -0.07), color=RUST, rot=(4, -3, 12), r=0.025)
    cf.jitter_colors(plate, 0.08, seed=3)
    parts_ = [nail(x, y, 0.02 + (x + 0.1) * 0.05, r=0.035) for x, y in ((-0.62, 0.3), (-0.5, -0.38), (0.45, -0.18), (0.3, 0.47))]
    parts = [plate, *parts_]
    parts.append(gear(0.3, 10, 0.07, at=(-0.25, -0.05, 0.02), rot=(4, -3, 0)))
    parts.append(cf.cylinder(0.09, 0.14, seg=20, at=(-0.25, -0.05, 0.03), color=IRON))
    parts.append(gear(0.16, 8, 0.07, color=BRASS, at=(0.32, 0.25, 0.02), rot=(-8, 18, 0)))
    # Cadena: eslabones alternos hacia el agua
    for i in range(6):
        x = 0.25 + i * 0.105
        z = 0.02 - i * 0.05
        rot = (90, 0, 0) if i % 2 == 0 else (0, 0, 0)
        ln = cf.torus(0.055, 0.02, seg=14, tube_seg=7, at=(x, -0.28 - i * 0.03, z), rot=rot, color=IRON)
        deform(ln, lambda c, x=x: (x + (c.x - x) * 1.35, c.y, c.z))
        parts.append(ln)
    parts.append(pipe([(-0.7, 0.35, 0.0), (-0.95, 0.6, -0.12)], 0.045, color=RUST, seed=4))
    return finish_debris(parts, 'resto_restos_1')


def restos_2():
    """Trozo de casco: chapa curvada con remaches, un ojo de buey y un tramo de barandilla doblado."""
    def fn(x, y):
        return (x, y, 0.18 * math.cos(y * 1.6) - 0.16 + 0.03 * math.sin(x * 3))
    plate = grid(14, 12, 1.6, 1.1, fn, color='#2f6fc4', name='casco')
    cf.paint(plate, WHITE, lambda p: p.center.y < -0.25)
    cf.paint(plate, RED, lambda p: p.center.y < -0.42)
    cf.jitter_colors(plate, 0.08, seed=5)
    two_sided(plate, 0.05)
    parts = [plate]
    # Remaches
    for x in (-0.55, -0.15, 0.25, 0.62):
        parts.append(nail(x, -0.16, fn(x, -0.16)[2] + 0.028, r=0.035))
    # Ojo de buey
    port = cf.torus(0.17, 0.045, seg=28, tube_seg=10, at=(0.15, 0.12, 0.045), color=BRASS)
    glass = cf.cylinder(0.16, 0.02, seg=24, at=(0.15, 0.12, 0.035), color='#8fdcf2')
    parts += [port, glass]
    # Barandilla doblada
    rail = [(-0.75, 0.42, 0.0), (-0.65, 0.48, 0.32), (-0.2, 0.52, 0.38), (0.2, 0.6, 0.25), (0.45, 0.78, 0.05)]
    parts.append(cf.sweep(cf.smooth_path(rail, 5), 0.034, seg=12, color=WHITE))
    parts.append(cf.tube([(-0.2, 0.52, 0.38), (-0.2, 0.47, 0.0)], 0.028, seg=10, color=WHITE))
    tilt(parts, rx=-5, rz=25)
    return finish_debris(parts, 'resto_restos_2')


# ---------------------------------------------------------------- red

def net_fn(seed, sx, sy, lumps):
    r = cf.rng(seed)
    ph = [r.random() * 6 for _ in range(4)]

    def fn(x, y):
        # Malla arrugada: se desplaza en planta y se abomba sobre las boyas (lumps: (x, y, alto, radio)).
        nx = x + 0.08 * math.sin(y * 4.1 + ph[0]) + 0.05 * math.sin(x * 6 + ph[1])
        ny = y + 0.08 * math.cos(x * 3.7 + ph[2])
        z = 0.06 + 0.05 * math.sin(x * 5 + ph[3]) * math.cos(y * 4)
        for lx, ly, lh, lr in lumps:
            d = math.hypot(nx - lx, ny - ly)
            if d < lr:
                z += lh * (1 - (d / lr) ** 2) ** 0.7
        edge = max(abs(x) / (sx / 2), abs(y) / (sy / 2))
        z -= max(0, edge - 0.8) * 0.35
        return (nx, ny, z)
    return fn


def red_0():
    """Red de pesca arrugada con su relinga de corchos, dos boyas y algas enredadas."""
    sx = sy = 1.9
    lumps = [(0.5, 0.5, 0.26, 0.6), (-0.45, 0.15, 0.2, 0.55), (0.1, -0.45, 0.12, 0.45)]
    net = lattice(6, 6, sx, sy, 0.05, net_fn(1, sx, sy, lumps), color=ROPE)
    cf.jitter_colors(net, 0.12, seed=11)
    parts = [net]
    fn = net_fn(1, sx, sy, lumps)
    edge = [fn(-sx / 2 + sx * i / 8, sy / 2 - 0.02) for i in range(9)]
    parts.append(cf.sweep([(x, y, z + 0.02) for x, y, z in edge], 0.034, seg=8, color='#dcb268'))
    for i in range(1, 8, 2):
        x, y, z = edge[i]
        parts.append(cork((x, y, z + 0.04), rot=(0, 90, 0), color=BUOY, length=0.2, r=0.085))
    parts.append(float_ball(0.17, (0.55, 0.55, 0.36)))
    parts.append(float_ball(0.12, (-0.5, 0.18, 0.22), color=WHITE))
    parts.append(strand(wavy((-0.7, -0.6, 0.06), (0.3, -0.25, 0.05), n=8, amp=0.06, lift=0.04, seed=1), 0.022, ALGA))
    parts.append(strand(wavy((0.1, 0.3, 0.1), (0.6, -0.5, 0.0), n=6, amp=0.05, lift=0.03, seed=2), 0.02, ALGA_D))
    return finish_debris(parts, 'resto_red_0')


def red_1():
    """Red enmarañada en un montón sobre una boya grande, con un rollo de cabo."""
    sx = sy = 1.7
    lumps = [(0.0, 0.0, 0.42, 0.75), (0.4, -0.3, 0.16, 0.4)]
    net = lattice(6, 6, sx, sy, 0.06, net_fn(2, sx, sy, lumps), color='#45b86a')
    cf.jitter_colors(net, 0.12, seed=12)
    parts = [net]
    parts.append(float_ball(0.25, (0.05, 0.02, 0.42)))
    # Rollo de cabo
    turns = []
    for i in range(41):
        a = i / 40 * 2.6 * 2 * math.pi
        rr = 0.09 + 0.07 * i / 40
        turns.append((-0.55 + rr * math.cos(a), 0.45 + rr * math.sin(a), 0.05 + 0.012 * i / 40))
    parts.append(cf.sweep(turns, 0.03, seg=8, color=ROPE))
    for i, (x, y) in enumerate(((0.62, 0.4), (-0.3, -0.62), (0.7, -0.45))):
        parts.append(cork((x, y, 0.05), rot=(0, 90, 40 * i), color=RED if i % 2 else BUOY, length=0.2, r=0.085))
    parts.append(strand(wavy((-0.2, -0.3, 0.22), (0.35, 0.4, 0.2), n=7, amp=0.05, seed=4), 0.022, ALGA))
    return finish_debris(parts, 'resto_red_1')


def red_2():
    """Red tendida con su nasa de cabos: una jaula de listones enredada y boyas en fila."""
    sx, sy = 2.0, 1.6
    lumps = [(-0.4, 0.05, 0.22, 0.6), (0.45, 0.15, 0.3, 0.5)]
    net = lattice(7, 5, sx, sy, 0.05, net_fn(3, sx, sy, lumps), color=ROPE)
    cf.jitter_colors(net, 0.12, seed=13)
    parts = [net]
    # Nasa (jaula de listones)
    cage = []
    for x in (-0.25, 0.25):
        for y in (-0.18, 0.18):
            cage.append(rbox((0.05, 0.05, 0.3), at=(x, y, 0), color=WOOD_D, r=0.012, seg=1))
    for z in (0.02, 0.27):
        for y in (-0.18, 0.18):
            cage.append(rbox((0.56, 0.05, 0.05), at=(0, y, z), color=WOOD_D, r=0.012, seg=1))
        for x in (-0.25, 0.25):
            cage.append(rbox((0.05, 0.42, 0.05), at=(x, 0, z), color=WOOD_D, r=0.012, seg=1))
    for x in (-0.12, 0.0, 0.12):
        cage.append(rbox((0.04, 0.42, 0.03), at=(x, 0, 0.295), color=WOOD, r=0.01, seg=1))
    tilt(cage, rx=8, rz=20)
    for o in cage:
        o.data.transform(Matrix.Translation((0.45, 0.15, 0.02)))
    parts += cage
    for i in range(4):
        x = -0.85 + i * 0.55
        parts.append(float_ball(0.12, (x, -0.72, 0.06), color=BUOY if i % 2 == 0 else WHITE, seg=16))
    parts.append(cf.sweep([(-0.95, -0.72, 0.04), (0.85, -0.72, 0.04)], 0.03, seg=8, color=ROPE))
    parts.append(strand(wavy((-0.8, 0.5, 0.06), (-0.1, 0.25, 0.08), n=6, amp=0.05, seed=5), 0.02, ALGA))
    return finish_debris(parts, 'resto_red_2')


# ---------------------------------------------------------------- bidón

def jerrycan(color, seed=0):
    """Bidón de gasolina de 20 l: el mismo del icono (cruz en relieve, asa y tapón amarillo), con el
    centro en el origen y teñido de `color`."""
    parts = J.icono('materiales', 'combustible', 0.7, 2)
    lo, hi = J.caja(parts)
    c = (lo + hi) / 2
    J.mueve(parts, J.escala(0.74) @ Matrix.Translation(-c))
    if color != RED:
        base = cf.rgba(color)
        for o in parts:
            for d in o.data.color_attributes['Col'].data:
                q = d.color
                if q[0] > 3 * max(q[1], q[2]):          # lo rojo toma el color pedido, con su misma luz
                    k = q[0] / cf.rgba('#e0453b')[0]
                    d.color = (min(1, base[0] * k), min(1, base[1] * k), min(1, base[2] * k), 1.0)
    return parts





def bidon_0():
    """Bidón rojo de gasolina, tumbado de lado."""
    parts = jerrycan(RED)
    tilt(parts, rx=-52, ry=30, rz=15)
    for o in parts:
        o.data.transform(Matrix.Translation((0, 0, 0.03)))
    return finish_debris(parts, 'resto_bidon_0')


def bidon_1():
    """Bidón naranja de plástico (de los de 60 l) tumbado, con nervios gordos y sus dos tapones."""
    prof = [(0.0, 0.0), (0.16, 0.0), (0.19, 0.012), (0.205, 0.045)]
    for zc in (0.15, 0.31, 0.47):
        prof += [(0.205, zc - 0.045), (0.226, zc - 0.022), (0.226, zc + 0.022), (0.205, zc + 0.045)]
    prof += [(0.205, 0.575), (0.19, 0.608), (0.165, 0.62), (0.15, 0.6), (0.0, 0.6)]
    body = cf.lathe(prof, seg=28, color=BUOY)
    band = cf.lathe([(0.2, 0.2), (0.212, 0.2), (0.212, 0.26), (0.2, 0.26)], seg=28, color=WHITE)
    tap = [(0.0, 0.0), (0.05, 0.0), (0.05, 0.03), (0.042, 0.04), (0.0, 0.04)]
    parts = [body, band, cf.lathe(tap, seg=14, at=(0.08, 0.0, 0.595), color=WHITE), cf.lathe(tap, seg=14, at=(-0.08, 0.03, 0.595), color=RED)]
    lay(parts, rx=30, ry=90, rz=-20, z=0.0, cx=0.31)
    return finish_debris(parts, 'resto_bidon_1')


def bidon_2():
    """Bidón amarillo medio hundido de punta, con un cabo atado a un corcho."""
    parts = jerrycan('#ffb92e')
    tilt(parts, rx=-58, ry=18)
    for o in parts:
        o.data.transform(Matrix.Translation((0, 0, 0.02)))
    parts.append(strand(wavy((0.12, 0.2, 0.12), (0.32, 0.36, 0.0), n=4, amp=0.02, lift=0.06, seed=6), 0.016, ROPE))
    parts.append(cork((0.33, 0.37, 0.03), rot=(0, 90, 60), color=BUOY, length=0.16, r=0.065))
    return finish_debris(parts, 'resto_bidon_2')


# ---------------------------------------------------------------- cofre

def chest(seed, open_deg=0.0, w=0.9, d=0.6, h=0.38):
    """Cofre del tesoro (base en z = 0): cuerpo de tablones gordos, tapa abombada con bisagra, flejes y
    cantoneras dorados con remaches, cerradura, y monedas si está abierto."""
    parts = []
    tonos = (CHEST, '#a84a24')
    for i in range(3):
        parts.append(rbox((w, d, h / 3 - 0.004), at=(0, 0, i * h / 3), color=tonos[i % 2], r=0.022, seg=2))
    parts.append(cf.box((w - 0.03, d - 0.03, h - 0.03), at=(0, 0, 0.012), color=CHEST_D))
    H = 0.21
    seg = 14
    arc = lambda k: [(d / 2 * k * math.cos(math.pi * i / seg), H * k * math.sin(math.pi * i / seg)) for i in range(seg + 1)]  # noqa: E731

    def cupula(k, ancho, x, color, bev):
        ob = cf.prism(arc(k), ancho, color=color, rot=(90, 0, 90))
        deform(ob, lambda c: (c.x + x - ancho / 2, c.y, c.z))
        return cf.bevel(ob, bev, 2, 50)
    lid_parts = [cupula(1.0, w, 0, CHEST, 0.022)]
    lid_parts.append(rbox((w + 0.03, d + 0.03, 0.05), at=(0, 0, -0.012), color=BRASS, r=0.016, seg=2))
    for x in (-w / 2 + 0.05, 0.0, w / 2 - 0.05):
        lid_parts.append(cupula(1.055, 0.085, x, BRASS, 0.014))
        for a in (35, 90, 145):
            q = math.radians(a)
            lid_parts.append(cf.sphere(0.017, subdiv=1, at=(x, d / 2 * 1.06 * math.cos(q), H * 1.07 * math.sin(q)), color='#c98f1e'))
    for o in lid_parts:
        cf.bake_transform(o)
        o.data.transform(Matrix.Translation((0, 0, h)))
    if open_deg:
        tilt(lid_parts, rx=-open_deg, at=(0, d / 2, h))
    parts += lid_parts
    for x in (-w / 2 + 0.05, w / 2 - 0.05):
        parts.append(rbox((0.1, d + 0.035, h - 0.0), at=(x, 0, 0), color=BRASS, r=0.016, seg=2))
        for z in (0.08, h - 0.08):
            parts.append(cf.sphere(0.017, subdiv=1, at=(x, -d / 2 - 0.02, z), color='#c98f1e'))
    # Cerradura con su ojo
    parts.append(rbox((0.17, 0.05, 0.18), at=(0, -d / 2 - 0.012, h - 0.17), color=GOLD, r=0.022, seg=2))
    parts.append(cf.lathe([(0.0, 0.0), (0.026, 0.0), (0.026, 0.012), (0.0, 0.012)], seg=12, rot=(90, 0, 0), at=(0, -d / 2 - 0.034, h - 0.07), color='#4a2a12'))
    parts.append(cf.box((0.02, 0.012, 0.05), at=(0, -d / 2 - 0.04, h - 0.125), color='#4a2a12'))
    # Asas de cuerda a los lados
    for sx in (-1, 1):
        parts.append(cf.sweep(cf.smooth_path([(sx * w / 2, -0.12, h * 0.62), (sx * (w / 2 + 0.05), -0.07, h * 0.42), (sx * (w / 2 + 0.05), 0.07, h * 0.42), (sx * w / 2, 0.12, h * 0.62)], 4), 0.02, seg=7, color=ROPE))
    if open_deg:
        r = cf.rng(seed)
        monton = cf.sphere(1.0, subdiv=2, scale=(w * 0.42, d * 0.4, 0.13), at=(0, 0, h - 0.03), color='#f2b51f')
        parts.append(monton)
        for i in range(9):
            x, y = (r.random() - 0.5) * w * 0.6, (r.random() - 0.75) * d * 0.55
            z = h - 0.03 + 0.13 * math.sqrt(max(0.0, 1 - (x / (w * 0.42)) ** 2 - (y / (d * 0.4)) ** 2))
            parts.append(cf.lathe([(0.0, 0.0), (0.048, 0.0), (0.055, 0.008), (0.048, 0.018), (0.0, 0.018)], seg=12, at=(x, y, z - 0.004), rot=(r.random() * 70 - 20, r.random() * 60 - 30, 0), color=GOLD))
        for x, y, c in ((-0.16, -0.06, '#ff4d6d'), (0.17, -0.1, '#3fd0c9')):
            parts.append(cf.sphere(0.05, subdiv=1, at=(x, y, h + 0.085), scale=(1, 1, 0.85), color=c))
    return parts


def pallet(at=(0, 0, 0), sx=1.5, sy=1.2, seed=0, broken=False):
    """Palé: tablas de arriba sobre tres largueros."""
    parts = []
    n = 5
    for i in range(n):
        if broken and i == 1:
            continue
        y = -sy / 2 + (i + 0.5) * sy / n
        parts.append(plank(sx, sy / n - 0.03, 0.05, at=(at[0], at[1] + y, at[2] - 0.0075), color=WOOD, f=0.8 + 0.06 * (i % 3), broken=(broken and i == 3, False), seed=seed + i, bev=False))
    for y in (-sy / 2 + 0.06, 0, sy / 2 - 0.06):
        b = rbox((sx, 0.12, 0.1), at=(at[0], at[1] + y, at[2] - 0.11), color=WOOD_D, r=0.02, seg=1)
        cf.jitter_colors(b, 0.08, seed=seed + 20 + int(y * 10))
        parts.append(b)
    return parts


def ring_buoy(at, rot=(0, 0, 0)):
    ring = cf.torus(0.2, 0.08, seg=24, tube_seg=10, at=at, rot=rot, color=BUOY)
    cf.paint(ring, WHITE, lambda p: int((math.atan2(p.center.y - at[1], p.center.x - at[0]) + math.pi) / (math.pi / 3)) % 2 == 0)
    return ring


def cofre_0():
    """Cofre con herrajes y la tapa entreabierta (asoma el oro) sobre un palé, con un salvavidas atado."""
    parts = pallet(at=(0, 0, -0.03), seed=110)
    c = chest(111, open_deg=22)
    for o in c:
        o.data.transform(Matrix.Translation((-0.05, 0.02, 0.0)))
    parts += c
    parts.append(ring_buoy((0.88, -0.48, 0.0)))
    parts.append(strand([(0.42, -0.2, 0.15), (0.6, -0.35, 0.06), (0.72, -0.44, 0.03)], 0.016, ROPE))
    return finish_debris(parts, 'resto_cofre_0')


def cofre_1():
    """Cofre cerrado atado entre dos flotadores de corcho, con la cuerda cruzada por encima."""
    c = chest(121, open_deg=0)
    for o in c:
        o.data.transform(Matrix.Translation((0, 0, -0.18)))
    parts = c
    for y in (-0.48, 0.48):
        fl = cf.lathe([(0.0, 0.0), (0.09, 0.0), (0.13, 0.03), (0.15, 0.09), (0.15, 0.3), (0.15, 0.95), (0.15, 1.16), (0.13, 1.22), (0.09, 1.25), (0.0, 1.25)], seg=20, at=(-0.625, y, 0.0), rot=(0, 90, 0), color=BUOY if y < 0 else WHITE)
        cf.paint(fl, WHITE if y < 0 else BUOY, lambda p: abs(p.center.x) > 0.33)
        cf.jitter_colors(fl, 0.06, seed=int(y * 10) + 5)
        parts.append(fl)
    for x in (-0.25, 0.25):
        parts.append(cf.sweep(cf.smooth_path([(x, -0.5, 0.15), (x, -0.33, 0.27), (x, -0.2, 0.41), (x, 0.0, 0.47), (x, 0.2, 0.41), (x, 0.33, 0.27), (x, 0.5, 0.15)], 3), 0.027, seg=8, color=ROPE))
    tilt(parts, rx=4, rz=8)
    return finish_debris(parts, 'resto_cofre_1')


def cofre_2():
    """Cofre abierto y escorado sobre un palé roto, con algas y una boya pequeña."""
    parts = pallet(at=(0, 0, -0.03), sx=1.35, sy=1.1, seed=130, broken=True)
    c = chest(131, open_deg=55, w=0.8, d=0.55, h=0.34)
    tilt(c, ry=-9, rz=-12)
    for o in c:
        o.data.transform(Matrix.Translation((0.05, -0.05, 0.0)))
    parts += c
    parts.append(strand(wavy((-0.4, -0.29, 0.3), (0.38, -0.32, 0.12), n=6, amp=0.03, seed=2), 0.02, ALGA))
    parts.append(strand(wavy((-0.65, 0.5, 0.02), (0.3, 0.6, 0.0), n=6, amp=0.05, seed=3), 0.02, ALGA_D))
    parts.append(float_ball(0.13, (0.72, 0.5, 0.06), seg=16))
    parts.append(strand([(0.4, 0.2, 0.05), (0.55, 0.36, 0.08), (0.66, 0.46, 0.06)], 0.014, ROPE))
    return finish_debris(parts, 'resto_cofre_2')


# ---------------------------------------------------------------- balsa

DECK = 0.2  # altura de la cubierta de la balsa sobre el agua (náufragos sentados)


def drum(at, color=BLUE, length=0.95, r=0.24, seed=0):
    """Bidón de 200 l tumbado a lo largo de X (flotador de balsa)."""
    prof = [(0.0, 0.0), (r * 0.9, 0.0), (r, 0.04), (r, length * 0.33), (r + 0.012, length * 0.34), (r, length * 0.35), (r, length * 0.65), (r + 0.016, length * 0.66), (r + 0.016, length * 0.68), (r, length * 0.69), (r, length - 0.04), (r * 0.9, length), (0.0, length)]
    ob = cf.lathe(prof, seg=16, color=color)
    cf.jitter_colors(ob, 0.06, seed=seed)
    lay([ob], ry=90, z=0.0, cx=length / 2)
    ob.data.transform(Matrix.Translation(at))
    return ob


def mast_with_rag(x, y, h, rag=WHITE, flag=False):
    parts = [cf.cylinder(0.055, h, seg=12, at=(x, y, DECK - 0.02), r2=0.035, color=BARREL)]
    top = DECK + h

    def sail(u, v):
        # u ∈ [-0.5, 0.5] (largo), v ∈ [-0.5, 0.5] (alto): trapo que ondea a sotavento
        xx = x + (u + 0.5) * (0.75 if flag else 0.85)
        zz = top - 0.05 - (v + 0.5) * (0.42 if flag else 1.2)
        yy = y + 0.07 * math.sin((u + 0.5) * 5) * (u + 0.5)
        return (xx, yy, zz)
    cloth = grid(9, 6, 1.0, 1.0, lambda u, v: sail(u, v), color=rag, name='trapo')
    cf.jitter_colors(cloth, 0.08, seed=7)
    parts.append(two_sided(cloth))
    if not flag:
        parts.append(cf.cylinder(0.032, 0.85, seg=10, at=(x, y, top - 1.28), rot=(0, 90, 0), color=BARREL))
    return parts


def bundle(at, color='#b89b6a'):
    sack = cf.sphere(0.22, at=at, color=color, subdiv=2, scale=(1.0, 0.85, 0.75))
    cf.jitter_colors(sack, 0.08, seed=9)
    tie = cf.cylinder(0.05, 0.08, seg=6, at=(at[0], at[1], at[2] + 0.12), color=ROPE)
    return [sack, tie]


def balsa_0():
    """Balsa de náufragos: dos palés sobre cuatro bidones, mástil con un trapo, hatillo y garrafa."""
    parts = []
    for x in (-0.75, 0.75):
        for y in (-0.55, 0.55):
            parts.append(drum((x, y, -0.05), color=BLUE if (x > 0) == (y > 0) else RED, seed=int((x + y) * 10) + 20))
    for x, s in ((-0.78, 140), (0.78, 145)):
        parts += pallet(at=(x, 0, DECK - 0.035), sx=1.5, sy=1.5, seed=s)
    for y in (-0.62, 0.62):
        parts.append(lashing(-0.75, 0.08, 0.2, zc=0.0, r=0.018, seed=int(y * 10) + 3))
    parts += mast_with_rag(1.05, 0.75, 2.2)
    parts += bundle((-1.0, -0.6, DECK + 0.13))
    parts.append(cf.lathe([(0.0, 0.0), (0.12, 0.0), (0.14, 0.03), (0.14, 0.2), (0.11, 0.27), (0.05, 0.31), (0.05, 0.37), (0.0, 0.37)], seg=16, at=(-0.62, -0.75, DECK), color='#4cc9f0'))
    return finish_debris(parts, 'resto_balsa_0')


def balsa_1():
    """Balsa de troncos atados con tres travesaños, banderín rojo de socorro y una caja."""
    parts = []
    n = 6
    for i in range(n):
        y = (i - (n - 1) / 2) * 0.33
        ln = 3.0 + ((i * 37) % 5) * 0.08
        log = cf.cylinder(0.165, ln, seg=14, at=(-ln / 2 + ((i * 13) % 3 - 1) * 0.08, y, DECK - 0.13), rot=(0, 90, 0), color='#b56d34')
        cf.bevel(log, 0.025, 1, 40)
        cf.paint(log, '#f0c27c', lambda p: abs(p.normal.x) > 0.8)
        cf.jitter_colors(log, 0.1, seed=150 + i)
        parts.append(log)
    for x in (-1.1, 0.0, 1.1):
        b = rbox((0.17, 2.1, 0.08), at=(x, 0, DECK - 0.04), color=WOOD_D, r=0.02, seg=1)
        cf.jitter_colors(b, 0.08, seed=int(x * 10) + 160)
        parts.append(b)
        for i in (1, 4):
            y = (i - (n - 1) / 2) * 0.33
            ls = lashing(0.0, 0.09, 0.07, zc=DECK - 0.06, r=0.016, seed=i + int(x * 10))
            ls.data.transform(Matrix.Translation((x, y, 0)) @ Matrix.Rotation(math.radians(90), 4, 'Z'))
            parts.append(ls)
    parts += mast_with_rag(1.05, 0.75, 2.1, rag=RED, flag=True)
    crate = [rbox((0.42, 0.42, 0.36), color=WOOD, r=0.025), rbox((0.45, 0.09, 0.385), color=WOOD_D, r=0.018), rbox((0.09, 0.45, 0.385), color=WOOD_D, r=0.018)]
    cf.jitter_colors(crate[0], 0.08, seed=170)
    tilt(crate, rz=20)
    for o in crate:
        o.data.transform(Matrix.Translation((-1.05, -0.62, DECK)))
    parts += crate
    return finish_debris(parts, 'resto_balsa_1')


def balsa_2():
    """Balsa de tablones sobre dos bidones largos, con un toldo de lona y un remo."""
    parts = []
    for y in (-0.62, 0.62):
        parts.append(drum((0.0, y, -0.06), color='#d9a441' if y < 0 else BLUE, length=2.4, r=0.26, seed=int(y * 10) + 30))
    for i in range(7):
        y = (i - 3) * 0.24
        parts.append(plank(2.6 - (i % 2) * 0.25, 0.24, 0.05, at=(0.05 * (i % 3 - 1), y, DECK - 0.025), color=WOOD, f=0.8 + 0.05 * (i % 4), broken=(i == 6, i == 0), seed=180 + i, bev=False))
    for x in (-0.9, 0.9):
        b = cf.box((0.12, 1.75, 0.08), at=(x, 0, DECK - 0.13), color=WOOD_D)
        parts.append(b)
        for y in (-0.62, 0.62):
            parts.append(lashing(x, 0.07, 0.33, zc=-0.02, r=0.016, seed=int((x + y) * 10) + 40))
    # Toldo: dos palos y una lona inclinada a popa (−x), dejando el centro libre
    for y in (-0.75, 0.75):
        parts.append(cf.cylinder(0.042, 1.0, seg=10, at=(-1.15, y, DECK), color=BARREL))

    def awning(u, v):
        return (-1.15 + 0.05 + (u + 0.5) * 0.45, v * 1.55, DECK + 1.0 - (u + 0.5) * 0.65 + 0.04 * math.sin(v * 9))
    cloth = grid(8, 10, 1.0, 1.0, awning, color=TARP, name='toldo')
    cf.jitter_colors(cloth, 0.08, seed=8)
    parts.append(two_sided(cloth))
    # Remo cruzado
    parts.append(cf.cylinder(0.032, 1.35, seg=10, at=(0.35, 0.95, DECK + 0.03), rot=(0, 90, -8), color=BARREL))
    blade = cf.box((0.34, 0.14, 0.025), at=(1.82, 0.76, DECK + 0.03), color=WOOD_D, rot=(0, 0, -8))
    parts.append(blade)
    parts += mast_with_rag(1.05, 0.75, 1.9, rag='#e9c46a', flag=True)
    return finish_debris(parts, 'resto_balsa_2')


# ---------------------------------------------------------------- exportación

def build():
    for fn in (tablones_0, tablones_1, tablones_2, barril_0, barril_1, barril_2, caja_0, caja_1, caja_2,
               restos_0, restos_1, restos_2, red_0, red_1, red_2, bidon_0, bidon_1, bidon_2,
               cofre_0, cofre_1, cofre_2, balsa_0, balsa_1, balsa_2):
        fn()
    # Cajas envolventes al día (build.py las lee para el manifiesto tras transformar los vértices).
    bpy.context.view_layer.update()
