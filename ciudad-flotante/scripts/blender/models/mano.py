"""
Brazo del jugador en primera persona (modelo en mano): la zarpa de un gatito cartoon (manopla
redonda y blanda de pelaje atigrado naranja, rayas en relieve, deditos gordos, almohadillas rosas y uñitas)
cerrada alrededor de un mango, con el puño de la manga de la camisa de la tripulación.

MARCO (el mismo que `buildArm` en src/game/tools/models.ts, pasado a Blender):
- El mango que agarra el puño es el eje Z (juego +y) y pasa por el origen del puño.
- +Y de Blender es «hacia delante», lejos de la cámara (juego −z); +X, a la derecha.
- Zarpa derecha en agarre de martillo: el dorso mira a +X, los nudillos hacia delante (+Y), los
  deditos rodean el mango por delante y asoman por la izquierda (−X), el pulgar (el espolón del
  gato, muy exagerado, como en los dibujos) cierra por arriba. Lo que ve la cámara es la cara de
  arriba y la de la izquierda: ahí van las rayas, las almohadillas rosas y las uñitas.
- El antebrazo sale de la muñeca hacia atrás, abajo y a la derecha (hacia la cámara), con la
  misma dirección que el procedimental para que el encuadre y las animaciones no cambien.
- Convención de base apoyada: todo el modelo se sube VM_LIFT metros (el puño queda a 1 m del
  origen y nada baja de z = 0); models.ts los resta al montarlo.
"""
import math

from mathutils import Matrix, Vector

import bmesh
import bpy

import cf

VM_LIFT = 1.0

# Pelaje atigrado naranja (el mismo tono que HAND_SKIN en models.ts, el brazo de respaldo).
FUR = '#f29a45'
FUR_LIGHT = '#ffc685'     # crema: nudillos y lo que da al sol
FUR_SHADE = '#d97a32'     # pliegues y cara interior de los deditos
STRIPE = '#a2441a'        # rayas del atigrado
PAD = '#ff9cb8'           # almohadillas rosas
PAD_SHADE = '#ec7f9f'
CLAW = '#fff7ec'          # uñitas
MAX_TRIS = 6000
SHIRT = '#3f87bd'         # azul de la camisa del jugador (SLEEVE en models.ts), más vivo
SHIRT_DARK = '#335f7a'


# ---------------------------------------------------------------- utilidades

def limb(points, radii, seg=6, color=FUR, name='miembro', caps=(True, True), phase=0.0, up=(0, 0, 1)):
    """
    Tubo de sección poligonal (dedos, antebrazo, manga) que pasa por `points` con un radio por
    punto (número o (rx, ry) para secciones ovaladas). Marco por transporte paralelo, así que la
    sección no se retuerce; `up` orienta el eje rx de la primera sección.
    """
    pts = [Vector(p) for p in points]
    rad = [(r, r) if isinstance(r, (int, float)) else r for r in radii]
    n = len(pts)
    tans = []
    for i in range(n):
        a = pts[max(0, i - 1)]
        b = pts[min(n - 1, i + 1)]
        tans.append((b - a).normalized())
    ref = Vector(up)
    if abs(ref.dot(tans[0])) > 0.95:
        ref = Vector((1, 0, 0))
    nrm = (ref - tans[0] * ref.dot(tans[0])).normalized()
    bm = bmesh.new()
    rings = []
    for i in range(n):
        t = tans[i]
        nrm = (nrm - t * nrm.dot(t)).normalized()
        bin_ = t.cross(nrm)
        rx, ry = rad[i]
        ring = []
        for k in range(seg):
            a = phase + 2 * math.pi * k / seg
            ring.append(bm.verts.new(pts[i] + nrm * (math.cos(a) * rx) + bin_ * (math.sin(a) * ry)))
        rings.append(ring)
    for i in range(n - 1):
        a, b = rings[i], rings[i + 1]
        for k in range(seg):
            k2 = (k + 1) % seg
            bm.faces.new((a[k], a[k2], b[k2], b[k]))
    if caps[0]:
        bm.faces.new(list(reversed(rings[0])))
    if caps[1]:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf.paint(cf._link(name, bm), color)


