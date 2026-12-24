"""
Objetos en mano del jugador (primera persona) y piezas que vuelan por el mundo (garfio lanzado y
pez capturado). El corcho de la caña sigue siendo el procedimental: el de Blender no lo mejoraba.

MARCO: el de `buildItemModel` en src/game/tools/models.ts pasado a Blender. El puño agarra el eje
Z en el origen; +Y es «hacia delante», lejos de la cámara (juego −z); +X, a la derecha. Las piezas
que el juego monta con su propia transformación (garfio, pez) usan el marco de su función
(`buildGrapnel`, `buildFish`). Mismas medidas que el procedimental: alturas, anclajes
(punta de la caña, cabeza del martillo, boca del cubo…) y huella no cambian.

JUGUETE PULIDO: son los mismos objetos que los iconos de la mochila. Casi todos salen de los
constructores de scripts/blender/icons/items/*.py (ver juguete.py) con menos triángulos, colocados
en el marco del puño; solo la caña, el cubo y los rollos de los planos llevan medidas propias (sus
anclajes los usa el juego).

Todos se suben VM_LIFT metros (convención de base apoyada, ver mano.py) y models.ts los baja.
"""
import importlib.util
import math
import os

from mathutils import Matrix, Vector

import bmesh
import bpy
import cf
import juguete as J

_spec = importlib.util.spec_from_file_location('models._mano', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mano.py'))
_mano = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_mano)
limb, hull, lift = _mano.limb, _mano.hull, _mano.lift

WOOD = '#9c6644'
WOOD_DARK = '#7e5034'
WOOD_LIGHT = '#b07a52'
STEEL = 'metal'
STEEL_DARK = 'metalDark'
STEEL_LIGHT = '#c9d1d6'
ROPE = 'rope'
ROPE_DARK = '#c4a466'
ROPE_DEEP = '#a87444'      # una vuelta más oscura: el cabo se recorta sobre la cubierta beige
HEAD = '#7d8590'           # cabeza del martillo: un tono más clara que metalDark (de noche era negra)

MAX_TRIS = 3000


def scale(ob, sx, sy, sz):
    ob.data.transform(Matrix.Diagonal((sx, sy, sz, 1)))
    return ob


def finish(parts, name, tope=MAX_TRIS, topes=None):
    """Une las piezas, las limpia y las sube a VM_LIFT. `topes`: máximo de triángulos por pieza (por
    comienzo de nombre; se colapsan piezas de un solo color, así los bordes de color no se corren)."""
    for o in parts:
        for k, n in (topes or {}).items():
            if o.name.startswith(k):
                J.aligera(o, n)
                break
    ob = J.limpia(cf.join(list(parts), name))
    J.aligera(ob, tope)
    return lift(cf.finish(J.limpia(ob), name))


def degradado(ob, abajo, arriba):
    """Aclara u oscurece el color por vértice con la altura (suave, sin parches por cara)."""
    me = ob.data
    zs = [v.co.z for v in me.vertices]
    lo, hi = min(zs), max(zs)
    attr = me.color_attributes['Col']
    for lp in me.loops:
        t = (me.vertices[lp.vertex_index].co.z - lo) / max(1e-6, hi - lo)
        k = abajo + (arriba - abajo) * round(t, 3)
        c = attr.data[lp.index].color
        attr.data[lp.index].color = (min(1, c[0] * k), min(1, c[1] * k), min(1, c[2] * k), 1.0)
    return ob


def espejo(o, eje=1):
    """Copia reflejada (la otra cara del objeto: en la mano se ve por los dos lados)."""
    d = bpy.data.objects.new(o.name + '_b', o.data.copy())
    bpy.context.scene.collection.objects.link(d)
    k = [1, 1, 1]
    k[eje] = -1
    J.mueve(d, J.escala(*k))
    return d


# ---------------------------------------------------------------- herramientas

