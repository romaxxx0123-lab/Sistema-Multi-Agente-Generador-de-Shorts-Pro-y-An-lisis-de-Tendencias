"""
Modelos de ICONO de la categoría «materiales» (estudio «juguete», scripts/blender/icons/studio.py).

No son los modelos del juego (models/herramientas.py, con límite de triángulos): son más rechonchos,
con biseles reales, más segmentos y los detalles en GEOMETRÍA (ranuras de veta, cordones en hélice,
remaches, aspa en relieve, celdas con junta…), sin variación de color por cara. Los colores son
regiones con forma (piezas, bandas, ranuras) o degradados continuos por vértice (el óxido).

ICONS = {id: construir | (construir, pose, estilo)}: cada función crea el objeto en la escena actual
(Z arriba, apoyado en z = 0, centrado en X/Y) y no renderiza. La pose de presentación ya va en la
geometría (girada respecto a la cámara fija del estudio: acimut −28°, elevación 30°).
"""
import math
import os
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

_BLENDER = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _BLENDER not in sys.path:
    sys.path.insert(0, _BLENDER)
import cf  # noqa: E402

CAM_AZ = -28.0      # acimut de la cámara del estudio: solo para orientar las poses


# ================================================================ ayudas

def C(c):
    return cf.rgba(c) if isinstance(c, str) else tuple(c)


def mix(a, b, t):
    a, b = C(a), C(b)
    t = max(0.0, min(1.0, t))
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3)) + (1.0,)


def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def rot(axis, deg):
    return Matrix.Rotation(math.radians(deg), 4, axis)


def tr(x, y, z):
    return Matrix.Translation((x, y, z))


def cam_right():
    a = math.radians(CAM_AZ)
    return Vector((math.cos(a), math.sin(a), 0.0))


def toward_cam(deg):
    """Giro que inclina +Z hacia la cámara `deg` grados (eje: la derecha de la cámara)."""
    return Matrix.Rotation(math.radians(deg), 4, cam_right())


def xf(objs, M):
    for o in objs:
        o.data.transform(M)
    return objs


class Mesh:
    """bmesh con capa de color por esquina 'Col': cada cara nace con su color."""

    def __init__(self):
        self.bm = bmesh.new()
        self.col = self.bm.loops.layers.float_color.new('Col')

    def v(self, co):
        return self.bm.verts.new(co)

    def f(self, verts, color):
        face = self.bm.faces.new(verts)
        self.paint(face, color)
        return face

    def paint(self, face, color):
        c = C(color)
        for lo in face.loops:
            lo[self.col] = c

    def link(self, name, recalc=True):
        if recalc:
            bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        me = bpy.data.meshes.new(name)
        self.bm.to_mesh(me)
        self.bm.free()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        cf._color_layer(me)
        return ob


def vpaint(ob, fn, where=None):
    """Color por esquina según la posición del vértice: degradados continuos, sin parches."""
    me = ob.data
    attr = cf._color_layer(me)
    for poly in me.polygons:
        if where is not None and not where(poly):
            continue
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            attr.data[li].color = fn(co, poly)
    return ob


def tube(points, radii, seg=10, color='#ffffff', caps=(True, True), name='tubo'):
    """Tubo por una polilínea con marco de transporte paralelo; radio por punto (r o (rx, ry))."""
    pts = [Vector(p) for p in points]
    n = len(pts)
    rad = [radii] * n if isinstance(radii, (int, float)) else list(radii)
    rad = [(r, r) if isinstance(r, (int, float)) else r for r in rad]
    tans = [(pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized() for i in range(n)]
    ref = Vector((0, 0, 1))
    if abs(ref.dot(tans[0])) > 0.9:
        ref = Vector((1, 0, 0))
    nrm = (ref - tans[0] * ref.dot(tans[0])).normalized()
    m = Mesh()
    rings = []
    for i in range(n):
        t = tans[i]
        nrm = (nrm - t * nrm.dot(t)).normalized()
        b = t.cross(nrm)
        rx, ry = rad[i]
        rings.append([m.v(pts[i] + nrm * (math.cos(2 * math.pi * k / seg) * rx) + b * (math.sin(2 * math.pi * k / seg) * ry))
                      for k in range(seg)])
    for i in range(n - 1):
        for k in range(seg):
            k2 = (k + 1) % seg
            m.f((rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]), color)
    if caps[0]:
        m.f(list(reversed(rings[0])), color)
    if caps[1]:
        m.f(rings[-1], color)
    return m.link(name)


def rbox(size, at=(0, 0, 0), color='#ffffff', bev=0.02, segs=2, rot_=(0, 0, 0), base=True, name='caja'):
    """Caja con bisel real (cantos de juguete)."""
    ob = cf.box(size, at=at, color=color, rot=rot_, name=name, base=base)
    if bev > 0:
        cf.bevel(ob, bev, segs, 30)
    return ob


def rcyl(r, h, at=(0, 0, 0), color='#ffffff', seg=32, bev=0.01, rot_=(0, 0, 0), r2=None, name='cil'):
    ob = cf.cylinder(r, h, seg=seg, at=at, color=color, r2=r2, rot=rot_, name=name)
    if bev > 0:
        cf.bevel(ob, bev, 2, 35)
    return ob


def annulus(outer, r_in, thick, top, side, inner=None, name='anillo'):
    """Pieza plana con agujero: `outer` [(ángulo, radio), …] en orden antihorario, agujero
    circular de radio `r_in` a los mismos ángulos; de z = 0 a z = thick."""
    m = Mesh()
    n = len(outer)
    O = [[m.v((r * math.cos(a), r * math.sin(a), z)) for a, r in outer] for z in (0.0, thick)]
    I = [[m.v((r_in * math.cos(a), r_in * math.sin(a), z)) for a, _ in outer] for z in (0.0, thick)]
    for i in range(n):
        j = (i + 1) % n
        m.f((O[1][i], O[1][j], I[1][j], I[1][i]), top)
        m.f((O[0][j], O[0][i], I[0][i], I[0][j]), top)
        m.f((O[0][i], O[0][j], O[1][j], O[1][i]), side)
        m.f((I[0][j], I[0][i], I[1][i], I[1][j]), inner or side)
    return m.link(name)


