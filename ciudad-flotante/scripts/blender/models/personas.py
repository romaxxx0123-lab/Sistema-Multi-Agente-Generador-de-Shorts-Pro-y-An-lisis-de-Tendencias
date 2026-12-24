"""
GATITO CARTOON CON ESQUELETO (habitantes, jugador y náufragos): una sola malla de formas
redondeadas y sombreado liso (estilo de plataformas cartoon: cabezota, ojos enormes con brillos,
naricita rosa, boca en «w», bigotes, orejas con el interior rosa, mofletes, manoplas-zarpa con
almohadilla, patas redondas y cola larga) con su esqueleto y una acción por pose del juego (clips
glTF que `src/render/ship/characterModel.ts` mezcla con un AnimationMixer).

MEDIDAS (CHIBI): las piezas se modelan con las medidas «de diseño» de siempre (pies en z = 0,
cadera a 0,9 m, cabeza de 1,17 a 1,77 m) y al final `chibi_warp` las lleva a proporciones de
gatito enanito, estilo plataformas cartoon: cada hueso tiene una escala (CHIBI) alrededor de su
articulación y cada vértice se mueve con la mezcla de las de sus huesos (como el skinning, así no
se abren costuras). Resultado: ~1,27 m con orejas, cabezota de ~0,57 m (≈ 45 % de la altura) más
ancha que el cuerpo, tronco de pera rechoncho, patitas cortas y gorditas (cadera a ~0,41 m),
bracitos cortos con manoplas grandes y cola mullida. Los huesos se transforman igual, así que los
giros de las acciones siguen valiendo; lo que depende de la talla (asientos, cama, rodilla en el
suelo, encimera) se recalcula con las medidas chibi (CHIBI_DIMS). Frente = +Y de Blender (−z en el
juego).

MATERIALES (nombre estable; el juego los recolorea con el CharacterLook): skin (el PELAJE: el juego
pinta encima rayas, manchas, pechera y puntas según el tipo de gato), shirt, pants, shoes (sin uso:
van descalzos), hair (los mechones), hat, coat, eyes (los ojos: un óvalo liso por lado; iris, pupila y
brillos los pinta el sombreador, src/render/ship/catPaint.ts), `parpado` (párpados cerrados: pieza
aparte que el juego muestra al parpadear y al dormir), `detalle` (colores fijos: nariz,
botones de la camisa, interior de las orejas, almohadillas, bigotes, boca, cinturón, hebilla, cinta y visera) y
`botones` (los del abrigo). El color por vértice 'Col' es un MULTIPLICADOR lineal del color del
material, salvo en `detalle` y `botones`, donde es el color absoluto.

PIEZAS que el juego muestra u oculta (cada una pesada al 100 % a su hueso, hijo de la cabeza): los
mechones `pelo_corto` (tupé), `pelo_melena` (mofletes lanudos), `pelo_rapado` (pincel en la
coronilla), `pelo_recogido` (cresta peinada hacia atrás, + `pelo_bollo`, el pompón), los gorros
`gorro_lana` (las orejas salen por encima) y `gorra` (de marinero, encajada entre las orejas y más
estrecha que la cabeza). El abrigo es el material `coat`; los párpados, el material `parpado`.

HUESOS (giros de las acciones escritos en ejes del ARMAZÓN en reposo, relativos al padre, como los
grupos del rig procedimental): x = flexión (miembros hacia delante; tronco y cabeza hacia atrás),
y = inclinación lateral (la punta de un hueso que sube va hacia +X), z = giro (positivo a la
izquierda, visto desde arriba). `raiz` (en los pies) lleva los desplazamientos del cuerpo entero:
sentarse, tumbarse, arrodillarse. Además de los de siempre: `cola_1..3` (hijos de la cadera) y
`oreja_i`/`oreja_d` (de la cabeza), que todas las acciones animan (cola viva, orejas que se mueven).
En los clips de pie la altura de la raíz se ajusta en cada fotograma para que el pie más bajo
apoye en el suelo (PLANTED). Los ciclos cierran: la última clave es la primera. Andar y correr
tienen la misma fase (pierna izquierda delante en t = 0,25) para mezclarse según la velocidad; en
el apoyo la cadera barre a velocidad constante, así que el pie apoyado retrocede uniforme: lo que
retrocede por ciclo es la `STRIDE` de characterModel.ts (tests/arte_personajes.test.ts la mide en
el juego), con la que el pie no patina hasta el techo de cadencia (`CADENCE_MAX`). Zancadas largas
para patitas cortas: andar ±40° con contoneo; correr ±50° con un 40 % del ciclo en el aire (saltito).
Aplastar y estirar: escala del hueso `raiz` (en los pies: ni se hunden ni flotan).

El modelo raíz es la malla `persona`; el esqueleto `persona_esqueleto` es su hijo (así el
manifiesto tiene caja envolvente y triángulos de la malla).
"""
import inspect
import math

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

import cf

ANIMATIONS = True
# Formas lisas y densas (aguantan un primer plano a 1 m en la charla), una sola malla con piel.
MAX_TRIS = 14000
# Opciones del exportador glTF para este archivo: sin los canales quietos de los huesos (ver
# export_without_still_channels). Si cf.export_glb acepta opciones extra, build.py se las pasa.
EXPORT_OPTIONS = {'export_optimize_animation_keep_anim_armature': False}
# Muestreo de las acciones: el exportador escribe una clave por fotograma y three.js interpola
# entre ellas; 10 por segundo bastan para estos ciclos y dejan el archivo en la mitad.
FPS = 10

SLOTS = ('skin', 'shirt', 'pants', 'shoes', 'hair', 'hat', 'coat', 'eyes', 'parpado', 'detalle', 'botones')
# Colores de muestra (solo para ver el modelo en Blender; el juego pone los suyos).
PREVIEW = {'skin': '#f0a04b', 'shirt': '#e76f51', 'pants': '#3d405b', 'shoes': '#3b2a1e', 'hair': '#e8913f',
           'hat': '#bc4749', 'coat': '#3a5a40', 'eyes': '#7cc142', 'parpado': '#e8963f', 'detalle': '#ffffff',
           'botones': '#c9a35a'}

DARK = '#22262a'
BRASS = '#c9a35a'
BELT = '#2b2118'
PINK = '#f78fa3'
PINK_EAR = '#f7b3bf'
WHISKER = '#f6f1e6'
MOUTH = '#5a2a30'

# Esqueleto: nombre, cabeza, cola, padre, eje Z del hueso (orienta su giro).
SIDES = (('i', -1), ('d', 1))
UP_Z = (0, -1, 0)      # huesos que suben: Z local hacia atrás (X local = +X del armazón)
DOWN_Z = (0, 1, 0)     # huesos que bajan: Z local hacia delante (X local = +X del armazón)
FWD_Z = (0, 0, 1)      # huesos hacia delante (raíz, pies): Z local arriba

SHOULDER_Z = 1.19
ELBOW_Z = 1.0
WRIST_Z = 0.8
ARM_X = 0.235
# Cola: polilínea de reposo (sale de la rabadilla, baja un poco y sube en S).
TAIL = [(0, -0.13, 0.86), (0, -0.3, 0.8), (0, -0.44, 0.9), (0, -0.5, 1.08), (0, -0.47, 1.22)]
TAIL_BONES = (('cola_1', 0, 1), ('cola_2', 1, 2), ('cola_3', 2, 4))


def ear_frame(sx):
    """Base, eje (hacia la punta) y lado de la oreja `sx`: arriba a los lados, algo abiertas."""
    base = Vector((sx * 0.185, -0.015, 1.64))
    axis = Vector((sx * 0.4, 0.04, 0.92)).normalized()
    side = Vector((0, 1, 0)).cross(axis).normalized() * sx
    return base, axis, side


EAR_LEN = 0.23


def design_bone_specs():
    """Huesos con las medidas de diseño (antes de chibi_warp)."""
    b = [
        ('raiz', (0, 0, 0), (0, 0.2, 0), None, FWD_Z),
        ('cadera', (0, 0, 0.9), (0, 0, 1.0), 'raiz', UP_Z),
        ('columna', (0, 0, 1.0), (0, 0, 1.1), 'cadera', UP_Z),
        ('pecho', (0, 0, 1.1), (0, 0, 1.2), 'columna', UP_Z),
        ('cuello', (0, 0, 1.2), (0, 0, 1.26), 'pecho', UP_Z),
        ('cabeza', (0, 0, 1.26), (0, 0, 1.7), 'cuello', UP_Z),
    ]
    for s, sx in SIDES:
        base, axis, _ = ear_frame(sx)
        b += [
            (f'hombro_{s}', (sx * 0.05, 0, SHOULDER_Z + 0.01), (sx * 0.19, 0, SHOULDER_Z + 0.01), 'pecho', FWD_Z),
            (f'brazo_{s}', (sx * ARM_X, 0, SHOULDER_Z), (sx * ARM_X, 0, ELBOW_Z), f'hombro_{s}', DOWN_Z),
            (f'antebrazo_{s}', (sx * ARM_X, 0, ELBOW_Z), (sx * ARM_X, 0, WRIST_Z), f'brazo_{s}', DOWN_Z),
            (f'mano_{s}', (sx * ARM_X, 0, WRIST_Z), (sx * ARM_X, 0, 0.7), f'antebrazo_{s}', DOWN_Z),
            (f'muslo_{s}', (sx * 0.09, 0, 0.82), (sx * 0.09, 0, 0.4), 'cadera', DOWN_Z),
            (f'pierna_{s}', (sx * 0.09, 0, 0.4), (sx * 0.09, 0, 0.08), f'muslo_{s}', DOWN_Z),
            (f'pie_{s}', (sx * 0.09, 0, 0.08), (sx * 0.09, 0.14, 0.08), f'pierna_{s}', FWD_Z),
            (f'oreja_{s}', tuple(base), tuple(base + axis * EAR_LEN), 'cabeza', UP_Z),
        ]
    prev = 'cadera'
    for name, a, z in TAIL_BONES:
        b.append((name, TAIL[a], TAIL[z], prev, UP_Z if name == 'cola_3' else FWD_Z))
        prev = name
    for name in ('pelo_corto', 'pelo_melena', 'pelo_rapado', 'pelo_recogido', 'pelo_bollo', 'gorro_lana', 'gorra'):
        b.append((name, (0, 0, 1.62), (0, 0, 1.7), 'cabeza', UP_Z))
    return b

# ---------------------------------------------------------------- proporciones chibi

# Escala (x, y, z) de cada hueso alrededor de su cabeza (articulación). Los que no figuran heredan
# la de su padre (orejas, peinados y gorros, la de la cabeza; el hombro, la del pecho).
CHIBI = {
    'cadera': (1.2, 1.1, 0.72),       # culete ancho (pera)
    'columna': (1.12, 1.12, 0.72),    # barriguita redonda
    'pecho': (1.02, 1.06, 0.72),
    'cuello': (0.95, 0.95, 0.72),
    'cabeza': (0.95, 0.95, 0.95),     # cabezota casi del mismo tamaño en un cuerpo de la mitad
    'brazo_i': (0.95, 0.95, 0.55), 'brazo_d': (0.95, 0.95, 0.55),   # bracitos cortos
    'mano_i': (0.95, 0.95, 0.95), 'mano_d': (0.95, 0.95, 0.95),     # manoplas grandes
    'muslo_i': (1.0, 1.0, 0.38), 'muslo_d': (1.0, 1.0, 0.38),       # patitas cortas y gorditas
    'pie_i': (0.85, 0.85, 0.85), 'pie_d': (0.85, 0.85, 0.85),
    'cola_1': (0.62, 0.62, 0.62),
}


class Chibi:
    """Transformación afín por hueso: p' = A (p - cabeza) + cabeza', con cabeza' = la del padre
    aplicada a la articulación (así padre e hijo coinciden en ella). La cadera baja a `hip` para
    que la planta del pie quede en z = 0."""

    def __init__(self, hip=0.9):
        self.t = {}
        for name, h, _tail, parent, _z in design_bone_specs():
            h = Vector(h)
            if parent is None:
                A, c = Vector((1, 1, 1)), h.copy()
            else:
                A = Vector(CHIBI.get(name, self.t[parent][0]))
                c = Vector((0, 0, hip)) if name == 'cadera' else self.apply(parent, h)
            self.t[name] = (A, h, c)

    def apply(self, bone, p):
        A, h, c = self.t[bone]
        d = Vector(p) - h
        return Vector((A.x * d.x, A.y * d.y, A.z * d.z)) + c

    @staticmethod
    def make():
        """Con la cadera a la altura justa para que la planta del pie (z = 0 de diseño) apoye."""
        probe = Chibi(0.9)
        z0 = probe.apply('pie_i', (0.09, 0, 0)).z
        return Chibi(0.9 - z0)


CHIBI_T = Chibi.make()


def chibi_point(bone, p):
    return CHIBI_T.apply(bone, p)


def bone_specs():
    """Huesos del gatito chibi (los de diseño transformados por su hueso)."""
    return [(name, tuple(chibi_point(name, h)), tuple(chibi_point(name, t)), parent, z)
            for name, h, t, parent, z in design_bone_specs()]


def _bone_z(name, end=0):
    for spec in bone_specs():
        if spec[0] == name:
            return spec[1 + end][2]
    raise KeyError(name)


# Medidas chibi que usan las poses (m, en reposo).
CHIBI_DIMS = {
    'hip': _bone_z('cadera'),          # ~0,41
    'hip_joint': _bone_z('muslo_i'),   # ~0,35
    'knee': _bone_z('pierna_i'),       # ~0,19
    'ankle': _bone_z('pie_i'),         # ~0,07
    'shoulder': _bone_z('brazo_d'),    # ~0,62
    'wrist': _bone_z('mano_d'),        # ~0,40
}


