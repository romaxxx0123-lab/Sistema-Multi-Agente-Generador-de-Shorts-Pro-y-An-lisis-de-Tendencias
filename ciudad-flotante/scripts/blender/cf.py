"""
Biblioteca común de los modelos de Ciudad Flotante hechos con Blender (módulo bpy, sin interfaz).

Cada archivo de `models/` define `build()`, que crea en la escena uno o varios objetos raíz; el
nombre de cada raíz es el nombre del modelo en el juego (`modelGeometry('sofa')`) y debe ser único
entre todos los archivos. `build.py` exporta cada archivo a `src/assets/models/<archivo>.glb`.

CONVENCIONES (las mismas que el juego):
- Metros. Blender es Z-arriba y el exportador glTF pasa a Y-arriba: Blender (x, y, z) → juego
  (x, z, −y). El «frente» de un mueble del juego (−z local, hacia donde se usa) es +Y en Blender.
- Origen en la base del objeto (apoyado en z = 0) y centrado en x/y salvo que el modelo diga otra cosa.
- Estilo «juguete pulido»: cantos redondeados y curvas con lados de sobra (el juego alisa las
  normales entre caras que forman poco ángulo). Los modelos estáticos llevan color por vértice (atributo 'Col',
  lineal, con la paleta del juego: palette.json, generado desde src/render/palette.ts) y ningún
  material: el juego los fusiona en sus mallas de color por vértice (GeoBuilder.appendGeometry).
- Los modelos con materiales (p. ej. personajes recoloreables) usan materiales con nombre estable
  (skin, shirt, pants, hair…) que el juego sustituye por los suyos.
- Todo debe ser determinista: nada de aleatoriedad sin semilla (usa `rng(semilla)`).
"""
import json
import math
import os
import random

import bpy  # primero: con bpy como módulo, bmesh y mathutils existen tras importarlo
import bmesh
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, 'palette.json'), encoding='utf-8') as _f:
    PALETTE = json.load(_f)

COLOR_ATTR = 'Col'


# ---------------------------------------------------------------- escena