def martillo():
    """Martillo de carpintero: mango gordo con empuñadura roja estriada, cabeza de acero con la boca
    hacia delante (+Y) y la uña partida hacia atrás."""
    parts = J.icono('equipo', 'martillo', 0.55, 2)
    R = J.giro('Z', -90)
    for o in parts:
        mango = o.name.startswith(('mango', 'puño'))
        k = 0.285 if mango else 0.36
        J.mueve(o, Matrix.Translation((0, 0, -0.105 if mango else -0.105 + 0.86 * (0.43 - 0.36))) @ J.escala(k, k, 0.43 if mango else 0.36) @ R)
        if o.name.startswith('cuña'):
            J.mueve(o, Matrix.Translation((0, 0, 0.001)))
    return finish(parts, 'vm_martillo')


def llave():
    """Llave inglesa: cabeza grande con la boca abierta arriba, sinfín, barra y empuñadura roja."""
    parts = J.icono('equipo', 'llave_inglesa', 0.55, 2)
    J.mueve(parts, Matrix.Translation((0, 0, -0.095)) @ J.escala(0.3, 0.34, 0.385))
    return finish(parts, 'vm_llave_inglesa', topes={'sinfín': 380})


def garfio():
    """Garfio de rescate en el marco de `buildGrapnel`: argolla en el origen, caña hacia abajo y
    cuatro uñas gordas y curvas, con su collar rojo."""
    parts = J.icono('equipo', 'gancho', 0.6, 2, sin=('cabo', 'nudo'))
    J.mueve(parts, J.escala(0.235, 0.235, 0.228) @ Matrix.Translation((0, 0, -0.98)) @ J.giro('Z', 59))
    return finish(parts, 'vm_garfio')


def gancho_rollo():
    """Rollo de cabo del gancho: vueltas en el plano XZ que pasan por dentro del puño y cuelgan a su
    izquierda. Cabo colchado de verdad (tres cordones en hélice) y una ligada roja."""
    R = 0.068
    eq = J.items('equipo')
    pts = []
    vueltas, n = 2, 40
    for j in range(vueltas * n + 1):
        t = j / n * 2 * math.pi
        k = j / n - (vueltas) / 2
        r = R * (1 - 0.03 * k)
        pts.append((-r + r * math.cos(t), 0.026 * k, r * math.sin(t) - 0.006 * k))
    parts = eq._rope(pts, 0.0165, color='#edc983', color2='#d3a55a', twist=0.075, seg=6, name='cabo')
    tie = cf.torus(0.026, 0.0085, seg=16, tube_seg=8, at=(-0.112, 0, -0.05), rot=(0, 52, 0), color='#e0453b')
    scale(tie, 1.0, 1.35, 1.0)
    return finish([*parts, tie], 'vm_gancho_rollo', topes={'cabo': 760})


