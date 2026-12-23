"""
Iconos de RESPALDO: los modelos de mano y de mundo de scripts/blender/models/herramientas.py tal
cual (más una hoja de cuaderno para las páginas), para los objetos que aún no tienen constructor
propio en icons/items/*.py. build.py usa primero icons/items/ y, si un objeto no está, esto.

    catalogo(items) → {id: (construir, pose)}   (items: {id: {'color': '#rrggbb', 'category': …}})
"""
import os

import studio

PAPER = '#f1e6c8'
RULE = '#a7b6bd'
MARGIN = '#c98b7a'
INK = '#5b4a37'
FONT_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'


def _texto(body, size, at, color, extrude=0.0012):
    """Texto en relieve (malla con color por vértice) en el plano XY, centrado en `at`."""
    import bpy
    import cf
    cu = bpy.data.curves.new('texto', 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    if os.path.exists(FONT_BOLD):
        cu.font = bpy.data.fonts.load(FONT_BOLD, check_existing=True)
    ob = bpy.data.objects.new('texto', cu)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = at
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), depsgraph=dg)
    me.transform(ob.matrix_world)
    bpy.data.objects.remove(ob, do_unlink=True)
    new = bpy.data.objects.new('texto', me)
    bpy.context.scene.collection.objects.link(new)
    return cf.paint(new, color)


def pagina(n):
    """Hoja del cuaderno de la capitana: papel con renglones en relieve, margen rojo y el número de
    página grande en tinta (lo que distingue las 7 hojas)."""
    def construir():
        import cf
        W, H, T = 0.15, 0.19, 0.004
        hoja = cf.box((W, H, T), color=PAPER)
        cf.bevel(hoja, 0.002, 1, 40)
        parts = [hoja]
        for i in range(7):
            y = H / 2 - 0.03 - i * 0.02
            L = W * (0.62 if i in (0, 6) else 0.74)
            parts.append(cf.box((L, 0.0042, 0.0012), at=(-W / 2 + 0.024 + L / 2, y, T), color=RULE if i else INK))
        parts.append(cf.box((0.003, H * 0.92, 0.0012), at=(-W / 2 + 0.016, 0, T), color=MARGIN))
        parts.append(_texto(str(n), 0.13, (W * 0.18, -H * 0.17, T), INK, extrude=0.003))
        return parts
    return construir


def catalogo(items):
    h = studio.load_models('herramientas')

    def color(i):
        return items.get(i, {}).get('color', '#ffffff')

    def pez(name, **kw):
        return lambda: h.pez(name, **kw)

    def semillas(i):
        return lambda: (studio.tint(h.semillas_saco(), color(i)), h.semillas_cordel())

    def plano(i):
        # La cinta y un medallón grande llevan el color del módulo (para distinguirlos a 48 px);
        # el modelador de planos pondrá el emblema.
        def construir():
            import cf
            h.plano_rollo()
            studio.tint(h.plano_cinta(), color(i))
            x, y, z = 0.035, -0.037, 1.05
            cf.cylinder(0.042, 0.008, seg=32, at=(x, y + 0.004, z), rot=(90, 0, 0), color='#e0a526')
            cf.cylinder(0.033, 0.004, seg=32, at=(x, y - 0.003, z), rot=(90, 0, 0), color=color(i))
        return construir

    cat = {
        'madera': (h.madera, [('Z', -8)]),
        'chatarra': (h.chatarra, []),
        'placa_metal': (h.placa_metal, []),
        'tornillos': (h.tornillos, []),
        'fibra': (h.fibra, []),
        'cuerda': (h.cuerda, [('X', 42)]),
        'tela': (h.tela, []),
        'plastico': (h.plastico, []),
        'componentes': (h.componentes, []),
        'combustible': (h.combustible, []),
        'pieza_mecanica': (h.pieza_mecanica, []),
        'kit_reparacion': (h.kit_reparacion, []),
        'celula_solar': (h.celula_solar, [('X', 30)]),
        'pescado_crudo': (pez('vm_pez_crudo', back='#457b9d', flank='#8ecae6', belly='#e8f4f2', fin='#6fa8c7',
                              eye=('#f8f9fa', '#1a1a1a'), bars='#335f7a'), [('Y', -18)]),
        'pescado_asado': (pez('vm_pez_asado', back='#a35a2a', flank='#d08e52', belly='#ecb070', fin='#7a4420',
                              eye=('#efe6d2', None), grill='#6b3a1a'), [('Y', -18)]),
        'pescado_ahumado': (pez('vm_pez_ahumado', back='#6e3f1c', flank='#c97c3d', belly='#e0a458', fin='#8b5a2b',
                                eye=('#dccaa4', None), twine=True), [('Y', -18)]),
        'hortaliza': (h.hortaliza, []),
        'fruta': (h.fruta, []),
        'conserva': (h.conserva, []),
        'sopa': (lambda: h.cuenco('vm_sopa', '#f4a261', [('#e76f51', 0.012, 4), ('#90be6d', 0.01, 4), ('#e9c46a', 0.011, 3)]), []),
        'guiso': (lambda: h.cuenco('vm_guiso', '#bc6c25', [('#e8dcc0', 0.016, 4), ('#90be6d', 0.009, 3), ('#f4a261', 0.011, 3)]), []),
        'agua_potable': (h.botella, []),
        'cubo_agua': (lambda: (h.cubo(), h.cubo_agua()), []),     # vm_cubo_agua es solo el agua
        'vendaje': (h.vendaje, []),
        'botiquin': (h.botiquin, []),
        'martillo': (h.martillo, [('Z', 90), ('Y', 42)]),
        'llave_inglesa': (h.llave, [('Z', 90), ('Y', 42)]),
        'gancho': (h.garfio, []),                                   # el rollo solo es un aro
        'cana': (h.cana, [('Z', 90), ('Y', 40)]),
        'cubo': (h.cubo, []),
        'abrigo': (h.abrigo, []),
    }
    for i, d in items.items():
        if d.get('category') == 'semilla':
            cat[i] = (semillas(i), [])
        elif d.get('category') == 'plano':
            cat[i] = (plano(i), [])
        elif i.startswith('pagina_'):
            cat[i] = (pagina(int(i.split('_')[1])), [('Z', 8), ('X', 60)])
    return cat


FUENTE = 'respaldo: scripts/blender/models/herramientas.py'
FUENTE_PAGINA = 'respaldo: icons/respaldo.py (hoja del cuaderno)'


def fuente(i):
    return FUENTE_PAGINA if i.startswith('pagina_') else FUENTE