def reset():
    """Escena vacía (y complementos por defecto, entre ellos el exportador glTF)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def rng(seed):
    """Generador aleatorio determinista para variaciones (vetas, tornillos, desgaste)."""
    return random.Random(seed)


def roots():
    """Objetos raíz de la escena (los que se exportan como modelos)."""
    return [o for o in bpy.context.scene.objects if o.parent is None]


# ---------------------------------------------------------------- color

def _srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgba(c, f=1.0):
    """
    Color lineal RGBA a partir de '#rrggbb', una clave de la paleta ('deckWood', 'skins.2') o una
    tupla sRGB 0..1. `f` aclara (>1) u oscurece (<1) en espacio lineal, igual que `shade()` del juego.
    """
    if isinstance(c, str):
        if not c.startswith('#'):
            key, _, idx = c.partition('.')
            v = PALETTE[key]
            c = v[int(idx)] if idx else v
        h = c.lstrip('#')
        rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    else:
        rgb = list(c)[:3]
    return tuple(min(1.0, _srgb_to_linear(x) * f) for x in rgb) + (1.0,)


def _color_layer(me):
    attr = me.color_attributes.get(COLOR_ATTR)
    if attr is None:
        attr = me.color_attributes.new(COLOR_ATTR, 'FLOAT_COLOR', 'CORNER')
    me.color_attributes.active_color = attr
    me.color_attributes.render_color_index = me.color_attributes.find(COLOR_ATTR)
    return attr


def paint(ob, color, where=None, f=1.0):
    """
    Pinta las caras de `ob` (todas, o las que cumplan `where(poly)`, que recibe el polígono con
    `normal` y `center` en coordenadas locales). Devuelve el objeto.
    """
    me = ob.data
    attr = _color_layer(me)
    c = rgba(color, f)
    for poly in me.polygons:
        if where is None or where(poly):
            for li in poly.loop_indices:
                attr.data[li].color = c
    return ob


def paint_faces(ob, top=None, side=None, bottom=None, threshold=0.6):
    """Atajo: colores distintos para tapas superiores, laterales e inferiores (como FaceColors)."""
    if side is not None:
        paint(ob, side)
    if top is not None:
        paint(ob, top, lambda p: p.normal.z > threshold)
    if bottom is not None:
        paint(ob, bottom, lambda p: p.normal.z < -threshold)
    return ob


def jitter_colors(ob, amount=0.06, seed=1):
    """
    Variación determinista de brillo de la PIEZA ENTERA (cada tabla o chapa de un tono algo distinto).
    No varía cara a cara: sobre superficies lisas quedaba a parches. Depende de la semilla y de dónde
    está la pieza, así que varias tablas con la misma semilla salen distintas.
    """
    me = ob.data
    attr = _color_layer(me)
    n = max(1, len(me.vertices))
    c = [round(sum(v.co[i] for v in me.vertices) / n, 3) + 0.0 for i in range(3)]
    k = 1.0 + (random.Random(f'{seed}|{c[0]:.3f}|{c[1]:.3f}|{c[2]:.3f}').random() * 2 - 1) * amount
    for d in attr.data:
        q = d.color
        d.color = (min(1, q[0] * k), min(1, q[1] * k), min(1, q[2] * k), q[3])
    return ob


def mate(*obs):
    """
    Declara mates (telas, cartón, tierra) piezas ya pintadas: sin el brillo de barniz del juego. Va en
    el alfa del color por vértice (0 = mate), que el juego lee al cargar (render/assets.ts). Llamar
    DESPUÉS de `paint()`, que vuelve a poner el alfa a 1. Acepta objetos o listas; devuelve la lista.
    """
    out = []
    for ob in obs:
        out += list(ob) if isinstance(ob, (list, tuple)) else [ob]
    for ob in out:
        for d in _color_layer(ob.data).data:
            q = d.color
            d.color = (q[0], q[1], q[2], 0.0)
    return out


# ---------------------------------------------------------------- primitivas

def _canonical(bm):
    """Orden canónico de vértices y caras (por posición): algunas operaciones de bmesh dejan un
    orden que cambia de una ejecución a otra, y el .glb no sería reproducible."""
    def key(co):
        return (round(co.z, 5), round(co.y, 5), round(co.x, 5))

    vrank = {v: i for i, v in enumerate(sorted(bm.verts, key=lambda v: key(v.co)))}
    bm.verts.sort(key=lambda v: vrank[v])
    frank = {f: i for i, f in enumerate(sorted(bm.faces, key=lambda f: key(f.calc_center_median()) + (len(f.verts),)))}
    bm.faces.sort(key=lambda f: frank[f])
    bm.verts.index_update()
    bm.edges.sort(key=lambda e: min(vrank[e.verts[0]], vrank[e.verts[1]]) * len(vrank) + max(vrank[e.verts[0]], vrank[e.verts[1]]))
    bm.edges.index_update()
    bm.faces.index_update()


def _link(name, bm):
    _canonical(bm)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _xf(bm, at=(0, 0, 0), rot=(0, 0, 0), scale=None):
    if scale is not None:
        bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
    if any(rot):
        m = Matrix.Rotation(math.radians(rot[0]), 4, 'X')
        m = Matrix.Rotation(math.radians(rot[1]), 4, 'Y') @ m
        m = Matrix.Rotation(math.radians(rot[2]), 4, 'Z') @ m
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    if any(at):
        bmesh.ops.translate(bm, vec=Vector(at), verts=bm.verts)


def box(size, at=(0, 0, 0), color='metal', rot=(0, 0, 0), name='caja', base=True):
    """Caja de tamaño (sx, sy, sz). Con `base` el origen queda en el centro de la cara inferior."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if base:
        bmesh.ops.translate(bm, vec=(0, 0, size[2] / 2), verts=bm.verts)
    _xf(bm, at, rot)
    return paint(_link(name, bm), color)


