# Rural: familiar de cinco puertas copiado de una foto real (Serie 3 Touring F31 restyling, paquete deportivo,
# Londres, panorámica urban_street_04 de Poly Haven). Medidas de fábrica: largo 4,63 m, ancho 1,81 m,
# alto 1,46 m con barras, batalla 2,81 m, trochas 1,54/1,58 m, llantas de 19". Las formas se ajustan
# superponiendo el render a la foto con la misma cámara y la misma luz (tools/blender/photomatch.py).
# Sin logo ni letras de la marca.
import copy
from .designs import SUV, band, _arc
from .sculpt import kidney

R = copy.deepcopy(SUV)
R.update(
    name='rural',
    wb=2.81, wr=0.331, track=1.56, tire_w=0.235,
    y_fc=1.70, y_rc=-1.86,
    # perfil del eje: trompa → capó → torpedo → parabrisas → techo → fin del techo (la luneta va en la cara trasera)
    zc=[[2.10, 0.618], [2.0, 0.645], [1.8, 0.697], [1.6, 0.746], [1.4, 0.789], [1.2, 0.826], [1.0, 0.858],
        [0.80, 0.885], [0.76, 0.893], [0.73, 0.905], [0.70, 0.93],
        [0.60, 0.985], [0.50, 1.045], [0.40, 1.11], [0.30, 1.178], [0.22, 1.24], [0.16, 1.282], [0.10, 1.31],
        [0.02, 1.33], [-0.2, 1.355], [-0.5, 1.374], [-0.9, 1.386], [-1.3, 1.388], [-1.6, 1.38], [-1.80, 1.368],
        [-1.95, 1.355], [-2.03, 1.345], [-2.08, 1.335]],
    camber=[[2.3, 0.03], [1.70, 0.035], [0.80, 0.03], [0.74, 0.04], [0.68, 0.06], [0.10, 0.07], [-2.1, 0.065]],
    pw=[[2.3, 2.0], [0.76, 2.0], [0.68, 2.2], [0.10, 2.6], [-2.1, 2.8]],
    r={
        # puerta convexa que se mete 5,5 cm hacia abajo (la mitad inferior mira al piso y refleja la calle)
        1: [[1.76, 0.78], [1.0, 0.822], [0.0, 0.822], [-1.0, 0.828], [-1.86, 0.80]],
        2: [[1.76, 0.83], [1.0, 0.853], [0.0, 0.850], [-1.0, 0.858], [-1.86, 0.84]],
        3: [[1.70, 0.84], [1.4, 0.858], [1.0, 0.868], [0.6, 0.868], [0.0, 0.858], [-0.6, 0.848], [-1.0, 0.85], [-1.4, 0.858],
            [-1.86, 0.85]],
        4: [[1.70, 0.866], [1.5, 0.887], [1.25, 0.898], [1.0, 0.901], [0.6, 0.905], [0.0, 0.908], [-0.6, 0.906],
            [-1.0, 0.906], [-1.4, 0.908], [-1.7, 0.903], [-1.86, 0.893]],
        5: [[1.70, 0.79], [1.4, 0.825], [1.0, 0.848], [0.70, 0.855], [0.55, 0.842], [0.0, 0.835], [-1.0, 0.833],
            [-1.6, 0.828], [-1.86, 0.818]],
        6: [[1.70, 0.655], [1.3, 0.69], [0.95, 0.715], [0.75, 0.735], [0.62, 0.748], [0.45, 0.73], [0.25, 0.70],
            [0.10, 0.68], [-0.3, 0.668], [-1.4, 0.658], [-1.86, 0.645]],
    },
    z={
        0: [[1.76, 0.15], [1.0, 0.135], [-1.0, 0.135], [-1.86, 0.15]],
        1: [[1.76, 0.23], [1.0, 0.215], [0.0, 0.195], [-1.0, 0.172], [-1.86, 0.20]],
        2: [[1.76, 0.31], [1.0, 0.305], [0.0, 0.292], [-1.0, 0.275], [-1.86, 0.29]],
        3: [[1.70, 0.38], [1.2, 0.37], [0.9, 0.366], [0.5, 0.367], [0.0, 0.368], [-0.5, 0.369], [-0.9, 0.371],
            [-1.2, 0.38], [-1.5, 0.40], [-1.86, 0.42]],
        4: [[1.70, 0.695], [1.4, 0.745], [1.0, 0.79], [0.7, 0.828], [0.4, 0.853], [0.0, 0.875], [-0.6, 0.89],
            [-1.2, 0.905], [-1.86, 0.92]],
        5: [[1.70, 0.705], [1.4, 0.76], [1.15, 0.795], [1.0, 0.815], [0.85, 0.838], [0.72, 0.875], [0.62, 0.965],
            [0.50, 0.985], [0.3, 1.0], [0.0, 1.004], [-0.6, 1.01], [-1.2, 1.02], [-1.6, 1.032], [-1.86, 1.04]],
    },
    bulge={0: 0.0, 1: 6.0, 2: -16.0, 3: 6.0,
           4: [[1.70, 10.0], [0.76, 8.0], [0.62, 3.0], [-1.86, 3.0]],
           5: [[1.70, 6.0], [0.70, 5.0], [0.62, 2.5], [-1.86, 2.5]]},
    crease={1: 0.4, 2: 0.65, 3: 0.72, 4: 0.78,
            5: [[1.70, 0.3], [0.68, 0.3], [0.60, 1.0], [-1.86, 1.0]],
            6: [[1.70, 0.6], [0.70, 0.6], [0.64, 1.0], [-1.86, 1.0]]},
    tan_s={1: 0.0},
    tan_e={1: 86.0},
    # arcos de rueda abultados (el guardabarros delantero y la cadera trasera sobresalen del costado)
    flare=dict(axes=[(1.405, 0.026, 0.36), (-1.405, 0.042, 0.46)], feats={1: 0.5, 2: 0.9, 3: 1.0, 4: 0.7, 5: 0.12}),
    smooth_angle=40,
    front=dict(
        rf={1: 0.24, 2: 0.35, 3: 0.38, 4: 0.33, 5: 0.29, 6: 0.265},
        z={1: 0.15, 2: 0.18, 3: 0.33, 4: 0.50, 5: 0.645},
        n={1: 2.2, 2: 2.6, 3: 2.6, 4: 2.4, 5: 2.3, 6: 2.1},
        bulge={2: 4.0, 3: 3.0, 4: 2.0, 5: 6.0},
        crease={2: 1.0, 3: 0.6, 4: 0.8, 5: 0.85, 6: 0.6},
        tan_e={1: 8.0},
    ),
    rear=dict(
        rf={1: 0.33, 2: 0.46, 3: 0.49, 4: 0.43, 5: 0.35, 6: 0.14},
        z={1: 0.22, 2: 0.30, 3: 0.50, 4: 0.79, 5: 0.985},
        n={1: 3.0, 2: 3.4, 3: 3.6, 4: 3.4, 5: 3.2, 6: 3.0},
        bulge={2: 2.0, 3: 3.0, 4: 2.0, 5: 4.0},
        crease={2: 1.0, 3: 0.6, 4: 0.6, 5: 0.85, 6: 1.0},
        tan_e={1: 10.0},
    ),
    # malla densa: los relieves finos (sculpt) necesitan ~1-2 cm de resolución
    counts=[3, 8, 10, 26, 14, 18, 26],
    key_y=[(0.78, 0.008, 0.1), (0.62, 0.008, 0.08), (0.10, 0.01, 0.12)],
    h_max=0.016, n_front=56, n_rear=40,
    greenhouse=dict(
        bpillar=(-0.21, -0.11), a_base=0.60, c_edge=(-0.92, -1.22),
        ws_poly=band(-0.02, 0.76, lambda x: 0.12 - 0.04 * (x / 0.70) ** 2, lambda x: 0.70 - 0.10 * (x / 0.80) ** 2),
        rw_kind='rear',
        rw_poly=[(-0.02, 1.01), (0.58, 1.01), (0.575, 1.16), (0.56, 1.28), (0.54, 1.32), (0.51, 1.335), (-0.02, 1.335)],
        quarter=[(-1.93, 5.0), (-0.97, 5.0), (-1.27, 6.0), (-1.80, 6.0)], privacy=True,
    ),
    interior=dict(hip=0.50, front_y=-0.42, front_x=0.38, rear_y=-1.25, dash_y=0.32, dash_z=0.98,
                  region=(-2.20, 0.55, 0.35), shelf_y=(-1.85, -2.25), shelf_z=1.0),
    # pintura gris mineral metalizada (gris oscuro azulado con escamas) y vidrios traseros oscuros
    look={'paint': ((0.032, 0.036, 0.042), 0.35, 0.3, 1.0, 0, None, 0.3),
          'frame': ((0.006, 0.006, 0.007), 0.06, 0, 1.0, 0, None), 'trim': ((0.008, 0.008, 0.009), 0.1, 0, 0.8, 0, None),
          'alu': ((0.62, 0.63, 0.64), 0.28, 1.0, 0, 0, None), 'drl': ((0.8, 0.8, 0.8), 0.45, 0, 0, 0, None), 'seat': ((0.30, 0.25, 0.19), 0.55, 0, 0, 0, None)},
    dust=dict(top=0.20, side=0.03, color=(0.26, 0.265, 0.27), scale=9.0),
    lod0_budget={'paint': 52000, 'trim': 30000, 'chrome': 5000},   # el vidrio no: copiarle normales lo rompe
    wheel=dict(style='double5', rim_d=0.4826, tire_w=0.235, face='machined', paint=(0.16, 0.165, 0.175), spoke_w=(0.011, 0.019)),
)
F = R['features']
F.update(
    arch_gap=0.045,
    gaps=[
        # puerta delantera: borde delantero detrás de la rueda subiendo hasta la base del pilar A
        ('side', [(0.975, 0.205), (0.985, 0.40), (0.982, 0.60), (0.965, 0.74), (0.93, 0.82), (0.86, 0.885), (0.74, 0.94),
                  (0.62, 0.972)]),
        ('side', [(-0.10, 0.20), (-0.11, 0.55), (-0.125, 0.85), (-0.14, 1.0)]),
        # puerta trasera: rodea el arco de la rueda trasera y sube al pilar C
        ('side', [(-0.975, 0.20)] + _arc(-1.405, 0.331, 0.42, 5, 58, 12) + [(-1.13, 0.74), (-1.075, 0.83), (-1.0, 0.92),
                                                                              (-0.955, 0.975), (-0.94, 0.995)]),
        # capó: línea sobre el guardabarros y borde trasero delante del torpedo
        ('band56', [(0.78, 5.6), (2.80, 5.6)]),
        ('top', [(-0.01, 0.78), (0.80, 0.78)]),
        # portón: contorno en la cara trasera y bisagra en el techo
        ('rear', [(0.60, 1.36), (0.605, 1.06), (0.62, 0.985), (0.66, 0.87), (0.66, 0.72), (0.60, 0.67), (-0.01, 0.67)]),
        ('top', [(-0.01, -2.0), (0.62, -1.99)]),
    ],
    fuel=dict(center=(-1.72, 0.83), size=(0.17, 0.15)),
    cowl=dict(y_back=0.74),
    sail=(0.49, 0.61),
    # faro LED: dos aros (ojos de ángel) achatados arriba, ceja de giro y lente que llega hasta la parrilla
    headlight=dict(style='assembly', chrome_housing=True, units=[dict(
        top_xz=[(0.36, 0.621), (0.425, 0.629), (0.512, 0.638), (0.594, 0.653), (0.672, 0.666), (0.745, 0.683),
                (0.797, 0.693), (0.842, 0.702)],
        bottom_xz=[(0.36, 0.588), (0.431, 0.581), (0.485, 0.569), (0.555, 0.558), (0.62, 0.552), (0.683, 0.556),
                   (0.74, 0.572), (0.786, 0.604), (0.821, 0.644), (0.84, 0.683)],
        depth=0.09,
        projectors=[(0.431, 0.55, 0.028), (0.648, 0.52, 0.030)],
        halos=[(0.431, 0.55, 0.046, 'head'), (0.648, 0.52, 0.049, 'head')], halo_r=0.0075,
        signal=[[(0.04, 0.9), (0.5, 0.9), (0.93, 0.86)]], signal_w=0.007, signal_mat='drl',
        bezels=[([(0.02, 0.12), (0.5, 0.1), (0.98, 0.2)], 0.012)])]),
    # riñones: dos aberturas separadas con marco cromado y barras verticales negras
    grille=dict(assembly=True, kidney=True,
                poly=kidney(0.04, 0.347, 0.494, 0.633, r_out=0.068, r_in=0.024, bow=0.02, top_slope=-0.014),
                depth=0.07, frame=dict(w=0.013, d=0.012, mat='chrome'), insert='vbars', pitch=0.021, bar=0.007,
                bar_d=0.03, bar_mat='trim_gloss', inset=0.008),
    intake=dict(assembly=True,
                poly=[(-0.02, 0.31), (0.30, 0.31), (0.345, 0.29), (0.36, 0.225), (0.33, 0.205), (-0.02, 0.205)],
                depth=0.07, frame=dict(w=0.008, d=0.006, mat='trim_gloss'), insert='honeycomb', pitch=0.024,
                inset=0.012, crossbars=[(0.258, 0.016, 0.012, 'trim_gloss')]),
    side_intakes=dict(xz=True, poly=[(0.42, 0.413), (0.60, 0.418), (0.74, 0.419), (0.752, 0.38), (0.735, 0.27), (0.60, 0.264),
                                      (0.404, 0.262), (0.40, 0.30)], depth=0.06,
                      insert=dict(insert='honeycomb', pitch=0.02, inset=0.016, cell_d=0.012)),
    fogs=dict(kind='front', lamps=[((0.683, 0.356), 0.040)]),
    plate_front_z=0.418,
    plate_rear=dict(poly=[(-0.26, 0.86), (0.26, 0.86), (0.26, 0.75), (-0.26, 0.75)], depth=0.012),
    badge='roundel_plain', badge_size=0.04, badge_front_z=0.662, badge_rear_z=0.93,
    handles=[(-0.06, 0.905), (-0.98, 0.918)],
    diffuser_z=0.33, chin_z=0.195,
    exhaust=dict(round=True, pts=[(0.50, 0.27)], r=0.045, squash=0.85),
    antenna_y=-1.85,
    roof_rails=dict(x=0.60, y=(0.02, -1.95), h=0.03, w=0.026, mat='alu', flush=True),
    mirror='standard', mirror_size=1.05, hidden_wipers=True, mirror_base=(0.555, 0.985, 0.835),
)
F.pop('cladding', None)
F.pop('taillights', None)
F['taillamps'] = [dict(
    top_xz=[(0.30, 1.0), (0.48, 1.005), (0.64, 0.99), (0.75, 0.97), (0.80, 0.94)],
    bottom_xz=[(0.30, 0.90), (0.50, 0.89), (0.66, 0.875), (0.76, 0.87), (0.80, 0.90)],
    depth=0.045, pipes=[[(0.12, 0.78), (0.80, 0.78), (0.92, 0.55), (0.92, 0.22)], [(0.12, 0.40), (0.70, 0.40)]],
    reverse=[[(0.20, 0.18), (0.60, 0.18)]], signal=[[(0.20, 0.60), (0.70, 0.60)]])]
