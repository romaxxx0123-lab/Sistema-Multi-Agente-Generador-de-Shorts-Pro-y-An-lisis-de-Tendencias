# Sedán (Delta GL): sedán mediano de tres volúmenes calcado de una foto real (VW Passat B8 sedán, panorámica
# docklands_02 de Poly Haven, Dublín: vista 3/4 trasera desde la izquierda). Medidas de fábrica: largo 4,767 m,
# ancho 1,832 m, alto 1,456 m, batalla 2,791 m, trochas 1,584/1,568 m, neumáticos 235/45 R18.
# Las formas se ajustan superponiendo el render a la foto con la misma cámara y la misma luz
# (tools/blender/photomatch.py; espacio de trabajo pm/sedan). Sin logos ni letras de la marca.
# Formas redondeadas: trompa y cola en abanico con exponentes bajos (esquinas en planta con radio real),
# pliegues con radio (crease < 1 salvo cortes reales) y malla densa.
import copy
import numpy as _np
from .designs import SEDAN, band, _arc
from .design_rural import _fit, _join

D = copy.deepcopy(SEDAN)
D.update(
    name='sedan',
    wb=2.791, wr=0.333, track=1.576, tire_w=0.235,
    y_fc=1.70, y_rc=-2.00,
    # perfil del eje: trompa → capó → torpedo → parabrisas → techo → luneta → baúl
    zc=[[2.32, 0.775], [2.20, 0.795], [2.10, 0.808], [1.90, 0.828], [1.70, 0.846], [1.40, 0.870], [1.10, 0.892],
        [0.95, 0.905], [0.90, 0.918], [0.86, 0.945],
        [0.80, 0.975], [0.70, 1.030], [0.50, 1.135], [0.30, 1.235], [0.10, 1.330], [-0.05, 1.392], [-0.20, 1.428],
        [-0.40, 1.448], [-0.60, 1.456], [-0.80, 1.454], [-1.00, 1.442], [-1.15, 1.424], [-1.25, 1.405],
        [-1.40, 1.360], [-1.55, 1.300], [-1.70, 1.232], [-1.82, 1.168], [-1.90, 1.120], [-1.95, 1.098],
        [-2.00, 1.090], [-2.15, 1.088], [-2.30, 1.085], [-2.42, 1.080], [-2.55, 1.070]],
    camber=[[2.4, 0.012], [1.70, 0.014], [0.95, 0.016], [0.86, 0.03], [0.70, 0.05], [0.30, 0.058], [-0.20, 0.062],
            [-0.60, 0.066], [-1.00, 0.075], [-1.25, 0.085], [-1.50, 0.10], [-1.75, 0.075], [-1.92, 0.03],
            [-2.00, 0.012], [-2.6, 0.010]],
    pw=[[2.4, 2.0], [0.90, 2.0], [0.80, 2.2], [0.0, 2.6], [-1.20, 2.6], [-1.60, 2.3], [-1.95, 2.0], [-2.6, 2.0]],
    r={
        1: [[1.70, 0.76], [1.0, 0.78], [-1.0, 0.78], [-2.0, 0.76]],
        2: [[1.70, 0.852], [1.0, 0.864], [0.0, 0.868], [-1.0, 0.866], [-2.0, 0.850]],
        3: [[1.70, 0.890], [1.2, 0.902], [0.6, 0.906], [0.0, 0.907], [-0.6, 0.907], [-1.2, 0.905], [-1.6, 0.900],
            [-2.0, 0.888]],
        4: [[1.70, 0.896], [1.4, 0.907], [1.0, 0.913], [0.5, 0.916], [0.0, 0.916], [-0.5, 0.916], [-1.0, 0.916],
            [-1.4, 0.914], [-1.7, 0.908], [-2.0, 0.896]],
        # fender/capó adelante; base de los vidrios (cintura) en el habitáculo; borde del baúl atrás
        5: [[1.70, 0.818], [1.30, 0.832], [1.00, 0.838], [0.90, 0.838], [0.80, 0.836], [0.70, 0.835],
            [0.40, 0.838], [0.0, 0.840], [-0.5, 0.841], [-1.0, 0.840], [-1.4, 0.838], [-1.7, 0.832], [-2.0, 0.822]],
        # pliegue del capó adelante; pilar A, riel del techo, pilar C y borde del baúl
        6: [[1.70, 0.640], [1.30, 0.665], [1.00, 0.685], [0.90, 0.700], [0.82, 0.735], [0.70, 0.735],
            [0.40, 0.712], [0.10, 0.690], [-0.20, 0.678], [-0.6, 0.672], [-1.0, 0.672], [-1.3, 0.676],
            [-1.6, 0.690], [-1.85, 0.722], [-2.0, 0.752]],
    },
    z={
        0: [[1.70, 0.17], [1.0, 0.15], [-1.0, 0.15], [-2.0, 0.18]],
        1: [[1.70, 0.18], [1.0, 0.165], [-1.0, 0.165], [-2.0, 0.20]],
        2: [[1.70, 0.25], [1.2, 0.222], [0.9, 0.208], [0.0, 0.204], [-0.8, 0.210], [-1.2, 0.222], [-1.6, 0.25],
            [-2.0, 0.28]],
        3: [[1.70, 0.440], [1.0, 0.450], [0.0, 0.462], [-1.0, 0.474], [-2.0, 0.490]],
        4: [[1.70, 0.812], [0.83, 0.836], [0.25, 0.866], [-0.31, 0.890], [-0.85, 0.915], [-1.5, 0.938],
            [-2.0, 0.950]],
        5: [[1.70, 0.858], [1.30, 0.874], [1.00, 0.888], [0.90, 0.900], [0.82, 0.935], [0.76, 0.975],
            [0.70, 0.998], [0.40, 1.010], [0.0, 1.020], [-0.4, 1.028], [-0.9, 1.044], [-1.3, 1.062],
            [-1.6, 1.070], [-2.0, 1.072]],
    },
    bulge={0: 0.0, 1: 2.0, 2: -4.0, 3: 5.0,
           4: [[1.70, 9.0], [0.85, 8.0], [0.70, 4.0], [-1.5, 4.0], [-2.0, 7.0]],
           5: [[1.70, 5.0], [0.85, 4.0], [0.72, 3.0], [-1.5, 3.0], [-2.0, 5.0]]},
    crease={1: 0.3, 2: 0.55, 3: 0.55, 4: 0.72,
            5: [[1.70, 0.35], [0.86, 0.35], [0.74, 0.92], [-1.75, 0.92], [-1.95, 0.5], [-2.0, 0.45]],
            6: [[1.70, 0.55], [0.86, 0.55], [0.76, 0.95], [-1.80, 0.95], [-1.95, 0.6], [-2.0, 0.55]]},
    tan_s={1: 0.0},
    tan_e={1: 80.0},
    flare=dict(axes=[(1.3955, 0.012, 0.42), (-1.3955, 0.020, 0.46)], feats={2: 0.6, 3: 1.0, 4: 0.55}),
    smooth_angle=40,
    front=dict(
        rf={1: 0.48, 2: 0.55, 3: 0.577, 4: 0.555, 5: 0.495, 6: 0.44},
        z={1: 0.22, 2: 0.25, 3: 0.43, 4: 0.62, 5: 0.775},
        n={1: 2.2, 2: 2.35, 3: 2.45, 4: 2.45, 5: 2.35, 6: 2.25},
        bulge={2: 3.0, 3: 3.0, 4: 2.0, 5: 3.0},
        crease={2: 0.7, 3: 0.45, 4: 0.6, 5: 0.6, 6: 0.55},
        tan_e={1: 8.0},
    ),
    rear=dict(
        rf={1: 0.40, 2: 0.462, 3: 0.482, 4: 0.468, 5: 0.432, 6: 0.425},
        z={1: 0.26, 2: 0.29, 3: 0.52, 4: 0.775, 5: 1.072},
        zt={4: (0.0, 0.45)},
        n={1: 2.3, 2: 2.5, 3: 2.6, 4: 2.6, 5: 2.5, 6: 2.4},
        bulge={2: 2.0, 3: 3.0, 4: 2.0, 5: 3.0},
        crease={2: 0.75, 3: 0.5, 4: 0.65, 5: 0.7, 6: 0.55},
        tan_e={1: 10.0},
    ),
    # malla densa: esquinas y pliegues con radio necesitan ~1-2 cm de resolución
    counts=[3, 8, 10, 26, 16, 20, 28],
    key_y=[(0.86, 0.008, 0.12), (0.74, 0.008, 0.10), (-1.37, 0.010, 0.12), (-1.95, 0.008, 0.10)],
    h_max=0.016, n_front=60, n_rear=56,
    greenhouse=dict(
        bpillar=(-0.40, -0.29), a_base=0.76, c_edge=(-1.06, -1.08),
        ws_poly=band(-0.02, 0.80, lambda x: -0.10 - 0.05 * (x / 0.70) ** 2, lambda x: 0.86 - 0.10 * (x / 0.78) ** 2),
        rw_poly=[(-0.02, -1.94), (0.20, -1.935), (0.40, -1.91), (0.55, -1.86), (0.64, -1.78), (0.67, -1.72),
                 (0.62, -1.40), (0.58, -1.27), (0.50, -1.235), (0.30, -1.215), (-0.02, -1.21)],
        quarter=[(-1.06, 5.0), (-1.30, 5.0), (-1.355, 5.12), (-1.37, 5.30), (-1.35, 5.52), (-1.29, 5.74),
                 (-1.20, 5.90), (-1.10, 5.98), (-1.08, 6.0)],
        privacy=False, ws_frame=0.010, rw_frame=0.010,
    ),
    interior=dict(hip=0.50, front_y=-0.30, front_x=0.38, rear_y=-1.15, dash_y=0.45, dash_z=0.98,
                  region=(-2.0, 0.70, 0.35), shelf_y=(-1.55, -1.95), shelf_z=1.07),
    # gris plata metalizado (Reflex Silver) con barniz; molduras de ventanillas cromadas; polvo de ciudad
    look={'paint': ((0.50, 0.515, 0.53), 0.30, 0.80, 1.0, 0, None, 0.5),
          'frame': ((0.80, 0.80, 0.82), 0.10, 1.0, 0, 0, None),
          'trim': ((0.010, 0.010, 0.011), 0.35, 0, 0.3, 0, None),
          'trim_gloss': ((0.006, 0.006, 0.007), 0.08, 0, 0.8, 0, None),
          'alu': ((0.62, 0.63, 0.64), 0.28, 1.0, 0, 0, None)},
    dust=dict(top=0.10, side=0.03, color=(0.30, 0.30, 0.30), scale=9.0),
    lod0_budget={'paint': 64000, 'trim': 32000, 'chrome': 6000},
    wheel=dict(style='double5', rim_d=0.4572, tire_w=0.235, face='machined', paint=(0.30, 0.31, 0.32),
               spoke_w=(0.010, 0.017)),
)