def cylinder(r, h, seg=16, at=(0, 0, 0), color='metal', r2=None, rot=(0, 0, 0), name='cilindro', cap=True):
    """Cilindro (o tronco de cono con `r2`) de eje Z apoyado en z = 0; `rot` en grados."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    bmesh.ops.translate(bm, vec=(0, 0, h / 2), verts=bm.verts)
    _xf(bm, at, rot)
    return paint(_link(name, bm), color)


def sphere(r, at=(0, 0, 0), color='metal', subdiv=2, scale=None, name='esfera'):
    """Icosfera centrada en `at` (subdiv 1 = 80 caras, 2 = 320, 3 = 1280)."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=r)
    _xf(bm, at, (0, 0, 0), scale)
    return paint(_link(name, bm), color)


def prism(points, h, at=(0, 0, 0), color='metal', rot=(0, 0, 0), name='prisma'):
    """Extruye en Z (de 0 a h) el polígono 2D `points` [(x, y), …] en sentido antihorario."""
    bm = bmesh.new()
    # caras una a una (sin operadores): el orden, y con él los biseles, sale igual en cada ejecución
    if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(points, [*points[1:], points[0]])) < 0:
        points = list(reversed(points))
    low = [bm.verts.new((x, y, 0)) for x, y in points]
    top = [bm.verts.new((x, y, h)) for x, y in points]
    bm.faces.new(list(reversed(low)))
    bm.faces.new(top)
    for i in range(len(points)):
        j = (i + 1) % len(points)
        bm.faces.new((low[i], low[j], top[j], top[i]))
    _xf(bm, at, rot)
    return paint(_link(name, bm), color)


def lathe(profile, seg=20, at=(0, 0, 0), color='metal', rot=(0, 0, 0), name='torno'):
    """
    Sólido de revolución alrededor de Z a partir del perfil [(radio, z), …] de abajo arriba
    (barriles, cubos, lámparas, macetas). Un radio 0 en un extremo cierra la tapa.
    """
    bm = bmesh.new()
    verts = [bm.verts.new((r, 0, z)) for r, z in profile]
    edges = [bm.edges.new((a, b)) for a, b in zip(verts, verts[1:])]
    bmesh.ops.spin(bm, geom=verts + edges, cent=(0, 0, 0), axis=(0, 0, 1), angle=2 * math.pi, steps=seg, use_merge=True)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=bm.edges)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _xf(bm, at, rot)
    return paint(_link(name, bm), color)