def _cana(butt, top, tip, r_cork, r0, r1, seg, tramos, carrete, lado, anillas=(0.3, 0.55, 0.78)):
    """Caña de bambú con nudos en relieve, empuñadura de corcho con tacón de goma, portacarrete de
    acero y carrete rojo con manivela (como en el icono). `carrete`: (centro, radio); `lado`: hacia
    dónde sale la manivela en X."""
    butt, top, tip = Vector(butt), Vector(top), Vector(tip)
    u1, u2 = (top - butt).normalized(), (tip - top).normalized()
    L1 = (top - butt).length
    on = J.items('equipo')._lathe_on
    rc = r_cork
    cap = on([(0, -0.012), (rc * 0.75, -0.012), (rc * 1.04, -0.002), (rc * 1.06, 0.018), (0, 0.018)], butt, u1, seg=seg, color='#2f3140')
    prof = [(0, 0.016)]
    nk = 5
    for i in range(nk):
        s = 0.018 + (L1 * 0.8 - 0.018) * i / nk
        d = (L1 * 0.8 - 0.018) / nk
        prof += [(rc * 0.93, s), (rc, s + d * 0.2), (rc, s + d * 0.8), (rc * 0.93, s + d)]
    prof += [(0, L1 * 0.8)]
    cork = on(prof, butt, u1, seg=seg, color='#d9a566')
    seat = on([(0, L1 * 0.79), (rc * 0.86, L1 * 0.79), (rc * 0.96, L1 * 0.82), (rc * 0.96, L1 * 0.95), (rc * 0.8, L1), (0, L1)], butt, u1, seg=seg, color='#9aa8b4')
    L2 = (tip - top).length
    pts = [top + u2 * (L2 * i / tramos) for i in range(tramos + 1)]
    radii = [r0 + (r1 - r0) * i / tramos for i in range(tramos + 1)]
    tb = J.items('equipo')._tube
    blank = tb([top - u1 * 0.004] + pts + [tip + u2 * r1], [r0] + radii + [r1 * 0.4], seg=seg, color='#ecc06a', name='bambu')
    parts = [cap, cork, seat, blank]
    n = Vector((0, -u2.z, u2.y))
    if n.z > 0:
        n = -n
    Q = u2.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    for f in (0.14, 0.42, 0.68, 0.9):
        r = r0 + (r1 - r0) * f
        ring = cf.torus(r * 1.04, r * 0.34, seg=seg, tube_seg=6, color='#b8823e', name='nudo')
        J.mueve(ring, Matrix.Translation(top + u2 * L2 * f) @ Q)
        parts.append(ring)
    for f in anillas:
        r = r0 + (r1 - r0) * f
        c = top + u2 * L2 * f
        wrap = on([(0, -r * 1.3), (r * 1.18, -r * 1.3), (r * 1.3, 0), (r * 1.18, r * 1.3), (0, r * 1.3)], c, u2, seg=seg, color='#e0453b')
        eye = cf.torus(r * 0.95, r * 0.3, seg=12, tube_seg=5, color='#dfe5ea')
        J.mueve(eye, Matrix.Translation(c + n * r * 2.0) @ Q)
        parts += [wrap, eye]
    tt = cf.torus(r1 * 1.3, r1 * 0.45, seg=12, tube_seg=5, color='#dfe5ea')
    J.mueve(tt, Matrix.Translation(tip + u2 * r1) @ Q)
    parts.append(tt)
    c0, R = Vector(carrete[0]), carrete[1]
    base = butt + u1 * (c0 - butt).dot(u1)
    parts.append(tb([base, c0], [(R * 0.26, R * 0.2)], seg=8, color='#5d6d7e'))
    w = R * 0.62
    X = (lado, 0, 0)
    parts.append(on([(0, -w), (R * 0.88, -w), (R, -w * 0.72), (R, w * 0.72), (R * 0.88, w), (0, w)], c0, X, seg=seg + 6, color='#e0453b'))
    for s in (-1, 1):
        parts.append(on([(0, 0), (R * 0.7, 0), (R * 0.7, w * 0.16), (R * 0.62, w * 0.26), (0, w * 0.26)], c0 + Vector((s * w * 0.98, 0, 0)), (s, 0, 0), seg=seg + 4, color='#dfe5ea'))
    x1 = lado * (w * 1.5)
    parts.append(on([(0, 0), (R * 0.24, 0), (R * 0.2, w * 0.6), (0, w * 0.6)], c0 + Vector((lado * w * 1.1, 0, 0)), X, seg=10, color='#5d6d7e'))
    e = c0 + Vector((x1, -R * 0.5, -R * 0.55))
    parts.append(tb([c0 + Vector((x1, 0, 0)), e], [(R * 0.13, R * 0.1)], seg=8, color='#5d6d7e'))
    parts.append(on([(0, 0), (R * 0.2, 0), (R * 0.23, R * 0.12), (R * 0.2, R * 0.46), (0, R * 0.48)], e, X, seg=12, color='#2f3140'))
    return parts


def cana():
    """Caña de pescar (primera persona)."""
    return finish(_cana((0, -0.06, -0.13), (0, 0.03, 0.06), (0, 0.58, 1.05), 0.0225, 0.0145, 0.006, 12, 6, ((0, -0.052, -0.08), 0.04), 1), 'vm_cana')


def cana_3p():
    """La misma caña en el marco de la herramienta del gatito (`toolGeometry('cana')`: empuñadura en
    el origen, punta en (0, 0.13, −1.95) del juego). Muchos tramos: PlayerAvatar la curva al pescar."""
    return finish(_cana((0, -0.17, -0.052), (0, 0.14, -0.026), (0, 1.95, 0.13), 0.034, 0.024, 0.010, 10, 16, ((0, 0.09, -0.115), 0.062), 1), 'vm_cana_3p')