def hull(points, color, name='casco'):
    """Envolvente convexa de unos puntos (bloques de la palma con forma de mano, no de caja)."""
    bm = bmesh.new()
    for p in points:
        bm.verts.new(p)
    bmesh.ops.convex_hull(bm, input=bm.verts)
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(2), verts=bm.verts, edges=bm.edges)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return cf.paint(cf._link(name, bm), color)


def lift(ob):
    """Sube el modelo terminado VM_LIFT metros (convención de base apoyada)."""
    ob.data.transform(Matrix.Translation((0, 0, VM_LIFT)))
    ob.data.update()
    # Refresca la caja envolvente del objeto (la usa el manifiesto).
    bpy.context.view_layer.update()
    return ob


# ---------------------------------------------------------------- zarpa

def suave(points, radii, seg, color, name, sub=3, up=(0, 0, 1), punta=(True, True)):
    """Miembro blando: curva suave por los puntos, muchos lados y puntas en media esfera."""
    pts = [Vector(p) for p in points]
    rad = [(r, r) if isinstance(r, (int, float)) else r for r in radii]
    P, R = [], []
    ext = [pts[0] * 2 - pts[1], *pts, pts[-1] * 2 - pts[-2]]
    for i in range(1, len(ext) - 2):
        a, b, c, d = ext[i - 1:i + 3]
        for k in range(sub):
            t = k / sub
            P.append(0.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
            e = t * t * (3 - 2 * t)
            R.append(tuple(rad[i - 1][j] * (1 - e) + rad[i][j] * e for j in (0, 1)))
    P.append(pts[-1])
    R.append(rad[-1])

    def tapa(c, d, r):
        out = []
        for f in (0.38, 0.71, 0.92):
            out.append((c + d * (r[0] + r[1]) / 2 * f, tuple(x * math.sqrt(1 - f * f) for x in r)))
        return out
    if punta[0]:
        for c, r in tapa(P[0], (P[0] - P[1]).normalized(), R[0]):
            P.insert(0, c)
            R.insert(0, r)
    if punta[1]:
        for c, r in tapa(P[-1], (P[-1] - P[-2]).normalized(), R[-1]):
            P.append(c)
            R.append(r)
    return limb(P, R, seg=seg, color=color, name=name, up=up, caps=punta)


def bola(at, radii, color, name, rot=(0, 0, 0), sub=3):
    """Elipsoide liso (almohadillas, nudillos, la manopla)."""
    ob = cf.sphere(1.0, color=color, subdiv=sub, scale=radii, name=name)
    M = Matrix.Translation(at)
    for eje, g in zip('XYZ', rot):
        M = M @ Matrix.Rotation(math.radians(g), 4, eje)
    ob.data.transform(M)
    ob.data.update()
    return ob

# Deditos de arriba (índice) abajo (meñique): altura, grosor y escala de longitud. Gorditos y
# casi pegados unos a otros (una zarpa es una manopla con bultitos, no una mano).
FINGERS = [(0.031, 0.0138, 1.0), (0.0105, 0.0146, 1.03), (-0.0105, 0.0140, 1.0), (-0.0305, 0.0124, 0.9)]


def finger(z, r, k, i):
    """Dedito gordo cerrado alrededor del mango, con la yema redonda y su almohadilla rosa."""
    mcp = Vector((0.036, 0.031 - 0.003 * i, z))
    pip = Vector((-0.017 * k, 0.041 * k, z))
    dip = Vector((-0.037 * k, 0.008 * k, z - 0.001))
    tip = Vector((-0.027 * k, -0.011 * k, z - 0.002))
    ob = suave([mcp, (mcp + pip) / 2 + Vector((0.004, 0.004, 0)), pip, dip, tip], [r * 1.15, r * 1.08, r * 1.1, r * 1.16, r * 1.02], 10, FUR, f'dedo{i}', sub=2)
    pad = bola(tuple(tip + Vector((0.002, -0.0035, 0))), (r * 0.72, r * 0.8, r * 0.78), PAD, f'yema{i}', sub=2)
    return cf.join([ob, pad], f'dedo{i}')


def claw(z, r, k, i):
    """Uñita redondeada que asoma del dedito por la izquierda (lo que ve la cámara)."""
    dip = Vector((-0.037 * k, 0.008 * k, z - 0.001))
    base = dip + Vector((-r * 0.95, -0.006, 0))
    return suave([base, base + Vector((-0.004, -0.004, 0)), base + Vector((-0.0055, -0.0085, 0))], [0.0042, 0.0034, 0.0014], 7, CLAW, f'una{i}', sub=2)


def thumb():
    """Pulgar gordito: nace en la base de la zarpa y cierra el puño por arriba, con dos rayas en relieve."""
    pts = [(0.026, -0.036, 0.014), (0.012, -0.036, 0.034), (-0.008, -0.029, 0.048), (-0.027, -0.01, 0.0525), (-0.034, 0.011, 0.048)]
    radii = [0.02, 0.019, 0.0172, 0.0165, 0.0155]
    ob = suave(pts, radii, 12, FUR, 'pulgar', sub=3)
    pad = bola((-0.035, 0.015, 0.0385), (0.0105, 0.0115, 0.008), PAD, 'yema_p', sub=2)
    return cf.join([ob, pad], 'pulgar')


def palm():
    """Manopla: un bollo redondo y blando (dorso con nudillos) y el talón que rodea el mango por detrás,
    con su almohadilla grande y tres rayas de atigrado en relieve suave."""
    back = bola((0.031, -0.008, -0.001), (0.0335, 0.0505, 0.05), FUR, 'dorso', rot=(0, 6, 0), sub=3)
    heel = bola((0.0, -0.039, -0.006), (0.036, 0.0225, 0.037), FUR, 'talon', rot=(0, 0, 14), sub=2)
    pad = bola((-0.018, -0.034, -0.014), (0.021, 0.0205, 0.022), PAD, 'almohadilla', rot=(0, 0, 30), sub=2)
    knuckles = [bola((0.038, 0.027 - 0.003 * i, z), (0.0165, 0.0165, r * 1.18), FUR_LIGHT, f'nudillo{i}', sub=2) for i, (z, r, _) in enumerate(FINGERS)]
    rayas = []
    for y, w, a in ((-0.028, 0.0052, 62), (-0.008, 0.006, 74), (0.011, 0.005, 60)):
        # Cada raya sigue la curva del dorso, de arriba abajo, y acaba en punta.
        pts, rad = [], []
        for j in range(9):
            t = math.radians(-a + 2 * a * j / 8 + 24)
            k = math.sqrt(max(0.05, 1 - ((y + 0.008) / 0.0505) ** 2))
            pts.append((0.031 + 0.0335 * k * math.cos(t) * 1.0, y + 0.004 * math.sin(t * 2), -0.001 + 0.05 * k * math.sin(t)))
            q = math.sin(math.pi * (0.06 + 0.88 * j / 8))
            rad.append((0.0022 * q + 0.0004, w * q))
        rayas.append(limb(pts, rad, seg=8, color=STRIPE, name='raya', up=(1, 0, 0)))
    return [back, heel, pad, *knuckles, *rayas]


# ---------------------------------------------------------------- antebrazo y manga

# Dirección del antebrazo (de la muñeca al codo), la del procedimental pasada a Blender.
ARM_DIR = Vector((0.095, -0.31, -0.385)).normalized()
WRIST = Vector((0.018, -0.056, -0.026))


def forearm():
    """Muñeca peluda, el puño de la manga (un rollo gordo con su dobladillo y pespunte) y la manga hasta
    muy lejos, fuera de pantalla. Con FOV 72 el eje del antebrazo sale de pantalla a 1–4 cm de la muñeca:
    el remango empieza en la misma muñeca para que una franja azul entre siempre en cuadro, y la manga
    llega a 1,1 m para que su extremo cortado no se vea ni con FOV 100 ni al volcar el cubo."""
    d = ARM_DIR
    at = lambda s: WRIST + d * s  # noqa: E731
    fur = limb([at(-0.012), at(0.0), at(0.014), at(0.03)], [(0.031, 0.026), (0.034, 0.029), (0.036, 0.0305), (0.037, 0.031)],
               seg=20, color=FUR, name='antebrazo', caps=(True, False), up=(1, 0, 0))
    # Rollo del puño: perfil redondo (entra, engorda y vuelve a entrar), tela clara.
    N = 9
    roll = limb([at(0.004 + 0.036 * i / (N - 1)) for i in range(N)],
                [(0.041 + 0.0165 * math.sin(math.pi * i / (N - 1)) ** 0.6, 0.0355 + 0.0165 * math.sin(math.pi * i / (N - 1)) ** 0.6) for i in range(N)],
                seg=24, color='#79b6dc', name='remango', caps=(False, False), up=(1, 0, 0))
    lip = limb([at(0.0045), at(0.012)], [(0.041, 0.0355), (0.0372, 0.0315)], seg=24, color=SHIRT_DARK, name='boca', caps=(False, False), up=(1, 0, 0))
    lip.data.flip_normals()
    # Pespunte del dobladillo: puntadas cremas alrededor del rollo.
    ref = Vector((1, 0, 0))
    n0 = (ref - d * ref.dot(d)).normalized()
    b0 = d.cross(n0)
    puntadas = []
    for k in range(14):
        a0 = 2 * math.pi * k / 14
        arc = []
        for t in (0.0, 0.5, 1.0):
            a = a0 + t * 0.24
            arc.append(at(0.0305) + n0 * math.cos(a) * 0.0572 + b0 * math.sin(a) * 0.0517)
        puntadas.append(limb(arc, [0.0008, 0.0017, 0.0008], seg=5, color='#fff3d6', name='puntada'))
    sleeve = limb(
        [at(0.034), at(0.044), at(0.06), at(0.1), at(0.15), at(0.16), at(0.17), at(0.3), at(0.45), at(1.1)],
        [(0.046, 0.04), (0.052, 0.0455), (0.0545, 0.0475), (0.055, 0.048), (0.0555, 0.0485), (0.0525, 0.0455), (0.056, 0.049), (0.057, 0.05), (0.058, 0.051), (0.058, 0.051)],
        seg=24, color=SHIRT, name='manga', caps=(False, True), up=(1, 0, 0),
    )
    return [fur, lip, roll, *puntadas, sleeve]


def wrist():
    """Muñeca: une el talón de la zarpa con el antebrazo."""
    return suave([WRIST + Vector((0.006, 0.026, 0.018)), WRIST + Vector((0.003, 0.01, 0.007)), WRIST - ARM_DIR * 0.004],
                 [(0.03, 0.026), (0.032, 0.028), (0.0335, 0.0285)], 20, FUR, 'muneca', sub=2, up=(1, 0, 0), punta=(True, False))


def brazo():
    parts = palm()
    parts += [finger(z, r, k, i) for i, (z, r, k) in enumerate(FINGERS)]
    parts += [claw(z, r, k, i) for i, (z, r, k) in enumerate(FINGERS)]
    parts.append(thumb())
    parts.append(wrist())
    parts += forearm()
    return lift(cf.model(parts, 'vm_brazo'))


def build():
    brazo()
