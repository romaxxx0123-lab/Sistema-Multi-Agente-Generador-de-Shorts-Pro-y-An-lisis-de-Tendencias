"""
Brazo del jugador en primera persona (modelo en mano): la zarpa de un gatito cartoon (pelaje
atigrado naranja con rayas pintadas, deditos redondos y blanditos, almohadillas rosas y uñitas)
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
SHIRT = 'shirts.6'        # '#457b9d', la camisa del jugador (SLEEVE en models.ts)
SHIRT_IN = '#5d93b5'      # revés de la tela en el remango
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


def clean(ob):
    """Quita las caras que un bisel ancho deja colapsadas (vértices fundidos en las esquinas)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-4, edges=bm.edges)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    return ob


def lift(ob):
    """Sube el modelo terminado VM_LIFT metros (convención de base apoyada)."""
    ob.data.transform(Matrix.Translation((0, 0, VM_LIFT)))
    ob.data.update()
    # Refresca la caja envolvente del objeto (la usa el manifiesto).
    bpy.context.view_layer.update()
    return ob


# ---------------------------------------------------------------- zarpa

# Deditos de arriba (índice) abajo (meñique): altura, grosor y escala de longitud. Gorditos y
# casi pegados unos a otros (una zarpa es una manopla con bultitos, no una mano).
FINGERS = [(0.031, 0.0138, 1.0), (0.0105, 0.0146, 1.03), (-0.0105, 0.0140, 1.0), (-0.0305, 0.0124, 0.9)]


def radial(v):
    """Dirección horizontal desde el eje del mango (lo que mira hacia fuera del puño)."""
    h = Vector((v.x, v.y, 0))
    return h.normalized() if h.length > 1e-6 else Vector((1, 0, 0))


def stripes(ob, axis, origin, bands, where=None, color=STRIPE):
    """Rayas del atigrado: franjas a lo largo de `axis` (distancias desde `origin`)."""
    a = Vector(axis).normalized()
    o = Vector(origin)

    def hit(p):
        s = (p.center - o).dot(a)
        return any(lo < s < hi for lo, hi in bands) and (where is None or where(p))

    return cf.paint(ob, color, hit)


def finger(z, r, k, i):
    """Dedito cerrado alrededor del mango: nudillo delante a la derecha, falanges por delante del
    mango y la punta (la almohadilla rosa) escondida a la izquierda, contra la base de la zarpa."""
    mcp = Vector((0.036, 0.031 - 0.003 * i, z))
    pip = Vector((-0.019 * k, 0.041 * k, z))
    dip = Vector((-0.036 * k, 0.006 * k, z - 0.001))
    tip = Vector((-0.024 * k, -0.013 * k, z - 0.002))
    end = tip + (tip - dip).normalized() * r * 0.6
    pts = [mcp + Vector((0.004, -0.006, 0)), mcp, (mcp + pip) / 2, pip, dip, tip, end]
    # Bultito redondo: más gordo en la última falange (la yema) y la punta bien roma.
    radii = [r * 1.0, r * 1.12, r * 1.0, r * 1.06, r * 1.08, r * 0.95, r * 0.5]
    ob = limb(pts, radii, seg=8, color=FUR, name=f'dedo{i}', phase=math.pi / 8)
    # Cara interior (la que toca el mango) en sombra; nudillos crema.
    cf.paint(ob, FUR_SHADE, lambda p: Vector((p.center.x, p.center.y, 0)).length < 0.03 and p.center.x < 0.02)
    cf.paint(ob, FUR_LIGHT, lambda p: (p.center - mcp).length < r * 1.4 and (p.normal.x > 0.3 or p.normal.y > 0.5))
    # Raya oscura en lo alto de cada dedito (se ve desde la cámara, que mira desde arriba).
    cf.paint(ob, STRIPE, lambda p: p.normal.z > 0.55 and 0.004 < p.center.x < 0.03)
    cf.paint(ob, STRIPE, lambda p: 0.014 < p.center.y < 0.024 and p.center.x < -0.02 and p.normal.x < -0.3)
    # Almohadilla rosa: la yema (cara interior de la última falange y la punta).
    cf.paint(ob, PAD, lambda p: (p.center - tip).length < r * 1.7 and p.normal.dot(radial(p.center)) < 0.35)
    cf.paint(ob, PAD_SHADE, lambda p: (p.center - tip).length < r * 1.7 and p.normal.dot(radial(p.center)) < -0.6)
    return ob