def cubo():
    """Cubo de chapa galvanizada con nervios y borde enrollado; el puño agarra la empuñadura de
    madera del asa (en el origen) y el cubo cuelga debajo."""
    parts = J.icono('equipo', 'cubo', 0.5, 2)
    for o in parts:
        if o.name.startswith(('asa', 'empuñadura')):
            J.mueve(o, J.giro('X', 24) @ Matrix.Translation((0, 0, -0.5)))
            if o.name.startswith('empuñadura'):
                J.mueve(o, Matrix.Translation((0, 0, -0.44)))
                J.mueve(o, J.escala(0.34))
            else:
                J.mueve(o, J.escala(0.32, 0.36, 0.42) @ Matrix.Translation((0, 0, -0.44)))
        else:
            J.mueve(o, Matrix.Translation((0, 0, -0.38)) @ J.escala(0.32, 0.32, 0.385))
    return finish(parts, 'vm_cubo')


def cubo_agua():
    """Superficie del agua del cubo: disco con ondas suaves, un remolino claro y el borde de espuma."""
    R = 0.131
    disc = cf.lathe([(0.0, 0.0), (0.03, 0.0), (0.06, 0.0), (0.09, 0.0), (0.112, 0.0), (0.122, 0.0), (R, 0.0)], seg=28, color='#2bb3c0')
    for v in disc.data.vertices:
        r = math.hypot(v.co.x, v.co.y)
        a = math.atan2(v.co.y, v.co.x)
        v.co.z = 0.0035 * math.sin(r * 95 + a * 2) * min(1, (R - r) / 0.03) - 0.15
    if disc.data.polygons[0].normal.z < 0:
        disc.data.flip_normals()
    disc.data.update()
    cf.paint(disc, '#7fe0dc', lambda p: 0.06 < math.hypot(p.center.x, p.center.y) < 0.09 and math.sin(math.atan2(p.center.y, p.center.x) * 2 + 0.6) > 0.35)
    cf.paint(disc, '#e6fbf7', lambda p: math.hypot(p.center.x, p.center.y) > 0.122)
    return finish([disc], 'vm_cubo_agua')


# ---------------------------------------------------------------- comida y bebida

def _pez(name, *args, **kw):
    """Pez del icono con los detalles (ojo, agalla, aleta, parrilla) también por la otra cara."""
    c = J.items('comida')
    parts = J.icono('comida', lambda: c._pez(*args, name='p', **kw), 0.6, 1)
    dobles = ('p_pectoral', 'p_agalla', 'p_ojo', 'p_pupila', 'esfera', 'p_boca', 'p_parrilla')
    parts += [espejo(o) for o in parts if o.name.startswith(dobles)]
    return parts


PEZ_K = 0.88


def pez_crudo():
    parts = _pez('crudo', '#2b7fc0', '#7cc8ee', '#f4faf8', '#3f8fcf', eye='vivo', bend=0.6)
    J.mueve(parts, J.escala(PEZ_K) @ Matrix.Translation((0.004, 0, 0)))
    return finish(parts, 'vm_pez_crudo', topes={'p_cuerpo': 900, 'p_ojo': 64, 'p_pupila': 44, 'esfera': 30, 'p_agalla': 50, 'p_boca': 24})


def pez_asado():
    """Pez a la brasa en su platito de loza, con las marcas de la parrilla y su rodaja de limón."""
    c = J.items('comida')
    parts = _pez('asado', '#c06a22', '#f0a850', '#f8d084', '#c0702a', eye='#f6eedc', bend=0.0, grill='#5c2a0e')
    J.mueve(parts, Matrix.Translation((0.014, 0, 0.052)))
    resto = J.icono('comida', 'pescado_asado', 0.5, 1, sin=('vapor', 'asado'))
    J.mueve([*parts, *resto], J.escala(PEZ_K) @ Matrix.Translation((0, 0, -0.045)))
    return finish([*parts, *resto], 'vm_pez_asado', topes={'p_cuerpo': 800, 'p_ojo': 56, 'p_agalla': 50, 'p_boca': 24, 'p_parrilla': 40})