F = D['features']
F.update(
    arch_gap=0.040,
    gaps=[
        # puerta delantera: borde delantero detrás de la rueda subiendo al pie del pilar A; puerta trasera
        ('side', [(0.94, 0.215), (0.955, 0.45), (0.95, 0.70), (0.935, 0.84), (0.90, 0.92), (0.84, 0.975),
                  (0.78, 1.000)]),
        ('side', [(-0.31, 0.205), (-0.315, 0.55), (-0.325, 0.85), (-0.335, 1.03)]),
        ('side', [(-0.985, 0.215)] + _arc(-1.3955, 0.333, 0.415, 5, 62, 12) + [(-1.19, 0.75), (-1.14, 0.86),
                                                                                 (-1.10, 0.95), (-1.08, 1.06)]),
        # capó: sobre el guardabarros y borde trasero delante del torpedo
        ('band56', [(0.86, 5.55), (2.80, 5.55)]),
        ('top', [(-0.01, 0.87), (0.80, 0.87)]),
        # baúl: costados, frente detrás de la luneta y contorno en la cara trasera (entre las dos partes del piloto)
        ('band56', [(-1.96, 5.55), (-2.31, 5.55)]),
        ('top', [(x, -1.975 + 0.20 * (x / 0.70) ** 2) for x in [-0.01 + 0.71 * i / 16 for i in range(17)]]),
        ('rearc', [(31.0, 1.07), (31.0, 0.86), (30.5, 0.80), (31.5, 0.70), (36.0, 0.684), (50.0, 0.680),
                   (91.0, 0.680)]),
    ],
    fuel=dict(center=(-1.72, 0.86), size=(0.17, 0.15)),
    cowl=dict(y_back=0.88),
    sail=(0.60, 0.74),
    mirror='standard', mirror_size=1.0, mirror_base=(0.66, 1.03, 0.84),
    hidden_wipers=True,
    # faros: angostos, con borde superior pegado al capó y extremo externo en ángulo; LED con guía en L
    headlight=dict(style='assembly', units=[dict(
        top_xz=[(0.37, 0.765), (0.50, 0.768), (0.62, 0.770), (0.72, 0.770), (0.80, 0.765), (0.84, 0.752)],
        bottom_xz=[(0.37, 0.668), (0.50, 0.664), (0.62, 0.660), (0.72, 0.664), (0.79, 0.690), (0.84, 0.728)],
        depth=0.10, round=0.12,
        projectors=[(0.22, 0.48, 0.030), (0.47, 0.50, 0.026)],
        drl=[[(0.02, 0.15), (0.70, 0.12), (0.92, 0.35)], [(0.02, 0.15), (0.02, 0.85)]],
        signal=[[(0.62, 0.85), (0.95, 0.80)]], signal_w=0.010,
        chrome=[[(0.03, 0.92), (0.60, 0.92)]],
        bezels=[([(0.34, 0.10), (0.34, 0.90)], 0.008)])]),
    # parrilla: cuatro barras horizontales cromadas de faro a faro
    grille=dict(
        assembly=True, poly=[(-0.02, 0.765), (0.36, 0.765), (0.375, 0.74), (0.375, 0.65), (0.36, 0.625),
                             (-0.02, 0.625)],
        depth=0.08, frame=dict(w=0.010, d=0.010, mat='chrome'), insert='hbars', count=4, bar=0.010, bar_d=0.02,
        bar_mat='chrome', inset=0.012, mesh_behind=True, pitch=0.030, slats=None),
    intake=dict(
        assembly=True, poly=[(-0.02, 0.395), (0.36, 0.395), (0.46, 0.37), (0.50, 0.32), (0.47, 0.275),
                             (0.40, 0.262), (-0.02, 0.262)],
        depth=0.07, frame=dict(w=0.010, d=0.008, mat='chrome'), insert='honeycomb', pitch=0.026, inset=0.012),
    side_intakes=dict(xz=True, poly=[(0.56, 0.415), (0.76, 0.43), (0.81, 0.40), (0.80, 0.31), (0.72, 0.285),
                                     (0.58, 0.30)], depth=0.05, fins=2),
    fogs=dict(kind='frontc', xz=True, lamps=[((0.69, 0.355), 0.034)]),
    plate_front_z=0.47, chin_z=0.235,
    badge='roundel_plain', badge_size=0.036, badge_front_z=0.695, badge_rear_z=0.935,
    plate_rear=dict(poly=[(-0.275, 0.605), (0.275, 0.605), (0.275, 0.465), (-0.275, 0.465)], depth=0.014),
    handles=[(-0.10, 0.905), (-0.93, 0.925)],
    diffuser_z=0.33,
    antenna_y=-0.98,
)
F.pop('taillights', None)
F.pop('exhaust', None)
# pilotos: dos piezas (guardabarros y tapa del baúl), guía de luz en la parte superior y bloque inferior
F['taillamps'] = [
    dict(top_xz=[(0.685, 0.982), (0.76, 0.980), (0.83, 0.972), (0.875, 0.958), (0.905, 0.935)],
         bottom_xz=[(0.685, 0.853), (0.76, 0.846), (0.83, 0.845), (0.875, 0.852), (0.905, 0.880)],
         depth=0.05, round=0.15,
         pipes=[[(0.05, 0.78), (0.95, 0.70)]], blocks=[[(0.10, 0.42), (0.70, 0.40)]], block_w=0.024,
         signal=[[(0.15, 0.18), (0.70, 0.18)]], signal_w=0.012),
    dict(top_xz=[(0.37, 0.978), (0.48, 0.981), (0.58, 0.982), (0.675, 0.982)],
         bottom_xz=[(0.37, 0.896), (0.48, 0.884), (0.58, 0.868), (0.675, 0.855)],
         depth=0.04, round=0.15,
         pipes=[[(0.05, 0.75), (0.95, 0.72)]], reverse=[[(0.15, 0.28), (0.75, 0.25)]], reverse_w=0.016),
]