# Relieves finos medidos en la foto: nervios del capó que convergen hacia los riñones, línea de carácter con
# canto vivo, línea baja de las puertas que sube hacia atrás con una zona cóncava debajo, nervio del zócalo,
# escalón del paragolpes bajo los faros, marcos en relieve de las tomas y labio inferior.
_INTAKE = [(0.40, 0.25), (0.40, 0.30), (0.42, 0.425), (0.60, 0.43), (0.752, 0.43), (0.765, 0.38), (0.748, 0.255), (0.60, 0.25), (0.40, 0.25)]
R['sculpt'] = [
    # nervios del capó: escalón que baja hacia afuera y converge hacia los riñones
    dict(op='ridge', space='top', nmin=0.5, pts=[(0.40, 0.82), (0.36, 1.30), (0.33, 1.65), (0.305, 1.93)], h=0.011,
         w=(0.17, 0.012), p=1.0, taper=0.25, yrange=(0.76, 1.96)),
    # el paragolpes avanza bajo los faros: canto convexo con el "estante" de arriba mirando al cielo
    dict(op='ridge', space='front', nmin=0.35, pts=[(0.0, 0.508), (0.30, 0.512), (0.60, 0.518), (0.86, 0.53)], h=0.018,
         w=(0.065, 0.35), p=1.0, taper=0.08, zrange=(0.15, 0.60)),
    dict(op='ridge', space='front', nmin=0.2, pts=_INTAKE, h=0.006, w=(0.014, 0.014), p=1.2),
    dict(op='ridge', space='front', nmin=0.3, pts=[(0.0, 0.205), (0.40, 0.205), (0.76, 0.222)], h=0.005,
         w=(0.03, 0.01), p=1.3, taper=0.06),
]