def pez_ahumado():
    """Pescado ahumado, cobrizo, con el bramante del ahumadero atado a la cola."""
    parts = _pez('ahumado', '#5e2c10', '#c8722e', '#eab05c', '#74401a', eye='#efe2c0', bend=0.0, mouth='#2a160b')
    parts += [cf.torus(0.016, 0.0045, seg=16, tube_seg=6, at=(-0.108 + 0.009 * i, 0, 0), rot=(0, 90, 0), color='#ecc983') for i in range(2)]
    c = J.items('comida')
    parts.append(c._tube(c._spline([(-0.104, 0, 0.014), (-0.115, 0, 0.05), (-0.14, 0, 0.066), (-0.152, 0, 0.045), (-0.128, 0, 0.02), (-0.106, 0, 0.012)], 14), [0.0036] * 14, seg=6, color='#ecc983', name='lazo'))
    J.mueve(parts, J.escala(PEZ_K))
    return finish(parts, 'vm_pez_ahumado', topes={'p_cuerpo': 900, 'p_ojo': 56, 'p_agalla': 50, 'p_boca': 24})


def conserva():
    parts = J.icono('comida', 'conserva', 0.6, 1)
    J.mueve(parts, Matrix.Translation((0, 0, 0.0)) @ J.escala(0.92, 0.92, 1.05))
    return finish(parts, 'vm_conserva', topes={'pez_etiqueta': 260, 'ojo_etiqueta': 40, 'etiqueta': 180, 'filete': 90})


def botella():
    parts = J.icono('comida', 'agua_potable', 0.6, 1)
    J.mueve(parts, Matrix.Translation((0, 0, -0.035)) @ J.escala(0.78, 0.78, 0.97))
    return finish(parts, 'vm_botella', topes={'gota': 110})


def sopa():
    parts = J.icono('comida', 'sopa', 0.55, 1, sin=('vapor',))
    J.mueve(parts, Matrix.Translation((0, 0, 0.012)) @ J.escala(0.84))
    return finish(parts, 'vm_sopa')


def guiso():
    parts = J.icono('comida', 'guiso', 0.55, 1, sin=('vapor',))
    J.mueve(parts, Matrix.Translation((0, 0, 0.012)) @ J.escala(0.78, 0.78, 0.7))
    return finish(parts, 'vm_guiso')


def fruta():
    parts = J.icono('comida', 'fruta', 0.5, 1)
    J.coloca(parts, alto=0.2, base=0.0, k=(1.06, 1.06, 1))
    return finish(parts, 'vm_fruta', topes={'pina': 1500, 'hoja_pina': 60})


def hortaliza():
    parts = J.icono('comida', 'hortaliza', 0.5, 1)
    J.coloca(parts, ancho=0.2, base=0.004)
    return finish(parts, 'vm_hortaliza', topes={'hoja_lechuga': 190, 'nervio': 26, 'zanahoria': 230, 'hoja_zanahoria': 56, 'esfera': 40})


# ---------------------------------------------------------------- resto de objetos

def _obj(cat, id_, name=None, alto=None, ancho=None, base=0.004, lod=0.5, tope=2400, topes=None, gira=0.0, bisel=1, sin=()):
    """Objeto del icono, centrado sobre el puño."""
    parts = J.icono(cat, id_, lod, bisel, sin=sin)
    if gira:
        J.mueve(parts, J.giro('Z', gira))
    J.coloca(parts, alto=alto, ancho=ancho, base=base)
    return finish(parts, name or f'vm_{id_}', tope=tope, topes=topes)


def vendaje():
    _obj('equipo', 'vendaje', alto=0.115, base=-0.012, gira=35, topes={'rollo': 900, 'hilo2': 40, 'hilo': 150})


def botiquin():
    _obj('equipo', 'botiquin', ancho=0.165, lod=0.7, bisel=2)


def abrigo():
    _obj('equipo', 'abrigo', alto=0.165, lod=0.55, bisel=2)