def chibi_warp(ob):
    """Lleva la malla (con sus grupos de vértices = huesos) a las proporciones chibi."""
    me = ob.data
    names = {g.index: g.name for g in ob.vertex_groups}
    for v in me.vertices:
        acc = Vector((0, 0, 0))
        tot = 0.0
        for g in v.groups:
            bone = names[g.group]
            if g.weight <= 0 or bone not in CHIBI_T.t:
                continue
            acc += CHIBI_T.apply(bone, v.co) * g.weight
            tot += g.weight
        if tot > 0:
            v.co = acc / tot
    me.update()


# ---------------------------------------------------------------- utilidades de malla

def _slot(name):
    return SLOTS.index(name)


def finish_part(ob, slot, weights):
    """Material de la pieza (todos los slots en el mismo orden, para que join no los mezcle),
    color multiplicador blanco y grupos de vértices según `weights(co) -> {hueso: peso}`."""
    me = ob.data
    for s in SLOTS:
        me.materials.append(bpy.data.materials[s])
    for p in me.polygons:
        p.material_index = _slot(slot)
    attr = cf._color_layer(me)
    for i in range(len(attr.data)):
        attr.data[i].color = (1.0, 1.0, 1.0, 1.0)
    groups = {}
    for v in me.vertices:
        w = weights(v.co)
        tot = sum(w.values()) or 1.0
        for bone, x in w.items():
            if x <= 0:
                continue
            g = groups.get(bone) or ob.vertex_groups.get(bone) or ob.vertex_groups.new(name=bone)
            groups[bone] = g
            g.add([v.index], x / tot, 'REPLACE')
    return ob


def mult(ob, f, where=None):
    """Multiplica el color (multiplicador lineal) de las caras que cumplan `where(poly)`."""
    me = ob.data
    attr = cf._color_layer(me)
    for p in me.polygons:
        if where is None or where(p):
            for li in p.loop_indices:
                c = attr.data[li].color
                attr.data[li].color = (c[0] * f, c[1] * f, c[2] * f, 1.0)
    return ob


def absolute(ob, color, where=None):
    """Color absoluto (material `detalle`)."""
    me = ob.data
    attr = cf._color_layer(me)
    c = cf.rgba(color)
    for p in me.polygons:
        if where is None or where(p):
            for li in p.loop_indices:
                attr.data[li].color = c
    return ob


def jitter(ob, amount, seed):
    cf.jitter_colors(ob, amount, seed)
    return ob