# ---------------------------------------------------------------------------------------------------------
# Suavizado: las líneas medidas a mano (puntos sueltos) generan ondas chicas en la chapa; un auto real tiene
# líneas tensas con pocas inflexiones. Cada línea se reemplaza por un polinomio de grado bajo ajustado a esos
# puntos (por tramos, respetando sólo los quiebres reales: base del parabrisas y pie del pilar A).
import numpy as _np


def _fit(pts, deg, y0, y1, step=0.02):
    P = _np.array([p for p in pts if y0 - 1e-9 <= p[0] <= y1 + 1e-9], float)
    c = _np.polyfit(P[:, 0], P[:, 1], min(deg, len(P) - 1))
    ys = _np.arange(y0, y1 + 1e-9, step)
    if ys[-1] < y1 - 1e-6:
        ys = _np.append(ys, y1)
    return [[float(y), float(_np.polyval(c, y))] for y in ys]   # sin redondeo: el redondeo crea rugosidad


def _join(*parts):
    out = []
    for prt in parts:
        for p in prt:
            if not out or p[0] > out[-1][0] + 1e-6:
                out.append(p)
    return sorted(out)


def _smooth(R):
    zc = R['zc']
    # capó convexo parejo (de la junta trasera del capó a la trompa), parabrisas y techo como arcos suaves
    hood = _fit(zc, 2, 0.80, 2.10)
    cowl = [p for p in zc if 0.70 <= p[0] < 0.80]
    wind = _fit(zc, 2, 0.10, 0.70)
    roof = _fit(zc, 3, -2.08, 0.10)
    R['zc'] = _join(roof, wind, cowl, hood)
    for k, deg in ((3, 4), (4, 4)):
        R['r'][k] = _fit(R['r'][k], deg, -1.86, 1.70)
    r5 = R['r'][5]
    R['r'][5] = _join(_fit(r5, 2, -1.86, 0.55), [p for p in r5 if 0.55 < p[0] < 0.70], _fit(r5, 2, 0.70, 1.70))
    r6 = R['r'][6]
    R['r'][6] = _join(_fit(r6, 2, -1.86, 0.10), [p for p in r6 if 0.10 < p[0] < 0.75], _fit(r6, 2, 0.75, 1.70))
    for k, deg in ((3, 3), (4, 4)):
        R['z'][k] = _fit(R['z'][k], deg, -1.86, 1.70)
    z5 = R['z'][5]
    R['z'][5] = _join(_fit(z5, 3, -1.86, 0.50), [p for p in z5 if 0.50 < p[0] < 0.85], _fit(z5, 2, 0.85, 1.70))


