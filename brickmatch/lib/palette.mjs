// Paleta: piezas y colores que usan los modelos.
//
// Colores: se escriben con el nombre de Rebrickable/BrickLink; el código LDraw
// (para dibujar) y el id Rebrickable (para buscar sets) se resuelven solos por
// nombre al cargar la paleta.
//
// Piezas: cualquier número de pieza que exista en LDraw y Rebrickable se puede
// usar directo ('3001'). Acá solo van las que necesitan algo extra:
//   ld / rb : cuando el número difiere entre LDraw y Rebrickable
//   front   : hacia dónde mira el "frente" de la pieza sin rotar, [dx, dz]
//             (en pendientes, el lado bajo). Permite usar { face: 'S' }.

export const COLOR_NAMES = [
  'Black', 'White', 'Red', 'Dark Red', 'Tan', 'Dark Tan', 'Light Bluish Gray', 'Dark Bluish Gray',
  'Reddish Brown', 'Dark Brown', 'Pearl Gold', 'Green', 'Dark Green', 'Bright Green', 'Lime', 'Sand Green',
  'Olive Green', 'Bright Pink', 'Dark Pink', 'Blue', 'Dark Blue', 'Medium Azure', 'Dark Turquoise',
  'Yellow', 'Orange', 'Bright Light Orange', 'Dark Orange', 'Medium Nougat', 'Flat Silver',
  'Trans-Clear', 'Trans-Light Blue', 'Trans-Dark Blue', 'Trans-Yellow', 'Trans-Orange', 'Trans-Red',
  'Trans-Green', 'Trans-Neon Orange', 'Lavender', 'Magenta', 'Coral', 'Light Aqua', 'Sand Blue',
  'Dark Purple', 'Trans-Dark Pink', 'Medium Blue',
  'Pearl Titanium', 'Dark Azure', 'Bright Light Blue', 'Trans-Black', 'Opal Trans-Clear',
  'Nougat', 'Medium Lavender', 'Blue Violet', 'Yellowish Green', 'Bright Light Yellow', 'Reddish Orange',
];

const S = [0, -1]; // frente local hacia -z
// Piezas con hojas, garras o salientes: se colocan por la celda de su encastre.
const CELL = (h) => ({ min: [-10, 0, -10], max: [10, h, 10] });