# Relieves medidos en la foto (suaves, con radio): canal cóncavo de la tapa del baúl bajo los pilotos,
# zona cóncava bajo la línea baja de las puertas y labio del paragolpes trasero.
D['sculpt'] = [
    dict(op='ridge', space='rear', nmin=0.35, pts=[(0.0, 0.728), (0.40, 0.728), (0.70, 0.735), (0.86, 0.75)],
         h=-0.014, w=(0.042, 0.048), p=1.4, taper=0.10, zrange=(0.66, 0.80)),
    dict(op='ridge', space='side', nmin=0.5, pts=[(1.70, 0.40), (0.9, 0.41), (0.0, 0.42), (-0.9, 0.43),
                                                   (-1.95, 0.45)], h=-0.006, w=(0.04, 0.10), p=1.3, taper=0.25),
]


# ---------------------------------------------------------------------------------------------------------
# Suavizado: las líneas medidas se reemplazan por polinomios de grado bajo por tramos (sin ondas).
def _smooth(D):
    zc = D['zc']
    hood = _fit(zc, 2, 0.95, 2.55)
    cowl = [p for p in zc if 0.82 <= p[0] < 0.95]
    wind = _fit(zc, 2, -0.05, 0.82)
    roof = _fit(zc, 4, -1.25, -0.05)
    rwin = _fit(zc, 2, -1.95, -1.25)
    deck = _fit(zc, 2, -2.60, -1.95)
    D['zc'] = _join(deck, rwin, roof, wind, cowl, hood)
    for k, deg in ((3, 3), (4, 4)):
        D['r'][k] = _fit(D['r'][k], deg, -2.0, 1.70)
    for k, deg in ((2, 3), (3, 2), (4, 2)):
        D['z'][k] = _fit(D['z'][k], deg, -2.0, 1.70)
    z5 = D['z'][5]
    D['z'][5] = _join(_fit(z5, 2, -2.0, 0.70), [p for p in z5 if 0.70 < p[0] < 0.90], _fit(z5, 2, 0.90, 1.70))


_smooth(D)
DESIGN = D