def tube(points, r, seg=8, color='rope', name='tubo', cap=True):
    """Tubo (cuerda, cable, tubería curvada) a lo largo de la polilínea `points` [(x, y, z), …]."""
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = r
    cu.bevel_resolution = max(0, (seg - 4) // 2)
    cu.use_fill_caps = cap
    sp = cu.splines.new('POLY')
    sp.points.add(len(points) - 1)
    for p, (x, y, z) in zip(sp.points, points):
        p.co = (x, y, z, 1)
    tmp = bpy.data.objects.new(name + '_curva', cu)
    bpy.context.scene.collection.objects.link(tmp)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return paint(ob, color)


def torus(R, r, seg=24, tube_seg=8, at=(0, 0, 0), color='metal', rot=(0, 0, 0), name='toro'):
    """Toro (rueda de timón, rollo de cuerda, salvavidas) en el plano XY."""
    bm = bmesh.new()
    rings = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        ring = []
        for j in range(tube_seg):
            b = 2 * math.pi * j / tube_seg
            d = R + r * math.cos(b)
            ring.append(bm.verts.new((d * math.cos(a), d * math.sin(a), r * math.sin(b))))
        rings.append(ring)
    for i in range(seg):
        a, b = rings[i], rings[(i + 1) % seg]
        for j in range(tube_seg):
            k = (j + 1) % tube_seg
            bm.faces.new((a[j], b[j], b[k], a[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _xf(bm, at, rot)
    return paint(_link(name, bm), color)


# ---------------------------------------------------------------- perfiles y barridos redondos

def rounded(points, r, n=3, closed=False):
    """
    Redondea las esquinas de una polilínea 2D con arcos de radio ≤ `r` (perfiles de torno, siluetas).
    `r` puede ser una lista (un radio por punto). `closed`: polígono cerrado (todas las esquinas).
    """
    P = [Vector((p[0], p[1])) for p in points]
    m = len(P)
    out = []
    for i, p in enumerate(P):
        rad = r[i] if isinstance(r, (list, tuple)) else r
        if rad <= 0 or (not closed and i in (0, m - 1)):
            out.append((p.x, p.y))
            continue
        a, b = P[i - 1] - p, P[(i + 1) % m] - p
        la, lb = a.length, b.length
        if la < 1e-6 or lb < 1e-6:
            continue
        a, b = a / la, b / lb
        ang = math.acos(max(-1.0, min(1.0, a.dot(b))))
        if ang > math.pi - 0.09:      # casi recto: no hay esquina
            out.append((p.x, p.y))
            continue
        d = min(rad / math.tan(ang / 2), la * 0.48, lb * 0.48)
        p0, p1 = p + a * d, p + b * d
        for k in range(n + 1):        # Bézier cuadrática: suficiente para un canto
            t = k / n
            q = p0 * (1 - t) ** 2 + p * (2 * t * (1 - t)) + p1 * t ** 2
            out.append((q.x, q.y))
    return out


def smooth_path(points, sub=6):
    """Curva suave (Catmull-Rom) que pasa por `points` (3D), con `sub` tramos entre cada dos."""
    P = [Vector(p) for p in points]
    P = [P[0] * 2 - P[1], *P, P[-1] * 2 - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        a, b, c, d = P[i - 1:i + 3]
        for k in range(sub):
            t = k / sub
            out.append(0.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    out.append(P[-2])
    return [tuple(q) for q in out]


def sweep(points, radii, seg=12, color='metal', caps=True, up=(0, 0, 1), name='barrido'):
    """
    Tubo de sección elíptica a lo largo de `points`, con radio por punto (número o (hacia `up`, al
    lado); una lista de uno vale para todos): asas, mangos, pitorros, cabos.
    """
    pts = [Vector(p) for p in points]
    rad = [(q, q) if isinstance(q, (int, float)) else q for q in (radii if isinstance(radii, (list, tuple)) else [radii])]
    if len(rad) == 1:
        rad = rad * len(pts)
    n = len(pts)
    tans = [(pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized() for i in range(n)]
    ref = Vector(up)
    if abs(ref.dot(tans[0])) > 0.95:
        ref = Vector((1, 0, 0)) if abs(tans[0].x) < 0.9 else Vector((0, 1, 0))
    nrm = (ref - tans[0] * ref.dot(tans[0])).normalized()
    bm = bmesh.new()
    rings = []
    for p, t, (rx, ry) in zip(pts, tans, rad):
        nrm = (nrm - t * nrm.dot(t)).normalized()
        b = t.cross(nrm)
        rings.append([bm.verts.new(p + nrm * (math.cos(2 * math.pi * k / seg) * rx) + b * (math.sin(2 * math.pi * k / seg) * ry)) for k in range(seg)])
    for a, b in zip(rings, rings[1:]):
        for k in range(seg):
            j = (k + 1) % seg
            bm.faces.new((a[k], a[j], b[j], b[k]))
    if caps:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return paint(_link(name, bm), color)


def rope(points, R, color='#e2c17c', color2='#cfa65f', twist=0.2, strands=3, seg=6, step=10, name='cabo'):
    """Cabo colchado de verdad: `strands` cordones en hélice alrededor de la línea `points` (radio total R)."""
    pts = [Vector(p) for p in points]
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
    tans = [(res[min(n - 1, i + 1)] - res[max(0, i - 1)]).normalized() for i in range(n)]
    ref = Vector((0, 0, 1)) if abs(tans[0].z) < 0.95 else Vector((1, 0, 0))
    nrm = (ref - tans[0] * ref.dot(tans[0])).normalized()
    frames = []
    for t in tans:
        nrm = (nrm - t * nrm.dot(t)).normalized()
        frames.append((nrm.copy(), t.cross(nrm)))
    out = []
    for k in range(strands):
        sp = []
        for i, (p, (u, v)) in enumerate(zip(res, frames)):
            a = 2 * math.pi * (L[-1] * i / (n - 1)) / twist + 2 * math.pi * k / strands
            sp.append(p + (u * math.cos(a) + v * math.sin(a)) * R * 0.42)
        out.append(sweep(sp, R * 0.62, seg=seg, color=color if k % 3 else color2, name=f'{name}_{k}'))
    return out


# ---------------------------------------------------------------- modificadores y acabado

def bevel(ob, width=0.015, segments=2, angle=40):
    """Biselado redondeado de aristas vivas (lo que hace que un mueble no parezca una caja de prueba).
    El juego alisa las normales por debajo de 48°: con 1 segmento ya coge la luz como un canto
    redondo; con 2 o 3 también se redondea la silueta."""
    m = ob.modifiers.new('bisel', 'BEVEL')
    m.width = width
    m.segments = segments
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(angle)
    m.harden_normals = False
    return apply_modifiers(ob)


def apply_modifiers(ob):
    """Aplica la pila de modificadores conservando el color por vértice."""
    if not ob.modifiers:
        return ob
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return ob


def bake_transform(ob):
    """Lleva la transformación del objeto a sus vértices (matriz identidad)."""
    if ob.type == 'MESH':
        ob.data.transform(ob.matrix_basis)
        ob.matrix_basis = Matrix.Identity(4)
    return ob


def join(objs, name):
    """Une varias mallas en un solo objeto llamado `name` (aplica modificadores y transformaciones)."""
    objs = [apply_modifiers(bake_transform(o)) for o in objs]
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, selected_objects=objs):
        bpy.ops.object.join()
    ob = objs[0]
    ob.name = name
    ob.data.name = name
    return ob


def flat(ob):
    """Sombreado plano (caras facetadas, estilo low-poly)."""
    for p in ob.data.polygons:
        p.use_smooth = False
    return ob


def finish(ob, name=None):
    """Deja un modelo listo para exportar: modificadores aplicados, transformación en los vértices,
    sombreado plano y color por vértice garantizado (blanco si faltaba)."""
    apply_modifiers(ob)
    bake_transform(ob)
    flat(ob)
    if ob.data.color_attributes.get(COLOR_ATTR) is None:
        paint(ob, '#ffffff')
    if name:
        ob.name = name
        ob.data.name = name
    return ob


def model(parts, name):
    """Une `parts` en el modelo raíz `name` y lo deja terminado."""
    return finish(join(parts, name), name)


def triangles(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons) if ob.type == 'MESH' else 0


def bounds(ob):
    """Caja envolvente (min, max) en coordenadas de Blender."""
    pts = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    lo = tuple(min(p[i] for p in pts) for i in range(3))
    hi = tuple(max(p[i] for p in pts) for i in range(3))
    return lo, hi


# ---------------------------------------------------------------- exportación

def export_glb(path, animations=False, **options):
    """Exporta la escena a GLB (Y-arriba, normales, color por vértice; materiales solo si los hay).
    `options`: opciones extra del exportador glTF de Blender (EXPORT_OPTIONS del archivo del modelo)."""
    has_materials = any(o.type == 'MESH' and len(o.data.materials) > 0 for o in bpy.context.scene.objects)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_texcoords=False,
        export_materials='EXPORT' if has_materials else 'NONE',
        export_vertex_color='ACTIVE',
        export_all_vertex_colors=False,
        export_animations=animations,
        export_skins=True,
        export_morph=False,
        export_image_format='NONE',
        **options,
    )