def loft(name, rings, seg=8, phase=0.0, caps=(True, True)):
    """
    Tubo vertical (o casi) a partir de secciones elípticas `rings` = [(cx, cy, z, rx, ry), …] de
    abajo arriba. Las secciones son horizontales: sirve para tronco, piernas y brazos en reposo.
    """
    bm = bmesh.new()
    vs = []
    for cx, cy, z, rx, ry in rings:
        ring = []
        for k in range(seg):
            a = phase + 2 * math.pi * k / seg
            ring.append(bm.verts.new((cx + math.cos(a) * rx, cy + math.sin(a) * ry, z)))
        vs.append(ring)
    for a, b in zip(vs, vs[1:]):
        for k in range(seg):
            k2 = (k + 1) % seg
            bm.faces.new((a[k], a[k2], b[k2], b[k]))
    if caps[0]:
        bm.faces.new(list(reversed(vs[0])))
    if caps[1]:
        bm.faces.new(vs[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf._link(name, bm)


def hull(name, points, dissolve=2.0):
    bm = bmesh.new()
    for p in points:
        bm.verts.new(p)
    bmesh.ops.convex_hull(bm, input=bm.verts)
    if dissolve:
        bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(dissolve), verts=bm.verts, edges=bm.edges)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf._link(name, bm)


def chamfer_box(cx, cy, z0, z1, hx, hy, bev, top_scale=1.0, bot_scale=1.0):
    """Puntos de una caja achaflanada (para `hull`): cabeza, zapatos, manoplas."""
    pts = []
    for z, sc in ((z0, bot_scale), (z0 + bev, 1.0), (z1 - bev, 1.0), (z1, top_scale)):
        cap = z in (z0, z1)
        for sx in (-1, 1):
            for sy in (-1, 1):
                ex = hx * sc
                ey = hy * sc
                if cap:
                    pts += [(cx + sx * (ex - bev), cy + sy * (ey - bev), z)]
                else:
                    pts += [(cx + sx * ex, cy + sy * (ey - bev), z), (cx + sx * (ex - bev), cy + sy * ey, z)]
    return pts


def lathe_z(name, profile, seg=8, phase=0.0, at=(0, 0, 0), scale=(1, 1, 1)):
    """Revolución alrededor de Z (gorro, moño) con fase para orientar las caras."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r <= 1e-6:
            rings.append([bm.verts.new((at[0], at[1], z))])
            continue
        ring = []
        for k in range(seg):
            a = phase + 2 * math.pi * k / seg
            ring.append(bm.verts.new((at[0] + math.cos(a) * r * scale[0], at[1] + math.sin(a) * r * scale[1], z)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        if len(a) == 1 and len(b) == 1:
            continue
        if len(a) == 1:
            for k in range(seg):
                bm.faces.new((a[0], b[k], b[(k + 1) % seg]))
        elif len(b) == 1:
            for k in range(seg):
                bm.faces.new((a[k], a[(k + 1) % seg], b[0]))
        else:
            for k in range(seg):
                k2 = (k + 1) % seg
                bm.faces.new((a[k], a[k2], b[k2], b[k]))
    if len(rings[0]) > 1:
        bm.faces.new(list(reversed(rings[0])))
    if len(rings[-1]) > 1:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf._link(name, bm)


def zweights(table):
    """Pesos interpolados en z: `table` = [(z, {hueso: peso}), …] de abajo arriba."""
    def fn(co):
        z = co.z
        if z <= table[0][0]:
            return dict(table[0][1])
        for (z0, w0), (z1, w1) in zip(table, table[1:]):
            if z <= z1:
                t = (z - z0) / (z1 - z0) if z1 > z0 else 0
                out = {}
                for k in sorted(set(w0) | set(w1)):  # orden fijo: el .glb tiene que salir igual cada vez
                    out[k] = w0.get(k, 0) * (1 - t) + w1.get(k, 0) * t
                return out
        return dict(table[-1][1])
    return fn


def one(bone):
    return lambda co: {bone: 1.0}


# ---------------------------------------------------------------- primitivas lisas

def ellipsoid(name, c, radii, seg=10, rings=6, frame=None):
    """Elipsoide (esfera UV) de centro `c` y semiejes `radii` en el marco `frame` = (u, v, w)
    (por defecto x, y, z del armazón; w es el eje de los polos)."""
    u, v, w = frame or (Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)))
    c = Vector(c)
    rx, ry, rz = radii
    bm = bmesh.new()
    south = bm.verts.new(c - w * rz)
    north = bm.verts.new(c + w * rz)
    ringv = []
    for i in range(1, rings):
        ph = math.pi * i / rings
        z = -math.cos(ph)
        r = math.sin(ph)
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            ring.append(bm.verts.new(c + u * (rx * r * math.cos(a)) + v * (ry * r * math.sin(a)) + w * (rz * z)))
        ringv.append(ring)
    for k in range(seg):
        k2 = (k + 1) % seg
        bm.faces.new((south, ringv[0][k2], ringv[0][k]))
        bm.faces.new((north, ringv[-1][k], ringv[-1][k2]))
    for a, b in zip(ringv, ringv[1:]):
        for k in range(seg):
            k2 = (k + 1) % seg
            bm.faces.new((a[k], a[k2], b[k2], b[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf._link(name, bm)


def path_tube(name, pts, radii, seg=8, caps=(True, True)):
    """Tubo liso a lo largo de la polilínea `pts` con un radio por punto (cola, bigotes, boca)."""
    pts = [Vector(p) for p in pts]
    bm = bmesh.new()
    rings = []
    ref = Vector((0, 0, 1))
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        r_ = ref if abs(t.dot(ref)) < 0.9 else Vector((1, 0, 0))
        side = t.cross(r_).normalized()
        up = side.cross(t).normalized()
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            ring.append(bm.verts.new(p + side * (radii[i] * math.cos(a)) + up * (radii[i] * math.sin(a))))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for k in range(seg):
            k2 = (k + 1) % seg
            bm.faces.new((a[k], a[k2], b[k2], b[k]))
    if caps[0]:
        bm.faces.new(list(reversed(rings[0])))
    if caps[1]:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf._link(name, bm)


def cone(name, base, tip, r, seg=8, flat=1.0, bend=None):
    """Mechón: cono redondeado de la base a la punta (con `bend`, curvado hacia ese punto medio).
    `flat` aplana la sección en la dirección de la vista frontal (orejas, crestas)."""
    base, tip = Vector(base), Vector(tip)
    mid = Vector(bend) if bend is not None else (base + tip) / 2
    pts = [base, base * 0.4 + mid * 0.6, mid * 0.6 + tip * 0.4, tip]
    radii = [r, r * 0.82, r * 0.46, r * 0.05]
    return path_tube(name, pts, radii, seg=seg, caps=(True, True))


def smooth_shade(ob):
    for p in ob.data.polygons:
        p.use_smooth = True
    return ob


# ---------------------------------------------------------------- formas lisas y densas

def spline(rows, sub):
    """Catmull-Rom por filas de números: `sub` tramos entre cada dos filas (perfiles sin quiebros)."""
    if sub <= 1:
        return [tuple(r) for r in rows]
    out = []
    n = len(rows)
    for i in range(n - 1):
        p0, p1, p2, p3 = rows[max(i - 1, 0)], rows[i], rows[i + 1], rows[min(i + 2, n - 1)]
        for k in range(sub):
            t = k / sub
            out.append(tuple(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)
                             for a, b, c, d in zip(p0, p1, p2, p3)))
    out.append(tuple(rows[-1]))
    return out


def sloft(name, rows, seg=20, sub=1, rib=0.0):
    """Tubo vertical de secciones elípticas [(cx, cy, z, rx, ry), …] suavizado con `spline`. Una fila
    de radio 0 cierra en un polo (cúpula, sin tapa plana). `rib`: canalé (radio alterno por vértice)."""
    bm = bmesh.new()
    vs = []
    for cx, cy, z, rx, ry in spline(rows, sub):
        if rx <= 1e-4 or ry <= 1e-4:
            vs.append([bm.verts.new((cx, cy, z))])
            continue
        ring = []
        for k in range(seg):
            a = math.pi / 2 + 2 * math.pi * k / seg
            r = 1 + (rib if k % 2 else -rib)
            ring.append(bm.verts.new((cx + math.cos(a) * rx * r, cy + math.sin(a) * ry * r, z)))
        vs.append(ring)
    skin_rings(bm, vs, seg)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf._link(name, bm)


def skin_rings(bm, vs, seg):
    """Une anillos seguidos (uno de un solo vértice es un polo)."""
    for a, b in zip(vs, vs[1:]):
        for k in range(seg):
            k2 = (k + 1) % seg
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                bm.faces.new((a[0], b[k2], b[k]))
            elif len(b) == 1:
                bm.faces.new((a[k], a[k2], b[0]))
            else:
                bm.faces.new((a[k], a[k2], b[k2], b[k]))


def pill(name, c, radii, seg=16, rings=8, frame=None, p=0.55):
    """Bloque de cantos redondos (superelipsoide): hebilla, visera, bolsillos. `p` 1 = elipsoide."""
    ob = ellipsoid(name, (0, 0, 0), (1, 1, 1), seg, rings)
    u, v, w = frame or (Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)))
    c = Vector(c)
    sg = lambda q: math.copysign(abs(q) ** p, q)
    for vt in ob.data.vertices:
        x, y, z = vt.co
        r = max(math.hypot(x, y), 1e-9)
        k = min(r, 1.0) ** p / r if r > 1e-6 else 0
        vt.co = c + u * (radii[0] * sg(x / r) * k * r) + v * (radii[1] * sg(y / r) * k * r) + w * (radii[2] * sg(z))
    return outward(ob)


def brim(name, cy, r, z, reach=0.115, drop=0.05, half=1.2, thick=0.011, cols=14):
    """Visera en media luna que nace de la cinta (radio `r`, altura `z`), sale hacia delante y cae."""
    bm = bmesh.new()
    rows = []
    sec = [(0.0, 1), (0.4, 1), (0.75, 1), (0.95, 0.75), (1.0, 0.0), (0.95, -0.75), (0.5, -1), (0.0, -1)]
    for i in range(cols + 1):
        u = -1 + 2 * i / cols
        a = u * half
        k = max(0.0, 1 - abs(u) ** 2.4)      # las puntas mueren en la cinta
        out = 0.006 + reach * k ** 0.6
        row = []
        for t, s in sec:
            q = r + out * t
            row.append(bm.verts.new((math.sin(a) * q, cy + math.cos(a) * q, z - drop * k ** 0.6 * t ** 1.3 - 0.035 * abs(u) ** 2 + thick * s)))
        rows.append(row)
    for p, q in zip(rows, rows[1:]):
        for j in range(len(sec) - 1):
            bm.faces.new((p[j], p[j + 1], q[j + 1], q[j]))
    for row in (rows[0], rows[-1]):
        bm.faces.new(row)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf._link(name, bm)


def outward(ob):
    """Caras hacia fuera (tras mover los vértices con un marco reflejado)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def knit(ob, seg, cy, k, f):
    """Canalé del gorro: un vértice sí y otro no más oscuro (surcos del punto)."""
    def w(co):
        a = math.atan2((co.y - cy) / k, co.x) - math.pi / 2
        return round(a / (2 * math.pi / seg)) % 2 if math.hypot(co.x, co.y - cy) > 0.02 else 0.5
    return tint(ob, (f, f, f), w)


def trim(ob, c, axis, cut):
    """Quita las caras escondidas dentro del cuerpo: las que quedan enteras por detrás de `cut` (m)
    desde `c` a lo largo de `axis` (media nariz, medio botón, la raíz de un dedo…)."""
    c, axis = Vector(c), Vector(axis)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    dead = [f for f in bm.faces if all((v.co - c).dot(axis) < cut for v in f.verts)]
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def lock(name, base, bend, tip, r, seg=7, n=5):
    """Mechón gordito: curva de Bézier de la base a la punta, panza a un tercio y punta redonda."""
    base, bend, tip = Vector(base), Vector(bend), Vector(tip)
    pts, rad = [], []
    for i in range(n + 1):
        t = math.sin(math.pi / 2 * i / n)
        pts.append(base * (1 - t) ** 2 + bend * (2 * t * (1 - t)) + tip * t * t)
        rad.append(r * (0.9 + 0.55 * t) * max(0.0, 1 - t ** 1.45) + 0.001)
    return path_tube(name, pts, rad, seg=seg)


# ---------------------------------------------------------------- cuerpo

# Cabeza: elipsoide relleno (la mitad de abajo, más corta) con mofletes mullidos que sobresalen.
HEAD_CY = 0.01
HEAD_CZ = 1.435
HEAD_R = (0.328, 0.252)
HEAD_UP = 0.333
HEAD_DOWN = 0.265
HEAD_TOP = HEAD_CZ + HEAD_UP
CHEEK = (0.25, 0.1, 1.335)

# Ojos (centro, semiejes en la vista de frente); el juego pinta iris, pupila y brillos en el
# sombreador a partir de la caja de cada ojo (characterModel.ts).
EYE_X = 0.126
EYE_Z = 1.452
EYE_R = (0.079, 0.1)
NOSE_Z = 1.372
MUZZLE_Z = 1.328
MUZZLE_X = 0.046


def head_surface(lat, az):
    """Punto de la cabeza en latitud `lat` (−π/2 barbilla … π/2 coronilla) y azimut `az` (π/2 = frente)."""
    s, c = math.sin(lat), max(0.0, math.cos(lat))
    r = c ** 0.9
    p = Vector((HEAD_R[0] * r * math.cos(az), HEAD_CY + HEAD_R[1] * r * math.sin(az),
                HEAD_CZ + s * (HEAD_UP if s > 0 else HEAD_DOWN)))
    for sx in (-1, 1):
        d = ((p.x - sx * CHEEK[0]) / 0.125) ** 2 + ((p.y - CHEEK[1]) / 0.15) ** 2 + ((p.z - CHEEK[2]) / 0.085) ** 2
        p += Vector((sx * 0.8, 0.5, -0.2)) * (0.032 * math.exp(-d))
    return p


def head_mesh(name, seg, rings):
    bm = bmesh.new()
    vs = [[bm.verts.new(head_surface(-math.pi / 2, 0))]]
    for i in range(1, rings):
        lat = -math.pi / 2 + math.pi * i / rings
        vs.append([bm.verts.new(head_surface(lat, math.pi / 2 + 2 * math.pi * k / seg)) for k in range(seg)])
    vs.append([bm.verts.new(head_surface(math.pi / 2, 0))])
    skin_rings(bm, vs, seg)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


_FACE = {}


def face_tree():
    """La cara con el hocico, muy fina, para apoyar encima ojos, nariz, boca y bigotes."""
    if 'head' not in _FACE:
        bm = head_mesh('cara', 160, 100)
        _FACE['head'] = BVHTree.FromBMesh(bm)
        bm.free()
    return _FACE['head']


def face_hit(x, z):
    hit = face_tree().ray_cast(Vector((x, 2, z)), Vector((0, -1, 0)))
    if hit[0] is None:
        raise ValueError(f'fuera de la cara: {x}, {z}')
    return hit[0]


def face_point(x, z):
    """Punto de la cara (superficie delantera de la cabeza) en (x, z) y su normal (suave)."""
    e = 0.012
    p = face_hit(x, z)
    du = face_hit(x + e, z) - face_hit(x - e, z)
    dw = face_hit(x, z + e) - face_hit(x, z - e)
    n = dw.cross(du).normalized()
    return p, (n if n.y > 0 else -n)


def face_frame(n):
    """Marco (u, v = normal, w) de una pieza pegada a la cara."""
    w = Vector((0, 0, 1))
    u = w.cross(n).normalized() * -1
    w = n.cross(u).normalized() * -1
    return (u, n, w)


def face_disc(name, cx, cz, rx, rz, dome, sink, seg=32, rings=6):
    """Óvalo abombado que sigue la curva de la cara (ojos y párpados): de frente es un óvalo
    perfecto; el borde se mete `sink` en la cabeza y el centro sobresale `dome`."""
    bm = bmesh.new()
    vs = []
    for i in range(rings + 1):
        r = math.sin(math.pi / 2 * i / rings)
        h = -sink + (dome + sink) * math.sqrt(max(0.0, 1 - r ** 3))
        ring = []
        for k in range(1 if i == 0 else seg):
            a = 2 * math.pi * k / seg
            p, n = face_point(cx + rx * r * math.cos(a), cz + rz * r * math.sin(a))
            # la normal se tuerce algo hacia delante: los ojos miran al frente, no a los lados
            n = (n + Vector((0, 0.8, 0))).normalized()
            ring.append(bm.verts.new(p + n * h))
        vs.append(ring)
    skin_rings(bm, vs, seg)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = cf._link(name, bm)
    if sum(f.normal.y * f.area for f in ob.data.polygons) < 0:
        ob.data.flip_normals()
    return ob


def tint(ob, rgb, weight):
    """Tiñe por vértice (suave): multiplica por mix(1, rgb, weight(co))."""
    me = ob.data
    attr = cf._color_layer(me)
    for p in me.polygons:
        for li, vi in zip(p.loop_indices, p.vertices):
            k = weight(me.vertices[vi].co)
            c = attr.data[li].color
            attr.data[li].color = tuple(c[i] * (1 + (rgb[i] - 1) * k) for i in range(3)) + (1.0,)
    return ob


def torso_weights(co):
    return zweights([
        (0.9, {'cadera': 1.0}),
        (0.97, {'cadera': 0.5, 'columna': 0.5}),
        (1.03, {'columna': 1.0}),
        (1.09, {'columna': 0.5, 'pecho': 0.5}),
        (1.15, {'pecho': 1.0}),
        (1.2, {'pecho': 0.7, 'cuello': 0.3}),
    ])(co)


def torso():
    """Camisa: tronco de pera (barriguita), cuello vuelto y dos botones."""
    ob = finish_part(sloft('torso', [
        (0, 0.0, 0.88, 0.17, 0.136),
        (0, 0.006, 0.94, 0.184, 0.152),
        (0, 0.012, 1.01, 0.185, 0.156),
        (0, 0.008, 1.09, 0.169, 0.143),
        (0, 0.0, 1.155, 0.143, 0.121),
        (0, -0.004, 1.205, 0.1, 0.088),
        (0, -0.006, 1.24, 0.04, 0.036),
    ], seg=24), 'shirt', torso_weights)
    # cuello: rulo mullido bajo la barbilla
    collar = finish_part(sloft('cuello_camisa', [
        (0, 0.0, 1.2, 0.118, 0.103), (0, 0.001, 1.188, 0.146, 0.128), (0, 0.004, 1.154, 0.164, 0.146), (0, 0.004, 1.137, 0.158, 0.14), (0, 0.004, 1.139, 0.14, 0.12),
    ], seg=24), 'shirt', torso_weights)
    mult(collar, 0.8)
    parts = [ob, collar]
    for k, (z, y) in enumerate(((1.085, 0.152), (1.02, 0.167))):
        b = finish_part(ellipsoid(f'boton_camisa_{k}', (0, y, z), (0.014, 0.007, 0.02), seg=12, rings=4), 'detalle', torso_weights)
        absolute(b, '#fff4dc')
        parts.append(b)
    return parts


def pelvis():
    """Pantalón (cadera) con cinturón, hebilla y trabillas."""
    w = zweights([(0.74, {'cadera': 0.8, 'muslo_i': 0.1, 'muslo_d': 0.1}), (0.84, {'cadera': 1.0}), (0.98, {'cadera': 1.0})])
    ob = finish_part(sloft('cadera', [
        (0, 0, 0.695, 0.0, 0.0), (0, 0, 0.712, 0.13, 0.1), (0, 0, 0.77, 0.184, 0.143),
        (0, 0.002, 0.85, 0.194, 0.155), (0, 0.005, 0.945, 0.192, 0.158),
    ], seg=24), 'pants', w)
    bw = lambda co: {'cadera': 0.6, 'columna': 0.4}
    belt = finish_part(sloft('cinturon', [
        (0, 0.006, 0.903, 0.19, 0.155), (0, 0.006, 0.909, 0.204, 0.17), (0, 0.006, 0.945, 0.204, 0.17), (0, 0.006, 0.951, 0.188, 0.154),
    ], seg=24), 'detalle', bw)
    absolute(belt, BELT)
    parts = [ob, belt]
    for name, r, y, col in (('hebilla', (0.036, 0.012, 0.036), 0.175, BRASS), ('hebilla_hueco', (0.021, 0.012, 0.021), 0.1785, BELT),
                            ('hebilla_pua', (0.005, 0.011, 0.024), 0.1815, BRASS)):
        big = name != 'hebilla_pua'
        b = finish_part(trim(pill(name, (0, y, 0.927), r, seg=12 if big else 6, rings=6 if big else 4), (0, y, 0), (0, 1, 0), 0.0005), 'detalle', bw)
        absolute(b, col)
        parts.append(b)
    return parts


def leg(s, sx):
    """Pierna (pantalón) de la cadera al tobillo: rechoncha, con el bajo vuelto."""
    x = sx * 0.09
    w = zweights([
        (0.1, {f'pierna_{s}': 0.85, f'pie_{s}': 0.15}),
        (0.18, {f'pierna_{s}': 1.0}),
        (0.33, {f'pierna_{s}': 0.85, f'muslo_{s}': 0.15}),
        (0.4, {f'pierna_{s}': 0.5, f'muslo_{s}': 0.5}),
        (0.47, {f'muslo_{s}': 0.85, f'pierna_{s}': 0.15}),
        (0.6, {f'muslo_{s}': 1.0}),
        (0.76, {f'muslo_{s}': 0.85, 'cadera': 0.15}),
        (0.86, {f'muslo_{s}': 0.5, 'cadera': 0.5}),
    ])
    ob = finish_part(sloft(f'pierna_{s}', [
        (x, 0.0, 0.17, 0.076, 0.078),
        (x, 0.004, 0.25, 0.086, 0.088),
        (x, 0.01, 0.38, 0.087, 0.09),
        (x, 0.006, 0.52, 0.091, 0.094),
        (x + sx * 0.008, 0.0, 0.66, 0.096, 0.102),
        (x + sx * 0.01, 0.0, 0.84, 0.098, 0.11),
    ], seg=16), 'pants', w)
    # bajo vuelto: rulo más claro
    cuff = finish_part(sloft(f'bajo_{s}', [
        (x, 0, 0.112, 0.07, 0.072), (x, 0, 0.106, 0.09, 0.092), (x, 0, 0.13, 0.099, 0.101),
        (x, 0, 0.195, 0.097, 0.099), (x, 0, 0.215, 0.08, 0.082),
    ], seg=16), 'pants', w)
    mult(cuff, 1.35)
    return [ob, cuff]


def foot(s, sx):
    """Pata trasera: bollo redondo de pelo con tres deditos gordos y almohadillas rosas debajo."""
    x = sx * 0.092
    w = zweights([(0.0, {f'pie_{s}': 1.0}), (0.08, {f'pie_{s}': 1.0}), (0.13, {f'pie_{s}': 0.55, f'pierna_{s}': 0.45})])
    parts = [finish_part(ellipsoid(f'pata_{s}', (x, 0.04, 0.066), (0.094, 0.128, 0.066), seg=14, rings=8), 'skin', w)]
    for k, dx in enumerate((-0.056, 0.0, 0.056)):
        c = Vector((x + dx, 0.148 - abs(dx) * 0.45, 0.046))
        parts.append(finish_part(trim(ellipsoid(f'dedo_{s}_{k}', c, (0.033, 0.042, 0.044), seg=9, rings=6), c, (0, 1, 0), -0.008), 'skin', w))
    pad = finish_part(ellipsoid(f'almohadilla_{s}', (x, 0.035, 0.005), (0.05, 0.05, 0.008), seg=10, rings=3), 'detalle', w)
    absolute(pad, PINK)
    parts.append(pad)
    return parts


def arm(s, sx):
    """Manga corta con dobladillo, antebrazo de pelo y zarpa-manopla: dedos insinuados, pulgar y
    almohadillas en la palma."""
    x = sx * ARM_X
    sleeve_w = zweights([
        (ELBOW_Z, {f'brazo_{s}': 0.7, f'antebrazo_{s}': 0.3}),
        (ELBOW_Z + 0.05, {f'brazo_{s}': 1.0}),
        (SHOULDER_Z - 0.02, {f'brazo_{s}': 0.85, f'hombro_{s}': 0.15}),
        (SHOULDER_Z + 0.04, {f'brazo_{s}': 0.45, 'pecho': 0.35, f'hombro_{s}': 0.2}),
    ])
    sleeve = finish_part(sloft(f'manga_{s}', [
        (x, 0, ELBOW_Z + 0.05, 0.068, 0.07),
        (x + sx * 0.002, 0, 1.1, 0.071, 0.073),
        (x - sx * 0.008, 0, 1.16, 0.068, 0.07),
        (x - sx * 0.032, 0, 1.2, 0.058, 0.06),
        (x - sx * 0.065, 0, 1.226, 0.036, 0.042),
        (x - sx * 0.085, 0, 1.232, 0.0, 0.0),
    ], seg=16), 'shirt', sleeve_w)
    hem = finish_part(sloft(f'dobladillo_{s}', [
        (x, 0, 1.02, 0.055, 0.057), (x, 0, 1.008, 0.071, 0.073), (x, 0, 1.025, 0.079, 0.081),
        (x, 0, 1.055, 0.078, 0.08), (x, 0, 1.066, 0.066, 0.068),
    ], seg=16), 'shirt', sleeve_w)
    mult(hem, 0.8)
    fore_w = zweights([
        (WRIST_Z, {f'antebrazo_{s}': 0.7, f'mano_{s}': 0.3}),
        (WRIST_Z + 0.06, {f'antebrazo_{s}': 1.0}),
        (ELBOW_Z - 0.04, {f'antebrazo_{s}': 0.85, f'brazo_{s}': 0.15}),
        (ELBOW_Z, {f'antebrazo_{s}': 0.5, f'brazo_{s}': 0.5}),
        (ELBOW_Z + 0.06, {f'brazo_{s}': 0.85, f'antebrazo_{s}': 0.15}),
    ])
    fore = finish_part(sloft(f'antebrazo_{s}', [
        (x, 0, WRIST_Z - 0.03, 0.044, 0.046),
        (x, 0, WRIST_Z + 0.03, 0.047, 0.05),
        (x, 0, WRIST_Z + 0.1, 0.053, 0.056),
        (x, 0, ELBOW_Z - 0.03, 0.057, 0.059),
        (x, 0, ELBOW_Z + 0.05, 0.055, 0.057),
    ], seg=14), 'skin', fore_w)
    hw = zweights([(0.66, {f'mano_{s}': 1.0}), (0.78, {f'mano_{s}': 1.0}), (0.82, {f'mano_{s}': 0.6, f'antebrazo_{s}': 0.4})])
    parts = [sleeve, hem, fore]
    parts.append(finish_part(ellipsoid(f'mano_{s}', (x, 0.004, 0.742), (0.06, 0.07, 0.066), seg=14, rings=8), 'skin', hw))
    # tres dedos gordos en el borde de abajo y el pulgar delante
    for k, dy in enumerate((-0.044, 0.0, 0.044)):
        c = Vector((x - sx * 0.004, 0.004 + dy, 0.694 + abs(dy) * 0.2))
        parts.append(finish_part(trim(ellipsoid(f'dedo_mano_{s}_{k}', c, (0.036, 0.029, 0.036), seg=9, rings=6), c, (0, 0, -1), -0.012), 'skin', hw))
        c = Vector((x - sx * 0.036, 0.004 + dy * 0.92, 0.695 + abs(dy) * 0.2))
        t = finish_part(trim(ellipsoid(f'yema_mano_{s}_{k}', c, (0.008, 0.013, 0.014), seg=8, rings=4), c, (-sx, 0, 0), 0.0005), 'detalle', hw)
        absolute(t, PINK)
        parts.append(t)
    parts.append(finish_part(ellipsoid(f'pulgar_{s}', (x - sx * 0.028, 0.058, 0.76), (0.028, 0.029, 0.034), seg=10, rings=6), 'skin', hw))
    c = Vector((x - sx * 0.054, 0.004, 0.744))
    pad = finish_part(trim(ellipsoid(f'almohadilla_mano_{s}', c, (0.012, 0.031, 0.024), seg=10, rings=5), c, (-sx, 0, 0), 0.0005), 'detalle', hw)
    absolute(pad, PINK)
    parts.append(pad)
    return parts


def head():
    """Cabezota redonda con mofletes, orejas, ojos enormes, párpados (pieza aparte), nariz con
    brillo, hocico mullido, boca en «w» y bigotes."""
    head_w = one('cabeza')
    hd = finish_part(cf._link('cabeza', head_mesh('cabeza', 40, 22)), 'skin', head_w)
    # coloretes en los mofletes y sombra suave bajo la barbilla
    for sx in (-1, 1):
        tint(hd, (1.0, 0.62, 0.6), lambda c, sx=sx: 0.8 * math.exp(-(((c.x - sx * 0.215) / 0.06) ** 2 + ((c.z - 1.33) / 0.042) ** 2) ** 1.4) if c.y > 0 else 0.0)
    tint(hd, (0.86, 0.84, 0.88), lambda c: smooth((1.25 - c.z) / 0.07))
    parts = [hd]
    # hocico: dos bollitos bajo la nariz y la barbilla
    lumps = []
    for sx in (-1, 1):
        p, nrm = face_point(sx * MUZZLE_X, MUZZLE_Z)
        lumps.append((p - nrm * 0.008, nrm, (0.06, 0.045, 0.045)))
    p, nrm = face_point(0, MUZZLE_Z - 0.04)
    lumps.append((p - nrm * 0.008, nrm, (0.038, 0.026, 0.026)))
    bms = []
    for k, (c, nrm, r) in enumerate(lumps):
        n = (16, 9) if k < 2 else (12, 6)
        parts.append(finish_part(trim(ellipsoid(f'hocico_{k}', c, r, seg=n[0], rings=n[1], frame=face_frame(nrm)), c, nrm, -0.004), 'skin', head_w))
        fine = ellipsoid('fino', c, r, seg=64, rings=40, frame=face_frame(nrm))
        bms.append(BVHTree.FromPolygons([v.co.copy() for v in fine.data.vertices], [tuple(q.vertices) for q in fine.data.polygons]))
        bpy.data.objects.remove(fine)

    def front(x, z, out=0.0):
        """Lo que asoma más en (x, z): la cara o el hocico, `out` por delante."""
        best = face_hit(x, z)
        for t in bms:
            h = t.ray_cast(Vector((x, 2, z)), Vector((0, -1, 0)))
            if h[0] is not None and h[0].y > best.y:
                best = h[0]
        return best + Vector((0, out, 0))

    # nariz: triangulito gordo de cantos redondos
    p = front(0, NOSE_Z)
    nose = ellipsoid('nariz', p + Vector((0, 0.004, 0)), (0.036, 0.022, 0.024), seg=16, rings=9)
    for v in nose.data.vertices:
        k = (v.co.z - p.z) / 0.024
        v.co.x *= 0.84 + 0.26 * k
    finish_part(trim(nose, p, (0, 1, 0), -0.004), 'detalle', head_w)
    absolute(nose, PINK)
    parts.append(nose)
    # boca en «w»: dos curvas bajo los bollitos y la rayita que baja de la nariz
    mw, mz, md = 0.066, MUZZLE_Z - 0.021, 0.021
    pts = []
    for k in range(-7, 8):
        x = mw * k / 7
        pts.append(front(x, mz - md * math.sin(math.pi * min(1.0, abs(x) / mw) ** 0.85) + 0.004 * (abs(x) / mw) ** 3, 0.001))
    mouth = finish_part(path_tube('boca', pts, [0.0025 + 0.0032 * (1 - (abs(k) / 7) ** 4) for k in range(-7, 8)], seg=5), 'detalle', head_w)
    absolute(mouth, MOUTH)
    line = [front(0, NOSE_Z - 0.012 - (NOSE_Z - 0.012 - mz) * k / 3, 0.0005) for k in range(4)]
    phil = finish_part(path_tube('surco', line, [0.0045] * 4, seg=5), 'detalle', head_w)
    absolute(phil, MOUTH)
    parts += [mouth, phil]
    for sx in (-1, 1):
        cx = sx * EYE_X
        parts.append(finish_part(face_disc(f'ojo_{sx}', cx, EYE_Z, *EYE_R, 0.02, 0.004, seg=28, rings=5), 'eyes', head_w))
        lid = finish_part(face_disc(f'parpado_{sx}', cx, EYE_Z, EYE_R[0] * 1.05, EYE_R[1] * 1.04, 0.027, 0.005, seg=24, rings=4), 'parpado', head_w)
        # pestaña: arco gordo hacia abajo (ojo cerrado y feliz) con las puntas finas
        lash = []
        for k in range(11):
            t = -1 + 2 * k / 10
            u, dz = 0.062 * t, 0.012 - 0.036 * (1 - t * t)
            q, n = face_point(cx + u, EYE_Z + dz)
            r = min(1.0, math.hypot(u / (EYE_R[0] * 1.05), dz / (EYE_R[1] * 1.04)))
            n = (n + Vector((0, 0.8, 0))).normalized()
            lash.append(q + n * (-0.005 + 0.032 * math.sqrt(1 - r ** 3) + 0.001))
        lash_ob = finish_part(path_tube(f'pestanas_{sx}', lash, [0.003 + 0.0055 * (1 - (abs(k - 5) / 5) ** 3) for k in range(11)], seg=4), 'parpado', head_w)
        absolute(lash_ob, MOUTH)
        parts += [lid, lash_ob]
        # bigotes: tres por lado, finos y curvos, del hocico hacia fuera
        for k, (dz, up) in enumerate(((0.014, 0.036), (0.0, 0.0), (-0.014, -0.036))):
            a = front(sx * 0.082, MUZZLE_Z + 0.004 + dz, -0.004)
            tip = a + Vector((sx * 0.2, -0.05, up - 0.012))
            bend = (a + tip) / 2 + Vector((sx * 0.01, 0.035, 0.03 + up * 0.35))
            pts = [a * (1 - t) ** 2 + bend * (2 * t * (1 - t)) + tip * t * t for t in (0, 0.25, 0.5, 0.75, 1)]
            wsk = finish_part(path_tube(f'bigote_{sx}_{k}', pts, [0.0036, 0.0033, 0.0028, 0.002, 0.0008], seg=3), 'detalle', head_w)
            absolute(wsk, WHISKER)
            parts.append(wsk)
        parts += ear(sx)
    return parts


def ear(sx):
    """Oreja con volumen: triángulo mullido de punta redonda, hueco rosa delante y mechoncito."""
    base, axis, side = ear_frame(sx)
    fwd = side.cross(axis).normalized()
    if fwd.y < 0:
        fwd = -fwd
    ew = one(f'oreja_{sx > 0 and "d" or "i"}')
    seg = 16
    bm = bmesh.new()
    vs = []
    rows = [(-0.04, 0.112, 0.058), (0.02, 0.105, 0.057), (0.065, 0.09, 0.051), (0.11, 0.072, 0.043), (0.155, 0.05, 0.034), (0.193, 0.029, 0.023), (0.216, 0.0125, 0.0115)]
    for h, rw, rd in rows:
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            sn = math.sin(a)
            # la cara de delante es cóncava: el hueco de la oreja
            hollow = 0.55 * max(0.0, sn) ** 3 * smooth((h + 0.03) / 0.06) * (1 - smooth((h - 0.13) / 0.08))
            ring.append(bm.verts.new(base + axis * h + side * (rw * math.cos(a)) + fwd * (rd * (sn - hollow))))
        vs.append(ring)
    vs.append([bm.verts.new(base + axis * EAR_LEN * 0.972)])
    skin_rings(bm, vs, seg)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    parts = [finish_part(cf._link(f'oreja_{sx}', bm), 'skin', ew)]
    # interior rosa: gota abombada que rellena el hueco
    inner = ellipsoid(f'oreja_dentro_{sx}', (0, 0, 0), (1, 1, 1), seg=10, rings=7)
    for v in inner.data.vertices:
        t = (v.co.z + 1) / 2
        w = 0.074 * (1 - 0.62 * t)
        v.co = base + axis * (-0.02 + 0.175 * t) + side * (v.co.x * w) + fwd * (v.co.y * 0.012 + 0.036 - 0.016 * t)
    finish_part(outward(inner), 'detalle', ew)
    absolute(inner, PINK_EAR)
    parts.append(inner)
    # mechoncito: dos puntas de pelo desde el lado de dentro
    for k, (du, h, ln) in enumerate(((-0.046, -0.005, 0.12), (-0.012, -0.015, 0.1))):
        a = base + side * du + axis * h + fwd * 0.036
        b = a + axis * ln + side * 0.024 + fwd * 0.012
        t = finish_part(lock(f'mechon_oreja_{sx}_{k}', a, (a + b) / 2 + fwd * 0.018, b, 0.019, seg=5, n=3), 'hair', ew)
        mult(t, 1.12)
        parts.append(t)
    return parts


def tail():
    """Cola larga y mullida a lo largo de la polilínea de reposo, con la punta redonda y gorda."""
    pts = [Vector(p) for p in spline(TAIL, 4)]
    end = (pts[-1] - pts[-3]).normalized()
    n0 = len(pts)
    n = n0 + 3
    radii = []
    for i in range(n0):
        t = i / (n0 - 1)
        radii.append(0.066 + 0.026 * smooth(t * 1.3))
    for a in (30, 58, 80):
        pts.append(pts[n0 - 1] + end * (0.092 * math.sin(math.radians(a))))
        radii.append(0.092 * math.cos(math.radians(a)))
    ob = path_tube('cola', pts, radii, seg=12)
    segs = [(name, Vector(TAIL[a]), Vector(TAIL[z])) for name, a, z in TAIL_BONES]

    def wfn(co):
        # peso fundido con la distancia a cada hueso (más ancho que un vértice: dobla sin quiebros)
        ws = {}
        for name, a, b in segs:
            ab = b - a
            t = max(0.0, min(1.0, (co - a).dot(ab) / ab.length_squared))
            ws[name] = 1 / max(0.02, (a + ab * t - co).length - 0.03) ** 3
        tot = sum(ws.values())
        out = {k: v / tot for k, v in ws.items() if v / tot > 0.03}
        near = smooth((co.y + 0.24) / 0.1)
        if near > 0:
            out = {k: v * (1 - 0.45 * near) for k, v in out.items()}
            out['cadera'] = 0.45 * near
        return out
    finish_part(ob, 'skin', wfn)
    return [ob]


# ---------------------------------------------------------------- mechones y gorros

def tuft(name, bone, spikes):
    parts = []
    for k, (b, bend, t, r) in enumerate(spikes):
        parts.append(finish_part(lock(f'{name}_{k}', b, bend, t, r), 'hair', one(bone)))
    return cf.join(parts, name)


def hairstyles():
    out = []
    top = HEAD_TOP
    # 0 tupé: tres mechones gordos en la frente, el del centro más alto y curvado hacia delante
    out.append(tuft('pelo_corto', 'pelo_corto', [
        ((0.0, 0.03, top - 0.035), (0.0, 0.07, top + 0.12), (0.0, 0.2, top + 0.055), 0.046),
        ((-0.05, 0.03, top - 0.04), (-0.07, 0.07, top + 0.07), (-0.115, 0.17, top + 0.005), 0.038),
        ((0.05, 0.03, top - 0.04), (0.07, 0.07, top + 0.07), (0.115, 0.17, top + 0.005), 0.038),
    ]))
    # 1 melena: mofletes lanudos (tres puntas por lado)
    spikes = []
    for sx in (-1, 1):
        for z, dy, ln, up in ((1.4, 0.02, 0.1, 0.02), (1.335, 0.01, 0.125, -0.02), (1.275, 0.0, 0.1, -0.06)):
            b = Vector((sx * 0.255, dy, z))
            t = b + Vector((sx * (0.075 + ln * 0.5), -0.03, up))
            spikes.append((b, (b + t) / 2 + Vector((sx * 0.02, 0.0, -0.02)), t, 0.04))
    out.append(tuft('pelo_melena', 'pelo_melena', spikes))
    # 2 rapado: un pincelito de dos pelos en la coronilla
    out.append(tuft('pelo_rapado', 'pelo_rapado', [
        ((0.0, 0.0, top - 0.02), (0.0, 0.0, top + 0.05), (0.03, 0.045, top + 0.065), 0.024),
        ((0.0, -0.01, top - 0.02), (0.0, -0.02, top + 0.04), (-0.035, -0.01, top + 0.05), 0.02),
    ]))
    # 3 recogido: cresta peinada hacia atrás (el pompón va aparte para poder quitarlo bajo un gorro)
    out.append(tuft('pelo_recogido', 'pelo_recogido', [
        ((0.0, 0.13, top - 0.065), (0.0, 0.07, top + 0.06), (0.0, -0.12, top + 0.03), 0.058),
        ((0.0, 0.17, top - 0.1), (0.0, 0.16, top + 0.02), (0.0, 0.03, top + 0.02), 0.042),
    ]))
    out.append(finish_part(ellipsoid('pelo_bollo', (0, -0.15, top + 0.035), (0.068, 0.068, 0.062), seg=14, rings=8), 'hair', one('pelo_bollo')))
    return out


def hats():
    # Gorro de lana: cúpula de canalé (las orejas salen por encima), vuelta doblada y borla redonda.
    cy = HEAD_CY - 0.004
    k = 0.82
    ring = lambda z, r: (0, cy, z, r, r * k)
    seg = 40
    dome = sloft('gorro_lana', [ring(1.665, 0.297), ring(1.71, 0.288), ring(1.75, 0.262), ring(1.79, 0.208), ring(1.816, 0.135), ring(1.828, 0.062), ring(1.831, 0)],
                 seg=seg, rib=0.014)
    finish_part(dome, 'hat', one('gorro_lana'))
    knit(dome, seg, cy, k, 0.72)
    band = sloft('gorro_vuelta', [ring(1.59, 0.294), ring(1.582, 0.316), ring(1.62, 0.327), ring(1.662, 0.32), ring(1.675, 0.298)],
                 seg=seg, rib=0.016)
    finish_part(band, 'hat', one('gorro_lana'))
    knit(band, seg, cy, k, 0.66)
    pom = finish_part(ellipsoid('borla', (0, HEAD_CY, 1.878), (0.068, 0.068, 0.064), seg=14, rings=9), 'hat', one('gorro_lana'))
    mult(pom, 1.15)
    beanie = cf.join([dome, band, pom], 'gorro_lana')
    # Gorra de marinero: copa blanca mullida encajada en la coronilla, entre las orejas, cinta
    # oscura con un botón dorado y visera corta de charol.
    c = lambda z, r: (0, 0.02, z, r, r)
    crown = sloft('gorra', [c(1.775, 0.162), c(1.786, 0.19), c(1.822, 0.21), c(1.856, 0.196), c(1.874, 0.14), c(1.88, 0)], seg=24)
    finish_part(crown, 'hat', one('gorra'))
    band = sloft('gorra_cinta', [c(1.67, 0.15), c(1.69, 0.169), c(1.782, 0.171)], seg=24)
    finish_part(band, 'detalle', one('gorra'))
    absolute(band, '#24406e')
    visor = brim('visera', 0.02, 0.15, 1.716)
    finish_part(visor, 'detalle', one('gorra'))
    absolute(visor, '#1c3157')
    anchor = finish_part(ellipsoid('gorra_boton', (0, 0.191, 1.75), (0.024, 0.011, 0.024), seg=14, rings=4), 'detalle', one('gorra'))
    absolute(anchor, BRASS)
    cap = cf.join([crown, band, visor, anchor], 'gorra')
    return [beanie, cap]


# ---------------------------------------------------------------- abrigo

def coat():
    """Abrigo de lona (material `coat`): hasta medio muslo, cuello subido, mangas hasta la
    muñeca, solapa cruzada, botones de latón y bolsillos con tapeta."""
    w = zweights([
        (0.5, {'cadera': 1.0}),
        (0.97, {'cadera': 0.6, 'columna': 0.4}),
        (1.03, {'columna': 1.0}),
        (1.09, {'columna': 0.5, 'pecho': 0.5}),
        (1.15, {'pecho': 1.0}),
        (1.22, {'pecho': 0.8, 'cuello': 0.2}),
    ])
    prof = [
        (0, -0.002, 0.6, 0.215, 0.176), (0, 0.002, 0.76, 0.217, 0.186), (0, 0.006, 0.92, 0.217, 0.197),
        (0, 0.01, 1.01, 0.209, 0.186), (0, 0.006, 1.09, 0.188, 0.162), (0, 0.0, 1.155, 0.16, 0.138), (0, -0.004, 1.21, 0.11, 0.098),
        (0, -0.006, 1.245, 0.04, 0.036),
    ]
    parts = [finish_part(sloft('abrigo', prof, seg=24), 'coat', w)]
    r = lambda z, a, b: (0, -0.002, z, a, b)
    hem = finish_part(sloft('abrigo_bajo', [r(0.57, 0.195, 0.157), r(0.552, 0.218, 0.178), r(0.602, 0.226, 0.186), r(0.62, 0.21, 0.17)], seg=24), 'coat', w)
    mult(hem, 0.84)
    collar = finish_part(sloft('abrigo_cuello', [
        (0, 0, 1.217, 0.125, 0.108), (0, 0, 1.204, 0.16, 0.142), (0, 0.002, 1.15, 0.187, 0.168), (0, 0.002, 1.128, 0.182, 0.162), (0, 0.002, 1.128, 0.158, 0.138),
    ], seg=24), 'coat', w)
    mult(collar, 0.8)
    parts += [hem, collar]

    def front_y(z):
        for a, b in zip(prof, prof[1:]):
            if z <= b[2]:
                t = max(0.0, (z - a[2]) / (b[2] - a[2]))
                return a[1] + a[4] + (b[1] + b[4] - a[1] - a[4]) * t
        return 0.1
    # tapeta del cierre
    flap = [(0, front_y(z) - 0.004, z) for z in (0.6, 0.72, 0.84, 0.96, 1.05, 1.12)]
    fl = path_tube('abrigo_tapeta', flap, [0.03] * 6, seg=8)
    for v in fl.data.vertices:
        v.co.y = front_y(v.co.z) - 0.004 + (v.co.y - front_y(v.co.z) + 0.004) * 0.36
    finish_part(fl, 'coat', w)
    mult(fl, 0.88)
    parts.append(fl)
    for k, z in enumerate((0.84, 0.95, 1.055)):
        btn = finish_part(ellipsoid(f'boton_{k}', (0, front_y(z) + 0.007, z), (0.02, 0.009, 0.026), seg=10, rings=4), 'botones', w)
        absolute(btn, BRASS)
        parts.append(btn)
    for sx in (-1, 1):
        n = Vector((sx * 0.55, 1, 0)).normalized()
        c = Vector((sx * 0.115, 0.154, 0.72))
        pk = finish_part(pill(f'abrigo_bolsillo_{sx}', c, (0.048, 0.014, 0.055), seg=8, rings=4, frame=face_frame(n)), 'coat', w)
        fp = finish_part(pill(f'abrigo_solapa_{sx}', c + n * 0.006 + Vector((0, 0, 0.05)), (0.053, 0.015, 0.02), seg=8, rings=4, frame=face_frame(n)), 'coat', w)
        mult(pk, 0.92)
        mult(fp, 0.78)
        parts += [pk, fp]
    for s, sx in SIDES:
        x = sx * ARM_X
        sw = zweights([
            (WRIST_Z + 0.07, {f'antebrazo_{s}': 1.0}),
            (ELBOW_Z - 0.04, {f'antebrazo_{s}': 0.85, f'brazo_{s}': 0.15}),
            (ELBOW_Z, {f'antebrazo_{s}': 0.5, f'brazo_{s}': 0.5}),
            (ELBOW_Z + 0.06, {f'brazo_{s}': 0.9, f'antebrazo_{s}': 0.1}),
            (SHOULDER_Z - 0.02, {f'brazo_{s}': 0.85, f'hombro_{s}': 0.15}),
            (SHOULDER_Z + 0.04, {f'brazo_{s}': 0.45, 'pecho': 0.35, f'hombro_{s}': 0.2}),
        ])
        sl = finish_part(sloft(f'abrigo_manga_{s}', [
            (x, 0, WRIST_Z + 0.12, 0.068, 0.07),
            (x, 0, ELBOW_Z - 0.03, 0.077, 0.079),
            (x + sx * 0.002, 0, 1.08, 0.084, 0.086),
            (x - sx * 0.006, 0, 1.15, 0.081, 0.083),
            (x - sx * 0.03, 0, 1.2, 0.068, 0.07),
            (x - sx * 0.07, 0, 1.232, 0.042, 0.046),
            (x - sx * 0.09, 0, 1.238, 0.0, 0.0),
        ], seg=14), 'coat', sw)
        cuff = finish_part(sloft(f'abrigo_puno_{s}', [
            (x, 0, WRIST_Z + 0.08, 0.052, 0.054), (x, 0, WRIST_Z + 0.05, 0.07, 0.072), (x, 0, WRIST_Z + 0.06, 0.08, 0.082),
            (x, 0, WRIST_Z + 0.115, 0.081, 0.083), (x, 0, WRIST_Z + 0.128, 0.066, 0.068),
        ], seg=14), 'coat', sw)
        mult(cuff, 0.82)
        parts += [sl, cuff]
    return parts


# ---------------------------------------------------------------- esqueleto

def make_armature():
    ad = bpy.data.armatures.new('persona_esqueleto')
    arm = bpy.data.objects.new('persona_esqueleto', ad)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    eb = {}
    for name, head_, tail, parent, zaxis in bone_specs():
        b = ad.edit_bones.new(name)
        b.head = head_
        b.tail = tail
        b.align_roll(Vector(zaxis))
        b.use_deform = name != 'raiz'
        if parent:
            b.parent = eb[parent]
        eb[name] = b
    bpy.ops.object.mode_set(mode='OBJECT')
    return arm


# ---------------------------------------------------------------- poses

def S(t, k=1, ph=0.0):
    """Seno cíclico: `k` vueltas enteras por ciclo (encaja al repetir)."""
    return math.sin(2 * math.pi * (k * t + ph))


def C(t, k=1, ph=0.0):
    return math.cos(2 * math.pi * (k * t + ph))


def smooth(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def mix(a, b, k):
    return a + (b - a) * k


def mside(s):
    return 1 if s == 'd' else -1


def arm_pose(p, s, flex=0.0, abd=0.0, cross=0.0, el=0.0, wrist=0.0, wside=0.0, lift=0.0):
    """Brazo: flexión (adelante), abducción (hacia fuera), cruce horizontal (hacia el otro lado,
    con el brazo levantado), codo (flexión), muñeca y hombro (subir la clavícula)."""
    m = mside(s)
    p[f'brazo_{s}'] = (flex, -m * abd, m * cross)
    p[f'antebrazo_{s}'] = (el, 0.0, 0.0)
    p[f'mano_{s}'] = (wrist, -m * wside, 0.0)
    p[f'hombro_{s}'] = (0.0, -m * lift, 0.0)


def leg_pose(p, s, flex=0.0, abd=0.0, rot=0.0, knee=0.0, ankle=0.0):
    """Pierna: flexión de cadera (adelante), abducción, rotación hacia fuera, rodilla (flexión) y
    tobillo (punta arriba)."""
    m = mside(s)
    p[f'muslo_{s}'] = (flex, -m * abd, -m * rot)
    p[f'pierna_{s}'] = (-knee, 0.0, 0.0)
    p[f'pie_{s}'] = (ankle, 0.0, 0.0)


def spine(p, hips=(0, 0, 0), low=(0, 0, 0), chest=(0, 0, 0), neck=(0, 0, 0), head=(0, 0, 0)):
    """Tronco y cabeza: (hacia delante, lateral a la derecha, giro a la izquierda)."""
    for bone, (fwd, side, turn) in (('cadera', hips), ('columna', low), ('pecho', chest), ('cuello', neck), ('cabeza', head)):
        p[bone] = (-fwd, side, turn)


def root(p, loc=(0, 0, 0), rot=(0, 0, 0)):
    p['raiz_loc'] = loc
    p['raiz'] = rot


def base():
    return {}


def stand_arms(p, t, breathe=0.0):
    for s in 'id':
        arm_pose(p, s, flex=2 + 1.5 * breathe, abd=7, el=10 + 2 * breathe, lift=1.2 * breathe)


def stand_legs(p, t, sway=0.0):
    root(p, loc=(0.012 * sway, 0, 0))
    leg_pose(p, 'i', flex=1, abd=1 + 1.2 * sway, knee=3 + 3 * max(0, -sway), ankle=-1)
    leg_pose(p, 'd', flex=1, abd=1 - 1.2 * sway, knee=3 + 3 * max(0, sway), ankle=-1)


# Asientos del barco (silla 0,45, sofá 0,44, taburete ~0,45 m) y encimeras (cocina 0,96, banco 0,9).
SEAT_Z = 0.45


def seated_legs(p, spread=6, t=0.0):
    """Sentado en silla, sofá o taburete: el gatito se SUBE al asiento (la raíz sube) con la
    pelvis a la altura del cojín (un poco hundida), los muslitos horizontales y las patitas
    colgando por delante del borde, balanceándose. La cadera no se inclina (movería las piernas):
    la espalda se recuesta con la columna."""
    # parte baja de los muslos (horizontales) = articulación de la cadera − su grosor (~0,1 m)
    lift = SEAT_Z - (CHIBI_DIMS['hip_joint'] - 0.1) - 0.025
    root(p, loc=(0, 0.06, lift))
    for s, ph in (('i', 0.0), ('d', 0.5)):
        sw = 10 * S(t, 1, ph)
        leg_pose(p, s, flex=84, abd=spread, knee=70 + sw, ankle=-10 + 0.5 * sw)


def floor_legs(p, t=0.0):
    """Sentado en el suelo: una pierna estirada y la otra con la rodilla arriba."""
    # culete en el suelo: la articulación de la cadera a ~0,1 m (el grosor de los muslitos)
    root(p, loc=(0, -0.02, 0.1 - CHIBI_DIMS['hip_joint']))
    leg_pose(p, 'i', flex=86, abd=8, rot=6, knee=6, ankle=-8)
    leg_pose(p, 'd', flex=128, abd=6, knee=124, ankle=-2)


# --- ciclos de paso

def walk_legs(p, t, amp=30.0, knee_amp=44.0, lean=4.0, limp=0.0, duty=0.55, stance_knee=9.0, lift=0.0,
              hop=0.0, roll=0.0, squash=0.0, squash_at=0.28, toe_off=18.0, twist=6.0):
    """Ciclo de paso (t en [0, 1)): pierna izquierda adelante en t = 0,25 (y apoya el talón), la
    derecha en t = 0,75 (andar y correr con la misma fase: se mezclan sin tijeretazos).
    En el apoyo (fracción `duty` del ciclo) la cadera barre a velocidad constante, así el pie
    apoyado retrocede uniforme: lo que retrocede por ciclo es la zancada física (STRIDE); la rodilla
    cede `stance_knee` (amortigua) y el pie va plano. En el vuelo la pierna vuelve con suavidad, la
    rodilla se dobla (`lift` sube un poco más el muslo: rodillas arriba) y la punta sube.
    Con `duty` < 0,5 hay una fase en el aire entre el despegue de un pie y el apoyo del otro: el
    cuerpo da un saltito de `hop` m (lo suma `plant` encima del pie más bajo).
    `roll`: contoneo (grados) hacia el pie apoyado; `twist`: giro de la cadera con cada zancada;
    `squash`: aplastar y estirar (fracción de la altura), aplastado del todo en t = `squash_at` (y
    medio ciclo después)."""
    ph = 2 * math.pi * t
    for s, strike in (('i', 0.25), ('d', 0.75)):
        k = 1.0 - limp * (1 if s == 'd' else 0)
        a = amp * (0.55 + 0.45 * k)
        u = (t - strike) % 1.0
        if u < duty:
            w = u / duty
            hip = a * (1 - 2 * w)
            knee = stance_knee * math.sin(math.pi * w)
            toe = -toe_off * k * smooth((w - 0.82) / 0.18)  # despegue de puntera al final del apoyo
        else:
            w = (u - duty) / (1 - duty)
            hip = -a + 2 * a * smooth(w) + lift * k * math.sin(math.pi * w) ** 2
            knee = knee_amp * k * math.sin(math.pi * min(1.0, w * 1.15))
            toe = 12 * math.sin(math.pi * w)
        ankle = toe - hip + knee
        leg_pose(p, s, flex=hip, abd=1.5, knee=knee, ankle=ankle)
    if hop > 0 and duty < 0.5:
        for strike in (0.25, 0.75):
            u = (t - strike) % 1.0
            if duty <= u < 0.5:
                p['_hop'] = hop * math.sin(math.pi * (u - duty) / (0.5 - duty))
    dip = math.sin(ph) ** 2
    lurch = limp * max(0.0, -math.sin(ph))  # apoyo en la pierna mala (derecha adelantada en t = 0,75)
    # contoneo: el cuerpo se ladea hacia el pie apoyado (el izquierdo, hacia t = 0,5)
    sway = -roll * math.sin(2 * math.pi * (t - 0.29)) * (1 - limp)
    root(p, loc=(-0.02 * limp * math.sin(ph), 0, -0.035 * lurch), rot=(0, sway, 0))
    if squash:
        q = squash * C(t, 2, -squash_at)
        p['raiz_scale'] = (1 + 0.5 * q, 1 + 0.5 * q, 1 - q)
    spine(p, hips=(0, 2.5 * math.cos(2 * ph) * (1 - limp) + 7 * lurch, -twist * math.sin(ph)),
          low=(lean * 0.6, -4 * lurch, 0), chest=(lean * 0.4, -3 * lurch, 9 * math.sin(ph)),
          neck=(0, -0.4 * sway, -1.5 * math.sin(ph)), head=(-1 + 1.2 * math.cos(2 * ph), 2 * lurch - 0.3 * sway, -1.5 * math.sin(ph)))
    return dip


def walk_arms(p, t, amp=30.0, el=16.0, lag=0.03):
    """Brazos que balancean con garbo (contrarios a las piernas, con un pelín de retraso) y manos
    que se abren al ir atrás."""
    ph = 2 * math.pi * (t - lag)
    for s, sg in (('i', -1), ('d', 1)):
        sw = sg * amp * math.sin(ph)
        arm_pose(p, s, flex=sw, abd=9 + 3 * max(0.0, -sw) / amp, el=el + 0.6 * max(0.0, sw), wrist=-2 + 0.3 * min(0.0, sw))


def carry_arms(p, t=0.0, bob=0.0):
    for s in 'id':
        arm_pose(p, s, flex=40 + bob, abd=4, cross=4, el=52 - bob, wrist=-6, wside=-6)


# ---------------------------------------------------------------- acciones

def a_idle(t):
    p = base()
    b = S(t, 2)
    sway = S(t, 1, 0.1)
    stand_legs(p, t, sway)
    spine(p, hips=(0, 1.6 * sway, 0), low=(0.5, -1.0 * sway, 0), chest=(-1.2 * b, -0.6 * sway, 0),
          head=(-2 + 3 * S(t, 1, 0.3), 1.5 * S(t, 1, 0.6), 13 * S(t, 1, 0.15) + 5 * S(t, 2, 0.4)))
    stand_arms(p, t, b)
    return p


def a_idle_carga(t):
    p = base()
    b = S(t, 2)
    stand_legs(p, t, 0.3 * S(t))
    spine(p, low=(-2, 0, 0), chest=(-2.5 - 1.0 * b, 0, 0), head=(4, 0, 4 * S(t)))
    carry_arms(p, t, 1.0 * b)
    return p


def a_idle_cojo(t):
    p = base()
    b = S(t, 2)
    root(p, loc=(-0.022, 0, -0.012))
    leg_pose(p, 'i', flex=0, abd=3, knee=4, ankle=-2)
    leg_pose(p, 'd', flex=12, abd=-1, knee=24 + 2 * b, ankle=-16)
    spine(p, hips=(0, -5, 4), low=(6, 2, 0), chest=(4 - b, 2, -3), head=(10, -3, 6 * S(t, 1, 0.2)))
    arm_pose(p, 'i', flex=6, abd=8, el=14 + 2 * b)
    arm_pose(p, 'd', flex=18, abd=2, cross=8, el=34, wrist=-10)
    return p


def a_andar(t):
    """Paseo de gatito: zancada larga y cómoda (sin correteo a la velocidad del jugador), contoneo
    hacia el pie apoyado, rebote del cuerpo con aplastar y estirar suave al apoyar, manoplas que
    balancean en oposición y cabezota que cabecea con un pelín de retraso."""
    p = base()
    walk_legs(p, t, amp=40.0, knee_amp=60.0, lean=5.0, duty=0.5, stance_knee=24.0, lift=8.0, roll=3.5, toe_off=34.0,
              squash=0.012, squash_at=0.30, twist=10.0)
    walk_arms(p, t, amp=36.0, el=22.0)
    # cabezota: cabecea a cada paso (retrasada respecto al rebote) y se mece un poco
    p['cabeza'] = (-(-2 + 4.5 * C(t, 2, -0.36)), 2.5 * S(t, 1, 0.16), -3 * S(t, 1, -0.04))
    return p


def a_correr(t):
    """Carrera alegre de plataformas: saltito en cada zancada (fase en el aire), rodillas arriba,
    cuerpo inclinado hacia delante, brazos que bombean con los codos doblados, aplastar al caer y
    estirar al despegar; cabeza y cola con un pelín de retraso."""
    p = base()
    walk_legs(p, t, amp=50.0, knee_amp=108.0, lean=14.0, duty=0.28, stance_knee=28.0, lift=20.0, hop=0.045,
              roll=1.5, squash=0.035, squash_at=0.38, toe_off=24.0, twist=8.0)
    ph = 2 * math.pi * (t - 0.03)
    for s, sg in (('i', -1), ('d', 1)):
        sw = sg * 50 * math.sin(ph)
        arm_pose(p, s, flex=12 + sw, abd=10, cross=6, el=88 + 0.25 * sw, wrist=-6)
    # cabeza: contrarresta la inclinación (mira al frente) y rebota con retraso
    p['cabeza'] = (-(-7 + 4 * C(t, 2, -0.47)), 2 * S(t, 1, 0.16), -2.5 * S(t, 1, -0.04))
    return p


def a_andar_carga(t):
    p = base()
    walk_legs(p, t, amp=38.0, knee_amp=48.0, duty=0.52, stance_knee=16.0, roll=2.5, squash=0.012, squash_at=0.30)
    carry_arms(p, t, 2.0 * C(t, 2))
    spine(p, low=(-1, 0, 0), chest=(-3, 0, 0), head=(4, 0, 0))
    return p


def a_cojear(t):
    p = base()
    walk_legs(p, t, amp=28.0, knee_amp=40.0, lean=6.0, limp=0.7)
    ph = 2 * math.pi * t
    arm_pose(p, 'i', flex=-14 * math.sin(ph), abd=12 + 6 * max(0, -math.sin(ph)), el=18)
    arm_pose(p, 'd', flex=16, abd=2, cross=8, el=32 + 6 * math.sin(ph), wrist=-10)
    return p


def a_sentado(t):
    p = base()
    b = S(t, 2)
    seated_legs(p, t=t)
    spine(p, low=(-3, 0, 0), chest=(2 - 1.2 * b, 0, 0),
          head=(4 + 3 * S(t, 1, 0.4), 0, 16 * S(t, 1, 0.1)))
    for s in 'id':
        arm_pose(p, s, flex=14 + b, abd=6, cross=4, el=48, wrist=-12, lift=b)
    return p


def a_comer(t):
    p = base()
    seated_legs(p)
    k = smooth(max(0.0, S(t, 1)) * 1.4)
    spine(p, low=(0, 0, 0), chest=(5 - 2 * k, 0, 0), head=(10 - 16 * k, 0, 0))
    arm_pose(p, 'd', flex=34 + 30 * k, abd=6, cross=8 + 22 * k, el=72 + 46 * k, wrist=-10 - 10 * k)
    arm_pose(p, 'i', flex=44, abd=6, cross=14, el=56, wrist=-6)
    return p


def a_suelo(t):
    p = base()
    b = S(t, 2)
    floor_legs(p, t)
    spine(p, hips=(-12, 0, 0), low=(6, 0, 0), chest=(4 - b, 0, 0), head=(2 + 2 * S(t, 1, 0.3), 0, 12 * S(t, 1)))
    arm_pose(p, 'd', flex=46, abd=4, cross=8, el=26, wrist=-6)
    arm_pose(p, 'i', flex=-28, abd=22, el=6, wrist=40)
    return p


# Lo que se corre el gatito tumbado hacia la cabecera (m).
LIE_SHIFT = 0.55


def a_dormir(t):
    p = base()
    b = S(t, 2)
    # boca arriba: la barriga redonda y la cabezota apoyan en el colchón y en la almohada
    # la espalda de la cabezota (~0,23 m detrás del eje) apoya en la almohada; el cuerpo se corre
    # hacia la cabecera (la raíz va en los pies de la cama, pensada para un cuerpo de 1,9 m)
    root(p, loc=(0, -LIE_SHIFT, 0.215), rot=(90, 0, 0))
    leg_pose(p, 'i', flex=10, abd=4, knee=14, ankle=-20)
    leg_pose(p, 'd', flex=2, abd=3, knee=3, ankle=-24)
    spine(p, chest=(-1.5 * b, 0, 0), neck=(6, 0, 6), head=(6, 4, 16))
    # brazos a lo largo del cuerpo, bajo la manta
    arm_pose(p, 'd', flex=-3, abd=3, cross=-4, el=6, wrist=-2, lift=0.6 * b)
    arm_pose(p, 'i', flex=-3, abd=3, cross=-4, el=8, wrist=2)
    return p


def a_trabajar(t):
    p = base()
    stand_legs(p, t, 0.0)
    # de puntillas (el pie se planta en la punta) y con los bracitos en alto: llega a la encimera
    # (los bracitos se abren a los lados de la cabezota: por delante quedarían tapados por ella)
    tip = 52 + 6 * S(t, 2)
    leg_pose(p, 'i', flex=2, abd=4, knee=2, ankle=-tip)
    leg_pose(p, 'd', flex=2, abd=4, knee=2, ankle=-tip)
    spine(p, hips=(2, 0, 0), low=(2, 0, 0), chest=(-4, 0, 0), head=(6 + 2 * S(t), 0, 4 * S(t, 1, 0.2)))
    arm_pose(p, 'd', flex=112 + 14 * S(t), abd=20, cross=-40, el=20 + 16 * S(t, 1, 0.1), wrist=-36)
    arm_pose(p, 'i', flex=108 + 11 * S(t, 1, 0.27), abd=20, cross=-40, el=22 + 12 * S(t, 1, 0.37), wrist=-36)
    return p


def a_remover(t):
    p = base()
    stand_legs(p, t, 0.0)
    # de puntillas para asomarse a la olla de la cocina (alta para un gatito)
    for s in 'id':
        leg_pose(p, s, flex=2, abd=4, knee=2, ankle=-52)
    spine(p, hips=(2, 0, 0), low=(2, 0, 0), chest=(-2, 0, -4 + 3 * S(t, 2)), head=(10, 0, 3 * S(t, 2, 0.2)))
    # la mano del cucharón dibuja un círculo dentro de la olla (dos vueltas por ciclo), por fuera
    # de la cabezota; la otra sujeta el borde
    arm_pose(p, 'd', flex=116 + 9 * S(t, 2), abd=20, cross=-34 + 10 * C(t, 2), el=22 + 9 * C(t, 2), wrist=-36)
    arm_pose(p, 'i', flex=104, abd=20, cross=-38, el=30, wrist=-30)
    return p


def a_arrodillado(t):
    p = base()
    # rodilla derecha en el suelo con el empeine apoyado; el pie izquierdo plantado delante
    root(p, loc=(0, 0.02, 0.06 - CHIBI_DIMS['knee']))
    leg_pose(p, 'i', flex=84, abd=6, knee=78, ankle=0)
    leg_pose(p, 'd', flex=0, abd=4, knee=92, ankle=-80)
    spine(p, low=(14, 0, 0), chest=(10, 0, 0), head=(14, 0, 5 * S(t)))
    arm_pose(p, 'd', flex=62 + 12 * S(t), abd=6, cross=6, el=22 + 10 * C(t), wrist=-20)
    arm_pose(p, 'i', flex=50 + 9 * S(t, 1, 0.33), abd=12, cross=4, el=34 + 8 * C(t, 1, 0.33), wrist=-16)
    return p


def hammer_curve(t):
    """Subida lenta, golpe rápido, pequeño rebote y pausa (0 abajo, 1 arriba)."""
    if t < 0.5:
        return smooth(t / 0.5)
    if t < 0.6:
        x = (t - 0.5) / 0.1
        return 1 - x * x
    if t < 0.75:
        return 0.08 * math.sin(math.pi * (t - 0.6) / 0.15)
    return 0.0


def a_martillear(t):
    p = base()
    k = hammer_curve(t)
    # golpe: el cuerpo acompaña y las rodillas ceden (squash) justo después del impacto
    hit = math.sin(math.pi * max(0.0, min(1.0, (t - 0.56) / 0.2)))
    root(p, loc=(0, 0, -0.04))
    leg_pose(p, 'i', flex=12 + 6 * hit, abd=5, knee=14 + 12 * hit, ankle=-2 - 6 * hit)
    leg_pose(p, 'd', flex=-2 + 4 * hit, abd=5, knee=10 + 10 * hit, ankle=-8 - 4 * hit)
    spine(p, hips=(4, 0, 0), low=(6 - 5 * k + 4 * hit, 0, 0), chest=(5 - 7 * k + 7 * hit, 0, 3 - 6 * k), head=(18 - 8 * k + 6 * hit, 0, 0))
    arm_pose(p, 'd', flex=38 + 100 * k, abd=8 + 6 * k, cross=6, el=22 + 64 * k, wrist=-24 + 52 * k)
    arm_pose(p, 'i', flex=54, abd=8, cross=12, el=30, wrist=-8)
    return p


def a_lanzar(t):
    p = base()
    # 0-0,4 coge impulso atrás; 0,4-0,58 lanza; 0,58-0,75 se queda; 0,75-1 vuelve
    if t < 0.4:
        sw = mix(20, -52, smooth(t / 0.4))
    elif t < 0.56:
        sw = mix(-52, 112, smooth((t - 0.4) / 0.16))
    elif t < 0.75:
        sw = 112 - 8 * smooth((t - 0.56) / 0.19)
    else:
        sw = mix(104, 20, smooth((t - 0.75) / 0.25))
    fwd = (sw - 20) / 80
    root(p, loc=(0, 0.02 * fwd, -0.03))
    leg_pose(p, 'i', flex=22, abd=4, knee=18, ankle=-4)
    leg_pose(p, 'd', flex=-10, abd=4, knee=10, ankle=-14)
    spine(p, hips=(2 + 4 * fwd, 0, 0), low=(4 + 6 * fwd, 0, 0), chest=(2 + 8 * fwd, 0, 0), head=(-2 - 6 * fwd, 0, 0))
    for s in 'id':
        arm_pose(p, s, flex=sw, abd=10, cross=8, el=22 + 6 * max(0, -fwd), wrist=-10)
    return p


def a_lanzar_gancho(t):
    p = base()
    if t < 0.45:
        k = smooth(t / 0.45)
        flex, el, tw = mix(78, -40, k), mix(18, 96, k), mix(0, -1, k)
    elif t < 0.6:
        k = smooth((t - 0.45) / 0.15)
        flex, el, tw = mix(-40, 92, k), mix(96, 8, k), mix(-1, 1, k)
    else:
        k = smooth((t - 0.6) / 0.4)
        flex, el, tw = mix(92, 78, k), mix(8, 18, k), mix(1, 0, k)
    leg_pose(p, 'i', flex=16, abd=5, knee=12, ankle=-4)
    leg_pose(p, 'd', flex=-8, abd=5, knee=6, ankle=-10)
    spine(p, hips=(0, 0, 4 * tw), low=(2 + 3 * tw, 0, 6 * tw), chest=(2 + 4 * tw, 0, 10 * tw), head=(4, 0, -8 * tw))
    arm_pose(p, 'd', flex=flex, abd=10, cross=4, el=el, wrist=-10)
    arm_pose(p, 'i', flex=36, abd=8, cross=14, el=48, wrist=-6)
    return p


def a_recoger(t):
    p = base()
    stand_legs(p, t, 0.0)
    leg_pose(p, 'i', flex=10, abd=5, knee=8, ankle=-4)
    leg_pose(p, 'd', flex=-6, abd=5, knee=6, ankle=-4)
    spine(p, hips=(-2, 0, 0), low=(-3, 0, 0), chest=(-2, 0, 0), head=(8, 0, 2 * S(t)))
    arm_pose(p, 'd', flex=50 + 6 * S(t), abd=8, cross=10, el=32, wrist=-6)
    # la izquierda da vueltas a la manivela (cuatro por ciclo)
    arm_pose(p, 'i', flex=44 + 8 * S(t, 4), abd=8, cross=24 + 6 * C(t, 4), el=56 + 14 * C(t, 4), wrist=-10)
    return p


def a_usar(t):
    p = base()
    g = S(t, 1)
    root(p, loc=(0, -0.04, -0.12))
    for s in 'id':
        leg_pose(p, s, flex=36, abd=6, knee=48, ankle=12)
    spine(p, hips=(14, 0, 0), low=(16, 0, 0), chest=(12 + 2 * g, 0, 0), head=(-4, 0, 0))
    for s in 'id':
        arm_pose(p, s, flex=64 + 6 * g, abd=6, cross=6, el=10 + 8 * max(0, g), wrist=-14)
    return p


def a_hablar(t):
    p = base()
    b = S(t, 2)
    stand_legs(p, t, 0.6 * S(t))
    spine(p, low=(0, 0, 4 * S(t, 1, 0.2)), chest=(-1 * b, 0, 3 * S(t, 2, 0.1)),
          head=(-2 + 4 * S(t, 3), 2 * S(t, 1, 0.5), 9 * S(t, 1, 0.3)))
    g = max(0.0, S(t, 2, 0.1))
    arm_pose(p, 'd', flex=24 + 18 * S(t, 2), abd=12 + 8 * S(t, 3, 0.2), cross=-4, el=62 + 18 * S(t, 3), wrist=-10 + 12 * S(t, 4))
    h = max(0.0, S(t, 1, 0.55))
    arm_pose(p, 'i', flex=8 + 30 * h, abd=8 + 8 * h, el=24 + 44 * h, wrist=-6 * h)
    return p


def a_cubierto(t):
    p = base()
    sh = S(t, 5)
    root(p, loc=(0, -0.03, -0.14))
    for s in 'id':
        leg_pose(p, s, flex=30, abd=8, knee=48, ankle=14)
    spine(p, hips=(10, 0, 0), low=(12, 1.2 * sh, 0), chest=(10, 0.8 * sh, 0), head=(18, 0, 1.5 * sh))
    for s in 'id':
        arm_pose(p, s, flex=118, abd=14, cross=28, el=104, wrist=-14, lift=4)
    return p


def a_herido(t):
    p = base()
    b = S(t, 2)
    root(p, loc=(0.012, 0, -0.03))
    leg_pose(p, 'i', flex=2, abd=3, knee=6, ankle=-4)
    leg_pose(p, 'd', flex=10, abd=1, knee=20, ankle=-12)
    spine(p, hips=(4, 3, 0), low=(8, 3, 0), chest=(8 + 2 * b, 3, -4), head=(16 + 2 * b, -2, 6 * S(t, 1, 0.3)))
    arm_pose(p, 'i', flex=26, abd=-4, cross=40, el=96, wrist=-10)
    arm_pose(p, 'd', flex=6, abd=10, el=16 + 3 * b)
    return p


def wave_arm(p, t, s='d'):
    arm_pose(p, s, flex=18, abd=142 + 12 * S(t, 2), cross=-6, el=34 + 22 * S(t, 2, 0.25), wrist=0, wside=14 * S(t, 2, 0.1), lift=8)


def a_saludar(t):
    p = base()
    stand_legs(p, t, 0.5 * S(t, 2))
    spine(p, hips=(0, 3 * S(t, 2), 0), low=(-2, -2 * S(t, 2), 0), chest=(-4, -5 + 3 * S(t, 2, 0.1), 0), head=(-6, 6 + 7 * S(t, 2, 0.2), 6))
    wave_arm(p, t)
    arm_pose(p, 'i', flex=4, abd=8, el=12)
    return p


def a_saludar_suelo(t):
    p = base()
    floor_legs(p, t)
    spine(p, hips=(-12, 0, 0), low=(4, -2, 0), chest=(0, -4, 0), head=(-6, 4, 6))
    wave_arm(p, t)
    arm_pose(p, 'i', flex=40, abd=6, cross=10, el=24, wrist=-6)
    return p


def a_beber(t):
    p = base()
    stand_legs(p, t, 0.3 * S(t))
    k = smooth(max(0.0, S(t)) * 1.5)
    spine(p, chest=(-2 * k, 0, 0), head=(-12 * k, 0, 0))
    arm_pose(p, 'd', flex=24 + 32 * k, abd=6, cross=6 + 18 * k, el=74 + 52 * k, wrist=-6 - 14 * k)
    arm_pose(p, 'i', flex=4, abd=8, el=12)
    return p


def a_saltar(t):
    p = base()
    k = S(t)
    leg_pose(p, 'i', flex=36 + 3 * k, abd=6, knee=58, ankle=-14)
    leg_pose(p, 'd', flex=12 - 3 * k, abd=6, knee=36, ankle=-22)
    spine(p, low=(4, 0, 0), chest=(2, 0, 0), head=(-6, 0, 0))
    for s in 'id':
        arm_pose(p, s, flex=-18 + 4 * k, abd=34 + 4 * k, el=24, wrist=10)
    return p


def cards_hands(p, t, play=0.0):
    arm_pose(p, 'd', flex=50 + 26 * play, abd=6, cross=16 - 6 * play, el=80 - 44 * play, wrist=-8 - 8 * play)
    arm_pose(p, 'i', flex=42, abd=6, cross=18, el=74, wrist=-6)


def a_cartas(t):
    p = base()
    b = S(t, 2)
    seated_legs(p, t=t)
    play = smooth(max(0.0, S(t, 1, 0.1)) ** 6 * 1.6)
    spine(p, low=(3, 0, 0), chest=(4 - b + 4 * play, 0, 0),
          head=(14 + 8 * play, 0, 14 * S(t, 1, 0.35)))
    cards_hands(p, t, play)
    return p


def a_cartas_pie(t):
    p = base()
    b = S(t, 2)
    stand_legs(p, t, 0.5 * S(t, 1, 0.2))
    play = smooth(max(0.0, S(t, 1, 0.1)) ** 6 * 1.6)
    spine(p, low=(3, 0, 0), chest=(3 - b + 4 * play, 0, 0), head=(12 + 8 * play, 0, 12 * S(t, 1, 0.35)))
    cards_hands(p, t, play)
    return p


def a_leer(t):
    p = base()
    b = S(t, 2)
    seated_legs(p, t=t)
    turn = smooth(max(0.0, S(t, 1, 0.15)) ** 8 * 2.0)
    spine(p, low=(-3, 0, 0), chest=(3 - b, 0, 0), head=(24 + 2 * S(t, 1, 0.4), 0, 3 * S(t)))
    arm_pose(p, 'd', flex=44 + 6 * turn, abd=6, cross=20 + 12 * turn, el=86 - 10 * turn, wrist=-14 + 10 * turn)
    arm_pose(p, 'i', flex=44, abd=6, cross=22, el=86, wrist=-14)
    return p


# --- gatito: cola y orejas (se suman a todas las acciones)

def tail_pose(p, sway=0.0, tilt=0.0, curl=0.0):
    """Cola: `sway` a los lados (grados, la punta se mueve más que la base), `tilt` baja la cola
    (negativo: la levanta) y `curl` riza la punta hacia arriba."""
    p['cola_1'] = (tilt, 0.0, sway * 0.45)
    p['cola_2'] = (tilt * 0.4 - curl * 0.5, 0.0, sway * 0.8)
    p['cola_3'] = (-curl, 0.0, sway * 1.15)


def ear_pose(p, back=0.0, out=0.0, flick_i=0.0, flick_d=0.0):
    """Orejas: `back` las echa atrás (cansado, asustado), `out` las abre y `flick_*` da un
    respingo a una (giro rápido y vuelta)."""
    for s, sx, fl in (('i', -1, flick_i), ('d', 1, flick_d)):
        p[f'oreja_{s}'] = (back + 10 * fl, sx * (out + 14 * fl), -sx * 22 * fl)


def flick(t, at, width=0.06):
    """Respingo breve (0 → 1 → 0) centrado en `at` (fracción del ciclo)."""
    d = abs(((t - at + 0.5) % 1.0) - 0.5)
    return max(0.0, 1 - d / width) ** 2


# Actitud de cada clip: (balanceo de la cola en grados, vueltas por ciclo, inclinación, rizo,
# orejas atrás, orejas abiertas). Los de andar balancean con el paso; dormir, rizada y quieta;
# herido, cojeando y a cubierto, cola baja y orejas gachas.
CAT_MOOD = {
    'idle': (14, 2, -8, 22, 0, 0), 'idle_carga': (10, 1, 0, 16, 4, 0), 'idle_cojo': (6, 2, 26, 4, 24, 10),
    'andar': (16, 1, -16, 26, 0, 0), 'correr': (12, 1, -4, 8, 14, 0), 'andar_carga': (12, 1, -10, 20, 4, 0),
    'cojear': (8, 1, 26, 2, 22, 10), 'sentado': (10, 1, 34, 34, 0, 2), 'comer': (8, 1, 34, 34, 0, 0),
    'suelo': (10, 1, -12, 14, 0, 2), 'dormir': (4, 1, 30, 50, 18, 12), 'trabajar': (10, 1, -6, 20, 0, 0),
    'remover': (12, 1, -6, 22, 0, 0), 'arrodillado': (10, 1, 10, 26, 0, 0), 'martillear': (10, 1, -10, 18, 0, 0),
    'lanzar': (12, 1, -8, 18, 0, 0), 'lanzar_gancho': (12, 1, -8, 18, 0, 0), 'recoger': (10, 1, -4, 22, 0, 0),
    'usar': (10, 1, 6, 24, 0, 0), 'hablar': (16, 2, -14, 28, 0, 0), 'cubierto': (4, 4, 40, 0, 34, 16),
    'herido': (5, 1, 34, 2, 26, 12), 'saludar': (20, 2, -18, 30, 0, 4), 'saludar_suelo': (18, 2, -12, 16, 0, 4),
    'beber': (10, 1, -6, 22, 0, 0), 'saltar': (8, 1, -24, 10, 10, 0), 'cartas': (12, 1, 34, 34, 0, 0),
    'cartas_pie': (14, 2, -10, 26, 0, 0), 'leer': (8, 1, 34, 34, 0, 0),
}


# Rebote de cola y orejas con cada paso, con un pelín de retraso respecto al cuerpo (que se aplasta
# al apoyar): (grados, momento del ciclo en que bajan del todo).
STEP_BOUNCE = {'andar': (5.0, 0.42), 'correr': (8.0, 0.50), 'andar_carga': (3.0, 0.42)}


def with_cat(name, fn):
    """La acción `fn` con la cola y las orejas del gatito encima."""
    sway, k, tilt, curl, back, out = CAT_MOOD[name]
    bounce, bounce_at = STEP_BOUNCE.get(name, (0.0, 0.0))

    def pose(t):
        p = fn(t)
        bob = bounce * C(t, 2, -bounce_at)
        tilt_t = tilt + bob
        back_t = back + 0.6 * bob
        if name == 'dormir':
            # tumbado boca arriba: la cola, a lo largo del colchón hacia los pies, con la punta rizada
            p['cola_1'] = (75, 0.0, 0.0)
            p['cola_2'] = (50, 0.0, 4 * S(t, k, 0.1))
            p['cola_3'] = (78 + 4 * S(t, k, 0.4), 0.0, 8 * S(t, k, 0.2))
        else:
            tail_pose(p, sway=sway * S(t, k, 0.1), tilt=tilt_t + 3 * S(t, k, 0.35), curl=curl + 6 * S(t, k, 0.6))
        ear_pose(p, back=back_t, out=out, flick_i=flick(t, 0.31), flick_d=flick(t, 0.77, 0.05) if name != 'dormir' else 0.0)
        return p
    return pose


# nombre del clip, duración (s), función de pose
CLIPS = [
    ('idle', 4.0, a_idle),
    ('idle_carga', 2.0, a_idle_carga),
    ('idle_cojo', 4.0, a_idle_cojo),
    # los de desplazamiento van a la fase del paso (el juego fija su tiempo): la duración solo decide
    # cuántas claves lleva el ciclo (20: el saltito de la carrera sale redondo)
    ('andar', 2.0, a_andar),
    ('correr', 2.0, a_correr),
    ('andar_carga', 2.0, a_andar_carga),
    ('cojear', 1.4, a_cojear),
    ('sentado', 3.0, a_sentado),
    ('comer', 2.4, a_comer),
    ('suelo', 3.0, a_suelo),
    ('dormir', 4.0, a_dormir),
    ('trabajar', 1.2, a_trabajar),
    ('remover', 2.0, a_remover),
    ('arrodillado', 1.6, a_arrodillado),
    ('martillear', 1.0, a_martillear),
    ('lanzar', 1.4, a_lanzar),
    ('lanzar_gancho', 1.2, a_lanzar_gancho),
    ('recoger', 2.8, a_recoger),
    ('usar', 2.0, a_usar),
    ('hablar', 4.0, a_hablar),
    ('cubierto', 2.0, a_cubierto),
    ('herido', 3.0, a_herido),
    ('saludar', 1.6, a_saludar),
    ('saludar_suelo', 1.6, a_saludar_suelo),
    ('beber', 3.0, a_beber),
    ('saltar', 0.8, a_saltar),
    ('cartas', 4.0, a_cartas),
    ('cartas_pie', 3.0, a_cartas_pie),
    ('leer', 4.0, a_leer),
]
CLIPS = [(name, dur, with_cat(name, fn)) for name, dur, fn in CLIPS]


def apply_pose(arm, pose, rest):
    """Lleva una pose (giros en ejes del armazón en reposo) a los huesos."""
    for pb in arm.pose.bones:
        R = rest[pb.name]
        e = pose.get(pb.name, (0.0, 0.0, 0.0))
        Q = Euler([math.radians(a) for a in e], 'XYZ').to_matrix()
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = (R.inverted() @ Q @ R).to_quaternion()
        if pb.name == 'raiz':
            pb.location = R.inverted() @ Vector(pose.get('raiz_loc', (0, 0, 0)))
            # aplastar y estirar del cuerpo entero (ejes del armazón: la raíz va alineada con ellos)
            pb.scale = pose.get('raiz_scale', (1.0, 1.0, 1.0))
        else:
            pb.location = (0, 0, 0)


def moving_bones(poses):
    """Huesos que la acción gira (o deja fuera del reposo) y si mueve la raíz: solo esos llevan
    claves, y el resto no se exporta (en el juego quedan en reposo)."""
    names = set()
    for p in poses:
        for k, v in p.items():
            if k not in ('raiz_loc', 'raiz_scale') and not k.startswith('_') and any(abs(x) > 1e-4 for x in v):
                names.add(k)
    loc = any(any(abs(x) > 1e-5 for x in p.get('raiz_loc', (0, 0, 0))) for p in poses)
    scale = any(any(abs(x - 1) > 1e-5 for x in p.get('raiz_scale', (1, 1, 1))) for p in poses)
    return names, loc, scale


# Clips de pie: en cada fotograma se sube o se baja el cuerpo para que el pie más bajo (tobillo o
# punta) quede en el suelo, como en reposo (FOOT_Z, el tobillo chibi: ~0,07 m). Así no se hunden los pies al doblar las
# rodillas ni flotan al abrir las piernas, y el paso tiene su vaivén real.
PLANTED = {'idle', 'idle_carga', 'idle_cojo', 'andar', 'correr', 'andar_carga', 'cojear', 'trabajar', 'remover', 'martillear', 'lanzar',
           'lanzar_gancho', 'recoger', 'usar', 'hablar', 'cubierto', 'herido', 'saludar', 'beber', 'cartas_pie'}
FOOT_Z = CHIBI_DIMS['ankle']


def lowest_foot(arm):
    bpy.context.view_layer.update()
    return min(min(arm.pose.bones[f'pie_{s}'].head.z, arm.pose.bones[f'pie_{s}'].tail.z) for s in 'id')


def plant(arm, pose, rest):
    """Ajusta la altura de la raíz para que el pie más bajo apoye en el suelo."""
    apply_pose(arm, pose, rest)
    x, y, z = pose.get('raiz_loc', (0, 0, 0))
    # `_hop`: saltito de la carrera (los dos pies en el aire), por encima del suelo
    pose['raiz_loc'] = (x, y, z + FOOT_Z - lowest_foot(arm) + pose.pop('_hop', 0.0))
    return pose


def bake_actions(arm):
    rest = {b.name: b.matrix_local.to_3x3() for b in arm.data.bones}
    arm.animation_data_create()
    for name, dur, fn in CLIPS:
        act = bpy.data.actions.new(name)
        arm.animation_data.action = act
        n = max(2, round(dur * FPS))
        poses = [fn((i % n) / n) for i in range(n + 1)]
        if name in PLANTED:
            arm.animation_data.action = None
            poses = [plant(arm, pp, rest) for pp in poses]
            arm.animation_data.action = act
        bones, loc, scale = moving_bones(poses)
        for i, pose in enumerate(poses):
            apply_pose(arm, pose, rest)
            for pb in arm.pose.bones:
                if pb.name in bones:
                    pb.keyframe_insert('rotation_quaternion', frame=i)
                if pb.name == 'raiz' and loc:
                    pb.keyframe_insert('location', frame=i)
                if pb.name == 'raiz' and scale:
                    pb.keyframe_insert('scale', frame=i)
        track = arm.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 0, act)
        track.mute = True
        arm.animation_data.action = None
    # en reposo (y evaluado: la caja del manifiesto sale de la malla evaluada)
    apply_pose(arm, {}, rest)
    bpy.context.view_layer.update()


def export_without_still_channels():
    """
    El exportador común (cf.export_glb) deja en cada clip la traslación, el giro y la escala de
    TODOS los huesos aunque no cambien (dos claves): 27 huesos × 3 × 29 clips son más de 2300
    canales y unos 250 KB de JSON (el .glb pasaría de 175 a 425 KB). Para este archivo se exporta
    igual que cf.export_glb pero con EXPORT_OPTIONS (sin esos canales quietos): los huesos sin
    claves en un clip quedan en reposo, que es lo que hace el AnimationMixer del juego.
    Solo hace falta mientras cf.export_glb no acepte opciones extra; se instala para una sola
    llamada (la de este archivo) y deja cf.export_glb como estaba.
    """
    orig = cf.export_glb
    if 'options' in inspect.signature(orig).parameters:
        return

    def export_glb(path, animations=False):
        cf.export_glb = orig
        if not animations:
            return orig(path, animations)
        bpy.ops.export_scene.gltf(
            filepath=path,
            export_format='GLB',
            use_selection=False,
            export_apply=True,
            export_yup=True,
            export_normals=True,
            export_texcoords=False,
            export_materials='EXPORT',
            export_vertex_color='ACTIVE',
            export_all_vertex_colors=False,
            export_animations=True,
            export_skins=True,
            export_morph=False,
            export_image_format='NONE',
            **EXPORT_OPTIONS,
        )

    cf.export_glb = export_glb


# ---------------------------------------------------------------- montaje

def materials():
    """Un material por nombre estable. Cada uno con su color de muestra: el optimizador (dedup)
    fusionaría materiales idénticos y se perderían los nombres."""
    for s in SLOTS:
        m = bpy.data.materials.get(s) or bpy.data.materials.new(s)
        c = cf.rgba(PREVIEW[s])
        m.diffuse_color = c
        if m.node_tree is not None:
            for n in m.node_tree.nodes:
                if n.type == 'BSDF_PRINCIPLED':
                    n.inputs['Base Color'].default_value = c
                    n.inputs['Roughness'].default_value = 1.0


def build():
    bpy.context.scene.render.fps = FPS
    materials()
    parts = []
    parts += torso()
    parts += pelvis()
    for s, sx in SIDES:
        parts += leg(s, sx)
        parts += foot(s, sx)
        parts += arm(s, sx)
    parts += head()
    parts += tail()
    parts += hairstyles()
    parts += hats()
    parts += coat()
    body = cf.join(parts, 'persona')
    chibi_warp(body)
    smooth_shade(body)
    skel = make_armature()
    skel.parent = body
    mod = body.modifiers.new('esqueleto', 'ARMATURE')
    mod.object = skel
    bake_actions(skel)
    export_without_still_channels()
    return body
