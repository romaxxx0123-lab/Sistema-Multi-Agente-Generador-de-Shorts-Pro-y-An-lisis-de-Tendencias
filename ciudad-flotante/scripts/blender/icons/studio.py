"""
ESTUDIO DE ICONOS 3D «juguete» de Ciudad Flotante (Blender + Cycles, sin interfaz).

Convierte un modelo hecho con `cf` (scripts/blender/cf.py) en el icono de un objeto: plástico
satinado de juguete con barniz, cantos redondeados de sombreado, luz cálida + relleno frío +
contraluz blanco, oclusión ambiental suave, sombra de contacto y CONTORNO EXTERIOR grueso de
tinta #1b2227 (el de la interfaz) sobre fondo transparente. Todos los iconos comparten cámara,
luces y encuadre: solo cambia el modelo y su pose de presentación.

API (Python de Blender; `icons/` y `scripts/blender/` ya están en sys.path al importar esto):

    import studio
    studio.render_icon(construir, 'salida.png', size=256, pose=[('Z', 90), ('Y', 42)],
                       webp='salida.webp', threads=2, preview=True)

  construir   función SIN argumentos que crea el modelo en una escena vacía (con cf.box, cf.lathe…).
              Puede crear varios objetos, con modificadores, padres, curvas o textos: el estudio los
              lleva todos a mallas en coordenadas de mundo antes de encuadrar.
  pose        giros de presentación [(eje, grados), …] aplicados en orden (eje 'X', 'Y' o 'Z'),
              antes de encuadrar. La cámara y las luces NO cambian nunca.
  size        lado del PNG final (256 por defecto).
  webp        ruta opcional del WebP (lado `webp_size`, por defecto = size; calidad 85).
  threads     hilos de Cycles (modo FIXED). None = todos. Agentes en paralelo: threads=2.
  preview     vista previa rápida para iterar: objeto a `size` px (sin superresolución) y 10
              muestras (≈1 s). El render final usa 2× de superresolución y 24 muestras.
  style       dict que sobrescribe valores de STYLE para ESTE icono (p. ej. {'smooth_angle': 25}
              para la cuerda, que debe leer el trenzado). Úsalo poco: el estilo es común.
  Devuelve los segundos que tardó.

  Ayudas: tint(ob, '#rrggbb') multiplica el color por vértice (como hace el juego con la cinta de
  los planos); load_models('herramientas') carga scripts/blender/models/<nombre>.py.

MÓDULOS DE ICONOS (scripts/blender/icons/items/<categoría>.py), que lee build.py:

    ICONS = {
        'madera': construir_madera,                                  # sin pose
        'martillo': (construir_martillo, [('Z', 90), ('Y', 42)]),    # con pose
        'cuerda': (construir_cuerda, [('X', 42)], {'smooth_angle': 25}),   # con estilo propio
    }

REGLAS DEL ESTILO (ver docs en build.py):
  * Sin variación de color por cara: durante `construir` cf.jitter_colors no hace nada (bajo el
    barniz se ve como parches). Los detalles van en GEOMETRÍA (tiras en relieve, siluetas
    extruidas), no en caras pintadas pequeñas.
  * Proporciones de juguete: mangos gruesos, cabezas grandes; el encuadre es por el lado mayor de
    la silueta proyectada, así que un objeto fino o en diagonal se ve pequeño a 48 px.
  * Color por vértice en 'Col' (cf.paint): el estudio le sube la saturación ×1,3.

Posproceso (python3 del sistema con PIL + numpy; render_icon lo lanza solo):
    python3 studio.py --post objeto.png sombra.png salida.png [--size 256] [--webp salida.webp --webp-size 256]

Determinista: semilla fija de Cycles, muestras fijas, OIDN en CPU, sin aleatoriedad (mismo md5).
"""
import argparse
import math
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
BLENDER_DIR = os.path.dirname(HERE)            # scripts/blender
for _p in (BLENDER_DIR, HERE):
    if _p not in sys.path:
        sys.path.insert(0, _p)

try:
    import bpy  # solo existe en el Python de Blender
    from mathutils import Matrix, Vector