# ---------------------------------------------------------------------------------------------------------
# Medidas de fábrica: el calco se hizo con una escena de cámara mal escalada (ver tools/photomatch/README.md,
# "Escala de la escena"). _remap lleva un diseño a otro largo, ancho y alto sin tocar su forma: corre las
# puntas (gy: identidad entre ruedas, traslación en los voladizos con una transición suave), estira la banda de
# vidrios (gz: identidad bajo la cintura) y escala el ancho (sx) sin tocar ruedas ni trocha.
def _ss(t):
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def _remap(D, front=(0.0, 1.0, 1.1), rear=(0.0, -1.0, -1.1), roof=(0.0, 1.0, 1.3), sx=1.0, flare=1.0, front_rf=0.0, rear_rf=0.0):
    """front=(Δ, y0, y1): y > y1 se corre +Δ; rear=(Δ, y0, y1): y < y1 se corre -Δ; roof=(Δ, z0, z1): z > z1 sube Δ;
    front_rf / rear_rf: alarga el abanico de la trompa / de la cola (la punta avanza sin estirar el guardabarros)."""
    df, yf0, yf1 = front
    dr, yr0, yr1 = rear
    dz, z0, z1 = roof

    def gy(y):
        y = float(y)
        if y > yf0:
            return y + df * _ss((y - yf0) / (yf1 - yf0))
        if y < yr0:
            return y - dr * _ss((yr0 - y) / (yr0 - yr1))
        return y

    def gz(z):
        z = float(z)
        return z + dz * _ss((z - z0) / (z1 - z0)) if z > z0 else z

    gx = lambda x: float(x) * sx
    tab = lambda T, fa, fb: [[fa(a), fb(b)] for a, b in T]
    ident = lambda v: v

    def ytab(v):   # escalar o tabla [(y, valor)]
        return tab(v, gy, ident) if isinstance(v, (list, tuple)) else v
    D['y_fc'], D['y_rc'] = gy(D['y_fc']), gy(D['y_rc'])
    D['zc'] = tab(D['zc'], gy, gz)
    D['camber'] = tab(D['camber'], gy, ident)
    D['pw'] = tab(D['pw'], gy, ident)
    D['r'] = {k: tab(v, gy, gx) for k, v in D['r'].items()}
    D['z'] = {k: tab(v, gy, gz) for k, v in D['z'].items()}
    for key in ('bulge', 'crease', 'tan_s', 'tan_e'):
        if key in D:
            D[key] = {k: ytab(v) for k, v in D[key].items()}
    fl = D.get('flare')
    if fl:
        D['flare'] = dict(fl, axes=[(y, a * flare, w) for (y, a, w) in fl['axes']])
    for end, ext in (('front', front_rf), ('rear', rear_rf)):
        E = D[end]
        E['z'] = {k: gz(v) for k, v in E['z'].items()}
        E['rf'] = {k: v + ext for k, v in E['rf'].items()}
    D['key_y'] = [(gy(y), a, b) for (y, a, b) in D.get('key_y', [])]
    G = D['greenhouse']
    G['bpillar'] = tuple(gy(v) for v in G['bpillar'])
    G['a_base'] = gy(G['a_base'])
    G['c_edge'] = tuple(gy(v) for v in G['c_edge'])
    if 'quarter' in G:
        G['quarter'] = [(gy(a), b) for a, b in G['quarter']]
    if G.get('ws_space') != 'front':
        G['ws_poly'] = [(gx(a), gy(b)) for a, b in G['ws_poly']]
    if 'rw_poly' in G:
        G['rw_poly'] = [(gx(a), gz(b)) for a, b in G['rw_poly']]
    I = D.get('interior')
    if I:
        for k in ('front_y', 'rear_y', 'dash_y'):
            if k in I:
                I[k] = gy(I[k])
        if 'front_x' in I:
            I['front_x'] = gx(I['front_x'])
        if 'dash_z' in I:
            I['dash_z'] = gz(I['dash_z'])
        if 'region' in I:
            a, b, c = I['region']
            I['region'] = (gy(a), gy(b), c)
        if isinstance(I.get('shelf_y'), (list, tuple)):
            I['shelf_y'] = tuple(gy(v) for v in I['shelf_y'])
        if 'shelf_z' in I:
            I['shelf_z'] = gz(I['shelf_z'])
    F = D['features']
    SP = {'side': (gy, gz), 'band56': (gy, ident), 'top': (gx, gy), 'rear': (gx, gz), 'front': (gx, gz)}
    if 'gaps' in F:
        F['gaps'] = [(sp, [(SP[sp][0](a), SP[sp][1](b)) for a, b in pts]) for sp, pts in F['gaps']]
    if 'skid' in F:
        F['skid'] = [(sp, [(SP[sp][0](a), SP[sp][1](b)) for a, b in pts]) for sp, pts in F['skid']]
    if 'fuel' in F:
        (a, b) = F['fuel']['center']
        F['fuel'] = dict(F['fuel'], center=(gy(a), gz(b)))
    if 'cowl' in F:
        F['cowl'] = dict(F['cowl'], y_back=gy(F['cowl']['y_back']))
    if 'sail' in F:
        F['sail'] = tuple(gy(v) for v in F['sail'])
    if 'handles' in F:
        F['handles'] = [(gy(a), gz(b)) for a, b in F['handles']]
    for k in ('antenna_y',):
        if k in F:
            F[k] = gy(F[k])
    for k in ('plate_front_z', 'badge_front_z', 'badge_rear_z', 'diffuser_z', 'chin_z'):
        if k in F:
            F[k] = gz(F[k])
    if 'mirror_base' in F:
        mb = F['mirror_base']
        F['mirror_base'] = (gy(mb[0]), gz(mb[1])) + ((gx(mb[2]),) if len(mb) > 2 else ())
    if 'rear_wiper' in F:
        F['rear_wiper'] = dict(F['rear_wiper'], z=gz(F['rear_wiper']['z']))
    if 'roof_rails' in F:
        rr = F['roof_rails']
        F['roof_rails'] = dict(rr, x=gx(rr['x']), y=tuple(gy(v) for v in rr['y']))
    xz = lambda pts: [(gx(a), gz(b)) for a, b in pts]
    hl = F.get('headlight')
    if isinstance(hl, dict) and 'units' in hl:
        us = []
        for u in hl['units']:
            u = dict(u)
            for k in ('top_xz', 'bottom_xz'):
                if k in u:
                    u[k] = xz(u[k])
            for k in ('top', 'bottom'):
                if k in u:
                    u[k] = [(a, gz(b)) for a, b in u[k]]
            us.append(u)
        F['headlight'] = dict(hl, units=us)
    for k in ('grille', 'intake'):
        if k in F and 'poly' in F[k]:
            F[k] = dict(F[k], poly=xz(F[k]['poly']))
    if 'side_intakes' in F and F['side_intakes'].get('xz'):
        F['side_intakes'] = dict(F['side_intakes'], poly=xz(F['side_intakes']['poly']))
    if 'plate_rear' in F:
        F['plate_rear'] = dict(F['plate_rear'], poly=xz(F['plate_rear']['poly']))
    if 'fogs' in F:
        F['fogs'] = dict(F['fogs'], lamps=[((gx(a), gz(b)), r) for (a, b), r in F['fogs']['lamps']])
    if 'exhaust' in F:
        F['exhaust'] = dict(F['exhaust'], pts=xz(F['exhaust']['pts']))
    for k in ('taillamps',):
        if k in F:
            ls = []
            for u in F[k]:
                u = dict(u)
                for kk in ('top_xz', 'bottom_xz'):
                    if kk in u:
                        u[kk] = xz(u[kk])
                ls.append(u)
            F[k] = ls
    if 'taillights' in F:
        F['taillights'] = [dict(u, poly=[(a, gz(b)) for a, b in u['poly']]) for u in F['taillights']]
    out = []
    for op in D.get('sculpt', []):
        op = dict(op)
        sp = op['space']
        fa, fb = SP.get(sp, (gx, gz))
        op['pts'] = [(fa(a), fb(b)) for a, b in op['pts']]
        if 'yrange' in op:
            op['yrange'] = tuple(gy(v) for v in op['yrange'])
        if 'zrange' in op:
            op['zrange'] = tuple(gz(v) for v in op['zrange'])
        out.append(op)
    D['sculpt'] = out
    return D


_smooth(R)
RURAL = R
