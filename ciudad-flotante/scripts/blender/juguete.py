"""
De ICONO a OBJETO DE LA MANO: reutiliza los modelos «juguete» de scripts/blender/icons/items/*.py
con menos triángulos, para que lo que lleva el gatito sea exactamente lo que se ve en la mochila.

    piezas = icono('equipo', 'martillo', lod=0.5)          # lista de mallas (una por pieza)
    cabe(ob, lo, hi)                                       # encaja un modelo en una caja

`lod` multiplica los segmentos de tornos, toros, cilindros y tubos (nunca por debajo de lo redondo),
baja un nivel las esferas y limita los biseles a `bisel` pasos. No cambia medidas ni colores.
"""
import contextlib
import importlib.util
import inspect
import math
import os

import bpy
from mathutils import Matrix, Vector

import cf

ITEMS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'icons', 'items')
_mods = {}


def items(cat):
    """Módulo de iconos de una categoría (equipo, comida, materiales, planos)."""
    if cat not in _mods:
        spec = importlib.util.spec_from_file_location(f'icons.items.{cat}', os.path.join(ITEMS, cat + '.py'))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _mods[cat] = mod
    return _mods[cat]


def _con(fn, **ajustes):
    """Envuelve `fn` para que cada argumento de `ajustes` pase por su función."""
    sig = inspect.signature(fn)

    def envuelta(*a, **k):
        b = sig.bind(*a, **k)
        b.apply_defaults()
        for n, f in ajustes.items():
            if n in b.arguments and b.arguments[n] is not None:
                b.arguments[n] = f(b.arguments[n])
        return fn(*b.args, **b.kwargs)
    return envuelta


@contextlib.contextmanager
def menos(mod, lod=0.5, bisel=2, bolas=2):
    """Durante el bloque, `cf` y las ayudas de `mod` construyen con menos segmentos."""
    seg = lambda n: max(4 if n <= 4 else 6, int(math.ceil(n * lod / 2) * 2))  # noqa: E731
    tseg = lambda n: max(5, int(round(n * lod)))  # noqa: E731
    cambios = [
        (cf, 'lathe', dict(seg=lambda n: max(10, seg(n)))), (cf, 'cylinder', dict(seg=lambda n: max(8, seg(n)))),
        (cf, 'torus', dict(seg=lambda n: max(10, seg(n)), tube_seg=tseg)),
        (cf, 'sphere', dict(subdiv=lambda n: min(n, bolas))), (cf, 'bevel', dict(segments=lambda n: min(n, bisel))),
        (mod, '_tube', dict(seg=tseg)), (mod, 'tube', dict(seg=tseg)), (mod, 'rcyl', dict(seg=seg)), (mod, 'cabo', dict(seg=tseg)),
        (mod, '_thread_shank', dict(seg=seg)),
    ]
    antes = []
    jitter = cf.jitter_colors
    cf.jitter_colors = lambda ob, *a, **k: ob        # sin parches de brillo por cara
    try:
        for m, n, aj in cambios:
            fn = getattr(m, n, None)
            if fn is not None:
                antes.append((m, n, fn))
                setattr(m, n, _con(fn, **aj))
        yield
    finally:
        cf.jitter_colors = jitter
        for m, n, fn in antes:
            setattr(m, n, fn)


def icono(cat, nombre, lod=0.5, bisel=2, bolas=2, sin=()):
    """Construye el icono y devuelve sus mallas (transformación ya en los vértices). `sin`: comienzos
    de nombre de las piezas que sobran en la mano (vapor, plato…)."""
    mod = items(cat)
    fn = getattr(mod, nombre) if isinstance(nombre, str) else nombre
    antes = set(bpy.context.scene.objects)
    with menos(mod, lod, bisel, bolas):
        fn()
    out = []
    for o in [o for o in bpy.context.scene.objects if o not in antes]:
        if any(o.name.startswith(s) for s in sin):
            bpy.data.objects.remove(o, do_unlink=True)
            continue
        cf.apply_modifiers(o)
        o.data.transform(o.matrix_world)
        o.matrix_world = Matrix.Identity(4)
        out.append(o)
    return sorted(out, key=lambda o: o.name)