except ImportError:  # posproceso con el python3 del sistema
    bpy = None

# ---------------------------------------------------------------- parámetros del estilo
# En «unidades de icono»: el modelo se normaliza a lado mayor 1 antes de iluminar, así que luces,
# bisel, AO y contorno valen igual para una lata que para un tablón.
STYLE = dict(
    cam_az=-28.0,          # grados: la cámara mira el frente (−Y) desde un poco a la izquierda
    cam_el=30.0,           # grados sobre el horizonte: 3/4 desde arriba
    margin=0.085,          # margen por lado (fracción del encuadre), antes del contorno
    lift=0.02,             # sube el objeto en el encuadre para dejar sitio a la sombra
    smooth_angle=62.0,     # suavizado: aristas por debajo de este ángulo se ven redondas
    bevel_radius=0.014,    # bisel de sombreado (nodo Bevel): cantos redondeados de juguete
    saturation=1.3,        # colores limpios y saturados
    value=1.0,
    ao_distance=0.10, ao_strength=0.55,
    roughness=0.36, coat=0.45, coat_roughness=0.07, specular=0.6,
    key=(2.9, (1.0, 0.85, 0.66), 34.0, -55.0, 10.0),     # fuerza, color, elevación, acimut rel., blandura
    fill=(0.85, (0.55, 0.7, 1.0), 12.0, 75.0, 25.0),
    rim=(4.5, (1.0, 1.0, 1.0), 18.0, 160.0, 4.0),
    rim2=(1.0, (1.0, 1.0, 1.0), 35.0, -150.0, 4.0),
    rim_power=3.2, rim_strength=2.2,
    world=(0.62, 0.66, 0.75), world_strength=0.42,
    samples=24, shadow_samples=12, supersample=2,
    preview_samples=10, preview_shadow_samples=6,
    shadow_scale=0.5,      # la sombra es borrosa: se renderiza a media resolución
    outline_px=7.0,        # grosor del contorno en el icono de 256 px (escala con `size`)
    outline_rgb=(0x1b, 0x22, 0x27),
    shadow_opacity=0.55,   # sombra de contacto discreta: que no ensucie sobre la madera
)

ICON_PX = 256              # lado del icono final (PNG y WebP del juego)


# ================================================================ ayudas para los modelos