def hexnut(r, h, r_hole, color, inner='#3a4148', bev=0.014, name='tuerca'):
    """Tuerca hexagonal (dos puntos por cara para el agujero redondo) con cantos biselados."""
    outer = []
    for k in range(6):
        a = math.radians(60 * k)
        outer.append((a, r))
        outer.append((a + math.radians(30), r * math.cos(math.radians(30))))
    ob = annulus(outer, r_hole, h, color, color, inner, name)
    if bev > 0:
        cf.bevel(ob, bev, 2, 40)
    return ob


def settle(ob):
    """Centra en X/Y y apoya en z = 0."""
    me = ob.data
    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    zs = [v.co.z for v in me.vertices]
    me.transform(tr(-(min(xs) + max(xs)) / 2, -(min(ys) + max(ys)) / 2, -min(zs)))
    me.update()
    return ob


def done(parts, name):
    """Une las piezas (la oclusión del estudio es local a cada objeto: unidas, las juntas y
    surcos entre piezas se oscurecen) y las deja apoyadas y centradas."""
    parts = [p for p in parts if p is not None]
    ob = cf.join(parts, name) if len(parts) > 1 else parts[0]
    return settle(ob)


# ================================================================ madera

def _tablon(L, w, t, seed, base, dark, end, ring):
    """Tablón con chaflanes, dos ranuras de veta onduladas a lo largo (geometría) y testas con
    anillos (bandas de inserción)."""
    r = cf.rng(seed)
    c = t * 0.2
    gw, gd = w * 0.04, t * 0.09
    grooves = [(-w * 0.2, r.random() * 6.28), (w * 0.18, r.random() * 6.28)]
    nx = 30
    m = Mesh()

    def section(x):
        pts = [(-w / 2 + c, 0.0), (w / 2 - c, 0.0), (w / 2, c), (w / 2, t - c), (w / 2 - c, t)]
        for g0, ph in sorted(grooves, reverse=True):
            yg = g0 + 0.04 * w * math.sin(x / L * 8.0 + ph)
            pts += [(yg + gw, t), (yg + gw * 0.3, t - gd), (yg - gw * 0.3, t - gd), (yg - gw, t)]
        pts += [(-w / 2 + c, t), (-w / 2, t - c), (-w / 2, c)]
        return pts

    groove_edges = {5, 6, 7, 9, 10, 11}
    rings = []
    for i in range(nx + 1):
        x = -L / 2 + L * i / nx
        rings.append([m.v((x, y, z)) for y, z in section(x)])
    k = len(rings[0])
    for i in range(nx):
        for j in range(k):
            j2 = (j + 1) % k
            col = dark if j in groove_edges else (mix(base, dark, 0.45) if j == 0 else base)
            m.f((rings[i][j], rings[i + 1][j], rings[i + 1][j2], rings[i][j2]), col)
    for ring_v, flip in ((rings[0], True), (rings[-1], False)):
        face = m.f(ring_v[::-1] if flip else ring_v, ring)
        # Bandas de fuera adentro: albura oscura, anillo claro, línea, anillo claro, corazón.
        for th, col in ((t * 0.06, ring), (t * 0.12, end), (t * 0.035, ring), (t * 0.08, end)):
            res = bmesh.ops.inset_region(m.bm, faces=[face], thickness=th, depth=0.0)
            for f2 in res['faces']:
                m.paint(f2, col)
        m.paint(face, mix(end, ring, 0.3))
    ob = m.link('tablon')
    # Nudo: óvalo oscuro algo hundido en la cara de arriba.
    kx = (r.random() - 0.5) * L * 0.4
    knot = cf.sphere(1.0, at=(kx, w * 0.0, t - 0.004), color=mix(dark, '#5a3218', 0.3), subdiv=3,
                     scale=(w * 0.17, w * 0.1, 0.012))
    return [ob, knot]


def madera():
    """Tres tablones gruesos cruzados (dos debajo, uno encima en aspa) con veta en relieve,
    testas con anillos a la vista y clavos en los cruces."""
    L, w, t = 1.0, 0.25, 0.13
    a1, a2 = 16.0, -72.0
    parts = []
    for k, yk in enumerate((-0.17, 0.17)):
        pl = _tablon(L, w, t, 11 + k, base='#c48850', dark='#8a552c', end='#f1cf98', ring='#c08a50')
        xf(pl, rot('Z', a1) @ tr(0.03 * (1 - 2 * k), yk, 0))
        parts += pl
    top = _tablon(1.04, w * 1.04, t, 13, base='#d9a062', dark='#99602f', end='#f6d8a4', ring='#c99556')
    xf(top, tr(0, 0, t) @ rot('Z', a2))
    parts += top
    d1 = Vector((math.cos(math.radians(a1)), math.sin(math.radians(a1))))
    d2 = Vector((math.cos(math.radians(a2)), math.sin(math.radians(a2))))
    for k, yk in enumerate((-0.17, 0.17)):
        o = Vector((-yk * math.sin(math.radians(a1)) + 0.03 * (1 - 2 * k) * d1.x, yk * math.cos(math.radians(a1)) + 0.03 * (1 - 2 * k) * d1.y))
        u = (o.x * d1.y - o.y * d1.x) / (d2.x * d1.y - d2.y * d1.x)
        for s in (-0.05, 0.05):
            p = d2 * u + Vector((-d2.y, d2.x)) * s
            parts.append(rcyl(0.024, 0.016, at=(p.x, p.y, 2 * t - 0.006), color='#5d6b78', seg=20, bev=0.006))
    ob = done(parts, 'icono_madera')
    ob.data.transform(toward_cam(24))
    return settle(ob)