export const PARTS = {
  // Pendientes 45°
  '3040b': { front: S }, // 2x1
  '3039': { front: S }, // 2x2
  '3038': { front: S }, // 2x3
  '3037': { front: S }, // 2x4
  // Pendientes 33°
  '4286': { front: S }, // 3x1
  '3298': { front: S }, // 3x2
  '3297': { front: S }, // 3x4
  // Pendientes chicas
  '54200': { front: S }, // "queso" 1x1x2/3
  '85984': { front: S }, // 1x2x2/3
  // Pendiente triple (remate de cumbrera): mismo molde que 3048c
  '15571': { front: S },
  // Ventana 1x2x2: el vidrio va del lado del frente
  '60592': { front: S },
  // Ladrillos con stud lateral: el frente es hacia donde apunta ese stud
  '87087': { front: S },
  '4070': { front: S },
  // Plantas y adornos
  '30176': { box: CELL(24) }, // bambú
  '2417': { box: CELL(8) }, // hojas 6x5
  '2423': { box: CELL(8) }, // hojas 4x3
  '24866': { box: CELL(8) }, // flor de 5 pétalos
  '32607': { box: CELL(8) }, // plate redondo con 3 hojas
  '33291': { box: CELL(8) }, // flor de 4 pétalos
  '15279': { box: { min: [-10, -64, -10], max: [10, 0, 10] } }, // mata de pasto: crece 8 plates hacia arriba
  '15070': { box: CELL(8) }, // plate 1x1 con garra hacia abajo
  '49668': { box: CELL(8), front: S }, // plate 1x1 con diente al frente
  '2540': { box: { min: [-20, 0, -10], max: [20, 8, 10] }, front: S }, // plate 1x2 con manija al frente
  '26047': { box: CELL(8), front: S }, // plate redondo 1x1 con manija
  '30414': { front: S }, // ladrillo 1x4 con 4 studs laterales
  '33909': { front: S }, // plate 2x2 con studs solo atrás: el frente es liso
  '88930': { front: S }, // curva 2x4: baja hacia el frente
  '15068': { front: S }, // curva 2x2
  '85975': { box: CELL(16) }, // cono "fez"
  '33492': { box: CELL(16) }, // cono truncado 1.5
  '28598': { box: { min: [-20, 0, -20], max: [20, 72, 20] } }, // cono dentado 2x2x3 (pino)
  '20482': { box: CELL(8) }, // tile redondo con perno
  '32606': { box: { min: [-10, -16, -10], max: [10, 0, 10] } }, // flor de 7 pétalos
  // Set 71826 y parecidos
  '15672': { box: { min: [-10, 0, -20], max: [10, 8, 20] }, front: S }, // plate 1x2 con rampa: el frente es el lado bajo
  '11476': { box: { min: [-20, 0, -10], max: [20, 8, 10] }, front: S }, // plate 1x2 con clip al frente
  '99207': { box: { min: [-20, 0, -10], max: [20, 8, 10] }, front: S }, // escuadra 1x2 - 2x2 hacia arriba
  '15207': { front: [0, 1] }, // panel 1x4x1: el frente es la pared
  '4865b': { front: [0, 1] }, // panel 1x2x1
  '3660': { front: S }, // pendiente invertida 2x2: el frente es el voladizo
  '70681': { box: { min: [-10, 0, -50], max: [10, 16, 10] }, front: S }, // curva 1x3 de alero: encastra arriba y cuelga 1 plate hacia el frente
  '30136': { box: { min: [-20, 0, -10], max: [20, 24, 10] } }, // ladrillo tronco 1x2
  '64644': { box: CELL(40) }, // catalejo
  '87747': { verified: true }, // garra/cuchilla con barra: LDraw y Rebrickable la nombran distinto
  '11211': { front: S }, // ladrillo 1x2 con 2 studs laterales
  // Set 70751 y parecidos
  shoji: { ld: '60601', rb: '60601pr0001' }, // vidrio 1x2x2 impreso: se dibuja liso
  '3679': { box: { min: [-20, 0, -20], max: [20, 8, 20] } }, // tapa de plato giratorio 2x2
  '3839b': { box: { min: [-20, 0, -10], max: [20, 8, 10] }, front: S }, // plate 1x2 con manijas al frente
  '4738b': { box: { min: [-40, 0, -20], max: [40, 32, 20] } }, // cofre: las asas sobresalen a los lados
  '3957b': { box: { min: [-10, -88, -10], max: [10, 8, 10] } }, // antena
  '3626c': { box: CELL(24) }, // cabeza de minifigura lisa
  '2921': { box: CELL(24), front: S }, // ladrillo 1x1 con manija al frente
  '60897': { box: CELL(8), front: S }, // plate 1x1 con clip vertical al frente
  pantalla: { ld: '57895', rb: '57895pr0007' }, // vidrio 1x4x6 impreso: se dibuja liso
  '62930': { box: { min: [-30, 0, -20], max: [30, 32, 20] } }, // ladrillo de luz 2x3: la lente sobresale
  '41535': { box: { min: [-10, -56, -10], max: [10, 0, 10] } }, // dragón bebé (estatua)
  '90398': { box: { min: [-10, -38, -10], max: [10, 0, 10] } }, // estatuilla
  '3741': { box: CELL(16) }, // tallo de flor (junco)
  '93274': { box: { min: [-40, 0, -10], max: [40, 8, 10] }, front: S }, // escuadra 1x2 - 2x4: la cara con studs cuelga al frente
  '30150': { verified: true }, // cajón con manijas: mismo molde, nombres distintos
  '4218': { ld: '4218b', rb: '4218' }, // persiana de portón: LDraw la llama 4218b
  '87617': { box: { min: [-10, -90, -10], max: [10, 14, 10] }, front: S }, // columna redonda 1x1x4⅓: la manija sale al frente
  '6134': { box: { min: [-20, 0, -10], max: [20, 16, 10] } }, // tapa de bisagra 2x2: se coloca por la fila de la bisagra
  '4510': { box: { min: [-80, 0, -10], max: [80, 8, 10] }, front: S }, // plate 1x8 con riel: el riel sale al frente
  '6232': { box: { min: [-20, 0, -20], max: [20, 24, 20] }, front: [1, 0] }, // ladrillo 2x2 con perno: el frente es el perno
  '3899': { box: CELL(24) }, // taza: el asa sobresale
  '61252': { box: CELL(8), front: S }, // plate 1x1 con clip horizontal al frente
  '63082': { box: { min: [-20, 0, -20], max: [20, 8, 20] }, front: S }, // plate 2x2 con encastre de rótula al frente
  '60478': { box: { min: [-20, 0, -10], max: [20, 8, 10] }, front: [1, 0] }, // plate 1x2 con manija en la punta
  '92280': { box: { min: [-20, 0, -10], max: [20, 8, 10] }, front: [1, 0] }, // plate 1x2 con clip arriba: el frente es la mitad del clip
  '44728': { box: { min: [-20, 0, -10], max: [20, 40, 10] }, front: S }, // escuadra 1x2 - 2x2 hacia abajo: la cara con studs cuelga al frente
  '4600': { box: { min: [-20, 0, -20], max: [20, 10, 20] } }, // plate 2x2 con pernos de rueda a los lados
  // Set 71848 The Temple Bounty y parecidos
  '60470b': { box: { min: [-20, 0, -10], max: [20, 8, 10] }, front: S }, // plate 1x2 con dos clips al frente
  '63868': { box: { min: [-20, 0, -10], max: [20, 8, 10] }, front: [1, 0] }, // plate 1x2 con clip en la punta
  '28621': { box: CELL(24) }, // cabeza de minifigura con stud ventilado (farol)
  '4740': { box: { min: [-20, 0, -20], max: [20, 8, 20] } }, // plato 2x2 invertido
  '99563': { front: S }, // lingote 1x2
  '4287c': { front: S }, // pendiente invertida 3x1 (ménsula): el frente es el voladizo
  '32932': { box: { min: [-40, 0, -10], max: [40, 48, 10] } }, // reja de celosía 1x4x2
  '59900': { box: CELL(24) }, // cono 1x1
  dragon: { ld: '3069b', rb: '3069bpr9910' }, // tile 1x2 con dragón impreso: se dibuja liso
  '18910': { box: { min: [-40, 0, -10], max: [40, 8, 10] }, front: S }, // panel curvo 3x4x3: la caja es solo la barra de arriba; el frente es hacia donde cuelga
  '86876': { front: S }, // ladrillo 1x2 con un stud centrado al costado
  '60593': { front: S }, // ventana 1x2x3
  '38799': { box: CELL(8) }, // platito con stud hueco
  '4460b': { front: S }, // pendiente 75° 2x1x3: el frente es la cara inclinada
  '44375b': { box: { min: [-60, 0, -60], max: [60, 16, 60] } }, // plato 6x6 (pila de la fuente)

  // Piezas del Temple Bounty que la librería LDraw instalada (2023) no trae: se
  // dibujan con una pieza parecida, del mismo tamaño y con los mismos encastres
  // (o con un archivo propio de ldraw-extra/), pero cuentan con su número real.
  '1927': { ld: '2429c01', rb: '1927', proxy: true }, // bisagra 1x4 giratoria
  '2310': { ld: '3665b', rb: '2310', proxy: true, front: S }, // pendiente invertida 2x1
  '2752': { ld: '3747b', rb: '2752', proxy: true, front: S }, // pendiente invertida 3x2
  '3005pr9865': { ld: '3005', rb: '3005pr9865', proxy: true }, // ladrillo 1x1 con bolsitas de té
  '30237b': { ld: '30237', rb: '30237b', proxy: true, box: { min: [-20, 0, -10], max: [20, 24, 10] }, front: S }, // ladrillo 1x2 con clip vertical
  '3069bpr9910': { ld: '3069b', rb: '3069bpr9910', proxy: true }, // tile 1x2 con dragón
  '3069bpr9989': { ld: '3069b', rb: '3069bpr9989', proxy: true }, // tile 1x2 con carta y sello
  '3171': { ld: '92220', rb: '3171', proxy: true }, // garra con clip
  '3386': { ld: '86996', rb: '3386', proxy: true }, // plate 1x1x2/3 medio redondo
  '3484': { ld: '11090', rb: '3484', proxy: true }, // barra 1L con clip
  '3544': { ld: '50305', rb: '3544', proxy: true }, // cuña 8x3 izquierda
  '3545': { ld: '50304', rb: '3545', proxy: true }, // cuña 8x3 derecha
  '3563': { ld: '11477', rb: '3563', proxy: true }, // curva 1x2x2/3
  '3567': { ld: '14769', rb: '3567', proxy: true }, // tile redondo 2x2
  '3573': { ld: '61678', rb: '3573', proxy: true }, // curva 1x4x1 2/3
  '36017': { ld: '18673', rb: '36017', proxy: true }, // empuñadura con cabeza de dragón
  '42195': { ld: '6539', rb: '42195', proxy: true }, // conector anillo Technic
  '4304': { ld: '99206', rb: '4304', proxy: true }, // plate 2x2x2/3 con 2 studs al costado
  '4569': { ld: '3009', rb: '4569', proxy: true }, // pendiente 1x6x1 con corte (se usa como remate)
  '4790b': { ld: '4790', rb: '4790b', proxy: true }, // timón
  '49153': { ld: '2460', rb: '49153', proxy: true }, // tile 2x2 con perno
  '5091': { ld: '3069b', rb: '5091', proxy: true }, // tile 1x2 con muesca
  '5092': { ld: '3069b', rb: '5092', proxy: true },
  '5123': { ld: '11295', rb: '5123', proxy: true }, // fuselaje 6x8
  '5404': { ld: '61409', rb: '5404', proxy: true }, // pendiente 18° 2x1x2/3
  '5405': { ld: '32072', rb: '5405', proxy: true }, // rueda de perillas
  '5532': { ld: '48092', rb: '5532', proxy: true }, // macarrón 5x5 (se dibuja el de 4x4)
  '5654': { ld: '60477', rb: '5654', proxy: true, front: S }, // pendiente 1x4
  '5711': { ld: '41747', rb: '5711', proxy: true }, // cuña curva 6x2 derecha
  '5830': { ld: '41748', rb: '5830', proxy: true }, // cuña curva 6x2 izquierda
  '53923': { ld: '30552', rb: '53923', proxy: true }, // bisagra cilíndrica 1x2
  '57360': { ld: '30553', rb: '57360', proxy: true }, // bisagra cilíndrica 1x2
  '5741': { ld: '32190', rb: '5741', proxy: true }, // carenado Technic
  '5742': { ld: '32191', rb: '5742', proxy: true },
  '5845': { ld: 'bm5845', rb: '5845', proxy: true }, // arco 1x5x3 1/3
  '5904': { ld: '33291', rb: '5904', proxy: true, box: { min: [-10, 0, -10], max: [10, 8, 10] } }, // flor peonía
  '2682': { ld: '6255', rb: '2682', proxy: true, box: { min: [-10, 0, -10], max: [10, 16, 10] } }, // helecho 2x3x2 (en LDraw, 2682 es otra pieza)
  '5903': { ld: '33291', rb: '5903', proxy: true, box: { min: [-10, 0, -10], max: [10, 8, 10] } }, // tulipán (se dibuja la flor 1x1 con pétalos)
  '6901': { ld: '14769', rb: '6901', proxy: true }, // girasol 2x2 (se dibuja un tile redondo 2x2)
  '4367': { ld: '32606', rb: '4367', proxy: true, box: { min: [-10, -16, -10], max: [10, 0, 10] } }, // flor de 7 pétalos con perno (versión nueva de la 32606)
  '5907': { ld: '6091', rb: '5907', proxy: true }, // curva 1x2x1 2/3
  // Set 11372 Autumn Cottage Garden
  '5520': { ld: '1126', rb: '5520', proxy: true }, // tile medio círculo 2x2 (se dibuja el tile 1x2 de puntas redondas)
  '5058': { ld: '2417', rb: '5058', proxy: true }, // hojas apiladas 4x5x1 2/3 (se dibuja la hoja 6x5)
  '51138': { ld: '32125', rb: '51138', proxy: true }, // rotor de 3 aspas con 6 studs
  '41835pr0004': { ld: '41835', rb: '41835pr0004', proxy: true }, // petirrojo (pájaro liso)
  '41835pr0005': { ld: '41835', rb: '41835pr0005', proxy: true }, // trepador (pájaro liso)
  '80679pr0001': { ld: '80679', rb: '80679pr0001', proxy: true }, // ardilla
  '65080pat0001': { ld: '18673', rb: '65080pat0001', proxy: true }, // empuñadura blanca
  '65304': { ld: '32054', rb: '65304', proxy: true }, // perno largo con tope
  '6806': { ld: 'bm6806', rb: '6806', proxy: true }, // curva invertida 2x6
  '68888': { ld: '48723', rb: '68888', proxy: true }, // cubo con 4 barras
  '7052': { ld: '6190', rb: '7052', proxy: true }, // barra curva en U (se dibuja una barra 1x3)
  '7105': { ld: '64647', rb: '7105', proxy: true }, // llama
  '7126': { ld: '49307', rb: '7126', proxy: true }, // curva 1x1
  '7182pat0001': { ld: '59', rb: '7182pat0001', proxy: true }, // espada ancha
  '7229': { ld: '32523', rb: '7229', proxy: true }, // viga Technic 1x3
  '7243pr0003': { ld: '43900', rb: '7243pr0003', proxy: true }, // cabeza de dragón
  '72869': { ld: '11090', rb: '72869', proxy: true }, // soporte de barra con clip
  '73682': { ld: 'bm73682', rb: '73682', proxy: true, box: { min: [-50, 0, -50], max: [10, 16, 10] } }, // esquina de alero curvo: cuelga 1 plate
  '76919': { ld: '87747', rb: '76919', proxy: true }, // aleta dentada
  '76959': { ld: '3660', rb: '76959', proxy: true, front: S }, // pendiente invertida 2x2
  '77844': { ld: 'bm77844', rb: '77844', proxy: true }, // plate esquina 3x3
  '79180': { ld: '11215', rb: '79180', proxy: true }, // escuadra 5x2
  '79491': { ld: '2420', rb: '79491', proxy: true }, // plate redondo esquina 2x2
  '79743': { ld: '33051', rb: '79743', proxy: true }, // cupcake
  '79811': { ld: '98369', rb: '79811', proxy: true }, // cuchilla
  '85984pr0002': { ld: '85984', rb: '85984pr0002', proxy: true, front: S }, // pendiente 1x2 impresa
  '92338': { ld: '92338-f1', rb: '92338', proxy: true }, // cadena 6L
  '93058b': { ld: '98138', rb: '93058b', proxy: true }, // shuriken
  '98138pr0121': { ld: '98138', rb: '98138pr0121', proxy: true }, // tile redondo waffle
  '98138pr0274': { ld: '98138', rb: '98138pr0274', proxy: true }, // tile redondo sushi
  '113944': { ld: 'bm113944', rb: '113944', proxy: true }, // vela 17x28
  '113945': { ld: 'bm113945', rb: '113945', proxy: true }, // vela 12x16
  '113946': { ld: 'bm113945', rb: '113946', proxy: true },
  '113947': { ld: 'bm113947', rb: '113947', proxy: true }, // vela 13x13
  '113948': { ld: 'bm113947', rb: '113948', proxy: true },
  // Minifiguras del Bounty: cuerpo, piernas y cabezas impresas se dibujan lisas.
  '28621pr3996': { ld: '28621', rb: '28621pr3996', proxy: true, box: CELL(24) },
  '28621pr9714': { ld: '28621', rb: '28621pr9714', proxy: true, box: CELL(24) },
  '28621pr9756': { ld: '28621', rb: '28621pr9756', proxy: true, box: CELL(24) },
  '3626cpr0412': { ld: '3626c', rb: '3626cpr0412', proxy: true, box: CELL(24) },
  '3626cpr2258': { ld: '3626c', rb: '3626cpr2258', proxy: true, box: CELL(24) },
  '3626cpr9888': { ld: '3626c', rb: '3626cpr9888', proxy: true, box: CELL(24) },
  '25378': { ld: '20595', rb: '25378', proxy: true }, // pelo
  '25379': { ld: '20597', rb: '25379', proxy: true },
  '5311': { ld: '13251', rb: '5311', proxy: true },
  '76917pat0001': { ld: '30114', rb: '76917pat0001', proxy: true },
  '5987': { ld: '30167', rb: '5987', proxy: true }, // sombrero ala ancha
  '5988': { ld: '93059', rb: '5988', proxy: true }, // sombrero ronin
  '5501': { ld: '30174', rb: '5501', proxy: true }, // hombrera con vaina
  '7104pat0001': { ld: '11438', rb: '7104pat0001', proxy: true }, // hombreras con dragón
  '36036pr0083': { ld: '36036', rb: '36036pr0083', proxy: true }, // cadera con túnica
  '970c03pr0066': { ld: '3815c01', rb: '970c03pr0066', proxy: true }, // piernas
  '970c05pr0013': { ld: '3815c01', rb: '970c05pr0013', proxy: true },
  '970c10pr0004': { ld: '3815c01', rb: '970c10pr0004', proxy: true },
  '970c27pr0034': { ld: '3815c01', rb: '970c27pr0034', proxy: true },
  '970c75pr0018': { ld: '3815c01', rb: '970c75pr0018', proxy: true },
  '973c01h03pr0006': { ld: '973c01', rb: '973c01h03pr0006', proxy: true }, // torsos
  '973c27h03pr0020': { ld: '973c01', rb: '973c27h03pr0020', proxy: true },
  '973c35h03pr0005': { ld: '973c01', rb: '973c35h03pr0005', proxy: true },
  '973c75h03pr0005': { ld: '973c01', rb: '973c75h03pr0005', proxy: true },
  '973c75h03pr0006': { ld: '973c01', rb: '973c75h03pr0006', proxy: true },
  '973e140pr0001': { ld: '973c01', rb: '973e140pr0001', proxy: true },
};