def load_models(name='herramientas'):
    """Carga scripts/blender/models/<name>.py como módulo (los modelos de mano y de mundo)."""
    import importlib.util
    spec = importlib.util.spec_from_file_location(f'models.{name}', os.path.join(BLENDER_DIR, 'models', name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def tint(ob, hexcolor):
    """Multiplica el color por vértice 'Col' de `ob` por `hexcolor` (como el tinte del juego)."""
    import cf
    c = cf.rgba(hexcolor)
    attr = ob.data.color_attributes.get('Col')
    if attr is None:
        return cf.paint(ob, hexcolor)
    for d in attr.data:
        v = d.color
        d.color = (v[0] * c[0], v[1] * c[1], v[2] * c[2], 1.0)
    return ob


# ================================================================ render (bpy)

def _to_meshes():
    """Lleva todo lo que haya en la escena (mallas con modificadores, curvas, textos, jerarquías)
    a mallas sueltas con la transformación de mundo ya en los vértices."""
    sc = bpy.context.scene
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    olds = list(sc.objects)
    for ob in olds:
        if ob.type not in ('MESH', 'CURVE', 'FONT', 'SURFACE', 'META'):
            continue
        ev = ob.evaluated_get(dg)
        me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
        me.transform(ob.matrix_world)
        if me.color_attributes.get('Col') is None:
            import cf
            new = bpy.data.objects.new(ob.name + '_icono', me)
            sc.collection.objects.link(new)
            cf.paint(new, '#ffffff')
        else:
            new = bpy.data.objects.new(ob.name + '_icono', me)
            sc.collection.objects.link(new)
        out.append(new)
    for ob in olds:
        bpy.data.objects.remove(ob, do_unlink=True)
    out = [o for o in out if len(o.data.vertices)]
    if not out:
        raise RuntimeError('el constructor del icono no creó ninguna malla')
    # Orden estable (por nombre): el resultado no depende del orden de creación interno.
    return sorted(out, key=lambda o: o.name)


def _normalize(objs, pose):
    """Gira el modelo para la foto, lo centra en X/Y, lo apoya en z = 0 y lo escala a lado mayor 1.
    Solo transforma: la forma no cambia."""
    R = Matrix.Identity(4)
    for axis, deg in pose or ():
        R = Matrix.Rotation(math.radians(deg), 4, axis) @ R
    for o in objs:
        o.data.transform(R)
    pts = [v.co for o in objs for v in o.data.vertices]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    size = max(hi - lo)
    T = Matrix.Scale(1.0 / size, 4) @ Matrix.Translation((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))
    for o in objs:
        o.data.transform(T)
        o.data.update()


def _smooth(objs, angle):
    """Suavizado por ángulo: las facetas de cilindros y perfiles se funden, las aristas de caja se
    quedan vivas (y el bisel de sombreado las redondea)."""
    for o in objs:
        me = o.data
        me.shade_smooth()
        me.set_sharp_from_angle(angle=math.radians(angle))


def _material(st, rim_dir):
    """Plástico satinado de juguete a partir del color por vértice 'Col', con contorno de luz
    blanca (rim) en el lado de `rim_dir` (arriba a la derecha en pantalla)."""
    m = bpy.data.materials.new('juguete')
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    for n in list(N):
        N.remove(n)
    out = N.new('ShaderNodeOutputMaterial')
    bsdf = N.new('ShaderNodeBsdfPrincipled')
    col = N.new('ShaderNodeAttribute')
    col.attribute_type = 'GEOMETRY'
    col.attribute_name = 'Col'
    hsv = N.new('ShaderNodeHueSaturation')
    hsv.inputs['Saturation'].default_value = st['saturation']
    hsv.inputs['Value'].default_value = st['value']
    L.new(col.outputs['Color'], hsv.inputs['Color'])
    # Oclusión ambiental suave: oscurece huecos y uniones (AO*k + (1−k)).
    ao = N.new('ShaderNodeAmbientOcclusion')
    ao.samples = 6
    ao.only_local = True
    ao.inputs['Distance'].default_value = st['ao_distance']
    k = N.new('ShaderNodeMath')
    k.operation = 'MULTIPLY_ADD'
    k.inputs[1].default_value = st['ao_strength']
    k.inputs[2].default_value = 1.0 - st['ao_strength']
    L.new(ao.outputs['AO'], k.inputs[0])
    mul = N.new('ShaderNodeVectorMath')
    mul.operation = 'SCALE'
    L.new(hsv.outputs['Color'], mul.inputs[0])
    L.new(k.outputs[0], mul.inputs['Scale'])
    L.new(mul.outputs['Vector'], bsdf.inputs['Base Color'])
    # Bisel de sombreado: cantos redondos sin cambiar la geometría.
    bev = N.new('ShaderNodeBevel')
    bev.samples = 6
    bev.inputs['Radius'].default_value = st['bevel_radius']
    L.new(bev.outputs['Normal'], bsdf.inputs['Normal'])
    L.new(bev.outputs['Normal'], bsdf.inputs['Coat Normal'])
    bsdf.inputs['Roughness'].default_value = st['roughness']
    bsdf.inputs['Specular IOR Level'].default_value = st['specular']
    bsdf.inputs['Coat Weight'].default_value = st['coat']
    bsdf.inputs['Coat Roughness'].default_value = st['coat_roughness']
    # Rim de juguete: borde blanco nítido en las caras que miran de lado (Facing^p) y hacia
    # `rim_dir`; se suma como emisión para que se vea igual sobre cualquier color.
    lw = N.new('ShaderNodeLayerWeight')
    lw.inputs['Blend'].default_value = 0.5
    L.new(bev.outputs['Normal'], lw.inputs['Normal'])
    pw = N.new('ShaderNodeMath')
    pw.operation = 'POWER'
    pw.inputs[1].default_value = st['rim_power']
    L.new(lw.outputs['Facing'], pw.inputs[0])
    dot = N.new('ShaderNodeVectorMath')
    dot.operation = 'DOT_PRODUCT'
    L.new(bev.outputs['Normal'], dot.inputs[0])
    dot.inputs[1].default_value = tuple(rim_dir)
    msk = N.new('ShaderNodeMapRange')
    msk.inputs['From Min'].default_value = -0.1
    msk.inputs['From Max'].default_value = 0.55
    msk.clamp = True
    L.new(dot.outputs['Value'], msk.inputs['Value'])
    rim = N.new('ShaderNodeMath')
    rim.operation = 'MULTIPLY'
    L.new(pw.outputs[0], rim.inputs[0])
    L.new(msk.outputs['Result'], rim.inputs[1])
    em = N.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (1.0, 0.98, 0.94, 1.0)
    rs = N.new('ShaderNodeMath')
    rs.operation = 'MULTIPLY'
    rs.inputs[1].default_value = st['rim_strength']
    L.new(rim.outputs[0], rs.inputs[0])
    L.new(rs.outputs[0], em.inputs['Strength'])
    add = N.new('ShaderNodeAddShader')
    L.new(bsdf.outputs['BSDF'], add.inputs[0])
    L.new(em.outputs['Emission'], add.inputs[1])
    L.new(add.outputs['Shader'], out.inputs['Surface'])
    return m


def _sun(name, strength, color, el, az, angle):
    li = bpy.data.lights.new(name, 'SUN')
    li.energy = strength
    li.color = color
    li.angle = math.radians(angle)
    ob = bpy.data.objects.new(name, li)
    bpy.context.scene.collection.objects.link(ob)
    # La luz viene DESDE (el, az): el sol apunta en sentido contrario.
    d = Vector((math.cos(math.radians(el)) * math.sin(math.radians(az)), -math.cos(math.radians(el)) * math.cos(math.radians(az)), math.sin(math.radians(el))))
    ob.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    return ob


def _camera(objs, st):
    """Cámara ortográfica 3/4 desde arriba, encuadrada por los vértices proyectados + margen
    (el lado mayor de la silueta ocupa siempre lo mismo: encuadre igual para todos)."""
    sc = bpy.context.scene
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = 'ORTHO'
    az, el = math.radians(st['cam_az']), math.radians(st['cam_el'])
    d = Vector((math.cos(el) * math.sin(az), -math.cos(el) * math.cos(az), math.sin(el)))
    q = (-d).to_track_quat('-Z', 'Y')
    rot = q.to_matrix()
    right, up = rot.col[0], rot.col[1]
    pts = [v.co for o in objs for v in o.data.vertices]
    xs = [p.dot(right) for p in pts]
    ys = [p.dot(up) for p in pts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    scale = max(w, h) / (1 - 2 * st['margin'])
    cam.data.ortho_scale = scale
    cy -= st['lift'] * scale
    cam.location = right * cx + up * cy + d * 20.0
    cam.rotation_euler = q.to_euler()
    cam.data.clip_start, cam.data.clip_end = 0.1, 60.0
    return cam


def _render_settings(size_px, samples, threads):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.seed = 0
    sc.cycles.use_animated_seed = False
    sc.cycles.use_denoising = True
    sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    sc.cycles.max_bounces = 3
    sc.cycles.diffuse_bounces = 1
    sc.cycles.glossy_bounces = 1
    sc.cycles.transparent_max_bounces = 2
    if threads:
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = int(threads)
    else:
        sc.render.threads_mode = 'AUTO'
    sc.render.film_transparent = True
    sc.render.resolution_x = sc.render.resolution_y = size_px
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.image_settings.color_depth = '16'
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.view_settings.exposure = 0.0
    sc.view_settings.gamma = 1.0


def _world(color, strength):
    sc = bpy.context.scene
    w = bpy.data.worlds.new('mundo')
    w.use_nodes = True
    bg = w.node_tree.nodes.get('Background') or w.node_tree.nodes.new('ShaderNodeBackground')
    bg.inputs['Color'].default_value = (*color, 1.0)
    bg.inputs['Strength'].default_value = strength
    sc.world = w
    return w


def _post_python():
    """python3 con PIL para el posproceso (el Python de Blender no trae PIL)."""
    env = os.environ.get('CF_POST_PY')
    if env:
        return env
    for p in ('/usr/bin/python3', '/usr/local/bin/python3'):
        if os.path.exists(p):
            return p
    return shutil.which('python3') or 'python3'


def build_scene(construir, pose=(), style=None):
    """Escena vacía + modelo normalizado y suavizado (sin luces ni cámara). Devuelve las mallas.
    Útil para inspeccionar un modelo sin renderizar."""
    import cf
    st = dict(STYLE, **(style or {}))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    jitter = cf.jitter_colors
    cf.jitter_colors = lambda ob, *a, **k: ob       # nada de parches de color bajo el barniz
    try:
        construir()
    finally:
        cf.jitter_colors = jitter
    objs = _to_meshes()
    _normalize(objs, pose)
    _smooth(objs, st['smooth_angle'])
    return objs


def render_icon(construir, out_png, size=ICON_PX, pose=(), webp=None, webp_size=None, threads=None,
                preview=False, style=None, keep_tmp=False):
    """Renderiza el icono de un objeto (ver la documentación del módulo). Devuelve los segundos."""
    st = dict(STYLE, **(style or {}))
    t0 = time.time()
    out_png = os.path.abspath(out_png)
    webp = os.path.abspath(webp) if webp else None
    os.makedirs(os.path.dirname(out_png), exist_ok=True)
    objs = build_scene(construir, pose, style)
    big = size if preview else size * st['supersample']
    cam = _camera(objs, st)
    rot = cam.rotation_euler.to_matrix()
    rim_dir = (rot.col[0] * 0.8 + rot.col[1] * 0.35 - rot.col[2] * 0.45).normalized()
    mat = _material(st, rim_dir)
    for o in objs:
        o.data.materials.clear()
        o.data.materials.append(mat)
    _world(st['world'], st['world_strength'])
    for name in ('key', 'fill', 'rim', 'rim2'):
        s, c, el, az, ang = st[name]
        _sun(name, s, c, el, st['cam_az'] + az, ang)
    _render_settings(big, st['preview_samples'] if preview else st['samples'], threads)
    base = os.path.splitext(out_png)[0]
    obj_png, sh_png = base + '.obj.png', base + '.sombra.png'
    sc = bpy.context.scene
    sc.render.filepath = obj_png
    bpy.ops.render.render(write_still=True)

    # Sombra de contacto: suelo «shadow catcher» con el objeto invisible a cámara, luz del cielo
    # (oclusión alrededor de los apoyos) y un sol cenital muy blando (la mancha justo debajo). El
    # velo lejano de la oclusión lo quita el posproceso.
    for o in list(sc.objects):
        if o.type == 'LIGHT':
            bpy.data.objects.remove(o)
    for o in objs:
        o.visible_camera = False
    sc.cycles.max_bounces = 0
    sc.render.resolution_x = sc.render.resolution_y = max(64, int(size * st['shadow_scale']))
    bpy.ops.mesh.primitive_plane_add(size=3.0, location=(0, 0, 0))
    ground = bpy.context.active_object
    ground.is_shadow_catcher = True
    _world((1.0, 1.0, 1.0), 1.0)
    _sun('cenital', 2.0, (1, 1, 1), 90.0, 0.0, 40.0)
    sc.cycles.samples = st['preview_shadow_samples'] if preview else st['shadow_samples']
    sc.render.filepath = sh_png
    bpy.ops.render.render(write_still=True)

    cmd = [_post_python(), os.path.abspath(__file__), '--post', obj_png, sh_png, out_png, '--size', str(size),
           '--outline', str(st['outline_px'] * size / 256.0), '--shadow-opacity', str(st['shadow_opacity'])]
    if webp:
        cmd += ['--webp', webp, '--webp-size', str(webp_size or size)]
    subprocess.run(cmd, check=True)
    if not keep_tmp:
        os.remove(obj_png)
        os.remove(sh_png)
    return time.time() - t0


# ================================================================ posproceso (PIL + numpy)

def _disk_dilate(a, r):
    """Dilatación circular del alfa (máximo de desplazamientos dentro de un disco de radio r),
    con el borde suavizado por la parte fraccionaria del radio."""
    import numpy as np
    out = a.copy()
    R = int(math.ceil(r))
    H, W = a.shape
    pad = np.pad(a, R)
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            d = math.hypot(dx, dy)
            if d > r + 0.5:
                continue
            w = min(1.0, r + 0.5 - d)
            sh = pad[R + dy:R + dy + H, R + dx:R + dx + W]
            np.maximum(out, sh * w, out=out)
    return out


def post(obj_png, sh_png, out_png, size, outline_px, shadow_opacity, webp=None, webp_size=None):
    """Sombra limpia + contorno de tinta + composición premultiplicada + reducción LANCZOS."""
    import numpy as np
    from PIL import Image, ImageFilter
    obj = np.asarray(Image.open(obj_png).convert('RGBA')).astype(np.float32) / 255.0
    big = obj.shape[0]
    # La sombra se renderiza a baja resolución (es borrosa): se escala al tamaño de trabajo.
    sh = np.asarray(Image.open(sh_png).convert('RGBA').resize((big, big), Image.BICUBIC)).astype(np.float32) / 255.0
    k = big / size
    a = obj[..., 3]
    # Contorno exterior grueso: alfa dilatado en un disco.
    ring = _disk_dilate(a, outline_px * k)
    # Sombra: alfa del shadow catcher sin el velo lejano (oclusión residual del cielo y ruido: se
    # mide en las esquinas, que siempre son suelo libre) y solo cerca del objeto.
    sa = sh[..., 3]
    c = max(4, big // 12)
    floor = float(np.median(np.concatenate([sa[:c, :c].ravel(), sa[:c, -c:].ravel(), sa[-c:, :c].ravel(), sa[-c:, -c:].ravel()])))
    sa = np.clip((sa - floor - 0.015) / max(1e-3, 1 - floor - 0.015), 0, 1)
    near = Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.05 * big))
    near = np.clip(np.asarray(near).astype(np.float32) / 255.0 * 3.0, 0, 1)
    sa = sa * near * shadow_opacity
    sa_img = Image.fromarray((np.clip(sa, 0, 1) * 255).astype(np.uint8))
    sa = np.asarray(sa_img.filter(ImageFilter.GaussianBlur(1.5 * k))).astype(np.float32) / 255.0
    ink = np.array([v / 255.0 for v in STYLE['outline_rgb']], dtype=np.float32)
    # Composición «sobre» en premultiplicado: sombra < contorno < objeto.
    rgb = np.zeros((big, big, 3), np.float32)
    al = np.zeros((big, big), np.float32)

    def over(c_rgb, c_a):
        nonlocal rgb, al
        rgb = c_rgb * c_a[..., None] + rgb * (1 - c_a[..., None])
        al = c_a + al * (1 - c_a)

    over(np.zeros(3, np.float32), sa)
    over(ink, ring)
    over(obj[..., :3], a)
    prem = np.dstack([rgb, al])
    img = Image.fromarray((np.clip(prem, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBa')
    final = img.resize((size, size), Image.LANCZOS).convert('RGBA') if big != size else img.convert('RGBA')
    final.save(out_png, optimize=True)
    if webp:
        ws = webp_size or size
        w_img = img.resize((ws, ws), Image.LANCZOS).convert('RGBA') if big != ws else img.convert('RGBA')
        w_img.save(webp, 'WEBP', quality=85, method=6)


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser(description='Posproceso de iconos (para render_icon).')
    ap.add_argument('--post', nargs=3, required=True, metavar=('OBJETO', 'SOMBRA', 'SALIDA'))
    ap.add_argument('--size', type=int, default=ICON_PX)
    ap.add_argument('--outline', type=float, default=STYLE['outline_px'])
    ap.add_argument('--shadow-opacity', type=float, default=STYLE['shadow_opacity'])
    ap.add_argument('--webp')
    ap.add_argument('--webp-size', type=int)
    args = ap.parse_args(argv)
    post(*args.post, args.size, args.outline, args.shadow_opacity, args.webp, args.webp_size)


if __name__ == '__main__':
    main()