# ================================================================ cuerda

def _frames(path):
    n = len(path)
    T = [(path[min(i + 1, n - 1)] - path[max(i - 1, 0)]).normalized() for i in range(n)]
    N0 = T[0].cross(Vector((0, 0, 1)))
    if N0.length < 1e-4:
        N0 = T[0].cross(Vector((1, 0, 0)))
    Ns = [N0.normalized()]
    for i in range(1, n):
        b = T[i - 1].cross(T[i])
        if b.length < 1e-8:
            Ns.append(Ns[-1])
            continue
        ang = math.acos(max(-1.0, min(1.0, T[i - 1].dot(T[i]))))
        Ns.append((Matrix.Rotation(ang, 3, b.normalized()) @ Ns[-1]).normalized())
    return T, Ns


def cabo(path, R, colors, lay=None, seg=9, core='#9b7444', name='cabo'):
    """Cabo de tres cordones retorcidos en hélice (cada cordón es un tubo: el trenzado está en la
    geometría y la oclusión marca los surcos) con alma oscura."""
    lay = lay or R * 5.2
    T, Ns = _frames(path)
    s, arc = 0.0, [0.0]
    for a, b in zip(path, path[1:]):
        s += (b - a).length
        arc.append(s)
    rs, rr = R * 0.47, R * 0.6
    parts = [tube(path, R * 0.62, seg=8, color=core, name='alma')]
    for k in range(3):
        pts = []
        for i, p in enumerate(path):
            B = T[i].cross(Ns[i])
            phi = k * 2 * math.pi / 3 + arc[i] / lay * 2 * math.pi
            pts.append(p + (Ns[i] * math.cos(phi) + B * math.sin(phi)) * rs)
        parts.append(tube(pts, rr, seg=seg, color=colors[k % len(colors)], name='cordon'))
    return parts


def cuerda():
    """Rollo plano en espiral de cabo de tres cordones (trenzado en geometría), con el chicote
    suelto hacia delante, falcaceado en marrón y la punta deshilachada."""
    R = 0.07
    pitch = 2 * R * 1.03
    r0 = 0.06 + R
    turns = 2.55
    steps = int(turns * 90)
    pts = []
    for s in range(steps + 1):
        u = s / steps * turns
        a = u * 2 * math.pi + math.radians(120)
        rad = r0 + pitch * u
        pts.append(Vector((rad * math.cos(a), rad * math.sin(a), R)))
    a_end = turns * 2 * math.pi + math.radians(120)
    tdir = Vector((-math.sin(a_end), math.cos(a_end), 0))
    out = Vector((math.cos(a_end), math.sin(a_end), 0))
    last = pts[-1]
    tail = []
    for k in range(1, 22):
        v = k / 21
        tail.append(last + tdir * (0.3 * v) + out * (0.1 * v * v))
    path = pts + tail
    strands = ['#e3c690', '#c7a066', '#d7b57a']
    parts = cabo(path, R, strands)
    # Falcaceado (ligada) cerca del final y punta deshilachada.
    end = path[-1]
    d = (path[-1] - path[-3]).normalized()
    a = end - d * 0.075
    parts.append(tube([a, a + d * 0.05], R * 1.08, seg=20, color='#7a4a26', name='ligada'))
    for k in range(3):
        parts.append(cf.torus(R * 1.08, 0.008, seg=24, tube_seg=6, color='#653c1e', name='vuelta'))
        parts[-1].data.transform(tr(*(a + d * (0.01 + 0.015 * k))) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4())
    side = d.cross(Vector((0, 0, 1))).normalized()
    for k in range(7):
        ang = 2 * math.pi * k / 7
        off = (side * math.cos(ang) + Vector((0, 0, 1)) * math.sin(ang)) * R * 0.45
        p0 = end - d * 0.025 + off
        p1 = end + d * 0.06 + off * 2.0
        parts.append(tube([p0, (p0 + p1) / 2 + off * 0.2, p1], [R * 0.24, R * 0.2, R * 0.1], seg=8, color='#efdcaa', name='hebra'))
    ob = done(parts, 'icono_cuerda')
    ob.data.transform(toward_cam(30))
    return settle(ob)


# ================================================================ chatarra