def _plano():
    """(papel, lo que se tiñe) del plano del icono: lámina con retícula, disco y rollo atado."""
    pl = J.items('planos')
    pl.EMBLEMS['liso'] = lambda: []
    parts = J.icono('planos', lambda: pl.plano('#ffffff', 'liso'), 0.5, 1)
    J.mueve(parts, J.giro('Z', -14) @ J.giro('X', 40))
    J.coloca(parts, ancho=0.21, base=0.004)
    blanco = [o for o in parts if not o.name.startswith('aro') and min(o.data.color_attributes['Col'].data[0].color[:3]) > 0.95]
    return [o for o in parts if o not in blanco], blanco


def plano_rollo():
    """Papel azul de plano (igual para todos): lámina con su retícula, el aro del emblema y el rollo."""
    papel, cinta = _plano()
    for o in cinta:
        bpy.data.objects.remove(o, do_unlink=True)
    return finish(papel, 'vm_plano_rollo', topes={'espiral': 220})


def plano_cinta():
    """Disco del emblema, cinta y lazo (en blanco: el juego los tiñe con el color de cada plano)."""
    papel, cinta = _plano()
    for o in papel:
        bpy.data.objects.remove(o, do_unlink=True)
    for o in cinta:
        degradado(o, 0.8, 1.0)  # el tinte multiplica: abajo queda algo más oscura
    return finish(cinta, 'vm_plano_cinta')


def semillas_saco():
    """Saquito panzudo en blanco (el juego lo tiñe del color de la semilla), con sombra suave abajo."""
    parts = J.icono('equipo', 'semilla_hortaliza', 0.5, 1)
    for o in parts:
        if not o.name.startswith('saco'):
            bpy.data.objects.remove(o, do_unlink=True)
    ob = [o for o in bpy.context.scene.objects if o.name.startswith('saco')][0]
    cf.paint(ob, '#ffffff')
    J.mueve(ob, Matrix.Translation((0, 0, 0.002)) @ J.escala(0.128))
    degradado(ob, 0.72, 1.0)
    return finish([ob], 'vm_semillas_saco')


def semillas_cordel():
    """Cordel del cuello, semillas en la boca y un brote verde de dos hojas."""
    parts = J.icono('equipo', 'semilla_hortaliza', 0.5, 1)
    keep = []
    for o in parts:
        if o.name.startswith('saco'):
            bpy.data.objects.remove(o, do_unlink=True)
        else:
            keep.append(o)
    J.mueve(keep, Matrix.Translation((0, 0, 0.002)) @ J.escala(0.128))
    return finish(keep, 'vm_semillas_cordel')


def materiales():
    _obj('materiales', 'madera', ancho=0.27)
    _obj('materiales', 'chatarra', ancho=0.17, tope=2600)
    _obj('materiales', 'placa_metal', ancho=0.17, lod=0.7, bisel=2)
    _obj('materiales', 'tornillos', ancho=0.14)
    _obj('materiales', 'fibra', alto=0.19, base=-0.03)
    _obj('materiales', 'cuerda', ancho=0.17, tope=2900, lod=0.45)
    _obj('materiales', 'tela', ancho=0.165)
    _obj('materiales', 'plastico', alto=0.165)
    _obj('materiales', 'componentes', ancho=0.17)
    _obj('materiales', 'combustible', alto=0.175, lod=0.6, bisel=2)
    _obj('materiales', 'pieza_mecanica', ancho=0.15)
    _obj('materiales', 'kit_reparacion', ancho=0.17)
    _obj('materiales', 'celula_solar', ancho=0.17)


def build():
    martillo()
    llave()
    garfio()
    gancho_rollo()
    cana()
    cana_3p()
    cubo()
    cubo_agua()
    pez_crudo()
    pez_asado()
    pez_ahumado()
    conserva()
    botella()
    sopa()
    guiso()
    fruta()
    hortaliza()
    vendaje()
    botiquin()
    plano_rollo()
    plano_cinta()
    semillas_saco()
    semillas_cordel()
    materiales()
    abrigo()