def caja(objs):
    pts = [v.co for o in objs for v in o.data.vertices]
    return Vector([min(p[i] for p in pts) for i in range(3)]), Vector([max(p[i] for p in pts) for i in range(3)])


def mueve(objs, M):
    for o in objs if isinstance(objs, (list, tuple)) else [objs]:
        o.data.transform(M)
        if M.determinant() < 0:
            o.data.flip_normals()
        o.data.update()
    return objs


def giro(eje, grados):
    return Matrix.Rotation(math.radians(grados), 4, eje)


def escala(x, y=None, z=None):
    return Matrix.Diagonal((x, x if y is None else y, x if z is None else z, 1))


def coloca(objs, alto=None, ancho=None, base=None, centro=(0.0, 0.0), k=(1, 1, 1)):
    """Escala uniforme a `alto` (Z) o `ancho` (X) metros, centra en X/Y y apoya en z = `base`."""
    lo, hi = caja(objs)
    s = alto / (hi.z - lo.z) if alto else ancho / (hi.x - lo.x)
    c = (lo + hi) / 2
    mueve(objs, Matrix.Translation((centro[0], centro[1], base)) @ escala(s * k[0], s * k[1], s * k[2]) @ Matrix.Translation((-c.x, -c.y, -lo.z)))
    return objs


def canon(ob):
    """Rehace la malla en orden canónico (caras y vértices por posición y color): biseles y cortes de
    bmesh dejan un orden que cambia de una ejecución a otra, y de él dependen la triangulación y el
    colapso de aristas. Así el .glb sale igual siempre."""
    me = ob.data
    col = me.color_attributes[cf.COLOR_ATTR].data
    co = [tuple(round(x, 5) + 0.0 for x in v.co) for v in me.vertices]
    caras = []
    for p in me.polygons:
        c = [(co[me.loops[i].vertex_index], tuple(round(x, 4) for x in col[i].color[:3])) for i in p.loop_indices]
        k = min(range(len(c)), key=lambda i: c[i:] + c[:i])
        caras.append(c[k:] + c[:k])
    caras.sort()
    idx, verts, faces, cols, vistas = {}, [], [], [], set()
    for c in caras:
        f = []
        for q, _ in c:
            if q not in idx:
                idx[q] = len(verts)
                verts.append(q)
            f.append(idx[q])
        clave = tuple(sorted(f))
        if len(set(f)) < len(f) or clave in vistas:
            continue
        vistas.add(clave)
        faces.append(f)
        cols += [x for _, x in c]
    new = bpy.data.meshes.new(me.name)
    new.from_pydata(verts, [], faces)
    at = cf._color_layer(new)
    for d, c in zip(at.data, cols):
        d.color = (*c, 1.0)
    ob.data = new
    bpy.data.meshes.remove(me)
    return ob


def limpia(ob, dist=1e-5):
    """Funde vértices repetidos y quita caras sin área (las de biseles anchos)."""
    import bmesh
    canon(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bmesh.ops.dissolve_degenerate(bm, dist=dist, edges=bm.edges)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    malas = [f for f in bm.faces if f.calc_area() < 4e-10]
    bmesh.ops.delete(bm, geom=malas, context='FACES')
    bm.to_mesh(ob.data)
    bm.free()
    return canon(ob)


def aligera(ob, tope):
    """Si pasa de `tope` triángulos, colapsa aristas hasta quedarse en ellos."""
    n = cf.triangles(ob)
    if n > tope:
        canon(ob)
        m = ob.modifiers.new('aligera', 'DECIMATE')
        m.ratio = tope / n * 0.98
        cf.apply_modifiers(ob)
    return ob