def claw(z, r, k, i):
    """Uñita: un pico crema que asoma del dedito por la izquierda (lo que ve la cámara), curvado
    hacia atrás como el de un gato que juega."""
    dip = Vector((-0.036 * k, 0.006 * k, z - 0.001))
    tip = Vector((-0.024 * k, -0.013 * k, z - 0.002))
    out = radial(dip)
    base = dip + out * (r * 0.85) + (tip - dip).normalized() * 0.003
    along = (out * 0.7 + (tip - dip).normalized() * 0.7).normalized()
    pts = [base - out * 0.002, base + along * 0.0045, base + along * 0.0085 + (tip - dip).normalized() * 0.003]
    return limb(pts, [0.0042, 0.0029, 0.0012], seg=4, color=CLAW, name=f'una{i}', phase=math.pi / 4)


def thumb():
    """Pulgar: nace en la base de la zarpa y cierra el puño por arriba, apoyado sobre el índice.
    Gordito, con su almohadilla rosa debajo de la punta y una raya encima."""
    pts = [(0.026, -0.04, 0.012), (0.012, -0.038, 0.031), (-0.006, -0.032, 0.046), (-0.028, -0.012, 0.051), (-0.034, 0.012, 0.047), (-0.032, 0.022, 0.044)]
    radii = [0.019, 0.018, 0.0155, 0.0148, 0.0135, 0.007]
    ob = limb(pts, radii, seg=8, color=FUR, name='pulgar', phase=math.pi / 8)
    tip = Vector(pts[4])
    cf.paint(ob, FUR_LIGHT, lambda p: p.normal.z > 0.75 and p.center.y < -0.01)
    stripes(ob, (1, -0.5, 0), (0, 0, 0), [(-0.03, -0.022), (-0.008, 0.002), (0.016, 0.026)], lambda p: p.normal.z > 0.1 or p.normal.x < -0.5)
    cf.paint(ob, PAD, lambda p: (p.center - tip).length < 0.02 and p.normal.z < -0.2)
    return ob


def palm():
    """Zarpa: el dorso abombado (nudillos delante) y el talón que rodea el mango por detrás. Dos
    envolventes convexas muy biseladas: redondas y blanditas."""
    back = hull([
        (0.05, -0.052, 0.026), (0.05, -0.052, -0.034), (0.05, 0.034, 0.04), (0.048, 0.028, -0.041),
        (0.018, -0.056, 0.026), (0.018, -0.056, -0.036), (0.02, 0.036, 0.042), (0.02, 0.03, -0.043),
        (0.047, 0.041, 0.0), (0.06, -0.008, 0.004), (0.057, 0.02, 0.028), (0.056, 0.016, -0.032),
        (0.04, -0.02, 0.046), (0.04, -0.02, -0.048),
    ], FUR, 'dorso')
    heel = hull([
        (0.03, -0.056, 0.026), (0.03, -0.056, -0.042), (0.03, -0.018, 0.028), (0.03, -0.02, -0.044),
        (-0.024, -0.048, 0.022), (-0.028, -0.046, -0.038), (-0.022, -0.024, 0.026), (-0.03, -0.022, -0.042),
        (-0.008, -0.058, -0.01),
    ], FUR, 'talon')
    clean(cf.bevel(back, 0.014, 2, 25))
    clean(cf.bevel(heel, 0.011, 2, 25))
    cf.paint(back, FUR_LIGHT, lambda p: p.normal.x > 0.75)
    # Rayas del atigrado cruzando el dorso de la muñeca a los nudillos.
    stripes(back, (0, 1, 0), (0, 0, 0), [(-0.042, -0.033), (-0.017, -0.008), (0.009, 0.017)], lambda p: p.normal.x > -0.2 and p.normal.z > -0.5)
    cf.jitter_colors(back, 0.03, seed=11)
    # Solo la cara que toca el mango, algo más oscura; la almohadilla grande, rosa, por debajo.
    cf.paint(heel, FUR_SHADE, lambda p: p.normal.y > 0.6)
    cf.paint(heel, PAD, lambda p: p.normal.x < -0.55 and p.center.z < 0.01)
    cf.jitter_colors(heel, 0.03, seed=12)
    return [back, heel]


# ---------------------------------------------------------------- antebrazo y manga