def _sheet(nx, ny, w, d, fn, thickness, seed, jag=0.0):
    r = cf.rng(seed)
    bm = bmesh.new()
    grid = []
    for j in range(ny + 1):
        row = []
        for i in range(nx + 1):
            x = (i / nx - 0.5) * w
            y = (j / ny - 0.5) * d
            if jag and (i in (0, nx) or j in (0, ny)):
                x += (r.random() - 0.5) * jag * (0.3 if i in (0, nx) else 1.0)
                y += (r.random() - 0.5) * jag * (0.3 if j in (0, ny) else 1.0)
            row.append(bm.verts.new(fn(x, y)))
        grid.append(row)
    for j in range(ny):
        for i in range(nx):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if sum(f.normal.z for f in bm.faces) < 0:
        for f in bm.faces:
            f.normal_flip()
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=thickness)
    cf._canonical(bm)       # solidify deja un orden que cambia de una ejecución a otra
    me = bpy.data.meshes.new('chapa')
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new('chapa', me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _rust(x, y, s=1.0):
    return (math.sin(x * 7.3 * s + 1.1) * math.sin(y * 8.1 * s + 0.4) + 0.6 * math.sin(x * 13 * s + y * 9 * s + 2.0)
            + 0.5 * math.cos(x * 4 * s - y * 12 * s))


def chatarra():
    """Montón de chatarra: chapa abollada y doblada hacia arriba con el borde mellado y manchas de
    óxido (degradado continuo), un tubo oxidado encima, una tuerca suelta y una varilla torcida."""
    def crumple(x, y):
        z = 0.95 * max(0.0, x - 0.1) ** 1.1 + 0.3 * max(0.0, -x - 0.3)
        z += 0.03 * math.sin(x * 9 + y * 5) + 0.022 * math.cos(y * 11 - x * 4)
        z -= 0.05 * math.exp(-((x + 0.08) ** 2 + (y - 0.08) ** 2) / 0.012)
        return (x, y, z)
    plate = _sheet(26, 18, 1.0, 0.72, crumple, 0.035, seed=161, jag=0.09)
    steel, steel_d = C('#8f9ca8'), C('#6c7884')
    rust, rust_d = C('#c8661f'), C('#86400f')

    def pcol(co, poly):
        f = _rust(co.x, co.y)
        base = steel if poly.normal.z > -0.2 else steel_d
        c = mix(base, rust, smooth(0.35, 0.6, f))
        return mix(c, rust_d, smooth(0.95, 1.25, f))
    vpaint(plate, pcol)
    parts = [plate]
    # Tubo oxidado en diagonal con la boca hacia la cámara.
    a, b = Vector((-0.4, -0.12, 0.12)), Vector((0.12, 0.27, 0.14))
    pipe = tube([a + (b - a) * (k / 8) for k in range(9)], 0.095, seg=28, color='#c46a2a', caps=(False, False), name='tubo')
    vpaint(pipe, lambda co, p: mix('#b5652c', '#6a3210', smooth(0.2, 0.9, _rust(co.x * 1.4, co.z * 3 + co.y, 1.3))))
    inner = tube([a + (b - a) * (k / 8) for k in range(9)], 0.07, seg=28, color='#4a2a14', caps=(False, False), name='hueco')
    for p in inner.data.polygons:
        p.flip()
    lip_a = cf.torus(0.0825, 0.0125, seg=28, tube_seg=8, color='#a85a22', name='labio')
    lip_a.data.transform(tr(*a) @ (b - a).normalized().to_track_quat('Z', 'Y').to_matrix().to_4x4())
    lip_b = cf.torus(0.0825, 0.0125, seg=28, tube_seg=8, color='#a85a22', name='labio')
    lip_b.data.transform(tr(*b) @ (b - a).normalized().to_track_quat('Z', 'Y').to_matrix().to_4x4())
    parts += [pipe, inner, lip_a, lip_b]
    # Tuerca suelta delante y varilla torcida que asoma por la izquierda.
    nut = hexnut(0.13, 0.09, 0.055, '#a9b3bd', inner='#3a4148')
    nut.data.transform(tr(0.05, -0.3, 0.02) @ rot('X', 10) @ rot('Z', 12))
    parts.append(nut)
    rod = tube([(-0.55, -0.05, 0.05), (-0.42, 0.05, 0.08), (-0.25, 0.12, 0.1), (-0.12, 0.3, 0.3)], 0.032, seg=14, color='#6f5a4c', name='varilla')
    vpaint(rod, lambda co, p: mix('#7a8692', '#9a4a18', smooth(-0.3, 0.1, co.x)))
    parts.append(rod)
    ob = done(parts, 'icono_chatarra')
    ob.data.transform(toward_cam(22))
    return settle(ob)


# ================================================================ placa de metal

def placa_metal():
    """Pila de tres chapas gruesas en abanico (de más oscura a más clara), con canto biselado y
    cuatro remaches abombados en la de arriba; inclinada hacia la cámara para que llene la celda."""
    parts = []
    T = 0.09
    plates = ((0.9, 0.64, -12, '#6f8597'), (0.88, 0.62, 2, '#8ba1b2'), (0.86, 0.6, 15, '#a9bdcc'))
    for k, (w, d, rz, col) in enumerate(plates):
        group = [rbox((w, d, T), color=col, bev=0.024, segs=2)]
        if k == len(plates) - 1:
            for sx in (-1, 1):
                for sy in (-1, 1):
                    group.append(cf.sphere(1.0, at=(sx * (w / 2 - 0.085), sy * (d / 2 - 0.085), T), color='#55697c', subdiv=3,
                                           scale=(0.045, 0.045, 0.028)))
        xf(group, tr(0.025 * (k - 1), 0.015 * k, k * T) @ rot('Z', rz))
        parts += group
    ob = done(parts, 'icono_placa_metal')
    ob.data.transform(toward_cam(38))
    return settle(ob)


# ================================================================ tornillos

def _thread_shank(L, r_core, r_crest, pitch, tip, seg=40):
    """Vástago roscado: radio en diente de sierra helicoidal (la rosca es geometría) y punta."""
    m = Mesh()
    nz = int(L / pitch * 10)
    rings = []
    for i in range(nz + 1):
        z = L * i / nz
        ring = []
        for j in range(seg):
            a = 2 * math.pi * j / seg
            ph = (a / (2 * math.pi) - z / pitch) % 1.0
            tri = 1 - abs(ph * 2 - 1)
            r = r_core + (r_crest - r_core) * smooth(0.0, 1.0, tri * 1.25)
            k = max(0.0, (z - (L - tip)) / tip)
            r = r * (1 - 0.75 * k) if k > 0 else r
            ring.append(m.v((r * math.cos(a), r * math.sin(a), z)))
        rings.append(ring)
    for i in range(nz):
        for j in range(seg):
            j2 = (j + 1) % seg
            m.f((rings[i][j], rings[i][j2], rings[i + 1][j2], rings[i + 1][j]), '#b7c1cb')
    m.f(list(reversed(rings[0])), '#b7c1cb')
    m.f(rings[-1], '#b7c1cb')
    return m.link('vastago')


def tornillos():
    """Tornillo gordo de cabeza hexagonal con la rosca en relieve y una tuerca enroscada (amarilla,
    zincada), y una arandela suelta delante."""
    L = 0.62
    shank = _thread_shank(L, 0.084, 0.108, 0.058, 0.07)
    head = cf.prism([(0.2 * math.cos(math.radians(60 * k)), 0.2 * math.sin(math.radians(60 * k))) for k in range(6)], 0.16,
                    at=(0, 0, -0.16), color='#b9c3cc', name='cabeza')
    cf.bevel(head, 0.022, 2, 40)
    washer_face = rcyl(0.17, 0.025, at=(0, 0, -0.01), color='#a6b0ba', seg=40, bev=0.008)
    nut = hexnut(0.17, 0.13, 0.1, '#e2b23a', inner='#8a6a1c', bev=0.018)
    nut.data.transform(tr(0, 0, 0.3) @ rot('Z', 17))
    bolt = [shank, head, washer_face, nut]
    # Pose: tumbado en diagonal subiendo hacia atrás a la derecha (cabeza abajo a la izquierda).
    d = (cam_right() * math.cos(math.radians(38)) + Vector((cam_right().y * -1, cam_right().x, 0)) * math.sin(math.radians(38)))
    d = Vector((d.x, d.y, 0)).normalized()
    d = (d * math.cos(math.radians(24)) + Vector((0, 0, 1)) * math.sin(math.radians(24))).normalized()
    q = d.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    xf(bolt, tr(0, 0, 0.2) @ q)
    washer = annulus([(2 * math.pi * k / 40, 0.15) for k in range(40)], 0.075, 0.035, '#e2b23a', '#e2b23a', '#8a6a1c', 'arandela')
    cf.bevel(washer, 0.01, 2, 35)
    rr = cam_right()
    fwd = Vector((rr.y, -rr.x, 0))  # hacia la cámara en horizontal
    p = rr * 0.28 + fwd * 0.12
    washer.data.transform(tr(p.x, p.y, 0.0))
    return done(bolt + [washer], 'icono_tornillos')


# ================================================================ fibra

def fibra():
    """Haz de fibra vegetal atado por la cintura con dos vueltas de cordel: abanico por arriba y
    pie abierto (reloj de arena), hebras gruesas de juguete en tres verdes paja."""
    r = cf.rng(77)
    parts = []
    n = 17
    greens = ['#b9c56c', '#9fb256', '#cdd388']
    for i in range(n):
        a = i * 2.39996 + r.random() * 0.3
        rad = 0.35 + 0.65 * math.sqrt((i + 0.5) / n)
        ca, sa = math.cos(a), math.sin(a)
        pts = []
        for z, rr in ((0.0, 0.2), (0.12, 0.15), (0.34, 0.085), (0.44, 0.075), (0.56, 0.095), (0.78, 0.22), (0.95, 0.34)):
            pts.append((ca * rr * rad, sa * rr * rad, z))
        tip = (ca * 0.42 * rad + ca * 0.06, sa * 0.42 * rad + sa * 0.06, 0.98 - 0.08 * rad)
        pts.append(tip)
        radii = [0.034, 0.036, 0.036, 0.036, 0.036, 0.032, 0.026, 0.014]
        parts.append(tube(pts, radii, seg=8, color=greens[i % 3], name='hebra'))
    for z in (0.40, 0.48):
        parts.append(cf.torus(0.105, 0.032, seg=32, tube_seg=10, at=(0, 0, z), color='#8d5f36', name='atadura'))
    knot = cf.sphere(1.0, at=(-0.06, -0.1, 0.44), color='#7a4f2c', subdiv=3, scale=(0.05, 0.04, 0.05))
    ends = tube([(-0.06, -0.12, 0.43), (-0.1, -0.17, 0.36), (-0.08, -0.2, 0.28)], [0.026, 0.024, 0.018], seg=10, color='#8d5f36', name='cabo')
    parts += [knot, ends]
    ob = done(parts, 'icono_fibra')
    ob.data.transform(rot('Y', 8))
    return settle(ob)


# ================================================================ tela

def tela():
    """Lona doblada en tres capas gruesas (los dobleces redondos se ven de frente y el perfil en S
    por el lado), con dos franjas rojas tejidas, una costura en relieve y la esquina vuelta."""
    W, T = 0.95, 0.09
    zs = [T / 2, T / 2 + 0.125, T / 2 + 0.25]
    y0, y1 = -0.34, 0.34
    path = []

    def fold(yc, za, zb, side):
        rc = (zb - za) / 2
        for k in range(1, 8):
            a = math.pi * k / 8
            path.append((yc + side * rc * math.sin(a), (za + zb) / 2 - rc * math.cos(a)))
    path += [(y0 + 0.01, zs[0])] + [(y0 + (y1 - y0) * k / 6, zs[0]) for k in range(1, 6)] + [(y1, zs[0])]
    fold(y1, zs[0], zs[1], 1)
    path += [(y1, zs[1])] + [(y1 - (y1 - y0) * k / 6, zs[1]) for k in range(1, 6)] + [(y0, zs[1])]
    fold(y0, zs[1], zs[2], -1)
    path += [(y0, zs[2])] + [(y0 + (y1 - y0) * k / 6, zs[2]) for k in range(1, 6)] + [(y1 - 0.03, zs[2])]

    def offs(sign):
        out = []
        for i, (y, z) in enumerate(path):
            pa, pb = path[max(0, i - 1)], path[min(len(path) - 1, i + 1)]
            ty, tz = pb[0] - pa[0], pb[1] - pa[1]
            Ln = math.hypot(ty, tz) or 1
            out.append((y + sign * (-tz / Ln) * T / 2, z + sign * (ty / Ln) * T / 2))
        return out
    poly = offs(1) + list(reversed(offs(-1)))
    cream, cream_d = '#f2e4c4', '#dccaa3'
    red = '#d4553c'
    stripes = [(-0.3, -0.24), (-0.2, -0.17), (0.17, 0.2), (0.24, 0.3)]
    xs = sorted(set([-W / 2, W / 2] + [e for s in stripes for e in s] + [-W / 2 + W * k / 16 for k in range(1, 16)]))
    xs = [x for i, x in enumerate(xs) if i == 0 or x - xs[i - 1] > 0.004]
    m = Mesh()
    slices = []
    for x in xs:
        sl = []
        for y, z in poly:
            dz = 0.006 * math.sin(x * 23 + y * 9) + 0.004 * math.sin(x * 41 - y * 17)
            sl.append(m.v((x, y, z + dz)))
        slices.append(sl)
    k = len(poly)
    for a_, b_, xa, xb in zip(slices, slices[1:], xs, xs[1:]):
        xm = (xa + xb) / 2
        st = any(s0 < xm < s1 for s0, s1 in stripes)
        for j in range(k):
            j2 = (j + 1) % k
            m.f((a_[j], a_[j2], b_[j2], b_[j]), red if st else cream)
    m.f(list(reversed(slices[0])), cream_d)
    m.f(slices[-1], cream_d)
    stack = m.link('lona')
    parts = [stack]
    # Costura: puntadas en relieve a lo largo del borde delantero de la capa de arriba.
    ztop = zs[2] + T / 2
    for i in range(9):
        x = -0.38 + i * 0.095
        parts.append(rbox((0.05, 0.016, 0.014), at=(x, y0 + 0.07, ztop - 0.004), color='#8a5a32', bev=0.005, segs=1))
    # Esquina vuelta (detrás a la derecha) con el revés algo más oscuro.
    corner = cf.prism([(0.0, 0.0), (0.0, -0.2), (-0.2, 0.0)], 0.03, color=cream_d)
    cf.bevel(corner, 0.01, 2, 30)
    corner.data.transform(tr(W / 2 - 0.02, y1 - 0.05, ztop - 0.005))
    parts.append(corner)
    ob = done(parts, 'icono_tela')
    ob.data.transform(toward_cam(12))
    return settle(ob)


# ================================================================ plástico

def plastico():
    """Bolsa de plástico azul rechoncha y arrugada (pliegues en la geometría), boca fruncida y
    dos asas grandes."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=9, use_grid_fill=True)
    for v in bm.verts:
        p = v.co.copy()
        s = p.normalized() * 0.5
        q = p.lerp(s, 0.6)
        u = q.z + 0.5
        ang = math.atan2(q.y, q.x)
        w = 0.66 * (1 - 0.3 * u ** 2.2)
        dd = 0.44 * (1 - 0.45 * u ** 2)
        crink = (1 + 0.05 * math.sin(ang * 7 + q.z * 7) * (0.3 + u) + 0.03 * math.sin(ang * 13 - q.z * 11)
                 + 0.035 * max(0.0, math.sin(ang * 5 - q.z * 14)) ** 3)
        if u > 0.82:
            g = (u - 0.82) / 0.18
            w *= 1 - 0.35 * g
            dd *= 1 - 0.5 * g
        z = u * 0.78 + (0.035 * math.sin(ang * 9) if u > 0.9 else 0.0)
        v.co = Vector((q.x * w * 2 * crink * 0.5, q.y * dd * 2 * crink * 0.5, z))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('bolsa')
    bm.to_mesh(me)
    bm.free()
    bag = bpy.data.objects.new('bolsa', me)
    bpy.context.scene.collection.objects.link(bag)
    blue, blue_l = '#5cb6da', '#9fdcef'
    vpaint(bag, lambda co, p: mix(blue, blue_l, smooth(0.35, 0.8, co.z) * 0.6))
    parts = [bag]
    zt = max(v.co.z for v in me.vertices)
    for sx in (-1, 1):
        cx = sx * 0.15
        pts = []
        for k in range(15):
            a = math.pi * k / 14
            pts.append((cx - 0.1 * math.cos(a), 0.0, zt - 0.06 + 0.25 * math.sin(a)))
        parts.append(tube(pts, [(0.036, 0.055)] * len(pts), seg=12, color=blue, name='asa'))
    return done(parts, 'icono_plastico')


# ================================================================ componentes

def componentes():
    """Placa de circuito verde gruesa con pistas doradas en relieve, un chip negro con patas,
    dos condensadores, un led rojo y una bobina de cobre; inclinada hacia la cámara."""
    parts = [rbox((0.92, 0.74, 0.07), color='#2f7d55', bev=0.018)]
    z = 0.07
    gold = '#e9b44c'
    for (x0, y0, x1, y1) in ((-0.4, -0.27, 0.0, -0.27), (0.0, -0.27, 0.0, -0.08), (0.12, 0.27, 0.4, 0.27),
                             (0.12, 0.27, 0.12, 0.17), (-0.4, 0.27, -0.25, 0.27), (0.2, -0.05, 0.4, -0.05)):
        L = math.hypot(x1 - x0, y1 - y0) + 0.035
        horiz = abs(y1 - y0) < 1e-6
        parts.append(rbox((L if horiz else 0.035, 0.035 if horiz else L, 0.014), at=((x0 + x1) / 2, (y0 + y1) / 2, z), color=gold, bev=0.006, segs=1))
    for (x, y) in ((-0.4, -0.27), (0.4, 0.27), (-0.4, 0.27), (0.4, -0.05), (0.0, -0.27), (0.12, 0.27)):
        parts.append(rcyl(0.04, 0.018, at=(x, y, z), color=gold, seg=24, bev=0.006))
        parts.append(rcyl(0.014, 0.02, at=(x, y, z), color='#1e3a2c', seg=16, bev=0.0))
    chip = rbox((0.3, 0.24, 0.075), at=(-0.12, 0.05, z + 0.02), color='#26292e', bev=0.014)
    parts.append(chip)
    for sy in (-1, 1):
        for i in range(4):
            x = -0.235 + i * 0.077
            parts.append(rbox((0.035, 0.06, 0.02), at=(x, 0.05 + sy * 0.135, z), color='#d5dbe0', bev=0.006, segs=1))
    parts.append(rcyl(0.022, 0.01, at=(-0.22, -0.02, z + 0.095), color='#f2f2ee', seg=16, bev=0.003))
    for (x, y, r, h, col) in ((0.26, -0.2, 0.075, 0.2, '#3d6fe0'), (0.33, 0.07, 0.06, 0.15, '#3d6fe0')):
        parts.append(rcyl(r, h, at=(x, y, z), color=col, seg=32, bev=0.012))
        parts.append(rcyl(r * 0.98, 0.02, at=(x, y, z + h - 0.006), color='#d8dee3', seg=32, bev=0.006))
        parts.append(rbox((0.025, r * 0.6, h * 0.8), at=(x - r * 0.75, y - r * 0.55, z + h * 0.1), color='#c9d4f2', bev=0.006, segs=1, rot_=(0, 0, 35)))
    parts.append(rcyl(0.045, 0.05, at=(0.05, -0.15, z), color='#e63946', seg=28, bev=0.006))
    parts.append(cf.sphere(0.045, at=(0.05, -0.15, z + 0.05), color='#ff6b6b', subdiv=3))
    parts.append(rcyl(0.035, 0.2, at=(-0.3, -0.12, z), color='#3a3f45', seg=20, bev=0.0))
    for k in range(5):
        parts.append(cf.torus(0.05, 0.02, seg=24, tube_seg=8, at=(-0.3, -0.12, z + 0.03 + k * 0.035), color='#d27a3a', name='espira'))
    ob = done(parts, 'icono_componentes')
    ob.data.transform(toward_cam(38))
    return settle(ob)


# ================================================================ combustible

def combustible():
    """Bidón rojo rechoncho con el aspa y el marco estampados en relieve, asa triple arriba y
    boquilla con tapón."""
    W, D, H = 0.6, 0.3, 0.72
    red, red_d = '#e4523b', '#c23f2b'
    parts = [rbox((W, D, H), color=red, bev=0.06, segs=3)]
    ang = math.degrees(math.atan2(H - 0.2, W - 0.16))
    for sy in (-1, 1):
        yf = sy * (D / 2 + 0.004)
        for s in (-1, 1):
            parts.append(rbox((0.62, 0.03, 0.075), at=(0, yf, H / 2), color=red_d, bev=0.012, segs=2, rot_=(0, s * ang, 0), base=False))
        for (sx, sz, ex, ez) in ((W - 0.1, 0.035, 0, H - 0.07), (W - 0.1, 0.035, 0, 0.07), (0.035, H - 0.14, -(W / 2 - 0.05), H / 2), (0.035, H - 0.14, W / 2 - 0.05, H / 2)):
            parts.append(rbox((sx, 0.026, sz), at=(ex, yf, ez), color=red_d, bev=0.01, segs=2, base=False))
    for x in (-0.13, 0.0, 0.13):
        parts.append(rbox((0.05, 0.07, 0.11), at=(x, 0.02, H - 0.02), color='#3d4752', bev=0.015))
    parts.append(rbox((0.36, 0.1, 0.065), at=(0, 0.02, H + 0.08), color='#3d4752', bev=0.025, segs=3))
    spout = rcyl(0.07, 0.12, color='#3d4752', seg=32, bev=0.012)
    cap = rcyl(0.085, 0.07, at=(0, 0, 0.1), color='#f2b632', seg=32, bev=0.015)
    xf([spout, cap], tr(-0.19, -0.04, H - 0.03) @ rot('Y', -28))
    parts += [spout, cap]
    ob = done(parts, 'icono_combustible')
    ob.data.transform(rot('Z', 8))
    return settle(ob)


# ================================================================ pieza mecánica

def _gear_profile(teeth, r_root, r_tip, phase=0.0):
    p = 2 * math.pi / teeth
    prof = []
    for k in range(teeth):
        a0 = k * p + phase
        prof += [(a0 - 0.25 * p, r_root), (a0 - 0.13 * p, r_tip), (a0 + 0.13 * p, r_tip), (a0 + 0.25 * p, r_root),
                 (a0 + 0.375 * p, r_root * 0.995), (a0 + 0.5 * p, r_root), (a0 + 0.625 * p, r_root * 0.995)]
    return prof


def pieza_mecanica():
    """Pareja de engranajes limpios de taller: uno grande de acero con radios y cubo, y uno
    pequeño de latón engranado; de cara a la cámara (nada de óxido: eso es la chatarra)."""
    steel, steel_t, hub = '#9aa7b4', '#b3bfca', '#6d7a86'
    big = annulus(_gear_profile(10, 0.4, 0.5, math.radians(-4)), 0.29, 0.16, steel_t, steel, steel, 'rueda')
    cf.bevel(big, 0.014, 2, 30)
    hubp = annulus([(2 * math.pi * k / 40, 0.135) for k in range(40)], 0.055, 0.22, hub, hub, '#2b2d42', 'cubo')
    cf.bevel(hubp, 0.012, 2, 35)
    hubp.data.transform(tr(0, 0, -0.03))
    parts = [big, hubp]
    for k in range(4):
        sp = rbox((0.2, 0.085, 0.12), at=(0.21, 0, 0.02), color=steel, bev=0.012, segs=2)
        sp.data.transform(rot('Z', 45 + 90 * k))
        parts.append(sp)
    small = annulus(_gear_profile(8, 0.2, 0.275, math.radians(27.5)), 0.05, 0.14, '#f0bf3a', '#d9a22a', '#5a4310', 'pinon')
    cf.bevel(small, 0.012, 2, 30)
    shub = annulus([(2 * math.pi * k / 32, 0.09) for k in range(32)], 0.05, 0.19, '#c98f1e', '#c98f1e', '#3a2a08', 'cubo')
    cf.bevel(shub, 0.01, 2, 35)
    shub.data.transform(tr(0, 0, -0.025))
    a = math.radians(-40)
    sm = [small, shub]
    xf(sm, tr(0.69 * math.cos(a), 0.69 * math.sin(a), 0.05))
    parts += sm
    ob = done(parts, 'icono_pieza_mecanica')
    # De cara a la cámara, algo de lado para ver el grosor y un poco recostado.
    ob.data.transform(rot('Z', CAM_AZ + 22) @ rot('X', 72))
    return settle(ob)


# ================================================================ kit de reparación

def kit_reparacion():
    """Caja de herramientas de madera clara con asa metálica, tapa con canto oscuro y cierre de latón;
    delante, un martillo y una llave inglesa cruzados (el símbolo de «reparar»)."""
    W, D, H = 0.78, 0.44, 0.4
    wood, wood_d = '#dcae78', '#a86f3e'
    parts = [rbox((W, D, H), color=wood, bev=0.035, segs=2)]
    parts.append(rbox((W + 0.03, D + 0.03, 0.07), at=(0, 0, H - 0.035), color=wood_d, bev=0.025, segs=2))
    for z in (0.12, 0.24):
        parts.append(rbox((W + 0.012, D + 0.012, 0.018), at=(0, 0, z), color=mix(wood, wood_d, 0.35), bev=0.006, segs=1))
    for sx in (-1, 1):
        parts.append(rbox((0.07, 0.1, 0.17), at=(sx * 0.27, 0, H + 0.02), color=wood_d, bev=0.02))
    parts.append(rcyl(0.04, 0.6, at=(-0.3, 0, H + 0.15), color='#5c6770', seg=24, bev=0.01, rot_=(0, 90, 0)))
    parts.append(rbox((0.1, 0.03, 0.08), at=(0, -(D / 2 + 0.02), H - 0.08), color='#e0a526', bev=0.012, segs=2, base=False))
    # Montaje: delante, martillo y llave inglesa cruzados (los mismos modelos de icono de equipo.py, a
    # escala): el «reparar» se lee a 48 px; con las tablillas en aspa parecía un cajón de madera.
    eq = _equipo()
    llave = cf.join(eq.llave_inglesa(), 'kit_llave')            # de pie en el plano XZ, z 0..1,05
    llave.data.transform(tr(0, -(D / 2 + 0.045), 0.25) @ rot('Y', -40) @ Matrix.Scale(0.62, 4) @ tr(0, 0, -0.525))
    mart = cf.join(eq.martillo(), 'kit_martillo')                # de pie, z 0..0,99, cabeza arriba
    mart.data.transform(tr(0, -(D / 2 + 0.13), 0.25) @ rot('Y', 40) @ Matrix.Scale(0.6, 4) @ tr(0, 0, -0.5))
    parts += [llave, mart]
    return done(parts, 'icono_kit_reparacion')


_EQUIPO = None


def _equipo():
    """Módulo equipo.py (cargado una vez) para reutilizar sus herramientas de icono."""
    global _EQUIPO
    if _EQUIPO is None:
        import importlib.util
        p = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'equipo.py')
        spec = importlib.util.spec_from_file_location('icono_equipo_para_kit', p)
        _EQUIPO = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(_EQUIPO)
    return _EQUIPO


# ================================================================ célula solar

def celula_solar():
    """Panel solar de marco de aluminio grueso con 4×3 celdas azules separadas por la junta clara
    (geometría), brillo en degradado y una pata trasera; de pie mirando a la cámara."""
    W, D = 1.0, 0.72
    frame = rbox((W, D, 0.07), color='#c9d1d6', bev=0.02, segs=2)
    back = rbox((W - 0.08, D - 0.08, 0.012), at=(0, 0, 0.066), color='#e8eef2', bev=0.0)
    parts = [frame, back]
    nxc, nyc, g = 4, 3, 0.022
    cw = (W - 0.08 - (nxc + 1) * g) / nxc
    ch = (D - 0.08 - (nyc + 1) * g) / nyc
    dark, light = C('#1f3f78'), C('#5b8fd6')
    for i in range(nxc):
        for j in range(nyc):
            x = -(W - 0.08) / 2 + g + cw / 2 + i * (cw + g)
            y = -(D - 0.08) / 2 + g + ch / 2 + j * (ch + g)
            cell = rbox((cw, ch, 0.024), at=(x, y, 0.07), color='#2f5590', bev=0.006, segs=1)
            vpaint(cell, lambda co, p: mix(dark, light, smooth(-0.55, 0.65, -co.x * 0.7 + co.y * 0.9) * 0.85))
            parts.append(cell)
            parts.append(rbox((cw * 0.92, 0.008, 0.006), at=(x, y, 0.094), color='#9fb8d8', bev=0.0))
    # Pata trasera: sale del dorso y baja hasta el suelo cuando el panel está de pie.
    parts.append(tube([(0, 0.12, 0.01), (0, -0.05, -0.42)], 0.03, seg=16, color='#8e9ca8', name='pata'))
    parts.append(cf.sphere(1.0, at=(0, -0.05, -0.42), color='#55697c', subdiv=3, scale=(0.05, 0.05, 0.035)))
    ob = done(parts, 'icono_celula_solar')
    ob.data.transform(rot('Z', CAM_AZ + 24) @ rot('X', 50))
    return settle(ob)


ICONS = {
    'madera': madera,
    'chatarra': chatarra,
    'placa_metal': placa_metal,
    'tornillos': tornillos,
    'fibra': fibra,
    'cuerda': cuerda,
    'tela': tela,
    'plastico': plastico,
    'componentes': componentes,
    'combustible': combustible,
    'pieza_mecanica': pieza_mecanica,
    'kit_reparacion': kit_reparacion,
    'celula_solar': celula_solar,
}