// Esquinas de techo (3675, 3045): rot según qué esquina del techo ocupan.
export const CORNER = { SE: 0, SW: 1, NW: 2, NE: 3 };

// Colores cuyo nombre en LDraw no coincide con el de Rebrickable: código LDraw a mano.
// Colores que LDraw (2023) no trae o nombra distinto: el más parecido. El visor
// usa el color de Rebrickable; esto es solo para los archivos .ldr.
const LD_CODE = { 'Flat Silver': 179, 'Dark Purple': 85, 'Pearl Titanium': 87, 'Reddish Orange': 366 };

const norm = (s) => s.toLowerCase().replace(/grey/g, 'gray').replace(/[^a-z0-9]/g, '');

// Resuelve la paleta contra la librería LDraw y el catálogo Rebrickable.
export function resolvePalette(lib, catalog) {
  const ldByName = new Map();
  for (const c of lib.colors().values()) ldByName.set(norm(c.name), c);
  const rbByName = new Map(catalog.colors.map((c) => [norm(c.name), c]));
  const colors = {};
  for (const name of COLOR_NAMES) {
    const ld = LD_CODE[name] !== undefined ? lib.colors().get(LD_CODE[name]) : ldByName.get(norm(name));
    const rb = rbByName.get(norm(name));
    if (!ld || !rb) throw new Error(`Color "${name}": ${ld ? '' : 'no está en LDraw '}${rb ? '' : 'no está en Rebrickable'}`);
    colors[name] = { ld: ld.code, rb: rb.id, rgb: `#${rb.rgb}`, trans: !!rb.is_trans, finish: ld.finish, alpha: ld.alpha };
  }
  const parts = {};
  for (const [name, def] of Object.entries(PARTS)) parts[name] = { ld: name, rb: name, ...def };
  return { colors, parts };
}