# Dirección del antebrazo (de la muñeca al codo), la del procedimental pasada a Blender.
ARM_DIR = Vector((0.095, -0.31, -0.385)).normalized()
WRIST = Vector((0.018, -0.056, -0.026))


def forearm():
    """Muñeca peluda, el puño de la manga remangado y la manga hasta muy lejos, fuera de pantalla.
    Con FOV 72 el eje del antebrazo sale de pantalla a 1–4 cm de la muñeca: el remango empieza en
    la misma muñeca para que una franja azul entre siempre en cuadro (sin ella, pelo naranja sobre
    cubierta de madera) y la manga llega a 1,1 m para que su extremo cortado no se vea ni con FOV
    100 ni al volcar el cubo."""
    d = ARM_DIR
    at = lambda s: WRIST + d * s  # noqa: E731
    # Sección ovalada (más ancha que gruesa) que engorda hacia el codo.
    fur = limb(
        [at(-0.012), at(0.0), at(0.014), at(0.024)],
        [(0.031, 0.026), (0.033, 0.028), (0.035, 0.0295), (0.037, 0.031)],
        seg=8, color=FUR, name='antebrazo', caps=(True, False), up=(1, 0, 0),
    )
    cf.paint(fur, FUR_LIGHT, lambda p: p.normal.z < -0.3)
    stripes(fur, d, WRIST, [(-0.008, -0.002), (0.008, 0.016)], lambda p: p.normal.z > -0.2)
    cf.jitter_colors(fur, 0.025, seed=13)
    # Mechones: el pelo asoma bajo el puño de la manga, hacia la zarpa (un gatito, no un brazo).
    ref = Vector((1, 0, 0))
    n0 = (ref - d * ref.dot(d)).normalized()
    b0 = d.cross(n0)
    tufts = []
    for k in range(9):
        a = 2 * math.pi * (k + 0.5) / 9
        out = n0 * math.cos(a) + b0 * math.sin(a)
        base = at(0.012) + out * 0.035
        tipp = at(0.001) + out * 0.04
        # Mechón blandito: gordo y de punta roma (pelusa, no pinchos).
        tufts.append(limb([base, (base + tipp) / 2, tipp], [0.0095, 0.0075, 0.0035], seg=5, color=FUR if k % 2 else FUR_LIGHT, name=f'mechon{k}', phase=math.pi / 4))
    # Puño de la manga de la camisa: un rollo grueso de tela (revés más claro) con la manga encima.
    roll = limb(
        [at(0.004), at(0.013), at(0.033), at(0.06), at(0.072)],
        [(0.045, 0.039), (0.054, 0.047), (0.058, 0.051), (0.058, 0.051), (0.054, 0.047)],
        seg=8, color=SHIRT_IN, name='remango', caps=(False, False), up=(1, 0, 0), phase=0.2,
    )
    cf.paint(roll, SHIRT, lambda p: (p.center - WRIST).dot(d) > 0.05)
    cf.jitter_colors(roll, 0.05, seed=14)
    sleeve = limb(
        [at(0.064), at(0.15), at(0.165), at(0.3), at(0.45), at(1.1)],
        [(0.05, 0.044), (0.054, 0.047), (0.052, 0.045), (0.056, 0.049), (0.057, 0.05), (0.058, 0.051)],
        seg=8, color=SHIRT, name='manga', caps=(False, True), up=(1, 0, 0),
    )
    # Pliegue: una franja algo más oscura (y algo hundida) en la manga, por la cara de dentro.
    cf.paint(sleeve, SHIRT_DARK, lambda p: 0.15 < (p.center - WRIST).dot(d) < 0.165 and p.normal.x < 0.2)
    cf.jitter_colors(sleeve, 0.04, seed=15)
    return [fur, roll, sleeve] + tufts


def wrist():
    """Muñeca: une el talón de la zarpa con el antebrazo."""
    ob = limb([WRIST + Vector((0.004, 0.022, 0.016)), WRIST + Vector((0.002, 0.008, 0.006)), WRIST - ARM_DIR * 0.004],
              [(0.029, 0.024), (0.031, 0.026), (0.032, 0.027)], seg=8, color=FUR, name='muneca', up=(1, 0, 0))
    cf.paint(ob, FUR_LIGHT, lambda p: p.normal.z < -0.3)
    return ob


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
