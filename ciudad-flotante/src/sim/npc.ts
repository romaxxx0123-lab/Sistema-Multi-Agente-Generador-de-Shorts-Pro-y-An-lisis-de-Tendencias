/**
 * [AGENTE sim-life] HABITANTES AUTÓNOMOS (docs/SISTEMAS.md §11).
 *
 * Cada habitante tiene necesidades (hambre, sed, energía, salud) y ánimo, y elige qué hacer con
 * una lista de prioridades que se reevalúa cada ~10 min o al acabar la tarea:
 *   1. expedición (la gestiona events.ts) · 2. incendio (como mucho dos por fuego: con cubos del
 *   almacén, que llenan en la borda; sin cubos lo sofocan a mano, muy despacio) · 3. tormenta a la
 *   intemperie → a cubierto · 4. dormir (de noche o agotado) en su cama; agotado pero con sed o
 *   hambre urgentes, primero bebe o come · 5. comer de los almacenes en una mesa · 6. beber del
 *   depósito · 7. trabajar según el puesto (8–20 h) · 8. ocio.
 * Las emergencias (fuego, tormenta, discusión, balsa de náufragos) se comprueban cada minuto y se
 * adelantan a lo que estén haciendo.
 *
 * Movimiento: rutas A* con `sim.nav.findPath` cacheadas en `npc.path` (solo se replanifican si la
 * ruta falla, si el barco cambia o si se atascan), 1,4 m por minuto de juego, con altura del suelo y
 * de las rampas sacada de la propia rejilla de navegación, y tiempos límite para no quedarse
 * atrapados. `yaw = atan2(−dx, −dz)` según la dirección de la marcha (o mirando a lo que usan). Para
 * que no busquen ruta todos a la vez, cada uno se despierta con su propio desfase (`npcWakeHour`) y,
 * si en un paso ya se han buscado `PATH_SEARCHES_PER_TICK` rutas, las decisiones que no corren prisa
 * esperan al paso siguiente.
 *
 * Trabajo real: el cocinero encola recetas pagando SOLO con los almacenes y alimenta el fogón; el
 * jardinero siembra, cosecha y quita plagas; el mecánico repara con repuestos del almacén y recarga
 * los generadores; el pescador pesca desde la borda; el recolector rescata restos con el gancho; los
 * demás ayudan en las obras (actividad 'building' + `task.targetModuleId`, que construction.ts cuenta).
 *
 * Supervivencia coherente: la comida y el agua se buscan solo donde se puede llegar (si la favorita
 * está en un almacén aislado, se toma la siguiente, y la queja lo dice); si la despensa no llega,
 * quien no tenga nada que hacer pesca (y con hambre y la despensa vacía, antes que nada); el
 * pescado crudo se asa en el fogón antes de comerlo; si los
 * depósitos se secan, destilan agua de mar (cubo del almacén → borda → fogón, o fabrican un cubo);
 * con los almacenes llenos dejan de pescar y rescatar y lo dicen. Una balsa de náufragos se avisa a
 * voces y, si el jugador no la engancha a tiempo, acude quien sea valiente. Un habitante grave deja una
 * entrada de peligro en el diario. Nadie se planta encima de otro (`PERSONAL_SPACE`), y quien cocina
 * lo hace a un lado del fogón, dejando libre su punto de uso al jugador.
 *
 * Enfermedad: solo se cura con tratamiento (botiquín, enfermería o guardando cama); sin él la salud
 * cae y puede contagiarse a quien esté al lado. Rasgos y puestos concuerdan con el género del nombre
 * (`NAME_GENDER`, `npcTraitName`, `npcRoleName`).
 *
 * Relaciones (docs/SISTEMAS.md §16): afinidad simétrica −100..100 por pareja (`npc.relations`).
 * Cada pareja tiene su química (`npcChemistry`: sus caracteres y algo personal). Charlar la sube
 * (más si congenian) o, de mal humor, si chocan o si ya hay roces, la baja; compartir mesa y sala
 * común acerca hasta «se llevan bien» (la amistad se hace charlando) o, si no congenian, deja roces;
 * discutir la baja (events.ts). Cuanto más alta (o baja), menos se mueve. Amigos (≥ 40): ánimo al
 * estar juntos y luto si uno muere; rivales (≤ −40): ánimo negativo cerca y más discusiones. Sin trato
 * se enfría (1 punto por día; los roces, 0,5). `npcRelations` para la UI.
 *
 * Sala común: en su rato libre prefieren ir allí (sofá, leer o jugar a la mesa de juegos con quien
 * se apunte); el ánimo lo nota según su confort (`moduleStat`, igual que camarotes, dormitorios y
 * comedor). Módulos nuevos: el cocinero lleva al ahumadero el pescado crudo que sobra; las bandejas
 * del vivero, la grúa y el ahumadero se vacían en el almacén; el mecánico repara también vivero,
 * grúa y radar.
 *
 * Estado transitorio (no se guarda; se reconstruye al cargar): próxima decisión, recuerdos cortos
 * para el ánimo (última comida caliente, comedor, charla, sala común, luto), control de atascos y la
 * máscara de zonas alcanzables de la rejilla. Todo el azar sale de `sim.rng`.
 */
import { clamp } from '../core/math';
import { ITEMS } from '../data/items';
import { moduleDef } from '../data/modules';
import { NPC_NAMES, ROLES, TRAITS, type TraitDef } from '../data/names';
import { RECIPES } from '../data/recipes';
import { bedProp } from './actions';
import { HOOK_RANGE, SHIP_ORIGIN_X, WATER_PER_DRINK } from './constants';
import { expansionWorkPoint, REPAIR_THRESHOLD, repair, repairInfo } from './construction';
import { COLLECT_RANGE, driftSpeed, fishingMultiplier, hullBounds, rollCatch } from './debris';
import { activeEvent, burningModules, discussionOf, distanceToModule, isBreakdownTarget, mediateDiscussion, moduleLabel, npcCollectDebris, onFishCaught, onNpcCured, onNpcDied, startEvent } from './events';
import { depositToStorage, findModule, itemName, payInventories, pruneCrates, spawnCrate, storageModules } from './helpers';
import { addItem, countIn, countItem, missingFor, removeItem, spaceFor, takeFromSlot } from './inventory';
import { moduleDisplayName, moduleStat } from './moduleStats';
import { NAV_RES, type NavGrid, type NavPoint } from './nav';
import { bedComfortBonus, healingBedMults } from './needs';
import { makeNpc } from './newGame';
import { cellAtPoint, cellCenter, levelOfY, levelY, moduleCells, moduleCenter, type PropInstance } from './ship';
import type { ActionResult, NpcTalk, Simulation } from './Simulation';
import { harvest, plant, queueCraft, tendPlot, waitsForPlayer } from './stations';
import { hourOf, minuteOfDay } from './time';
import { PAGES_TO_REVEAL } from '../data/story';
import { askLine, CALLOUT, tutorialCallout } from './tutorial';
import type { ActiveEvent, Inventory, ItemId, ItemStack, LooseCrate, ModuleInstance, NpcActivity, NpcRole, NpcState, Vec3 } from './types';
import { currentDemand, fuelMinutes, isConsumer, moduleHasSky } from './utilities';

/* ------------------------------------------------------------------ */
/* Parámetros de equilibrio                                            */
/* ------------------------------------------------------------------ */

/** Velocidad al andar (m por minuto de juego). */
export const NPC_WALK_SPEED = 1.4;
export const NPC_RATES = {
  hungerPerHour: 5,
  thirstPerHour: 7,
  energyPerHour: 4.5,
  sleepBedPerHour: 14,
  sleepFloorPerHour: 8,
  starvingDamagePerHour: 6,
  /** Una enfermedad sin tratar (sin botiquín, enfermería ni cama) deja la salud baja en un día. */
  sickDamagePerHour: 2.5,
  fireDamagePerHour: 10,
  /**
   * Recuperación de salud bien comido y bebido (×1,5 durmiendo; en la camilla de una enfermería con
   * energía, ×3 × el `healMult` de su mejora, como el jugador: `healingBedMults`).
   */
  regenPerHour: 2,
  moodPerHour: 4,
};
/** Cada cuánto se reevalúan las prioridades (min). */
export const DECIDE_EVERY = 10;
/** Horas de comida (con hambre < 75 se sientan a comer). */
export const MEAL_HOURS = [8, 14, 20];
export const WORK_FROM = 8;
export const WORK_TO = 20;
export const NIGHT_FROM = 22;
export const DEFAULT_WAKE_HOUR = 6;
/**
 * Cada habitante se despierta con un desfase propio de 0 a estos minutos (fijo, sin azar): no se
 * levanta toda la tripulación en el mismo instante (ni busca ruta a la vez).
 */
export const WAKE_SPREAD_MIN = 25;
/** Búsquedas de ruta por paso a partir de las que las decisiones que no corren prisa esperan al siguiente. */
export const PATH_SEARCHES_PER_TICK = 4;
/** Minutos que dura un bocadillo de texto. */
export const SAY_MINUTES = 6;
/** Enfriamiento de las quejas de cada habitante (min). */
export const COMPLAINT_COOLDOWN = 240;
/** Habitantes como máximo apagando el mismo fuego. */
export const MAX_FIREFIGHTERS = 2;
/**
 * Fuego que sofoca cada habitante por minuto SIN cubo (mantas, pisotones; × valentía): poco. Con
 * cubos van a la borda a llenarlos y apagan `NPC_BUCKET_EXTINGUISH` por viaje.
 */
export const FIREFIGHT_RATE = 0.8;
/** Lo que apaga un cubo de agua de mar arrojado por un habitante (el del jugador, en events.ts). */
export const NPC_BUCKET_EXTINGUISH = 20;
/** Distancia (m) a las celdas del módulo desde la que se lucha contra el fuego. */
export const FIRE_REACH = 3;
/** Comer en la mesa (min). */
export const EAT_MINUTES = 20;
/** Probabilidad de que comente lo que come. */
export const EAT_TALK_CHANCE = 0.35;
export const DRINK_MINUTES = 2;
/** Sed que quita un litro de agua. */
export const DRINK_THIRST = 40;
/** Ayudantes como máximo en la misma obra. */
export const MAX_BUILDERS = 3;
/** Comida "lista" que el cocinero intenta tener en los almacenes, por habitante. */
const FOOD_STOCK_PER_NPC = 2;
/** Botellas de agua que el cocinero reserva (no las usa para cocinar). */
const WATER_BOTTLE_RESERVE = 2;
/** Probabilidad de ponerse enfermo al comer pescado crudo. */
const RAW_FISH_SICK = 0.3;
/**
 * Probabilidad por hora de curarse de una enfermedad. Solo se cura con tratamiento: en una camilla
 * de la enfermería (unas 4 h de media), guardando cama (unas 12 h) o con un botiquín (al instante).
 * Andando por ahí (sin cama, o sin parar de trabajar) no se cura: pierde salud hasta que alguien le
 * atienda.
 */
const CURE_PER_HOUR_INFIRMARY = 0.25;
/** Guardando reposo en una cama normal (unas 12 h de media). */
const CURE_PER_HOUR_RESTING = 0.08;
/** En cama (o en la camilla) la enfermedad hace menos daño que andando por ahí. */
const SICK_DAMAGE_RESTING = 0.4;
/** Probabilidad por hora de contagiar a cada habitante que esté cerca (o duerma en la misma habitación). */
export const CONTAGION_PER_HOUR = 0.03;
/** Distancia (m) a la que se contagia la enfermedad. */
const CONTAGION_RANGE = 2.5;
/** Salud a partir de la que se cura una herida. */
const INJURY_HEALED_AT = 90;
/**
 * Raciones (comida lista + pescado crudo + hortalizas) por habitante por debajo de las cuales
 * quien no tenga nada que hacer en su puesto se pone a pescar.
 */
export const SUBSISTENCE_STOCK_PER_NPC = 3;
/** Ánimo que pierden los que no discuten mientras dura una discusión a bordo. */
export const DISCUSSION_MOOD_SPILL = 3;
/** Salud por debajo de la que se avisa en el diario de que un habitante está grave. */
export const GRAVE_HEALTH = 35;
/** La alerta de "grave" se rearma al recuperar esta salud. */
const GRAVE_REARM = 55;

/** Comida por orden de preferencia (los habitantes toman la mejor disponible). */
export const FOOD_PREFERENCE: readonly ItemId[] = ['guiso', 'sopa', 'pescado_asado', 'pescado_ahumado', 'conserva', 'fruta', 'hortaliza', 'pescado_crudo'];
const COOKED_FOOD = new Set(['guiso', 'sopa', 'pescado_asado']);
const READY_FOOD = ['guiso', 'sopa', 'pescado_asado', 'pescado_ahumado', 'conserva', 'fruta'];

/* Relaciones entre habitantes (afinidad −100..100 por pareja, simétrica, en `npc.relations`) */
/** Desde aquí son amigos; hasta aquí, rivales que no se soportan. */
export const FRIEND_AT = 40;
export const RIVAL_AT = -40;
/** Por encima, «se llevan bien»; por debajo, «roces». */
export const GOOD_AT = 15;
export const BAD_AT = -15;
/** Afinidad que da una buena charla (con un hablador, algo más). */
export const CHAT_RELATION = 5;
export const CHAT_TALKER_BONUS = 2;
/** Una charla de mal humor o con alguien con quien hay roces puede acabar mal. */
export const CHAT_FRICTION = -4;
/** Compartir mesa en una comida y un rato juntos en la sala común. */
export const MEAL_RELATION = 2;
export const LOUNGE_RELATION = 3;
/** Sin trato, la afinidad vuelve poco a poco a cero (puntos por día)… */
export const RELATION_DECAY_PER_DAY = 1;
/** …y los roces se olvidan más despacio que las simpatías. */
export const RELATION_DECAY_NEG_PER_DAY = 0.5;
/**
 * Compartir mesa o sala común acerca hasta «se llevan bien», no más (cada vez suma menos, y nada
 * al llegar a este valor): la amistad se hace charlando y depende de la química de la pareja.
 */
export const MEAL_RELATION_CAP = 30;
export const LOUNGE_RELATION_CAP = 40;
/** Una misma pareja suma en la sala común como mucho una vez cada tanto (min de juego). */
export const LOUNGE_PAIR_COOLDOWN = 8 * 60;
/** Roce de la convivencia: compartir mesa o sala con quien no congenia (o de mal humor). */
export const DAILY_FRICTION = -3;
/** Apagar un fuego codo con codo une, también a quien se lleva mal. */
export const CRISIS_RELATION = 6;
/** Juntos: mismo nivel y a menos de esta distancia (m), los dos despiertos. */
export const TOGETHER_RANGE = 8;
/** Ánimo por tener cerca a un amigo (o a varios) y por tener cerca a un rival. */
export const FRIEND_MOOD = 4;
export const FRIENDS_MOOD = 6;
export const RIVAL_MOOD = -5;
/** Pena extra (ánimo) al morir un amigo, y luto que se nota en el ánimo durante un tiempo. */
export const FRIEND_GRIEF = 15;
export const GRIEF_MOOD = -8;
export const GRIEF_HOURS = 48;

/* Sala común */
/** Plazas del sofá: desplazamiento a lo largo del mueble (x local, m) y hacia su frente. */
export const SOFA_SEATS: readonly number[] = [-0.55, 0.55];
export const SOFA_SEAT_FORWARD = 0.1;
/**
 * Puestos alrededor de la mesa de juegos: se prueban `GAME_DIRECTIONS` direcciones a `GAME_REACH` m
 * de su centro y se quedan hasta `GAME_SPOTS` alcanzables, separados al menos `GAME_SPACING` m (las
 * paredes o el sofá pueden tapar algún lado).
 */
export const GAME_SPOTS = 4;
export const GAME_DIRECTIONS = 8;
export const GAME_REACH = 1.05;
export const GAME_SPACING = 0.9;
/** El rato en la sala común se nota en el ánimo durante estas horas: 2 puntos por punto de confort. */
export const LOUNGE_MOOD_HOURS = 6;
export const COMFORT_MOOD = 2;

/* Módulos de producción */
/** Pescado crudo de una tanda del ahumadero y el que el cocinero reserva para el fogón. */
export const SMOKE_KEEP_RAW = 2;
/** Tandas en cola como mucho en el ahumadero. */
export const SMOKE_QUEUE_MAX = 2;
/** Módulos con bandeja de producción que alguien vacía al almacén, y el puesto al que le toca. */
export const TRAY_MODULES: Readonly<Record<string, NpcRole>> = { vivero: 'pescador', grua: 'recolector', ahumadero: 'cocinero' };
/** Unidades en la bandeja a partir de las que quien tiene el puesto la vacía (el resto, si no hay nada mejor). */
export const TRAY_PICKUP_UNITS = 3;

/** Prioridades de las tareas. */
const PRIO = {
  expedicion: 200,
  apagar: 100,
  refugio: 90,
  discutir: 85,
  dormirAgotado: 80,
  beberUrgente: 75,
  balsa: 72,
  comerUrgente: 70,
  urgente: 65,
  dormir: 60,
  descansar: 55,
  beber: 50,
  comer: 45,
  trabajar: 30,
  construir: 28,
  /** Trabajo de relleno (pescar para llenar la despensa cuando su puesto no da para más). */
  relleno: 20,
  ocio: 10,
};

type TaskKind =
  | 'dormir'
  | 'descansar'
  | 'comer'
  | 'beber'
  | 'trabajar'
  | 'construir'
  | 'apagar'
  | 'refugio'
  | 'ocio'
  | 'charlar'
  | 'discutir'
  | 'partir'
  | 'expedicion';

/** Plazo "sin límite" (finito: `Infinity` no sobrevive a JSON). */
const NO_DEADLINE = 1e12;

/** Datos de la tarea en curso (en `npc.task.data`, serializables). */
interface TaskData {
  phase: 'go' | 'act';
  prio: number;
  /** Límite para llegar al destino (min de juego). */
  deadline: number;
  job?: string;
  stage?: string;
  /** Pista de animación para la vista ('cocinar', 'cultivar', 'reparar', 'pescar', 'gancho'…). */
  anim?: string;
  /** Hacia dónde mira al llegar. */
  faceYaw?: number;
  [k: string]: unknown;
}

const fail = (msg: string): ActionResult => ({ ok: false, msg });

/* ------------------------------------------------------------------ */
/* Frases                                                              */
/* ------------------------------------------------------------------ */

const LINES = {
  greetMorning: ['¡Buenos días, grumete!', 'Buen día, ¿has dormido bien?', '¡Mañana nueva, faena nueva!', '¡Arriba, que el mar no espera!'],
  greetAfternoon: ['¡Buenas tardes!', '¿Qué tal la jornada?', 'Buen viento hoy, ¿eh?'],
  greetNight: ['Buenas noches…', 'Es tarde, ¿no tienes sueño?', '¡Que sueñes con peces!'],
  greetGrumpy: ['Hmm… hola.', 'Hoy no es mi día…', 'Perdona, ando de bajón.', 'Ya, ya… hola.'],
  work: {
    cocinero: ['Esto huele de maravilla.', '¡Un poco más de sal!', 'La sopa no se hace sola.', 'Que nadie toque mi cucharón.', 'A fuego lento, como debe ser.'],
    jardinero: ['Crecen a buen ritmo.', 'Un poco de agua y luz, no piden más.', 'Estas hojas tienen buena pinta.', 'Hay que quitar estas malas hierbas.'],
    mecanico: ['Una vuelta más a esta tuerca…', 'Este trasto aguanta lo que le echen.', 'Si suena así, es que funciona.', 'Grasa, paciencia y una buena llave.'],
    pescador: ['¡Hoy pican que da gusto!', 'Paciencia… paciencia…', '¡Ese era grande! Bueno, casi.', 'El mar da de comer a quien sabe esperar.'],
    recolector: ['¡Allá va el gancho!', 'Todo lo que flota sirve para algo.', 'Madera buena, madera seca.', '¡Lo tengo!'],
    libre: ['¿En qué echo una mano?', 'Aquí estoy para lo que haga falta.'],
  } as Record<NpcRole, string[]>,
  build: ['¡Esto va tomando forma!', 'Pásame esos clavos.', 'Un tablón más y listo.', 'Quedará precioso, ya verás.'],
  leisure: ['Qué tranquilo está el mar.', '¿Has visto esas gaviotas?', 'Echo de menos tierra firme… a veces.', 'Este barco empieza a parecer un hogar.', 'Me gusta el olor a salitre.'],
  chat: ['¿Te acuerdas del puerto?', 'Dicen que más allá hay un faro que nadie construyó.', 'Mañana quiero pescar en la proa.', '¡Ja, ja! ¡No me digas!', '¿Y qué pasó después?', 'Mi abuela decía que el mar no perdona.'],
  stormFear: ['¡Vamos a hundirnos!', 'No soporto este vaivén…', 'Que pare ya, por favor…'],
  storm: ['Menuda tormenta.', 'Agarraos fuerte.', 'Esto amainará pronto.'],
  fireAlarm: ['¡Fuego! ¡Fuego en {lugar}!', '¡Rápido, cubos de agua! ¡Arde {lugar}!'],
  firefight: ['¡Más agua aquí!', '¡No dejéis que se extienda!', '¡Ya casi está!'],
  fireOut: ['¡Apagado!', 'Uf… por poco.', 'Ya está, ya está.'],
  hungry: ['Me suenan las tripas…', 'No queda nada que llevarse a la boca.'],
  thirsty: ['Tengo la garganta seca.', '¿No queda agua en los depósitos?'],
  sick: ['Me arde la frente…', 'No me encuentro bien.', 'Necesito tumbarme un rato.'],
  injured: ['Ay, la pierna…', 'Necesito descansar un poco.'],
  argue: ['¡Siempre igual contigo!', '¡Eso no es justo!', '¡Déjame en paz!', '¿Y tú qué sabrás?', '¡No pienso ceder!'],
  depart: ['¡Allá vamos!', '¡Volveremos cargados!', 'A ver qué encontramos.'],
  back: ['¡Hemos vuelto!', '¡Qué viaje! Traemos de todo.', 'Ya echaba de menos el barco.'],
  rescued: ['¡Gracias por sacarme del agua!', 'Creí que no lo contaba…', '¡Tierra firme! Bueno, casi.'],
  raftAlert: ['¡Náufragos por {lado}! ¡Una balsa!', '¡Mirad a {lado}! ¡Hay gente en esa balsa!', '¡Una balsa por {lado}! ¡Que alguien coja el gancho!'],
  raftEscaping: ['¡Que se nos escapa la balsa!', '¡No podemos dejarlos ahí! ¡Voy yo!'],
  /** A pescar con la despensa vacía (y hambre). */
  hungryFish: ['Si no hay comida, habrá que pescarla.', 'Con la tripa vacía no se piensa: a por peces.', 'La despensa está vacía… voy a echar la caña.'],
  /** A pescar de relleno: queda comida, pero poca para tantos. */
  lowFoodFish: ['Queda poca comida para tantos: voy a pescar un rato.', 'La despensa anda justa; unos peces no le vendrán mal.', 'Mejor pescar ahora que lamentarlo luego.', 'Voy a echar la caña, que somos muchas bocas.'],
  grave: {
    hambre: ['Me fallan las fuerzas…', 'No… no aguanto más sin comer…'],
    sed: ['Agua… por favor…', 'Tengo la boca como el esparto…'],
    enfermedad: ['Me arde todo el cuerpo…', 'Creo que esto no se me pasa solo…'],
    fuego: ['¡Me quemo!', '¡Ay, las manos!'],
    heridas: ['Me duele muchísimo…', 'Necesito ayuda…'],
  } as Record<string, string[]>,
  /** Al comer (o al aceptar comida del jugador), según lo que come. */
  eat: {
    guiso: ['¡Qué guiso más rico!', 'Este guiso resucita a un muerto.', 'Un guiso así no se come todos los días.', '¿Queda más guiso?'],
    sopa: ['Una sopa caliente, qué lujo.', 'Nada como una sopa para entrar en calor.', 'Esta sopa sabe a hogar.', 'Calentita, como debe ser.'],
    pescado_asado: ['Pescado a la brasa, como en casa.', 'Recién asado, así da gusto.', 'Qué bien huele este pescado.', 'Con un poco de limón sería perfecto.'],
    conserva: ['Lata otra vez… en fin.', 'Las latas no fallan, pero cansan.', 'Al menos llena la tripa.', 'Echo de menos algo recién hecho.'],
    fruta: ['¡Qué fruta más dulce!', 'Fruta fresca en alta mar, quién lo diría.', 'Esto sí que es un capricho.'],
    hortaliza: ['Verdura cruda… algo es algo.', 'Cruje, por lo menos.', 'Mejor cocinada, pero bueno.'],
    pescado_crudo: ['Crudo… no es lo ideal.', 'Espero no arrepentirme de esto.', 'Sin fuego no hay otra.'],
    pescado_ahumado: ['Ahumado y salado, como en los puertos de antes.', 'El ahumadero vale su peso en oro.', 'Me va a dar sed, pero qué rico.', 'Este punto de humo está perfecto.'],
  } as Record<string, string[]>,
  /** Con un amigo ({nombre}). */
  friendChat: ['¡Contigo da gusto charlar, {nombre}!', '{nombre}, eres de lo mejor de este barco.', '¿Te acuerdas, {nombre}, de aquella tormenta?', '¡Ja, ja! {nombre}, no cambies nunca.'],
  /** Una charla que acaba mal. */
  friction: ['Bah, contigo no se puede hablar.', 'Mejor lo dejamos aquí.', 'Siempre tienes que llevar razón, ¿eh?', 'Ya estamos otra vez…', 'No me interrumpas, que no he terminado.'],
  /** Roces de la convivencia: en la mesa y en la sala común. */
  mealFriction: ['¿Tienes que hacer tanto ruido al comer?', 'Esa ración la había apartado yo.', 'Siempre te sirves el primero, ¿eh?', 'Podrías dejar algo para los demás.'],
  loungeFriction: ['¡Eso ha sido trampa!', 'Siempre te quedas con el mejor sitio.', '¿Puedes dejar de tararear?', 'Ya no juego más contigo.'],
  /** Pensando en su amigo o su rival ({amigo} / {rival}). */
  aboutFriend: ['Luego le cuento esto a {amigo}.', 'A ver si {amigo} se viene un rato a charlar.', 'Menos mal que está {amigo} a bordo.'],
  aboutRival: ['Mientras {rival} no me hable, todo irá bien.', '¿Has visto lo que ha hecho {rival}? Típico.', 'Con {rival} cerca no hay quien esté tranquilo.'],
  /** Sala común. */
  sofa: ['Qué cómodo es este sofá.', 'Aquí se está de maravilla.', 'Cinco minutos más y me levanto.'],
  read: ['Este libro está lleno de mapas antiguos.', 'Escucha esto: «El mar no tiene caminos, solo estelas».', 'Una novela de piratas, ¡qué emoción!'],
  game: ['¡Te toca!', '¡Dominó!', 'Esta mano es mía.', '¿Otra partida?', 'No hagas trampas, que te veo.'],
  solitaire: ['Un solitario, mientras alguien se anima.', '¿Nadie se apunta a una partida?'],
  smoke: ['Al humo con ellos: mañana tendremos ahumado.', 'Un poco de leña y paciencia.', 'El ahumado aguanta lo que le echen.'],
  newcomer: ['¡Qué ganas tenía de conocer vuestro barco!', 'Llevo años viendo llegar barcos-hogar. Hoy me subo a uno.', 'Contad conmigo para lo que haga falta.'],
  trait: {
    grunon: ['Siempre me toca lo peor.', 'Este barco cruje… pero es nuestro.', 'En mis tiempos esto se hacía mejor.'],
    optimista: ['¡Hoy va a ser un gran día!', 'Saldremos de esta, seguro.', '¡Qué suerte tenemos de estar aquí!'],
    hablador: ['¿Sabías que las ballenas cantan?', 'Te cuento una cosa…', '¡Qué ganas tenía de charlar!'],
    miedoso: ['¿Has oído eso?', 'No me gusta nada este oleaje.'],
    valiente: ['Si hay jaleo, aquí estoy.', 'Que venga lo que tenga que venir.'],
    dormilon: ['Qué sueño tengo…', 'Una siestecita no vendría mal.'],
    gloton: ['¿Qué hay de comer hoy?', 'Huele a guiso… ¿o lo he soñado?'],
    madrugador: ['A quien madruga…', 'El amanecer en el mar no tiene precio.'],
    trabajador: ['Manos a la obra.', 'Hay mucho que hacer.'],
  } as Record<string, string[]>,
};

/* ------------------------------------------------------------------ */
/* Memoria transitoria                                                 */
/* ------------------------------------------------------------------ */

interface NpcMemo {
  nextDecideAt: number;
  emergencyAt: number;
  ateCookedAt: number;
  comedorAt: number;
  /** Confort del comedor donde comió por última vez. */
  comedorComfort: number;
  /** Último rato en la sala común y su confort. */
  loungeAt: number;
  loungeComfort: number;
  /** Último rato juntos en la sala común con cada compañero (para no sumar afinidad sin parar). */
  loungeWith: Record<string, number>;
  /** Luto por un amigo muerto (nombre, género y hasta cuándo se nota en el ánimo). */
  grief: { name: string; female: boolean; until: number } | null;
  chatAt: number;
  greetAt: number;
  chatterAt: number;
  lastMealAt: number;
  /** Lo último que dijo al comer (para no repetirlo). */
  lastEatLine: string;
  progressAt: number;
  progressDist: number;
  /** Puntos de ruta que quedaban en la última medición (al consumir uno se reinicia la medida). */
  progressLeft: number;
  replans: number;
  lastHarm: string;
  /** Ya se avisó en el diario de que está grave (se rearma al recuperarse). */
  graveWarned: boolean;
  /**
   * Pesca: minutos efectivos acumulados con la caña y los que hacen falta para la próxima captura
   * (45–75). Se conservan entre sesiones: una sesión interrumpida no pierde lo pescado.
   */
  fishWork: number;
  fishNeed: number;
  /** Tarea → no reintentar hasta este minuto (tras un fallo o un enfriamiento). */
  blocked: Record<string, number>;
}

interface LifeMemo {
  npcs: Map<string, NpcMemo>;
  rev: number;
  /** Habitantes cuya ruta hay que rehacer tras un cambio del barco (se reparten entre pasos). */
  stalePaths: Set<string>;
  reach: { nav: NavGrid; mask: Uint8Array[] } | null;
  rails: { nav: NavGrid; spots: RailSpot[] } | null;
  bedsAt: number;
  complainAt: number;
  /** Balsas de náufragos de las que alguien ya ha dado la voz de alarma. */
  raftsAlerted: Set<number>;
  /**
   * Charlas con el jugador (`holdNpc`): hasta cuándo (minuto de juego) espera cada habitante. Es
   * estado de presentación: no se guarda y solo lo pone la interfaz mientras el diálogo está abierto.
   */
  holds: Map<string, number>;
  stats: NpcDebugStats;
}

export interface NpcDebugStats {
  /** Llegadas a destino. */
  arrivals: number;
  /** Tareas abandonadas por no llegar a tiempo o no encontrar ruta. */
  aborts: number;
  /** Replanificaciones por atasco o cambio del barco. */
  replans: number;
  /** Búsquedas A* sin resultado. */
  pathFails: number;
  /** Búsquedas A* realizadas. */
  pathSearches: number;
  /** Habitantes recolocados en la rejilla (posición no transitable tras un cambio del barco). */
  snaps: number;
  /** Abortos por tarea (clave de bloqueo: 'comer', 'gancho', 'apagar:12'…). */
  abortsBy: Record<string, number>;
  /** Llegadas por tarea ('comer', 'trabajar:pescar'…). */
  arrivalsBy: Record<string, number>;
}

interface RailSpot {
  pos: Vec3;
  yaw: number;
  side: number;
}

const memos = new WeakMap<Simulation, LifeMemo>();

function lifeMemo(sim: Simulation): LifeMemo {
  let m = memos.get(sim);
  if (!m) {
    m = {
      npcs: new Map(),
      rev: -1,
      stalePaths: new Set(),
      reach: null,
      rails: null,
      bedsAt: -Infinity,
      complainAt: -Infinity,
      raftsAlerted: new Set(),
      holds: new Map(),
      stats: { arrivals: 0, aborts: 0, replans: 0, pathFails: 0, pathSearches: 0, snaps: 0, abortsBy: {}, arrivalsBy: {} },
    };
    memos.set(sim, m);
  }
  return m;
}

function memoOf(sim: Simulation, npc: NpcState): NpcMemo {
  const lm = lifeMemo(sim);
  let m = lm.npcs.get(npc.id);
  if (!m) {
    const t = sim.state.time;
    m = {
      nextDecideAt: t,
      emergencyAt: t,
      ateCookedAt: -Infinity,
      comedorAt: -Infinity,
      comedorComfort: 3,
      loungeAt: -Infinity,
      loungeComfort: 0,
      loungeWith: {},
      grief: null,
      chatAt: -Infinity,
      greetAt: -Infinity,
      chatterAt: t + sim.rng.range(10, 60),
      lastMealAt: t - 120,
      lastEatLine: '',
      progressAt: t,
      progressDist: Infinity,
      progressLeft: -1,
      replans: 0,
      lastHarm: 'heridas',
      graveWarned: false,
      fishWork: 0,
      fishNeed: 0,
      blocked: {},
    };
    lm.npcs.set(npc.id, m);
  }
  return m;
}

/** Estadísticas de navegación (pruebas y depuración). */
export function npcDebugStats(sim: Simulation): NpcDebugStats {
  return lifeMemo(sim).stats;
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

/**
 * Género de cada nombre de `NPC_NAMES` (para concordar adjetivos, rasgos y puestos: "agotada",
 * "habladora", "pescadora"…). Todos los nombres de la lista son claramente femeninos o masculinos.
 */
export const NAME_GENDER: Readonly<Record<string, 'f' | 'm'>> = {
  Marina: 'f', Lucía: 'f', Nora: 'f', Alma: 'f', Vera: 'f', Inés: 'f', Carla: 'f', Rocío: 'f', Julia: 'f', Sol: 'f',
  Olga: 'f', Aitana: 'f', Celia: 'f', Lola: 'f', Greta: 'f',
  Tomás: 'm', Iker: 'm', Bruno: 'm', Darío: 'm', Gael: 'm', Teo: 'm', Hugo: 'm', Elías: 'm', Mateo: 'm', Andrés: 'm',
  Simón: 'm', Ramiro: 'm', Joaquín: 'm', Gonzalo: 'm', Fermín: 'm', Pablo: 'm',
};

/** ¿El habitante es mujer? (por su nombre; los nombres desconocidos terminados en -a cuentan como femeninos). */
export function isFemaleNpc(npc: Pick<NpcState, 'name'>): boolean {
  const first = npc.name.split(/\s+/)[0] ?? '';
  const g = NAME_GENDER[first];
  return g ? g === 'f' : /a$/.test(first);
}

/** Concuerda un adjetivo terminado en -o con el habitante: g(Marina, 'agotado') → 'agotada'. */
export function npcAdj(npc: Pick<NpcState, 'name'>, adjMasc: string): string {
  return isFemaleNpc(npc) ? adjMasc.replace(/o$/, 'a') : adjMasc;
}

/** Forma femenina de los rasgos que la tienen (los demás, como «Optimista» o «Valiente», no cambian). */
const TRAIT_FEMININE: Record<string, string> = {
  grunon: 'Gruñona',
  madrugador: 'Madrugadora',
  dormilon: 'Dormilona',
  gloton: 'Glotona',
  trabajador: 'Trabajadora',
  hablador: 'Habladora',
  miedoso: 'Miedosa',
};

/** Nombre del rasgo concordado con el habitante («Hablador» / «Habladora»). */
export function npcTraitName(npc: Pick<NpcState, 'name' | 'trait'>): string {
  const base = TRAITS[npc.trait]?.name ?? npc.trait;
  return isFemaleNpc(npc) ? (TRAIT_FEMININE[npc.trait] ?? base) : base;
}

/** Nombre del puesto concordado con el habitante («Pescador/a» → «Pescadora» o «Pescador»). */
export function npcRoleName(npc: Pick<NpcState, 'name'>, role: NpcRole): string {
  const name = ROLES[role]?.name ?? role;
  const slash = name.indexOf('/');
  if (slash < 0) return name;
  const masc = name.slice(0, slash);
  if (!isFemaleNpc(npc)) return masc;
  return /o$/.test(masc) ? `${masc.slice(0, -1)}a` : `${masc}a`;
}

/** «(habladora, pescadora)»: rasgo y puesto de un habitante nuevo, en minúsculas y concordados. */
export function npcIntro(npc: NpcState): string {
  return `(${npcTraitName(npc).toLowerCase()}, ${npcRoleName(npc, npc.role).toLowerCase()})`;
}

function traitOf(npc: NpcState): TraitDef {
  return TRAITS[npc.trait] ?? { id: npc.trait, name: npc.trait, desc: '' };
}

/** «Lucía», «Lucía y Hugo», «Lucía, Hugo y Vera». */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

/* ------------------------------------------------------------------ */
/* Relaciones entre habitantes                                         */
/* ------------------------------------------------------------------ */

/** Afinidad de `a` con `b` (−100..100; 0 si aún no se conocen). Es simétrica. */
export function relationBetween(a: Pick<NpcState, 'relations'>, b: Pick<NpcState, 'id'>): number {
  const v = a.relations?.[b.id];
  return typeof v === 'number' && Number.isFinite(v) ? clamp(v, -100, 100) : 0;
}

/** Cambia la afinidad entre dos habitantes (en los dos sentidos, limitada a −100..100). */
export function adjustRelation(_sim: Simulation, a: NpcState, b: NpcState, delta: number): void {
  if (a.id === b.id || !Number.isFinite(delta) || delta === 0) return;
  const v = Math.round(clamp(relationBetween(a, b) + delta, -100, 100) * 100) / 100;
  (a.relations ??= {})[b.id] = v;
  (b.relations ??= {})[a.id] = v;
}

/** Etiqueta de una afinidad («Amiga», «Se llevan bien», «Roces», «No se soportan») o null si es neutra. */
export function relationLabel(value: number, other: Pick<NpcState, 'name'>): string | null {
  if (value >= FRIEND_AT) return isFemaleNpc(other) ? 'Amiga' : 'Amigo';
  if (value >= GOOD_AT) return 'Se llevan bien';
  if (value <= RIVAL_AT) return 'No se soportan';
  if (value <= BAD_AT) return 'Roces';
  return null;
}

/** Una relación de un habitante para la interfaz. */
export interface NpcRelation {
  id: string;
  name: string;
  value: number;
  label: string;
}

/**
 * Relaciones de un habitante con el resto de la tripulación, de la mejor a la peor: solo las que
 * tienen etiqueta (con `includeNeutral`, también las neutras, como «Se conocen poco»).
 */
export function npcRelations(sim: Simulation, npc: NpcState, includeNeutral = false): NpcRelation[] {
  const out: NpcRelation[] = [];
  for (const o of sim.state.npcs) {
    if (o.id === npc.id) continue;
    const value = Math.round(relationBetween(npc, o));
    const label = relationLabel(value, o) ?? (includeNeutral ? 'Se conocen poco' : null);
    if (label) out.push({ id: o.id, name: o.name, value, label });
  }
  return out.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}

/** Mejor amigo (≥ `FRIEND_AT`) y peor rival (≤ `RIVAL_AT`) a bordo. */
function closestTies(sim: Simulation, npc: NpcState): { friend: NpcState | null; rival: NpcState | null } {
  let friend: NpcState | null = null;
  let rival: NpcState | null = null;
  for (const o of sim.state.npcs) {
    if (o.id === npc.id) continue;
    const v = relationBetween(npc, o);
    if (v >= FRIEND_AT && (!friend || v > relationBetween(npc, friend))) friend = o;
    if (v <= RIVAL_AT && (!rival || v < relationBetween(npc, rival))) rival = o;
  }
  return { friend, rival };
}

/** ¿Están juntos? Mismo nivel, cerca y los dos despiertos y a bordo. */
function together(a: NpcState, b: NpcState): boolean {
  return (
    isPresent(a) && isPresent(b) && a.activity !== 'sleeping' && b.activity !== 'sleeping' && Math.abs(a.pos.y - b.pos.y) < 1.5 && Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) <= TOGETHER_RANGE
  );
}

/** Frases de ocio que mencionan a su amigo o a su rival (vacío si no tiene). */
function tieLines(sim: Simulation, npc: NpcState): string[] {
  const { friend, rival } = closestTies(sim, npc);
  const out: string[] = [];
  if (friend) out.push(...LINES.aboutFriend.map((l) => l.replace('{amigo}', friend.name)));
  if (rival) out.push(...LINES.aboutRival.map((l) => l.replace('{rival}', rival.name)));
  return out;
}

/**
 * Sin trato, la afinidad vuelve despacio a cero (los roces, más despacio que las simpatías); se
 * olvida a quien ya no está a bordo.
 */
function decayRelations(sim: Simulation, npc: NpcState, dt: number): void {
  const rel = npc.relations;
  if (!rel) return;
  const up = (RELATION_DECAY_PER_DAY * dt) / (24 * 60);
  const down = (RELATION_DECAY_NEG_PER_DAY * dt) / (24 * 60);
  for (const id of Object.keys(rel)) {
    const v = rel[id];
    if (typeof v !== 'number' || !Number.isFinite(v) || !sim.state.npcs.some((n) => n.id === id)) {
      delete rel[id];
      continue;
    }
    const step = v > 0 ? up : down;
    rel[id] = Math.abs(v) <= step ? 0 : v - Math.sign(v) * step;
  }
}

/**
 * Química entre caracteres (−1..1, clave con los dos rasgos en orden alfabético): hay rasgos que
 * chocan (un gruñón con un hablador, una madrugadora con un dormilón) y otros que congenian. Las
 * parejas que no aparecen son neutras (con el mismo rasgo, algo de afinidad: `SAME_TRAIT_CHEMISTRY`).
 */
const TRAIT_CHEMISTRY: Readonly<Record<string, number>> = {
  'grunon|hablador': -0.6,
  'dormilon|madrugador': -0.6,
  'grunon|optimista': -0.45,
  'dormilon|trabajador': -0.4,
  'grunon|grunon': -0.3,
  'gloton|gloton': -0.2,
  'miedoso|valiente': -0.2,
  'hablador|hablador': 0.4,
  'hablador|optimista': 0.3,
  'miedoso|optimista': 0.3,
  'madrugador|trabajador': 0.3,
  'trabajador|trabajador': 0.3,
  'optimista|optimista': 0.3,
  'gloton|hablador': 0.2,
};
const SAME_TRAIT_CHEMISTRY = 0.15;
/** Lo personal que no depende del carácter: ±la mitad de esto por pareja. */
const PERSONAL_CHEMISTRY = 1.2;

/** Número determinista en [0, 1) a partir de un texto (no gasta azar). */
function hashUnit(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Química de una pareja (−1..1): la de sus caracteres más algo personal, fijo para cada pareja
 * (determinista: no gasta azar ni se guarda). Pesa en cómo acaban sus charlas, en con quién buscan
 * charlar y en los roces de la convivencia.
 */
export function npcChemistry(a: Pick<NpcState, 'id' | 'trait'>, b: Pick<NpcState, 'id' | 'trait'>): number {
  if (a.id === b.id) return 0;
  const [x, y] = [a.trait, b.trait].sort();
  const traits = TRAIT_CHEMISTRY[`${x}|${y}`] ?? (x === y ? SAME_TRAIT_CHEMISTRY : 0);
  const [i, j] = [a.id, b.id].sort();
  return clamp(traits + (hashUnit(`${i}|${j}`) - 0.5) * PERSONAL_CHEMISTRY, -1, 1);
}

/**
 * Cambio de afinidad de la convivencia (charlas, mesa, sala): cuanto más alta, menos sube (nada al
 * llegar a `cap`), y cuanto más baja, menos baja, para que no todo acabe en 100 o en −100.
 */
function nudgeRelation(sim: Simulation, a: NpcState, b: NpcState, delta: number, cap = 100): void {
  const rel = relationBetween(a, b);
  const k = delta > 0 ? clamp(1 - rel / cap, 0, 1) : clamp(1 + rel / 100, 0.3, 1);
  if (k > 0) adjustRelation(sim, a, b, delta * k);
}

/**
 * Resultado de una charla entre dos habitantes: suele sumar afinidad (más si congenian o con un
 * hablador); de mal humor, con un gruñón, si chocan de carácter o si ya hay roces puede acabar mal
 * (y peor cuanto peor congenian). Con roces, una buena charla arregla poco.
 */
function chatOutcome(sim: Simulation, a: NpcState, b: NpcState): number {
  const chem = npcChemistry(a, b);
  const rel = relationBetween(a, b);
  const low = Math.min(a.needs.mood, b.needs.mood);
  let friction = 0.05 + (low < 35 ? 0.3 : low < 50 ? 0.08 : 0);
  if (a.trait === 'grunon' || b.trait === 'grunon') friction += 0.1;
  friction += Math.max(0, -chem) * 0.7 - Math.max(0, chem) * 0.05;
  if (rel <= BAD_AT) friction += 0.2;
  if (sim.rng.chance(clamp(friction, 0.02, 0.85))) return CHAT_FRICTION * (1 + Math.max(0, -chem));
  const good = (CHAT_RELATION + (a.trait === 'hablador' || b.trait === 'hablador' ? CHAT_TALKER_BONUS : 0)) * (1 + 0.6 * chem);
  return rel <= BAD_AT ? Math.min(good, 3) : good;
}

/**
 * Lo que da compartir un rato (mesa o sala): acerca un poco (hasta `cap`), salvo que no congenien o
 * estén de mal humor, que puede acabar en roce (`DAILY_FRICTION`, y lo dice); con quien ya hay roces
 * no acerca nada. Devuelve el cambio (0 si nada).
 */
function shareRelation(sim: Simulation, a: NpcState, b: NpcState, delta: number, cap: number, lines: readonly string[]): number {
  const rel = relationBetween(a, b);
  const chem = npcChemistry(a, b);
  const low = Math.min(a.needs.mood, b.needs.mood);
  const friction = Math.max(0, -chem - 0.1) * 0.55 + (low < 35 ? 0.1 : 0) + (rel <= BAD_AT ? 0.15 : 0);
  if (friction > 0 && sim.rng.chance(friction)) {
    nudgeRelation(sim, a, b, DAILY_FRICTION);
    if (!a.say || a.say.until <= sim.state.time) sayFrom(sim, a, lines);
    return DAILY_FRICTION;
  }
  if (rel <= BAD_AT) return 0;
  // Quien no congenia se acerca menos.
  const gain = delta * (1 + Math.min(0, chem));
  nudgeRelation(sim, a, b, gain, cap);
  return gain;
}

function td(npc: NpcState): TaskData {
  return (npc.task?.data ?? { phase: 'act', prio: 0, deadline: NO_DEADLINE }) as TaskData;
}

function dist2(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function yawTo(from: Vec3, to: { x: number; z: number }): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}

function isPresent(npc: NpcState): boolean {
  return npc.awayUntil === null && npc.activity !== 'away';
}

function say(sim: Simulation, npc: NpcState, text: string, minutes = SAY_MINUTES): void {
  npc.say = { text, until: sim.state.time + minutes };
}

function sayFrom(sim: Simulation, npc: NpcState, lines: readonly string[], minutes = SAY_MINUTES): void {
  if (lines.length) say(sim, npc, sim.rng.pick(lines), minutes);
}

/** Hash determinista (para elegir frases en consultas que no deben gastar azar). */
function hashPick<T>(arr: readonly T[], key: string): T {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return arr[Math.abs(h) % arr.length]!;
}

/** Hora a la que se despierta este habitante (la de su rasgo más su desfase, `WAKE_SPREAD_MIN`). */
export function npcWakeHour(npc: Pick<NpcState, 'id' | 'trait'>): number {
  const base = TRAITS[npc.trait]?.wakeHour ?? DEFAULT_WAKE_HOUR;
  return base + Math.floor(hashUnit(`despertar:${npc.id}`) * WAKE_SPREAD_MIN) / 60;
}

function isNightFor(npc: NpcState, hour: number): boolean {
  return hour >= NIGHT_FROM || hour < npcWakeHour(npc);
}

function isWorkHour(hour: number): boolean {
  return hour >= WORK_FROM && hour < WORK_TO;
}

function stormNow(sim: Simulation): boolean {
  return sim.state.weather.kind === 'tormenta';
}

function isIndoorAt(sim: Simulation, p: Vec3): boolean {
  const c = cellAtPoint(sim.layout, p.x, p.y, p.z);
  return !!c && c.indoor;
}

/** Multiplicador de rendimiento en el trabajo (rasgo, ánimo, discusión). */
function workMult(sim: Simulation, npc: NpcState): number {
  let k = traitOf(npc).workMult ?? 1;
  if (npc.needs.mood < 30) k *= 0.6;
  if (discussionOf(sim, npc.id)) k *= 0.7;
  return k;
}

/** Almacenes del barco (los habitantes nunca usan el inventario del jugador). */
function storageInvs(sim: Simulation) {
  return payInventories(sim, false);
}

function storageCount(sim: Simulation, id: ItemId): number {
  return countIn(storageInvs(sim), id);
}

/** Quita `qty` de los almacenes (la cantidad que haya, como mucho). Devuelve lo retirado. */
function takeFromStorage(sim: Simulation, id: ItemId, qty: number, only?: ModuleInstance): number {
  let left = qty;
  const invs = only?.inventory ? [only.inventory] : storageInvs(sim);
  for (const inv of invs) {
    if (left <= 0) break;
    const have = countItem(inv, id);
    const take = Math.min(have, left);
    if (take > 0 && removeItem(inv, id, take)) left -= take;
  }
  return qty - left;
}

/** Guarda en los almacenes; lo que no quepa, en una caja junto al habitante. */
function storeOrDrop(sim: Simulation, items: ItemStack[], at: Vec3, label: string): void {
  const left: ItemStack[] = [];
  for (const s of items) {
    const l = depositToStorage(sim, s.id, s.qty);
    if (l > 0) left.push({ id: s.id, qty: l });
  }
  if (left.length) spawnCrate(sim, { ...at }, left, label);
}

/* ------------------------------------------------------------------ */
/* Rejilla de navegación: zonas alcanzables y puntos útiles            */
/* ------------------------------------------------------------------ */

/** Máscara de nodos alcanzables desde la cubierta principal (una por revisión del barco). */
function reachMask(sim: Simulation): Uint8Array[] {
  const nav = sim.nav;
  const lm = lifeMemo(sim);
  if (lm.reach && lm.reach.nav === nav) return lm.reach.mask;
  const mask = Array.from({ length: nav.levels }, () => new Uint8Array(nav.nx * nav.nz));
  const start = nav.nearestWalkable(sim.collision.safeSpawn(), 8);
  if (start) {
    const queue: number[] = [nav.gid(start.level, start.i, start.j)];
    mask[start.level]![start.i * nav.nz + start.j] = 1;
    while (queue.length) {
      const g = queue.pop()!;
      const p = nav.fromGid(g);
      const h0 = nav.height[p.level]![p.i * nav.nz + p.j]!;
      for (let di = -1; di <= 1; di++) {
        for (let dj = -1; dj <= 1; dj++) {
          if (!di && !dj) continue;
          const ni = p.i + di;
          const nj = p.j + dj;
          if (!nav.isWalk(p.level, ni, nj)) continue;
          if (di && dj && (!nav.isWalk(p.level, p.i + di, p.j) || !nav.isWalk(p.level, p.i, p.j + dj))) continue;
          if (Math.abs(nav.height[p.level]![ni * nav.nz + nj]! - h0) > 0.6) continue;
          const k = ni * nav.nz + nj;
          if (mask[p.level]![k]) continue;
          mask[p.level]![k] = 1;
          queue.push(nav.gid(p.level, ni, nj));
        }
      }
      for (const n of nav.links.get(g) ?? []) {
        const q = nav.fromGid(n);
        const k = q.i * nav.nz + q.j;
        if (mask[q.level]![k]) continue;
        mask[q.level]![k] = 1;
        queue.push(n);
      }
    }
  }
  lm.reach = { nav, mask };
  return mask;
}

function isReachableNode(sim: Simulation, p: NavPoint): boolean {
  const nav = sim.nav;
  return nav.isWalk(p.level, p.i, p.j) && reachMask(sim)[p.level]![p.i * nav.nz + p.j] === 1;
}

/** ¿El punto está en un nodo transitable y alcanzable? */
export function isOnReachableNav(sim: Simulation, p: Vec3): boolean {
  const n = sim.nav.locate(p);
  return !!n && isReachableNode(sim, n);
}

/** Nodo alcanzable más cercano a un punto (mismo nivel), en coordenadas del barco. */
function snapReachable(sim: Simulation, p: Vec3, radius = 3): Vec3 | null {
  const nav = sim.nav;
  const start = nav.locate(p);
  if (start && isReachableNode(sim, start)) return nav.worldOf(start);
  // Celda de partida: la que localiza la rejilla o, si el punto no tiene suelo, la de su nivel.
  const lv = start?.level ?? Math.max(0, Math.min(nav.levels - 1, levelOfY(p.y)));
  const ci = start?.i ?? clamp(Math.floor((p.x + SHIP_ORIGIN_X) / NAV_RES), 0, nav.nx - 1);
  const cj = start?.j ?? clamp(Math.floor((p.z + (nav.nz * NAV_RES) / 2) / NAV_RES), 0, nav.nz - 1);
  const maxR = Math.ceil(radius / NAV_RES);
  for (let r = 1; r <= maxR; r++) {
    let best: NavPoint | null = null;
    let bestD = Infinity;
    for (let di = -r; di <= r; di++) {
      for (let dj = -r; dj <= r; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const q = { level: lv, i: ci + di, j: cj + dj };
        if (!nav.inside(q.i, q.j) || !isReachableNode(sim, q)) continue;
        const d = di * di + dj * dj;
        if (d < bestD) {
          bestD = d;
          best = q;
        }
      }
    }
    if (best) return nav.worldOf(best);
  }
  return null;
}

/** Punto de uso de un mueble (delante de él), alcanzable. */
function propSpot(sim: Simulation, prop: PropInstance): Vec3 | null {
  const sp = sim.nav.standPoint(prop);
  if (sp && isOnReachableNav(sim, sp)) return sp;
  return snapReachable(sim, sp ?? { x: prop.x, y: prop.y, z: prop.z }, 3);
}

function propsOf(sim: Simulation, moduleId: number): PropInstance[] {
  return sim.layout.props.filter((p) => p.moduleId === moduleId);
}

/** Punto de trabajo en un módulo: su mueble principal o el punto alcanzable más cercano a su centro. */
function moduleSpot(sim: Simulation, m: ModuleInstance, kinds?: string[]): { pos: Vec3; prop: PropInstance | null } | null {
  const props = propsOf(sim, m.id).filter((p) => (kinds ? kinds.includes(p.kind) : p.interact !== null));
  for (const p of props) {
    const s = propSpot(sim, p);
    if (s) return { pos: s, prop: p };
  }
  const c = moduleCenter(m, sim.state.ship.width);
  const s = snapReachable(sim, { x: c.x, y: c.y, z: c.z }, 5);
  return s ? { pos: s, prop: null } : null;
}

/** Puntos junto a la borda (cubiertas a cielo abierto), con la orientación hacia el agua. */
function railSpots(sim: Simulation): RailSpot[] {
  const nav = sim.nav;
  const lm = lifeMemo(sim);
  if (lm.rails && lm.rails.nav === nav) return lm.rails.spots;
  const L = sim.layout;
  const b = hullBounds(sim);
  const spots: RailSpot[] = [];
  const tryAdd = (x: number, y: number, z: number, yaw: number, side: number) => {
    const p = snapReachable(sim, { x, y, z }, 1.2);
    if (!p || isIndoorAt(sim, p)) return;
    const edge = Math.min(b.halfW - Math.abs(p.z), b.bowX - p.x, p.x - b.sternX);
    if (edge > 1.6) return;
    if (spots.some((s) => Math.hypot(s.pos.x - p.x, s.pos.z - p.z) < 0.9 && Math.abs(s.pos.y - p.y) < 1)) return;
    spots.push({ pos: p, yaw, side });
  };
  for (let l = 1; l < L.levels; l++) {
    for (let x = 0; x < L.length; x++) {
      for (let z = 0; z < L.width; z++) {
        const c = L.cells[l]![x]![z]!;
        if (!c.walkable || c.indoor || c.kind === 'stairLow' || c.kind === 'stairHigh') continue;
        const cc = cellCenter(x, z, L.width);
        const y = levelY(l);
        if (z === 0) for (const off of [-1, 1]) tryAdd(cc.x + off, y, -b.halfW + 0.7, 0, -1);
        if (z === L.width - 1) for (const off of [-1, 1]) tryAdd(cc.x + off, y, b.halfW - 0.7, Math.PI, 1);
        if (x === 0) tryAdd(b.sternX + 0.7, y, cc.z, Math.PI / 2, 0);
        if (x === L.length - 1) tryAdd(b.bowX - 0.7, y, cc.z, -Math.PI / 2, 0);
      }
    }
  }
  lm.rails = { nav, spots };
  return spots;
}

/** Punto de borda más cercano a una x (y opcionalmente a un costado). */
function railSpotNear(sim: Simulation, x: number, side?: number, y?: number): RailSpot | null {
  let best: RailSpot | null = null;
  let bestD = Infinity;
  for (const s of railSpots(sim)) {
    if (side !== undefined && side !== 0 && s.side !== side) continue;
    const d = Math.abs(s.pos.x - x) + (y !== undefined ? Math.abs(s.pos.y - y) * 2 : 0);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/** Punto interior (habitación o bodega) alcanzable más cercano. */
function indoorSpot(sim: Simulation, from: Vec3, preferHold = false): Vec3 | null {
  const L = sim.layout;
  let best: Vec3 | null = null;
  let bestD = Infinity;
  for (let l = 0; l < L.levels; l++) {
    for (let x = 0; x < L.length; x++) {
      for (let z = 0; z < L.width; z++) {
        const c = L.cells[l]![x]![z]!;
        if (!c.indoor || !c.walkable) continue;
        // No dormir en el camarote de otro.
        if (c.kind === 'room' && c.moduleId !== null) {
          const m = findModule(sim, c.moduleId);
          if (m && m.type === 'camarote') continue;
        }
        const cc = cellCenter(x, z, L.width);
        const d = Math.hypot(cc.x - from.x, cc.z - from.z) + Math.abs(l * 3.2 - from.y) * 4 + (preferHold && l !== 0 ? 25 : 0);
        if (d >= bestD) continue;
        const p = snapReachable(sim, { x: cc.x, y: levelY(l), z: cc.z }, 2);
        if (!p) continue;
        best = p;
        bestD = d;
      }
    }
  }
  return best;
}

/** Punto al aire libre en cubierta (pasear). */
function deckSpot(sim: Simulation): Vec3 | null {
  for (let t = 0; t < 12; t++) {
    const p = sim.nav.randomPoint(sim.rng, (level, kind, sky) => level >= 1 && sky && (kind === 'deck' || kind === 'roof'));
    if (p && isOnReachableNav(sim, p)) return p;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Movimiento                                                          */
/* ------------------------------------------------------------------ */

function walkSpeed(npc: NpcState, hurry = false): number {
  let v = NPC_WALK_SPEED;
  if (npc.injured) v *= 0.6;
  else if (npc.sick) v *= 0.8;
  if (hurry) v *= 1.35;
  return v;
}

/** Calcula la ruta hasta `target`. */
function planPath(sim: Simulation, npc: NpcState, target: Vec3): boolean {
  const st = lifeMemo(sim).stats;
  st.pathSearches++;
  const path = sim.nav.findPath(npc.pos, target);
  if (!path || !path.length) {
    st.pathFails++;
    return false;
  }
  npc.path = path.map((p) => ({ x: p.x, y: p.y, z: p.z }));
  return true;
}

function pathLength(npc: NpcState): number {
  let d = 0;
  let prev = npc.pos;
  for (const p of npc.path) {
    d += Math.hypot(p.x - prev.x, p.z - prev.z);
    prev = p;
  }
  return d;
}

/** Subida máxima al andar (m por m recorrido: algo más que la pendiente de una escalera) y holgura. */
const MAX_CLIMB_PER_M = 1.0;
const CLIMB_SLACK = 0.25;

/**
 * Altura del suelo (cubierta, bodega o rampa) en (x, z) más próxima a `hint`. Así los habitantes
 * pisan siempre la superficie real aunque un tramo de ruta una el suelo con media rampa (la
 * interpolación lineal de la altura los haría "flotar"). Con `from` (altura actual) y `moved`
 * (metros recorridos) solo valen superficies a las que se llega andando: nunca se cambia de piso de
 * golpe (en la bodega, bajo la cubierta, la cubierta queda 3,2 m más arriba).
 */
function groundY(sim: Simulation, x: number, z: number, hint: number, from?: number, moved = 0): number {
  const surfaces = sim.collision.surfaces(x, z);
  let best = hint;
  let bestD = Infinity;
  if (from !== undefined) {
    const reach = CLIMB_SLACK + MAX_CLIMB_PER_M * moved;
    for (const s of surfaces) {
      if (Math.abs(s - from) > reach) continue;
      const d = Math.abs(s - hint);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (bestD < Infinity) return best;
  }
  for (const s of surfaces) {
    const d = Math.abs(s - hint);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/** Avanza por la ruta (la suya o `path`, p. ej. un pasito a un lado). Devuelve true si ha llegado al final. */
function walk(sim: Simulation, npc: NpcState, dt: number, speed: number, path: Vec3[] = npc.path): boolean {
  let budget = speed * dt;
  const pos = npc.pos;
  while (budget > 1e-9 && path.length) {
    const wp = path[0]!;
    const dx = wp.x - pos.x;
    const dz = wp.z - pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-4) npc.yaw = Math.atan2(-dx, -dz);
    if (d <= budget) {
      const fromY = pos.y;
      pos.x = wp.x;
      pos.z = wp.z;
      pos.y = groundY(sim, wp.x, wp.z, wp.y, fromY, d);
      budget -= d;
      path.shift();
    } else {
      const t = budget / d;
      const fromY = pos.y;
      pos.x += dx * t;
      pos.z += dz * t;
      pos.y = groundY(sim, pos.x, pos.z, pos.y + (wp.y - pos.y) * t, fromY, budget);
      budget = 0;
    }
  }
  return path.length === 0;
}

/** Recoloca al habitante en la rejilla si su posición dejó de ser transitable (obra nueva, carga). */
function ensureOnNav(sim: Simulation, npc: NpcState): void {
  if (isOnReachableNav(sim, npc.pos)) return;
  if (isSeated(npc)) {
    const key = td(npc)['seatKey'];
    if (typeof key === 'string' && seatPose(sim, key)) return; // la silla (o el sofá) sigue ahí
    td(npc)['seated'] = false;
  }
  const p = snapReachable(sim, npc.pos, 6) ?? snapReachable(sim, sim.collision.safeSpawn(), 8);
  if (p) {
    npc.pos = { ...p };
    lifeMemo(sim).stats.snaps++;
  }
}

/* ------------------------------------------------------------------ */
/* Tareas                                                              */
/* ------------------------------------------------------------------ */

interface Plan {
  kind: TaskKind;
  prio: number;
  target: Vec3 | null;
  moduleId?: number;
  data?: Partial<TaskData>;
  /** Duración de la acción al llegar (min). */
  duration?: number;
  say?: string;
}

/** Deshace lo que una tarea tuviera reservado (camilla de la enfermería). */
function cleanupTask(sim: Simulation, npc: NpcState): void {
  const t = npc.task;
  if (!t) return;
  const d = td(npc);
  // Se levanta de la silla y vuelve al punto de la rejilla desde el que se sentó.
  if (d['seated'] && d['standPos']) {
    const sp = d['standPos'] as Vec3;
    const back = isOnReachableNav(sim, sp) ? sp : snapReachable(sim, sp, 3);
    if (back) npc.pos = { x: back.x, y: back.y, z: back.z };
    d['seated'] = false;
  }
  if (t.kind === 'descansar' && d['restModuleId'] !== undefined) {
    const m = findModule(sim, d['restModuleId'] as number);
    const idx = d['restIndex'] as number;
    if (m && m.beds[idx] === npc.id) m.beds[idx] = null;
    const home = d['homeBed'] as { moduleId: number; index: number } | null;
    npc.bed = home ?? null;
    if (home) {
      const hm = findModule(sim, home.moduleId);
      if (!hm || hm.beds[home.index] !== npc.id) npc.bed = null;
    }
  }
}

function clearTask(sim: Simulation, npc: NpcState): void {
  cleanupTask(sim, npc);
  npc.task = null;
  npc.path = [];
  if (isPresent(npc)) npc.activity = npc.injured ? 'injured' : 'idle';
}

function abortTask(sim: Simulation, npc: NpcState, job?: string, retryIn = 20): void {
  const stats = lifeMemo(sim).stats;
  stats.aborts++;
  const key = job ?? npc.task?.kind;
  const statKey = (key ?? '?').split(':')[0]!;
  stats.abortsBy[statKey] = (stats.abortsBy[statKey] ?? 0) + 1;
  if (key) memoOf(sim, npc).blocked[key] = sim.state.time + retryIn;
  clearTask(sim, npc);
  memoOf(sim, npc).nextDecideAt = sim.state.time + 1;
}

/**
 * Actividad de un trabajo: 'working' si produce algo con una animación propia (pescar, gancho,
 * cultivar…, aunque no sea su puesto) o si es la tarea de su puesto; los recados sin animación
 * (rellenar botellas) se ven como 'idle'.
 */
function workActivity(d: TaskData): NpcActivity {
  return d.anim || d['matchesRole'] !== false ? 'working' : 'idle';
}

function actActivity(npc: NpcState, kind: TaskKind, d: TaskData): NpcActivity {
  switch (kind) {
    case 'dormir':
    case 'descansar':
      return 'sleeping';
    case 'comer':
    case 'beber':
      return 'eating';
    case 'trabajar':
      return workActivity(d);
    case 'construir':
      return 'building';
    case 'apagar':
      return 'firefighting';
    case 'refugio':
      return 'sheltering';
    case 'charlar':
    case 'discutir':
      return 'socializing';
    case 'expedicion':
      return 'away';
    default:
      return npc.injured ? 'injured' : 'idle';
  }
}

/** Empieza una tarea: camino al destino o acción inmediata. */
function startPlan(sim: Simulation, npc: NpcState, plan: Plan): boolean {
  const now = sim.state.time;
  cleanupTask(sim, npc);
  stashCarry(sim, npc, plan);
  const data: TaskData = { phase: 'go', prio: plan.prio, deadline: NO_DEADLINE, ...(plan.data ?? {}) } as TaskData;
  if (plan.duration !== undefined) data['duration'] = plan.duration;
  npc.task = { kind: plan.kind, data };
  if (plan.moduleId !== undefined) npc.task.targetModuleId = plan.moduleId;
  if (plan.kind === 'descansar' && typeof data['restModuleId'] === 'number') {
    // Reserva temporal de la camilla: la vista lo tumba en ella y nadie más la ocupa.
    const m = findModule(sim, data['restModuleId'] as number);
    const idx = data['restIndex'] as number;
    if (m && m.beds[idx] === null) {
      data['homeBed'] = npc.bed ? { ...npc.bed } : null;
      m.beds[idx] = npc.id;
      npc.bed = { moduleId: m.id, index: idx };
    } else {
      delete data['restModuleId'];
    }
  }
  npc.path = [];
  if (plan.say) say(sim, npc, plan.say);
  // Nadie se planta encima de otro: si el sitio está cogido, el hueco libre más cercano. Las
  // camas y las sillas son de uno solo (las reparte su propia reserva) y la vista los coloca.
  let target = plan.target;
  const ownSpot = typeof data['seatKey'] === 'string' || typeof data['spotKey'] === 'string' || (plan.kind === 'dormir' && data['bed'] === true) || plan.kind === 'descansar';
  if (target && !ownSpot) target = freeSpotNear(sim, npc, target);
  if (!target || dist2(npc.pos, target) < 0.35) {
    if (target) npc.task.targetPos = { ...target };
    arrive(sim, npc);
    return true;
  }
  npc.task.targetPos = { ...target };
  if (!planPath(sim, npc, target)) {
    cleanupTask(sim, npc);
    npc.task = null;
    return false;
  }
  const eta = pathLength(npc) / walkSpeed(npc, plan.kind === 'apagar');
  data.deadline = now + Math.max(12, eta * 3 + 6);
  npc.activity = 'walking';
  const m = memoOf(sim, npc);
  m.progressAt = now;
  m.progressDist = Infinity;
  m.replans = 0;
  return true;
}

/** Distancia mínima entre dos habitantes parados en el mismo sitio (m). */
export const PERSONAL_SPACE = 0.6;

/** ¿Otro habitante está parado en ese punto o se dirige a él? */
function spotTaken(sim: Simulation, npc: NpcState, p: Vec3): boolean {
  for (const o of sim.state.npcs) {
    if (o.id === npc.id || !isPresent(o)) continue;
    const tp = o.task?.targetPos;
    if (tp && Math.abs(tp.y - p.y) < 1 && Math.hypot(tp.x - p.x, tp.z - p.z) < PERSONAL_SPACE) return true;
    if (o.activity !== 'walking' && Math.abs(o.pos.y - p.y) < 1 && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < PERSONAL_SPACE) return true;
  }
  return false;
}

/** El punto, o el nodo alcanzable libre más cercano (hasta 1,5 m) si otro ya lo ocupa. */
function freeSpotNear(sim: Simulation, npc: NpcState, target: Vec3): Vec3 {
  if (!spotTaken(sim, npc, target)) return target;
  const nav = sim.nav;
  const start = nav.locate(target);
  if (!start) return target;
  for (let r = 1; r <= 3; r++) {
    let best: Vec3 | null = null;
    let bestD = Infinity;
    for (let di = -r; di <= r; di++) {
      for (let dj = -r; dj <= r; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const q = { level: start.level, i: start.i + di, j: start.j + dj };
        if (!nav.inside(q.i, q.j) || !isReachableNode(sim, q)) continue;
        const w = nav.worldOf(q);
        if (Math.abs(w.y - target.y) > 0.4 || spotTaken(sim, npc, w)) continue;
        const d = di * di + dj * dj;
        if (d < bestD) {
          bestD = d;
          best = w;
        }
      }
    }
    if (best) return best;
  }
  return target;
}

/** Cambia a la fase de acción (o encadena otra etapa). */
function arrive(sim: Simulation, npc: NpcState): void {
  const t = npc.task;
  if (!t) return;
  const d = td(npc);
  const now = sim.state.time;
  if (d.phase === 'go') {
    const stats = lifeMemo(sim).stats;
    stats.arrivals++;
    const k = d.job ? `${t.kind}:${d.job}` : t.kind;
    stats.arrivalsBy[k] = (stats.arrivalsBy[k] ?? 0) + 1;
  }
  npc.path = [];
  if (t.targetPos) {
    npc.pos.x = t.targetPos.x;
    npc.pos.y = t.targetPos.y;
    npc.pos.z = t.targetPos.z;
  }
  // Etapas encadenadas.
  if (t.kind === 'comer' && d.stage === 'recoger') {
    pickUpFood(sim, npc);
    return;
  }
  if (t.kind === 'beber' && d.stage === 'botella') {
    const src = sourceOf(sim, d);
    const got = src ? takeFromSource(sim, src, 'agua_potable', 1) : 0;
    if (!got) {
      // Alguien se ha llevado la última botella: probar en otra fuente (una vez).
      const tries = (d['tries'] as number | undefined) ?? 0;
      const alt = tries < 1 ? drinkPlan(sim, npc, d.prio) : null;
      if (alt) {
        alt.data = { ...(alt.data ?? {}), tries: tries + 1 };
        if (startPlan(sim, npc, alt)) return;
      }
      memoOf(sim, npc).blocked['beber'] = now + 5;
      finishTask(sim, npc);
      return;
    }
    npc.carry = { id: 'agua_potable', qty: 1 };
  }
  if (t.kind === 'partir') {
    depart(sim, npc);
    return;
  }
  d.phase = 'act';
  const dur = typeof d['duration'] === 'number' ? (d['duration'] as number) : 10;
  t.until = now + dur;
  npc.activity = actActivity(npc, t.kind as TaskKind, d);
  if (d.faceYaw !== undefined) npc.yaw = d.faceYaw;
  sitDown(sim, npc);
  onActStart(sim, npc);
}

/**
 * Si la tarea reservó un asiento (silla o plaza del sofá), el habitante da el último paso hasta él
 * (las sillas no tienen colisión y el sofá sí, pero la rejilla de navegación no llega a menos de
 * 1,3 m por las mesas o el propio mueble).
 */
function sitDown(sim: Simulation, npc: NpcState): void {
  const d = td(npc);
  const key = d['seatKey'];
  if (typeof key !== 'string') return;
  const seat = seatPose(sim, key);
  if (!seat || Math.hypot(seat.x - npc.pos.x, seat.z - npc.pos.z) > 2.5 || Math.abs(seat.y - npc.pos.y) > 0.5) return;
  d['standPos'] = { x: npc.pos.x, y: npc.pos.y, z: npc.pos.z };
  d['seated'] = true;
  npc.pos = { x: seat.x, y: seat.y, z: seat.z };
  npc.yaw = seat.yaw;
}

/** ¿Está sentado en una silla (fuera de la rejilla de navegación)? */
export function isSeated(npc: NpcState): boolean {
  return !!(npc.task?.data as { seated?: boolean } | undefined)?.seated;
}

function onActStart(sim: Simulation, npc: NpcState): void {
  const t = npc.task!;
  const d = td(npc);
  switch (t.kind) {
    case 'trabajar': {
      const job = d.job;
      if (job === 'cocinar') {
        const k = findModule(sim, t.targetModuleId ?? -1);
        const r = d['recipe'] as string;
        if (!k || !queueCraft(sim, k.id, r, 1, { by: 'npc' }).ok) {
          abortTask(sim, npc, 'cocinar', 30);
          return;
        }
        if (sim.rng.chance(0.5)) sayFrom(sim, npc, LINES.work.cocinero);
      } else if (job === 'asar') {
        const k = findModule(sim, t.targetModuleId ?? -1);
        if (!k || (fuelMinutes(k) <= 0 && !loadFuelFromStorage(sim, k)) || !queueCraft(sim, k.id, d['recipe'] as string, 1, { by: 'npc' }).ok) {
          abortTask(sim, npc, 'asar', 30);
          return;
        }
      } else if (job === 'ordenar') {
        const c = sim.state.crates.find((cc) => cc.id === d['crateId']);
        const sl = c?.inventory.slots.find((x) => x && storageRoom(sim, x.id) > 0);
        // Otro se adelantó o ya no cabe nada: no es un fallo, simplemente no hay qué ordenar.
        const id = sl?.id;
        const qty = c && sl ? Math.min(sl.qty, storageRoom(sim, sl.id)) : 0;
        const got = c && id && qty > 0 ? takeFromSource(sim, { m: null, crate: c }, id, qty) : 0;
        if (!got || !id) {
          memoOf(sim, npc).blocked['ordenar'] = sim.state.time + 30;
          finishTask(sim, npc);
          return;
        }
        npc.carry = { id, qty: got };
      } else if (job === 'guardar') {
        const m = findModule(sim, t.targetModuleId ?? -1);
        const c = npc.carry;
        if (c) {
          // Primero en este almacén; lo que no quepa, en los demás (o en una caja, nunca se pierde).
          const left = m?.inventory ? addItem(m.inventory, c.id, c.qty) : c.qty;
          if (left > 0) storeOrDrop(sim, [{ id: c.id, qty: left }], npc.pos, 'Objetos');
          npc.carry = null;
        }
      } else if (job === 'coger_cubo') {
        const m = findModule(sim, t.targetModuleId ?? -1);
        const got = m ? takeFromStorage(sim, 'cubo', BUCKETS_PER_TRIP, m) : 0;
        if (!got) {
          // Otro se llevó el cubo antes: no es un fallo, se buscará otro paso de la cadena.
          memoOf(sim, npc).blocked['coger_cubo'] = sim.state.time + 10;
          finishTask(sim, npc);
          return;
        }
        npc.carry = { id: 'cubo', qty: got };
      } else if (job === 'destilar') {
        const k = findModule(sim, t.targetModuleId ?? -1);
        if (!k) {
          abortTask(sim, npc, 'destilar', 20);
          return;
        }
        let delivered = false;
        if (npc.carry?.id === 'cubo_agua') {
          // Deja los cubos llenos en la despensa de la cocina, junto al fogón.
          const c = npc.carry;
          const left = k.inventory ? addItem(k.inventory, c.id, c.qty) : c.qty;
          if (left > 0) storeOrDrop(sim, [{ id: c.id, qty: left }], npc.pos, 'Cubos');
          npc.carry = null;
          delivered = true;
        }
        const free = MAX_DISTILL_QUEUE - k.queue.filter((j) => j.recipeId === 'destilar').length;
        const n = Math.min(free, storageCount(sim, 'cubo_agua'));
        if (n <= 0 && delivered) {
          // El fogón ya va lleno: los cubos esperan en la despensa a que haya sitio.
          memoOf(sim, npc).blocked['destilar'] = sim.state.time + 20;
          finishTask(sim, npc);
          return;
        }
        if (n <= 0 || (fuelMinutes(k) <= 0 && !loadFuelFromStorage(sim, k)) || !queueCraft(sim, k.id, 'destilar', n, { by: 'npc' }).ok) {
          abortTask(sim, npc, 'destilar', 20);
          return;
        }
        say(sim, npc, n > 1 ? 'A hervir agua de mar: el vapor nos dará de beber.' : 'Un cubo más al fuego.');
      } else if (job === 'fabricar') {
        const st = findModule(sim, t.targetModuleId ?? -1);
        const r = d['recipe'] as string;
        if (!st || !queueCraft(sim, st.id, r, 1, { by: 'npc' }).ok) {
          abortTask(sim, npc, `fabricar:${r}`, 30);
          return;
        }
        memoOf(sim, npc).blocked[`fabricar:${r}`] = sim.state.time + 20;
        say(sim, npc, `Voy a fabricar ${(RECIPES[r]?.name ?? r).toLowerCase()}.`);
      } else if (job === 'leña') {
        const m = findModule(sim, t.targetModuleId ?? -1);
        if (!m || !m.fuelInv || !loadFuelFromStorage(sim, m)) {
          abortTask(sim, npc, job, 30);
          return;
        }
      } else if (job === 'combustible') {
        // El generador se llena de una vez para lo que queda de jornada (o hasta mañana).
        const m = findModule(sim, t.targetModuleId ?? -1);
        const target = typeof d['fuelTarget'] === 'number' ? (d['fuelTarget'] as number) : GEN_FUEL_LOW;
        let loads = 0;
        while (m?.fuelInv && loads < GEN_MAX_LOADS && (loads === 0 || fuelMinutes(m) < target) && loadFuelFromStorage(sim, m)) loads++;
        if (!m || !loads) {
          abortTask(sim, npc, `combustible:${t.targetModuleId ?? -1}`, 30);
          return;
        }
      } else if (job === 'ahumar') {
        // Tres pescados y leña de los almacenes, al humo (paga con los almacenes, nunca con el jugador).
        const k = findModule(sim, t.targetModuleId ?? -1);
        if (!k || !queueCraft(sim, k.id, 'ahumar', 1, { by: 'npc' }).ok) {
          abortTask(sim, npc, 'ahumar', 30);
          return;
        }
        if (sim.rng.chance(0.6)) sayFrom(sim, npc, LINES.smoke);
      } else if (job === 'bandeja') {
        // Coge una pila de la bandeja (la que quepa en los almacenes) para llevarla al almacén.
        const m = findModule(sim, t.targetModuleId ?? -1);
        const inv = m?.inventory;
        const i = inv ? inv.slots.findIndex((x) => !!x && storageRoom(sim, x.id) > 0) : -1;
        const sl = i >= 0 ? inv!.slots[i]! : null;
        const got = sl ? takeFromSlot(inv!, i, Math.min(sl.qty, storageRoom(sim, sl.id))) : null;
        if (!got) {
          // Otro se adelantó o ya no cabe nada en los almacenes: no es un fallo.
          memoOf(sim, npc).blocked['bandeja'] = sim.state.time + 30;
          finishTask(sim, npc);
          return;
        }
        npc.carry = got;
      }
      return;
    }
    case 'ocio':
      if (d.job === 'sala') startLounge(sim, npc);
      return;
    case 'apagar': {
      const m = findModule(sim, t.targetModuleId ?? -1);
      const stage = (d.stage as string | undefined) ?? 'sofocar';
      if (m && (stage === 'sofocar' || stage === 'arrojar')) {
        npc.yaw = yawTo(npc.pos, moduleCenter(m, sim.state.ship.width));
        if (stage === 'sofocar') sayFrom(sim, npc, LINES.firefight);
      }
      return;
    }
    case 'charlar':
    case 'discutir': {
      const other = sim.state.npcs.find((n) => n.id === d['partner']);
      if (other) npc.yaw = yawTo(npc.pos, other.pos);
      return;
    }
    case 'refugio':
      if ((traitOf(npc).stormFear ?? 1) > 1) sayFrom(sim, npc, LINES.stormFear);
      else if (sim.rng.chance(0.4)) sayFrom(sim, npc, LINES.storm);
      return;
    default:
      return;
  }
}

/* ------------------------------------------------------------------ */
/* Camas                                                               */
/* ------------------------------------------------------------------ */

function isRegularBedModule(m: ModuleInstance): boolean {
  const def = moduleDef(m.type);
  return !!def.beds && !def.healingBeds && m.status !== 'construction';
}

/**
 * Asignación automática de camas: valida las asignaciones (módulos demolidos, habitantes muertos),
 * da cama a quien no tiene (camarote primero, luego dormitorio) y sube de dormitorio a camarote
 * cuando queda uno libre.
 */
export function assignBeds(sim: Simulation): void {
  const st = sim.state;
  const byId = new Map(st.npcs.map((n) => [n.id, n]));
  const resting = (n: NpcState) => n.task?.kind === 'descansar';
  // 1. Limpiar referencias rotas en los módulos y reenlazar.
  for (const m of st.ship.modules) {
    m.beds.forEach((owner, i) => {
      if (!owner || owner === 'player') return;
      const n = byId.get(owner);
      if (!n) {
        m.beds[i] = null;
        return;
      }
      if (resting(n)) return; // reservas temporales de la enfermería
      const healing = !!moduleDef(m.type).healingBeds;
      if (healing || m.status === 'construction') {
        m.beds[i] = null;
        if (n.bed?.moduleId === m.id && n.bed.index === i) n.bed = null;
        return;
      }
      if (!n.bed) n.bed = { moduleId: m.id, index: i };
      else if (n.bed.moduleId !== m.id || n.bed.index !== i) m.beds[i] = null;
    });
  }
  // 2. Validar la cama de cada habitante.
  for (const n of st.npcs) {
    if (!n.bed || resting(n)) continue;
    const m = findModule(sim, n.bed.moduleId);
    if (!m || !isRegularBedModule(m) || m.beds[n.bed.index] !== n.id) n.bed = null;
  }
  // 3. Camas libres.
  const free = (type: string) => {
    const out: { m: ModuleInstance; i: number }[] = [];
    for (const m of st.ship.modules) {
      if (m.type !== type || !isRegularBedModule(m) || m.status !== 'active') continue;
      m.beds.forEach((o, i) => {
        if (o === null) out.push({ m, i });
      });
    }
    return out;
  };
  const take = (n: NpcState, slot: { m: ModuleInstance; i: number }) => {
    if (n.bed) {
      const old = findModule(sim, n.bed.moduleId);
      if (old && old.beds[n.bed.index] === n.id) old.beds[n.bed.index] = null;
    }
    slot.m.beds[slot.i] = n.id;
    n.bed = { moduleId: slot.m.id, index: slot.i };
  };
  const homeless = st.npcs.filter((n) => !n.bed && !resting(n));
  for (const n of homeless) {
    const slot = free('camarote')[0] ?? free('dormitorio')[0] ?? st.ship.modules.flatMap((m) => (m.status === 'active' && isRegularBedModule(m) ? m.beds.map((o, i) => ({ m, i, o })) : [])).find((s) => s.o === null);
    if (!slot) break;
    take(n, slot);
  }
  // 4. Mejoras: de dormitorio a camarote libre (por antigüedad).
  for (const n of [...st.npcs].sort((a, b) => a.joinedDay - b.joinedDay)) {
    if (!n.bed || resting(n)) continue;
    const m = findModule(sim, n.bed.moduleId);
    if (!m || m.type === 'camarote') continue;
    const slot = free('camarote')[0];
    if (!slot) break;
    take(n, slot);
  }
}

/** ¿La cama del habitante está ocupada ahora por el jugador? */
function bedTakenByPlayer(sim: Simulation, moduleId: number, index: number): boolean {
  const s = sim.state.player.sleeping;
  return !!s && s.moduleId === moduleId && s.bed === index;
}

/* ------------------------------------------------------------------ */
/* Planes concretos                                                    */
/* ------------------------------------------------------------------ */

function sleepPlan(sim: Simulation, npc: NpcState, prio: number, nap: boolean): Plan | null {
  if (npc.bed) {
    const m = findModule(sim, npc.bed.moduleId);
    if (m && m.status === 'active' && m.fire <= 0 && !bedTakenByPlayer(sim, m.id, npc.bed.index)) {
      const bp = bedProp(sim, m.id, npc.bed.index);
      const spot = bp ? propSpot(sim, bp.prop) : null;
      if (spot) return { kind: 'dormir', prio, target: spot, moduleId: m.id, data: { bed: true, nap }, duration: 60 * 12 };
    }
  }
  const floor = indoorSpot(sim, npc.pos, true);
  if (!floor) return null;
  return { kind: 'dormir', prio, target: floor, data: { bed: false, nap }, duration: 60 * 12 };
}

/** Camilla libre de la enfermería (para enfermos y heridos). */
function restPlan(sim: Simulation, npc: NpcState): Plan | null {
  for (const m of sim.state.ship.modules) {
    const def = moduleDef(m.type);
    if (!def.healingBeds || m.status !== 'active' || m.fire > 0) continue;
    for (let i = 0; i < m.beds.length; i++) {
      if (m.beds[i] !== null || bedTakenByPlayer(sim, m.id, i)) continue;
      const bp = bedProp(sim, m.id, i);
      const spot = bp ? propSpot(sim, bp.prop) : null;
      if (!spot) continue;
      return { kind: 'descansar', prio: PRIO.descansar, target: spot, moduleId: m.id, data: { restModuleId: m.id, restIndex: i }, duration: 180 };
    }
  }
  // Sin enfermería: reposo en su cama.
  const p = sleepPlan(sim, npc, PRIO.descansar, true);
  if (p) {
    p.kind = 'descansar';
    p.duration = 120;
  }
  return p;
}

/**
 * De dónde se saca comida o agua: un almacén (o la despensa de la cocina) o una caja suelta en
 * cubierta (capturas que no cabían, botín, lo que dejó el jugador). Nunca el inventario del jugador.
 */
interface Source {
  m: ModuleInstance | null;
  crate: LooseCrate | null;
}

function sourceInv(s: Source): Inventory | null {
  return s.m?.inventory ?? s.crate?.inventory ?? null;
}

/** Punto desde el que se coge algo de la fuente. */
function sourceSpot(sim: Simulation, s: Source): Vec3 | null {
  if (s.m) return storageSpot(sim, s.m);
  return s.crate ? snapReachable(sim, s.crate.pos, 2.5) : null;
}

/** Datos de tarea que identifican la fuente (serializables). */
function sourceData(s: Source): Partial<TaskData> {
  return s.m ? { moduleId: s.m.id } : { crateId: s.crate!.id };
}

function sourceOf(sim: Simulation, d: TaskData): Source | null {
  if (typeof d['crateId'] === 'number') {
    const c = sim.state.crates.find((cc) => cc.id === d['crateId']);
    return c ? { m: null, crate: c } : null;
  }
  const m = findModule(sim, d['moduleId'] as number);
  return m ? { m, crate: null } : null;
}

/** Saca hasta `qty` unidades de una fuente. Devuelve las retiradas (las cajas vacías desaparecen). */
function takeFromSource(sim: Simulation, s: Source, id: ItemId, qty: number): number {
  if (s.m) return takeFromStorage(sim, id, qty, s.m);
  const inv = s.crate?.inventory;
  if (!inv) return 0;
  const take = Math.min(qty, countItem(inv, id));
  if (take <= 0 || !removeItem(inv, id, take)) return 0;
  pruneCrates(sim);
  return take;
}

/**
 * Fuente ALCANZABLE (almacenes primero, luego cajas sueltas) que tiene un objeto: un almacén al que
 * no se puede llegar (tapiado por una obra, en una zona aislada) no cuenta, y se prueba el siguiente.
 * Con `from`, el almacén más cercano primero.
 */
function findSource(sim: Simulation, id: ItemId, from?: Vec3, ok?: (s: Source) => boolean): Source | null {
  const mods = storageModules(sim).filter((mm) => mm.fire <= 0 && countItem(mm.inventory, id) > 0 && (!ok || ok({ m: mm, crate: null })));
  if (from && mods.length > 1) {
    const d = (m: ModuleInstance) => {
      const c = moduleCenter(m, sim.state.ship.width);
      return Math.hypot(c.x - from.x, c.z - from.z) + Math.abs(c.y - from.y) * 4;
    };
    mods.sort((a, b) => d(a) - d(b));
  }
  for (const m of mods) {
    const s: Source = { m, crate: null };
    if (sourceSpot(sim, s)) return s;
  }
  for (const c of sim.state.crates) {
    if (countItem(c.inventory, id) > 0 && (!ok || ok({ m: null, crate: c })) && snapReachable(sim, c.pos, 2.5)) return { m: null, crate: c };
  }
  return null;
}

/** ¿Hay `id` en algún almacén o caja suelta, se llegue o no? (para las quejas). */
function anywhereAboard(sim: Simulation, id: ItemId): boolean {
  return storageModules(sim).some((m) => countItem(m.inventory, id) > 0) || sim.state.crates.some((c) => countItem(c.inventory, id) > 0);
}

/** ¿Es la misma fuente (almacén o caja suelta)? */
function sameSource(d: TaskData, s: Source): boolean {
  return s.m ? d['moduleId'] === s.m.id && typeof d['crateId'] !== 'number' : d['crateId'] === s.crate?.id;
}

/**
 * Raciones de `id` de una fuente que otros habitantes ya van a recoger (tarea «comer» camino de esa
 * fuente a por esa comida): así no van tres a por la misma lata.
 */
function reservedFood(sim: Simulation, npc: NpcState | undefined, s: Source, id: ItemId): number {
  let n = 0;
  for (const o of sim.state.npcs) {
    if (o === npc || o.task?.kind !== 'comer') continue;
    const d = td(o);
    if (d.stage === 'recoger' && d.phase === 'go' && d['food'] === id && sameSource(d, s)) n++;
  }
  return n;
}

/**
 * La mejor comida disponible (por preferencia) en una fuente alcanzable, y dónde está: si la
 * preferida está donde no se llega, se pasa a la siguiente. Con `npc`, descuenta las raciones que
 * otros ya van a recoger (si en el almacén más cercano no queda ninguna libre, prueba en otro).
 */
function bestFood(sim: Simulation, from?: Vec3, npc?: NpcState): { src: Source; id: ItemId } | null {
  for (const id of FOOD_PREFERENCE) {
    const src = findSource(sim, id, from, npc ? (s) => countItem(sourceInv(s), id) > reservedFood(sim, npc, s, id) : undefined);
    if (src) return { src, id };
  }
  return null;
}

/** ¿Hay comida a bordo aunque nadie pueda llegar a ella? */
function foodAboard(sim: Simulation): boolean {
  return FOOD_PREFERENCE.some((id) => anywhereAboard(sim, id));
}

/** ¿Hay agua a bordo (depósitos o botellas) aunque nadie pueda llegar a ella? */
function waterAboard(sim: Simulation): boolean {
  return sim.state.utilities.waterL >= WATER_PER_DRINK || anywhereAboard(sim, 'agua_potable');
}

function storageSpot(sim: Simulation, m: ModuleInstance): Vec3 | null {
  return moduleSpot(sim, m, m.type === 'cocina' ? ['despensa'] : ['estanteria', 'banco', 'torno'])?.pos ?? moduleSpot(sim, m)?.pos ?? null;
}

/** Hambre a partir de la que ya no se espera a asar el pescado: se come crudo (desesperación). */
const RAW_DESPERATE_HUNGER = 8;

/**
 * ¿Lo que lleva en la mano es una ración para comérsela tal cual? Una sola unidad de comida (una
 * pila de la bandeja del ahumadero o de una caja va al almacén, no a la boca) y, salvo desesperación,
 * que no sea pescado crudo (eso se asa).
 */
function mealInHand(npc: NpcState): boolean {
  const c = npc.carry;
  return !!c && c.qty === 1 && ITEMS[c.id]?.category === 'comida' && (c.id !== 'pescado_crudo' || npc.needs.hunger <= RAW_DESPERATE_HUNGER);
}

/** A la mesa (silla libre, comedor primero) con lo que lleva en la mano. */
function tablePlan(sim: Simulation, npc: NpcState, prio: number): Plan {
  const seat = freeSeat(sim, npc);
  return { kind: 'comer', prio, target: seat?.pos ?? null, data: { stage: 'mesa', seatKey: seat?.key ?? null, comedor: seat?.comedor ?? false }, duration: EAT_MINUTES };
}

function eatPlan(sim: Simulation, npc: NpcState, prio: number): Plan | null {
  if (mealInHand(npc)) return tablePlan(sim, npc, prio);
  const hand = npc.carry && ITEMS[npc.carry.id]?.category === 'comida' ? npc.carry : null;
  const food = bestFood(sim, npc.pos, npc);
  // Solo queda pescado crudo (en el almacén o en la mano): mejor asarlo un momento que arriesgarse a
  // enfermar (salvo desesperación).
  const rawOnly = food ? food.id === 'pescado_crudo' : hand?.id === 'pescado_crudo';
  if (rawOnly && npc.needs.hunger > RAW_DESPERATE_HUNGER) {
    const roast = roastPlan(sim, npc, prio);
    if (roast) return roast;
  }
  // Lo único que hay a mano es lo que lleva: se come una ración y el resto vuelve al almacén.
  if (!food) return hand ? tablePlan(sim, npc, prio) : null;
  const spot = sourceSpot(sim, food.src);
  if (!spot) return null;
  // `food`: lo que va a buscar (si al llegar ya no está, no se conforma con pescado crudo).
  return { kind: 'comer', prio, target: spot, ...(food.src.m ? { moduleId: food.src.m.id } : {}), data: { stage: 'recoger', food: food.id, ...sourceData(food.src) }, duration: EAT_MINUTES };
}

/**
 * Asar pescado para comer: cualquiera sabe poner un pescado en el fogón. Si ya hay algo al fuego,
 * espera junto a él; si el fogón está frío, echa leña de los almacenes. Paga solo con los
 * almacenes (como el cocinero). Devuelve null si no hay cocina operativa o nada con qué encenderla.
 */
function roastPlan(sim: Simulation, npc: NpcState, prio: number): Plan | null {
  if (blocked(sim, npc, 'asar')) return null;
  const k = kitchen(sim);
  if (!k) return null;
  const stove = stoveSpot(sim, k);
  if (!stove) return null;
  // Lo que espera tu vuelta no cuenta: nadie se queda de guardia por un plato que no avanza.
  const cooking = k.queue.some((j) => !waitsForPlayer(k, j) && ['pescado_asado', 'guiso', 'sopa'].includes(j.recipeId));
  if (cooking && fuelMinutes(k) > 0) {
    return { kind: 'trabajar', prio, target: stove.pos, moduleId: k.id, data: { job: 'vigilar', anim: 'cocinar', faceYaw: stove.faceYaw }, duration: 15 };
  }
  if (fuelMinutes(k) <= 0 && !fuelInStorage(sim, k)) return null;
  if (k.queue.length >= 6) return null;
  const r = RECIPES['pescado_asado'];
  if (!r) return null;
  // El pescado puede ser el que lleva en la mano (lo deja en la despensa al ponerse a asar).
  const miss = missingFor(storageInvs(sim), r.inputs);
  if (npc.carry?.id === 'pescado_crudo' && (miss['pescado_crudo'] ?? 0) <= npc.carry.qty) delete miss['pescado_crudo'];
  if (Object.keys(miss).length) return null;
  return {
    kind: 'trabajar',
    prio,
    target: stove.pos,
    moduleId: k.id,
    data: { job: 'asar', recipe: r.id, anim: 'cocinar', faceYaw: stove.faceYaw },
    duration: r.time + 1,
    ...(sim.rng.chance(0.5) ? { say: '¿Crudo? Ni hablar: lo aso en un momento.' } : {}),
  };
}

/** Silla libre (comedor primero) para comer o descansar. */
function freeSeat(sim: Simulation, npc: NpcState): { pos: Vec3; key: string; comedor: boolean } | null {
  const taken = new Set<string>();
  for (const n of sim.state.npcs) {
    if (n.id === npc.id) continue;
    const k = (n.task?.data as TaskData | undefined)?.['seatKey'];
    if (typeof k === 'string') taken.add(k);
  }
  let best: { pos: Vec3; key: string; comedor: boolean } | null = null;
  let bestD = Infinity;
  for (const p of sim.layout.props) {
    if (p.kind !== 'silla' || taken.has(p.key)) continue;
    const m = findModule(sim, p.moduleId);
    if (!m || m.status !== 'active' || m.fire > 0) continue;
    const spot = snapReachable(sim, { x: p.x, y: p.y, z: p.z }, 2.2);
    if (!spot || Math.hypot(spot.x - p.x, spot.z - p.z) > 2.2) continue;
    const comedor = m.type === 'comedor';
    const d = dist2(npc.pos, spot) + Math.abs(spot.y - npc.pos.y) * 5 - (comedor ? 30 : 0);
    if (d < bestD) {
      bestD = d;
      best = { pos: spot, key: p.key, comedor };
    }
  }
  return best;
}

/* ---- Asientos (sillas y sofá) y sala común ---- */

/** Dónde se sienta quien reserva un asiento: una silla (`key` del mueble) o una plaza del sofá (`key@i`). */
export interface SeatPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  moduleId: number;
  kind: 'silla' | 'sofa';
}

/** Posición y orientación de un asiento por su clave (null si el mueble ya no existe). */
export function seatPose(sim: Simulation, key: string): SeatPose | null {
  const at = key.indexOf('@');
  const base = at >= 0 ? key.slice(0, at) : key;
  const prop = sim.layout.props.find((p) => p.key === base);
  if (!prop) return null;
  if (prop.kind === 'silla' && at < 0) return { x: prop.x, y: prop.y, z: prop.z, yaw: prop.yaw, moduleId: prop.moduleId, kind: 'silla' };
  if (prop.kind !== 'sofa' || at < 0) return null;
  const off = SOFA_SEATS[Number(key.slice(at + 1))];
  if (off === undefined) return null;
  // Eje largo del mueble (x local) y su frente (−z local), en coordenadas del barco.
  const ax = Math.cos(prop.yaw);
  const az = -Math.sin(prop.yaw);
  const fx = -Math.sin(prop.yaw);
  const fz = -Math.cos(prop.yaw);
  return { x: prop.x + ax * off + fx * SOFA_SEAT_FORWARD, y: prop.y, z: prop.z + az * off + fz * SOFA_SEAT_FORWARD, yaw: prop.yaw, moduleId: prop.moduleId, kind: 'sofa' };
}

/** Plazas de los sofás de la sala común (para la vista: se sientan como en una silla). */
export function loungeSeats(sim: Simulation): (SeatPose & { key: string })[] {
  const out: (SeatPose & { key: string })[] = [];
  for (const p of sim.layout.props) {
    if (p.kind !== 'sofa') continue;
    SOFA_SEATS.forEach((_, i) => {
      const key = `${p.key}@${i}`;
      const s = seatPose(sim, key);
      if (s) out.push({ ...s, key });
    });
  }
  return out;
}

/** Asientos y puestos de juego reservados por otros habitantes. */
function reservedSpots(sim: Simulation, npc: NpcState): Set<string> {
  const taken = new Set<string>();
  for (const n of sim.state.npcs) {
    if (n.id === npc.id) continue;
    const d = n.task?.data as TaskData | undefined;
    if (typeof d?.['seatKey'] === 'string') taken.add(d['seatKey'] as string);
    if (typeof d?.['spotKey'] === 'string') taken.add(d['spotKey'] as string);
  }
  return taken;
}

/** Salas comunes en uso (terminadas, sin fuego). */
function loungeModules(sim: Simulation): ModuleInstance[] {
  return sim.state.ship.modules.filter((m) => m.type === 'sala_comun' && m.status === 'active' && m.fire <= 0);
}

/** Plaza libre del sofá de una sala común y el punto desde el que se sienta. */
function freeSofaSeat(sim: Simulation, npc: NpcState, m: ModuleInstance): { key: string; stand: Vec3 } | null {
  const taken = reservedSpots(sim, npc);
  for (const p of propsOf(sim, m.id)) {
    if (p.kind !== 'sofa') continue;
    for (let i = 0; i < SOFA_SEATS.length; i++) {
      const key = `${p.key}@${i}`;
      if (taken.has(key)) continue;
      const seat = seatPose(sim, key);
      if (!seat) continue;
      const fx = -Math.sin(seat.yaw);
      const fz = -Math.cos(seat.yaw);
      const stand = snapReachable(sim, { x: seat.x + fx * 0.9, y: seat.y, z: seat.z + fz * 0.9 }, 1.2);
      if (stand && Math.hypot(stand.x - seat.x, stand.z - seat.z) <= 1.8) return { key, stand };
    }
  }
  return null;
}

/** Puestos alrededor de la mesa de juegos de una sala común (alcanzables), mirando a la mesa. */
export function gameSpots(sim: Simulation, m: ModuleInstance): { key: string; pos: Vec3; yaw: number }[] {
  const out: { key: string; pos: Vec3; yaw: number }[] = [];
  for (const p of propsOf(sim, m.id)) {
    if (p.kind !== 'mesa_juegos') continue;
    let n = 0;
    // Primero los cuatro lados y luego las esquinas.
    const order = Array.from({ length: GAME_DIRECTIONS }, (_, i) => i).sort((a, b) => (a % 2) - (b % 2) || a - b);
    for (const i of order) {
      if (n >= GAME_SPOTS) break;
      const a = p.yaw + (i * Math.PI * 2) / GAME_DIRECTIONS;
      const want = { x: p.x - Math.sin(a) * GAME_REACH, y: p.y, z: p.z - Math.cos(a) * GAME_REACH };
      const pos = snapReachable(sim, want, 0.6);
      if (!pos || Math.hypot(pos.x - want.x, pos.z - want.z) > 0.6 || Math.hypot(pos.x - p.x, pos.z - p.z) > GAME_REACH + 0.5) continue;
      if (out.some((o) => o.key.startsWith(`${p.key}@`) && Math.hypot(o.pos.x - pos.x, o.pos.z - pos.z) < GAME_SPACING)) continue;
      out.push({ key: `${p.key}@${i}`, pos, yaw: yawTo(pos, p) });
      n++;
    }
  }
  return out;
}

/** Quién está jugando ya en la mesa de juegos de una sala (por puesto reservado y en su sitio). */
function playersAt(sim: Simulation, m: ModuleInstance, except?: NpcState): NpcState[] {
  return sim.state.npcs.filter((n) => {
    if (n === except || !isPresent(n) || n.task?.kind !== 'ocio') return false;
    const d = td(n);
    return d.job === 'sala' && d['game'] === true && n.task.targetModuleId === m.id;
  });
}

/**
 * Ocio en la sala común: jugar a la mesa de juegos (si ya hay alguien, o con quien se apunte) o
 * sentarse en el sofá a leer o descansar. Null si no hay sala, sitio libre o modo de llegar.
 */
function loungePlan(sim: Simulation, npc: NpcState): Plan | null {
  if (blocked(sim, npc, 'sala')) return null;
  const rooms = loungeModules(sim).sort((a, b) => dist2(npc.pos, moduleCenter(a, sim.state.ship.width)) - dist2(npc.pos, moduleCenter(b, sim.state.ship.width)));
  for (const m of rooms) {
    const taken = reservedSpots(sim, npc);
    const spots = gameSpots(sim, m).filter((s) => !taken.has(s.key));
    const playing = playersAt(sim, m, npc).length;
    const wantsGame = spots.length > 0 && (playing > 0 || (!!chatPartner(sim, npc) && sim.rng.chance(0.5)));
    if (wantsGame) {
      const s = spots[0]!;
      return { kind: 'ocio', prio: PRIO.ocio, target: s.pos, moduleId: m.id, data: { job: 'sala', game: true, spotKey: s.key, faceYaw: s.yaw, anim: 'jugar' }, duration: sim.rng.range(25, 45) };
    }
    const seat = freeSofaSeat(sim, npc, m);
    if (seat) {
      const read = sim.rng.chance(0.4);
      return { kind: 'ocio', prio: PRIO.ocio, target: seat.stand, moduleId: m.id, data: { job: 'sala', seatKey: seat.key, read }, duration: sim.rng.range(25, 50) };
    }
    if (spots.length) {
      const s = spots[0]!;
      return { kind: 'ocio', prio: PRIO.ocio, target: s.pos, moduleId: m.id, data: { job: 'sala', game: true, spotKey: s.key, faceYaw: s.yaw, anim: 'jugar' }, duration: sim.rng.range(20, 35) };
    }
  }
  return null;
}

/** Empieza el rato en la sala: el confort se nota en el ánimo, y quien juega solo invita a alguien. */
function startLounge(sim: Simulation, npc: NpcState): void {
  const t = npc.task!;
  const d = td(npc);
  const m = findModule(sim, t.targetModuleId ?? -1);
  const mem = memoOf(sim, npc);
  mem.loungeAt = sim.state.time;
  mem.loungeComfort = m ? moduleStat(m, 'comfort') : 0;
  if (!m || d['game'] !== true) {
    if (sim.rng.chance(0.5)) sayFrom(sim, npc, d['read'] ? LINES.read : LINES.sofa);
    return;
  }
  if (playersAt(sim, m, npc).length) {
    if (sim.rng.chance(0.5)) sayFrom(sim, npc, LINES.game);
    return;
  }
  // Solo en la mesa: invita a quien esté libre cerca a una partida.
  const p = chatPartner(sim, npc);
  if (p && (!p.task || p.task.kind === 'ocio') && !isSeated(p)) {
    const taken = reservedSpots(sim, p);
    taken.add(d['spotKey'] as string);
    const spot = gameSpots(sim, m).find((s) => !taken.has(s.key));
    if (spot && startPlan(sim, p, { kind: 'ocio', prio: PRIO.ocio, target: spot.pos, moduleId: m.id, data: { job: 'sala', game: true, spotKey: spot.key, faceYaw: spot.yaw, anim: 'jugar' }, duration: Math.max(10, (t.until ?? sim.state.time) - sim.state.time) })) {
      say(sim, npc, `¿Una partida, ${p.name}?`);
      return;
    }
  }
  sayFrom(sim, npc, LINES.solitaire);
}

/**
 * Termina el rato en la sala: el ánimo lo recuerda y se llevan algo mejor con quien estaba allí (una
 * vez cada `LOUNGE_PAIR_COOLDOWN` por pareja y hasta `LOUNGE_RELATION_CAP`; si no congenian, puede
 * acabar en roce, y con quien ya hay roces no acerca).
 */
function endLounge(sim: Simulation, npc: NpcState): void {
  const t = npc.task;
  if (!t || t.kind !== 'ocio' || td(npc).job !== 'sala' || td(npc).phase !== 'act') return;
  const now = sim.state.time;
  const mem = memoOf(sim, npc);
  mem.loungeAt = now;
  for (const o of sim.state.npcs) {
    if (o === npc || !isPresent(o) || o.task?.kind !== 'ocio' || o.task.targetModuleId !== t.targetModuleId) continue;
    if (td(o).job !== 'sala' || td(o).phase !== 'act') continue;
    if (now - (mem.loungeWith[o.id] ?? -Infinity) < LOUNGE_PAIR_COOLDOWN) continue;
    mem.loungeWith[o.id] = now;
    memoOf(sim, o).loungeWith[npc.id] = now;
    shareRelation(sim, npc, o, LOUNGE_RELATION, LOUNGE_RELATION_CAP, LINES.loungeFriction);
  }
}

/**
 * Llega a la fuente: coge la mejor ración que quede. Pescado crudo solo si eso es lo que vino a
 * buscar (no había nada más y no se podía asar, o está desesperado): si alguien se llevó la última
 * lata, no se conforma con un pescado crudo, sino que vuelve a decidir (otra fuente, o asarlo).
 */
function pickUpFood(sim: Simulation, npc: NpcState): void {
  const d = td(npc);
  const src = sourceOf(sim, d);
  const rawOk = d['food'] === 'pescado_crudo' || npc.needs.hunger <= RAW_DESPERATE_HUNGER;
  let got: ItemId | null = null;
  if (src && sourceInv(src)) {
    for (const id of FOOD_PREFERENCE) {
      if (id === 'pescado_crudo' && !rawOk) continue;
      if (takeFromSource(sim, src, id, 1) === 1) {
        got = id;
        break;
      }
    }
  }
  if (!got) {
    // Se la han llevado: volver a decidir (otra fuente o asar el pescado), como mucho dos veces.
    const tries = (d['tries'] as number | undefined) ?? 0;
    const prio = d.prio;
    const alt = tries < 2 ? eatPlan(sim, npc, prio) : null;
    if (alt) {
      if (alt.kind === 'comer') alt.data = { ...(alt.data ?? {}), tries: tries + 1 };
      if (startPlan(sim, npc, alt)) return;
    }
    abortTask(sim, npc, 'comer', 15);
    return;
  }
  npc.carry = { id: got, qty: 1 };
  startPlan(sim, npc, tablePlan(sim, npc, d.prio));
}

function finishEating(sim: Simulation, npc: NpcState): void {
  const c = npc.carry;
  const d = td(npc);
  const mem = memoOf(sim, npc);
  if (!c) return;
  const def = ITEMS[c.id];
  const eff = def?.consume;
  // Se come UNA ración; si llevaba una pila (de una bandeja o una caja), el resto vuelve al almacén.
  npc.carry = null;
  if (c.qty > 1) storeOrDrop(sim, [{ id: c.id, qty: c.qty - 1 }], npc.pos, 'Comida');
  if (eff) {
    npc.needs.hunger = clamp(npc.needs.hunger + (eff.hunger ?? 0), 0, 100);
    npc.needs.thirst = clamp(npc.needs.thirst + (eff.thirst ?? 0), 0, 100);
    npc.needs.energy = clamp(npc.needs.energy + (eff.energy ?? 0), 0, 100);
    npc.needs.health = clamp(npc.needs.health + Math.max(0, eff.health ?? 0), 0, 100);
  }
  mem.lastMealAt = sim.state.time;
  if (COOKED_FOOD.has(c.id)) mem.ateCookedAt = sim.state.time;
  if (d['comedor']) {
    mem.comedorAt = sim.state.time;
    const seat = typeof d['seatKey'] === 'string' ? seatPose(sim, d['seatKey'] as string) : null;
    const room = seat ? findModule(sim, seat.moduleId) : undefined;
    mem.comedorComfort = room ? moduleStat(room, 'comfort') : mem.comedorComfort;
  }
  // Compartir mesa acerca: quien sigue comiendo a su lado se lleva un poco mejor con él (hasta
  // `MEAL_RELATION_CAP`), salvo que no congenien, que puede acabar en roce.
  if (d.stage === 'mesa') {
    for (const o of sim.state.npcs) {
      if (o === npc || !isPresent(o) || o.task?.kind !== 'comer') continue;
      const od = td(o);
      if (od.stage !== 'mesa' || od.phase !== 'act' || Math.abs(o.pos.y - npc.pos.y) > 1 || dist2(o.pos, npc.pos) > 3) continue;
      shareRelation(sim, npc, o, MEAL_RELATION, MEAL_RELATION_CAP, LINES.mealFriction);
    }
  }
  // A veces comenta lo que come (sin repetir lo último que dijo comiendo).
  const lines = LINES.eat[c.id];
  if (lines?.length && sim.rng.chance(EAT_TALK_CHANCE)) {
    const fresh = lines.filter((l) => l !== mem.lastEatLine);
    const line = sim.rng.pick(fresh.length ? fresh : lines);
    mem.lastEatLine = line;
    say(sim, npc, line);
  }
  if (c.id === 'pescado_crudo' && !npc.sick && sim.rng.chance(RAW_FISH_SICK)) {
    if (!startEvent(sim, 'enfermedad', { npcId: npc.id, cause: 'comió pescado crudo', scripted: true })) npc.sick = true;
  }
}

function drinkPlan(sim: Simulation, npc: NpcState, prio: number): Plan | null {
  const u = sim.state.utilities;
  if (u.waterL >= WATER_PER_DRINK) {
    const tank = sim.state.ship.modules.find((m) => m.type === 'deposito' && m.status !== 'construction' && m.fire <= 0 && moduleSpot(sim, m));
    if (tank) {
      const spot = moduleSpot(sim, tank)!;
      return { kind: 'beber', prio, target: spot.pos, moduleId: tank.id, data: { stage: 'deposito', faceYaw: spot.prop ? yawTo(spot.pos, spot.prop) : undefined }, duration: DRINK_MINUTES };
    }
  }
  if (npc.carry?.id === 'agua_potable') return { kind: 'beber', prio, target: null, data: { stage: 'mano' }, duration: DRINK_MINUTES };
  const src = findSource(sim, 'agua_potable', npc.pos);
  if (src) {
    const spot = sourceSpot(sim, src);
    if (spot) return { kind: 'beber', prio, target: spot, ...(src.m ? { moduleId: src.m.id } : {}), data: { stage: 'botella', ...sourceData(src) }, duration: DRINK_MINUTES };
  }
  return null;
}

function finishDrinking(sim: Simulation, npc: NpcState): void {
  const d = td(npc);
  const u = sim.state.utilities;
  if (d.stage === 'deposito') {
    if (u.waterL >= WATER_PER_DRINK) {
      u.waterL = Math.max(0, u.waterL - WATER_PER_DRINK);
      npc.needs.thirst = clamp(npc.needs.thirst + DRINK_THIRST, 0, 100);
    }
    return;
  }
  const c = npc.carry;
  if (c?.id === 'agua_potable') {
    // Una botella; las demás (de una caja que estaba ordenando), al almacén.
    npc.carry = null;
    if (c.qty > 1) storeOrDrop(sim, [{ id: c.id, qty: c.qty - 1 }], npc.pos, 'Botellas');
    npc.needs.thirst = clamp(npc.needs.thirst + (ITEMS['agua_potable']?.consume?.thirst ?? DRINK_THIRST), 0, 100);
  }
}

/* ---- Trabajo ---- */

function kitchen(sim: Simulation): ModuleInstance | null {
  return sim.state.ship.modules.find((m) => m.type === 'cocina' && m.status === 'active' && m.fire <= 0) ?? null;
}

function readyFoodCount(sim: Simulation): number {
  let n = 0;
  for (const id of READY_FOOD) n += storageCount(sim, id);
  return n;
}

function foodLow(sim: Simulation): boolean {
  return readyFoodCount(sim) < presentCount(sim) * FOOD_STOCK_PER_NPC + 2;
}

/** Raciones a bordo para los habitantes: comida lista más lo que se puede cocinar o comer crudo. */
function foodStock(sim: Simulation): number {
  return readyFoodCount(sim) + storageCount(sim, 'pescado_crudo') + storageCount(sim, 'hortaliza');
}

/** ¿Hay que salir a pescar para no pasar hambre? `factor` = raciones por habitante como objetivo. */
function needsFishing(sim: Simulation, factor = SUBSISTENCE_STOCK_PER_NPC): boolean {
  return foodStock(sim) < presentCount(sim) * factor;
}

function presentCount(sim: Simulation): number {
  return Math.max(1, sim.state.npcs.filter(isPresent).length);
}

/** Receta que el cocinero puede preparar con lo que hay en los almacenes (reservando agua). */
function chooseRecipe(sim: Simulation): string | null {
  const invs = storageInvs(sim);
  const water = countIn(invs, 'agua_potable');
  for (const id of ['guiso', 'pescado_asado', 'sopa']) {
    const r = RECIPES[id];
    if (!r) continue;
    if (Object.keys(missingFor(invs, r.inputs)).length) continue;
    if ((r.inputs['agua_potable'] ?? 0) > 0 && water - (r.inputs['agua_potable'] ?? 0) < WATER_BOTTLE_RESERVE) continue;
    return id;
  }
  return null;
}

/**
 * Combustible que hay en los almacenes para el fogón, el ahumadero o el generador. El fogón tira de
 * la madera que sobra (la grúa y el gancho la traen a diario) y guarda los bidones; el generador,
 * al revés: bidones (un bidón da 6 h; tres maderas, 2 h) y madera solo si sobra, sin tocar la
 * reserva del fogón (`GEN_WOOD_RESERVE`).
 */
function fuelInStorage(sim: Simulation, m?: ModuleInstance): { id: ItemId; qty: number } | null {
  const comb = storageCount(sim, 'combustible');
  const wood = storageCount(sim, 'madera');
  const opts: { id: ItemId; qty: number }[] = [];
  if (m?.type === 'generador') {
    if (comb > 0) opts.push({ id: 'combustible', qty: 1 });
    if (wood >= GEN_WOOD_RESERVE + 3) opts.push({ id: 'madera', qty: 3 });
  } else {
    if (wood > 10) opts.push({ id: 'madera', qty: 3 });
    if (comb > 0) opts.push({ id: 'combustible', qty: 1 });
    if (wood >= 3 && wood <= 10) opts.push({ id: 'madera', qty: 3 });
  }
  // Solo lo que cabe en la ranura de combustible (si ya tiene un bidón, no se le echa madera encima).
  const fits = m?.fuelInv ? opts.filter((o) => spaceFor(m.fuelInv!, o.id) > 0) : opts;
  return fits[0] ?? null;
}

/* ---- Generador: combustible para el día y para la noche ---- */

/** Madera que el generador deja siempre en los almacenes para el fogón y el ahumadero (dos cargas). */
const GEN_WOOD_RESERVE = 6;
/** De día, se recarga el generador cuando le quedan menos de estos minutos. */
export const GEN_FUEL_LOW = 90;
/** Desde esta hora, la recarga ha de durar hasta la próxima jornada (más `GEN_FUEL_MARGIN`). */
export const GEN_EVENING_FROM = WORK_TO - 4;
export const GEN_FUEL_MARGIN = 120;
/** Fuera de horario, quien lo atiende se levanta si al generador le quedan menos de estos minutos. */
export const GEN_FUEL_ALERT = 45;
/** Cargas como mucho en una recarga (bidones o tandas de tres maderas). */
const GEN_MAX_LOADS = 12;

/** Minutos que faltan para la próxima jornada de trabajo (`WORK_FROM`). */
function minutesToWork(sim: Simulation): number {
  const left = WORK_FROM * 60 - minuteOfDay(sim.state.time);
  return left > 0 ? left : left + 24 * 60;
}

/**
 * Minutos de combustible que debe tener el generador: de día, `GEN_FUEL_LOW`; desde media tarde y de
 * noche, lo que falte hasta la próxima jornada con margen (así no se apaga de madrugada con los
 * bidones en el almacén mientras el mecánico duerme).
 */
function genFuelTarget(sim: Simulation): number {
  const h = hourOf(sim.state.time);
  if (h >= WORK_FROM && h < GEN_EVENING_FROM) return GEN_FUEL_LOW;
  return Math.max(GEN_FUEL_LOW, minutesToWork(sim) + GEN_FUEL_MARGIN);
}

/** ¿Hace falta que el generador funcione? (está en marcha, o algún consumidor encendido pide energía). */
function generatorWanted(sim: Simulation, g: ModuleInstance): boolean {
  if (g.powered) return true;
  return sim.state.ship.modules.some((m) => isConsumer(sim, m) && currentDemand(sim, m) > 0);
}

/**
 * Quién atiende los generadores: el mecánico (sano y a bordo) o, si no hay, el primero que pueda.
 * Solo esa persona se levanta de noche para recargarlo.
 */
function fuelKeeper(sim: Simulation): NpcState | null {
  let first: NpcState | null = null;
  for (const n of sim.state.npcs) {
    if (!isPresent(n) || n.sick || !fit(n)) continue;
    if (n.role === 'mecanico') return n;
    first ??= n;
  }
  return first;
}

/**
 * Recargar un generador que se queda corto de combustible (encendido, terminado, sin fuego y con
 * algo que echarle en los almacenes; si ya va otro, no). Carga hasta `target` minutos de una vez.
 * `alert`: solo si está a punto de apagarse con consumidores que lo necesitan (de noche).
 */
function generatorFuelPlan(sim: Simulation, npc: NpcState, prio: number, alert = false): Plan | null {
  for (const g of sim.state.ship.modules) {
    if (g.type !== 'generador' || g.status !== 'active' || !g.on || g.fire > 0 || !g.fuelInv) continue;
    const left = fuelMinutes(g);
    const target = genFuelTarget(sim);
    if (left >= (alert ? Math.min(GEN_FUEL_ALERT, target) : target)) continue;
    if (alert && !generatorWanted(sim, g)) continue;
    if (!fuelInStorage(sim, g) || blocked(sim, npc, `combustible:${g.id}`)) continue;
    if (sim.state.npcs.some((n) => n !== npc && n.task?.kind === 'trabajar' && td(n).job === 'combustible' && n.task.targetModuleId === g.id)) continue;
    const t = workTarget(sim, g);
    if (!t) continue;
    return { kind: 'trabajar', prio, target: t.pos, moduleId: g.id, data: { job: 'combustible', anim: 'reparar', faceYaw: t.faceYaw, fuelTarget: target, matchesRole: npc.role === 'mecanico' }, duration: 5 };
  }
  return null;
}

/** Fuera de horario: quien atiende los generadores se levanta si uno está a punto de apagarse. */
function urgentFuelPlan(sim: Simulation, npc: NpcState): Plan | null {
  if (npc.sick || npc.injured || npc.needs.energy <= 10 || fuelKeeper(sim) !== npc) return null;
  const p = generatorFuelPlan(sim, npc, PRIO.urgente, true);
  if (p) p.say = 'El generador se está quedando sin combustible: voy a llenarlo.';
  return p;
}

/** Pasa combustible de los almacenes a la ranura de un módulo. */
function loadFuelFromStorage(sim: Simulation, m: ModuleInstance): boolean {
  const f = fuelInStorage(sim, m);
  if (!f || !m.fuelInv) return false;
  const got = takeFromStorage(sim, f.id, f.qty);
  if (!got) return false;
  const left = addItem(m.fuelInv, f.id, got);
  if (left > 0) depositToStorage(sim, f.id, left);
  return got - left > 0;
}

function workTarget(sim: Simulation, m: ModuleInstance, kinds?: string[]): { pos: Vec3; faceYaw?: number } | null {
  const s = moduleSpot(sim, m, kinds);
  if (!s) return null;
  return s.prop ? { pos: s.pos, faceYaw: yawTo(s.pos, s.prop) } : { pos: s.pos };
}

/** Fogón de una cocina. */
function stoveProp(sim: Simulation, k: ModuleInstance): PropInstance | null {
  return propsOf(sim, k.id).find((p) => p.kind === 'fogon') ?? null;
}

/**
 * Punto de trabajo junto al fogón que NO ocupa su punto de uso (el que usa el jugador para abrir
 * la cocina): a un lado del fogón y a su alcance, lejos de `avoid` (el jugador) si se indica. Si
 * no hay hueco a los lados, el propio punto de uso.
 */
function stoveSpot(sim: Simulation, k: ModuleInstance, avoid?: Vec3): { pos: Vec3; faceYaw?: number } | null {
  const prop = stoveProp(sim, k);
  if (!prop) return workTarget(sim, k, ['fogon']);
  const sp = propSpot(sim, prop);
  if (!sp) return null;
  // Delante del mueble (como `nav.standPoint`) y su perpendicular.
  const fx = -Math.sin(prop.yaw);
  const fz = -Math.cos(prop.yaw);
  for (const off of [0.9, -0.9, 1.3, -1.3]) {
    const q = { x: sp.x - fz * off, y: sp.y, z: sp.z + fx * off };
    const n = sim.nav.locate(q);
    if (!n || !isReachableNode(sim, n)) continue;
    const w = sim.nav.worldOf(n);
    if (Math.abs(w.y - sp.y) > 0.4 || Math.hypot(w.x - sp.x, w.z - sp.z) < 0.6) continue;
    if (Math.hypot(w.x - prop.x, w.z - prop.z) > 2.4) continue;
    if (avoid && Math.hypot(w.x - avoid.x, w.z - avoid.z) < 1) continue;
    // Con el jugador cerca, tampoco entre el punto de uso y el fogón: se lo taparía.
    if (avoid && inStoveAccess(sim, w)) continue;
    return { pos: w, faceYaw: yawTo(w, prop) };
  }
  return { pos: sp, faceYaw: yawTo(sp, prop) };
}

/**
 * Quien trabaja en el fogón le deja sitio al jugador: si este se acerca y el habitante está en el
 * punto de uso, da un paso a un lado (sin dejar lo que esté haciendo).
 */
function stepAsideFromStove(sim: Simulation, npc: NpcState): void {
  const t = npc.task;
  const d = td(npc);
  if (!t || d.anim !== 'cocinar') return;
  const p = sim.state.player;
  if (!p.alive || p.sleeping || Math.abs(p.pos.y - npc.pos.y) > 1.2) return;
  const k = findModule(sim, t.targetModuleId ?? -1);
  const prop = k?.type === 'cocina' ? stoveProp(sim, k) : null;
  const sp = prop ? propSpot(sim, prop) : null;
  if (!k || !sp || dist2(npc.pos, sp) > 0.5) return;
  // El jugador quiere usar el fogón: está a menos de STOVE_CLEAR_RANGE de su punto de uso.
  if (Math.hypot(p.pos.x - sp.x, p.pos.z - sp.z) > STOVE_CLEAR_RANGE) return;
  const alt = stoveSpot(sim, k, p.pos);
  if (!alt || dist2(alt.pos, npc.pos) < 0.5) return;
  npc.path = [{ ...alt.pos }];
  t.targetPos = { ...alt.pos };
  if (alt.faceYaw !== undefined) d.faceYaw = alt.faceYaw;
}

/* ---- Dejar paso al jugador ---- */

/**
 * Los gatitos parados (de pie trabajando o esperando) no se plantan en medio: si el jugador viene
 * hacia uno (a menos de YIELD_NEAR y mirándole) o lleva YIELD_BRUSH_TIME rozándole, da un pasito
 * (YIELD_STEP) hacia un lado libre y sigue con lo suyo. El lado se elige por geometría, sin azar:
 * el nodo vecino de la rejilla de navegación (la misma que usan sus rutas: paredes y muebles
 * inflados con su radio), alcanzable, en el mismo piso y a la vista, que más le aparta de la línea
 * por la que avanza el jugador. Sentados, tumbados, en una charla o hablando contigo (`holdNpc`)
 * no se mueven. El estado del pasito vive en memoria y no se guarda con la partida.
 */
/** Distancia (m, de centro a centro) a la que el jugador que viene de frente le hace apartarse. */
export const YIELD_NEAR = 0.8;
/** Distancia (m) de roce: radios del habitante (0,3) y del jugador (0,32) más holgura. */
export const YIELD_TOUCH = 0.75;
/** Tiempo (min de juego, = s reales) rozando al jugador tras el cual se aparta aunque no le mire. */
export const YIELD_BRUSH_TIME = 0.4;
/** Pausa (min) tras un pasito antes de poder dar otro (para que no oscile). */
export const YIELD_COOLDOWN = 1.5;
/** Largo del pasito (m): de un nodo de la rejilla a un vecino. */
export const YIELD_STEP: readonly [number, number] = [0.45, 0.8];
/** El jugador «quiere usar» el fogón si está a menos de esto (m) de su punto de uso. */
export const STOVE_CLEAR_RANGE = 1.2;

interface YieldMemo {
  /** Minutos que lleva rozando al jugador. */
  brush: number;
  /** Pasito en curso: puntos por recorrer, tarea durante la que se dio y actividad que tenía. */
  path: Vec3[];
  task: NpcState['task'];
  activity: NpcActivity;
  /** De dónde se apartó la última vez (no vuelve allí en el siguiente) y hasta cuándo no repite. */
  from: Vec3 | null;
  until: number;
  /** Sin hueco junto al fogón: no vuelve a buscarlo (una ruta) hasta este minuto. */
  stoveAt: number;
}

const yieldMemos = new WeakMap<Simulation, Map<string, YieldMemo>>();

function yieldMemo(sim: Simulation, npc: NpcState): YieldMemo {
  let all = yieldMemos.get(sim);
  if (!all) yieldMemos.set(sim, (all = new Map()));
  let m = all.get(npc.id);
  if (!m) all.set(npc.id, (m = { brush: 0, path: [], task: null, activity: 'idle', from: null, until: -Infinity, stoveAt: -Infinity }));
  return m;
}

/** Punto de uso del fogón de una cocina (donde se pone el jugador para abrirla). */
interface StoveUse {
  pos: Vec3;
  moduleId: number;
  /** Centro del fogón. */
  prop: { x: number; z: number };
}

/** Puntos de uso de los fogones (memorizados por revisión del barco y estado de la partida). */
const stoveUsesMemo = new WeakMap<Simulation, { rev: number; state: unknown; uses: StoveUse[] }>();

function stoveUses(sim: Simulation): StoveUse[] {
  const rev = sim.state.ship.revision;
  const c = stoveUsesMemo.get(sim);
  if (c && c.rev === rev && c.state === sim.state) return c.uses;
  const uses: StoveUse[] = [];
  for (const m of sim.state.ship.modules) {
    if (m.type !== 'cocina' || m.status === 'construction') continue;
    const prop = stoveProp(sim, m);
    const sp = prop ? propSpot(sim, prop) : null;
    if (sp && prop) uses.push({ pos: sp, moduleId: m.id, prop: { x: prop.x, z: prop.z } });
  }
  stoveUsesMemo.set(sim, { rev, state: sim.state, uses });
  return uses;
}

/** Punto de uso de un fogón a menos de `r` m de `p` (mismo piso), o null. */
function stoveUseNear(sim: Simulation, p: Vec3, r = 0.45): StoveUse | null {
  return stoveUses(sim).find((s) => Math.abs(s.pos.y - p.y) < 0.6 && Math.hypot(s.pos.x - p.x, s.pos.z - p.z) < r) ?? null;
}

/**
 * ¿El punto está en el acceso a un fogón: su punto de uso o entre este y el mueble? Ahí un gatito
 * tapa el fogón (el jugador le enfocaría a él en vez de a la cocina).
 */
function inStoveAccess(sim: Simulation, w: Vec3): boolean {
  for (const u of stoveUses(sim)) {
    if (Math.abs(u.pos.y - w.y) > 0.6) continue;
    const ax = u.pos.x;
    const az = u.pos.z;
    const bx = u.prop.x - ax;
    const bz = u.prop.z - az;
    if (Math.hypot(w.x - ax, w.z - az) < 0.45) return true;
    const len2 = bx * bx + bz * bz;
    const t = len2 > 1e-9 ? clamp(((w.x - ax) * bx + (w.z - az) * bz) / len2, 0, 1) : 0;
    if (t > 0 && Math.hypot(w.x - (ax + bx * t), w.z - (az + bz * t)) < 0.5) return true;
  }
  return false;
}

/** Distancia (m) al punto de uso de fogón más cercano del mismo piso (Infinity si no hay). */
function stoveUseDist(sim: Simulation, p: Vec3): number {
  let best = Infinity;
  for (const u of stoveUses(sim)) {
    if (Math.abs(u.pos.y - p.y) < 0.6) best = Math.min(best, Math.hypot(u.pos.x - p.x, u.pos.z - p.z));
  }
  return best;
}

/** ¿Está parado y de pie (trabajando o esperando), sin charla ni cama ni silla? */
function canStepAside(npc: NpcState): boolean {
  const t = npc.task;
  if (!t || td(npc).phase !== 'act' || npc.path.length || isSeated(npc) || onBed(npc)) return false;
  const a = npc.activity;
  if (a === 'sleeping' || a === 'socializing' || a === 'injured' || a === 'away' || a === 'walking') return false;
  const k = t.kind as TaskKind;
  return k !== 'dormir' && k !== 'descansar' && k !== 'charlar' && k !== 'discutir' && k !== 'partir' && k !== 'expedicion';
}

/**
 * Nodo vecino al que apartarse de la línea que pasa por `from` con dirección `dir` (unitaria): a
 * YIELD_STEP de distancia, alcanzable, en el mismo piso, a la vista desde donde está, más lejos de
 * `from` que ahora y al menos 0,2 m más apartado de esa línea. Sin pisar el punto de uso de un
 * fogón, a otro habitante ni el sitio del que acaba de apartarse. null si no hay hueco.
 */
function sideStepSpot(sim: Simulation, npc: NpcState, from: { x: number; z: number }, dir: { x: number; z: number }, ym: YieldMemo): Vec3 | null {
  const nav = sim.nav;
  const here = nav.locate(npc.pos);
  if (!here || !isReachableNode(sim, here)) return null;
  const lateral = (p: { x: number; z: number }) => Math.abs((p.x - from.x) * dir.z - (p.z - from.z) * dir.x);
  const lat0 = lateral(npc.pos);
  const d0 = Math.hypot(npc.pos.x - from.x, npc.pos.z - from.z);
  const use0 = stoveUseDist(sim, npc.pos);
  let best: Vec3 | null = null;
  let bestScore = -Infinity;
  for (let di = -2; di <= 2; di++) {
    for (let dj = -2; dj <= 2; dj++) {
      if (!di && !dj) continue;
      const q = { level: here.level, i: here.i + di, j: here.j + dj };
      if (!nav.inside(q.i, q.j) || !isReachableNode(sim, q)) continue;
      const w = nav.worldOf(q);
      const step = Math.hypot(w.x - npc.pos.x, w.z - npc.pos.z);
      if (step < YIELD_STEP[0] || step > YIELD_STEP[1] || Math.abs(w.y - npc.pos.y) > 0.3) continue;
      if (Math.hypot(w.x - from.x, w.z - from.z) <= d0) continue;
      const lat = lateral(w);
      if (lat < lat0 + 0.2) continue;
      if (ym.from && Math.hypot(w.x - ym.from.x, w.z - ym.from.z) < 0.3) continue;
      if (inStoveAccess(sim, w)) continue;
      // Cerca de un fogón, nunca hacia su punto de uso (p. ej. al fondo de un rincón con el fogón).
      const use = stoveUseDist(sim, w);
      if (use < 1 && use < use0 - 1e-6) continue;
      const pl = sim.state.player;
      if (pl.alive && Math.abs(pl.pos.y - w.y) < 1.2 && Math.hypot(pl.pos.x - w.x, pl.pos.z - w.z) < 0.65) continue;
      if (sim.state.npcs.some((o) => o !== npc && isPresent(o) && Math.abs(o.pos.y - w.y) < 1 && Math.hypot(o.pos.x - w.x, o.pos.z - w.z) < 0.5)) continue;
      if (!nav.lineOfSight(here, q)) continue;
      // Lo más apartado posible con el paso más corto; empates: el primero (orden fijo).
      const score = lat - 0.5 * step;
      if (score > bestScore + 1e-9) {
        bestScore = score;
        best = w;
      }
    }
  }
  return best;
}

function startStepAside(npc: NpcState, ym: YieldMemo, path: Vec3[]): void {
  ym.path = path.map((p) => ({ x: p.x, y: p.y, z: p.z }));
  ym.task = npc.task;
  ym.activity = npc.activity;
  ym.from = { x: npc.pos.x, y: npc.pos.y, z: npc.pos.z };
}

/**
 * Cada paso, tras su tarea: sigue el pasito en curso o decide si debe apartarse (del punto de uso
 * del fogón si no está cocinando, o del camino del jugador). No usa `sim.rng`.
 */
function tickStepAside(sim: Simulation, npc: NpcState, dt: number): void {
  const ym = yieldMemo(sim, npc);
  const now = sim.state.time;
  if (ym.path.length) {
    // Si cambió de tarea (o echó a andar por su ruta), deja el pasito.
    if (npc.task !== ym.task || td(npc).phase !== 'act' || npc.path.length) {
      ym.path = [];
      return;
    }
    npc.activity = 'walking';
    if (walk(sim, npc, dt, walkSpeed(npc), ym.path)) {
      npc.activity = ym.activity;
      const fy = td(npc).faceYaw;
      if (fy !== undefined) npc.yaw = fy;
      // Su sitio pasa a ser este (como en `stepAsideFromStove`): nada le devuelve al de antes.
      if (npc.task?.targetPos) npc.task.targetPos = { x: npc.pos.x, y: npc.pos.y, z: npc.pos.z };
      ym.until = now + YIELD_COOLDOWN;
      ym.brush = 0;
    }
    return;
  }
  const p = sim.state.player;
  const playerHere = p.alive && !p.sleeping && Math.abs(p.pos.y - npc.pos.y) < 1.2;
  const dx = npc.pos.x - p.pos.x;
  const dz = npc.pos.z - p.pos.z;
  const d = Math.hypot(dx, dz);
  ym.brush = playerHere && d < YIELD_TOUCH ? ym.brush + dt : 0;
  if (now < ym.until || !canStepAside(npc)) return;
  // El punto de uso del fogón queda libre: quien no cocina espera a un lado (y quien cocina se
  // aparta cuando el jugador va a usarlo: `stepAsideFromStove`).
  const use = stoveUseNear(sim, npc.pos);
  const k = use ? findModule(sim, use.moduleId) : null;
  const prop = k ? stoveProp(sim, k) : null;
  if (k && prop && td(npc).anim !== 'cocinar' && now >= ym.stoveAt) {
    const alt = stoveSpot(sim, k, playerHere ? p.pos : undefined);
    const path = alt && !inStoveAccess(sim, alt.pos) ? sim.nav.findPath(npc.pos, alt.pos) : null;
    if (alt && path && path.length) {
      startStepAside(npc, ym, path);
      if (alt.faceYaw !== undefined) td(npc).faceYaw = alt.faceYaw;
      return;
    }
    // Sin hueco a los lados del fogón: un pasito fuera de la línea entre su punto de uso y el
    // fogón (por donde lo mira el jugador).
    const ax = prop.x - use!.pos.x;
    const az = prop.z - use!.pos.z;
    const al = Math.hypot(ax, az);
    const s = al > 1e-6 ? sideStepSpot(sim, npc, use!.pos, { x: ax / al, z: az / al }, ym) : null;
    if (s) {
      startStepAside(npc, ym, [s]);
      return;
    }
    ym.stoveAt = now + YIELD_COOLDOWN;
  }
  if (!playerHere || d > YIELD_NEAR) return;
  // ¿Le estorba? El jugador viene hacia él (le tiene delante) o lleva un rato rozándole.
  const fx = -Math.sin(p.yaw);
  const fz = -Math.cos(p.yaw);
  const ahead = d > 1e-6 ? (fx * dx + fz * dz) / d : 1;
  const inPath = ahead > 0.5;
  if (!inPath && ym.brush < YIELD_BRUSH_TIME) return;
  const dir = inPath || d < 1e-6 ? { x: fx, z: fz } : { x: dx / d, z: dz / d };
  const s = sideStepSpot(sim, npc, p.pos, dir, ym);
  if (s) startStepAside(npc, ym, [s]);
}

/* ---- Agua de emergencia: destilar agua de mar ---- */

/** Cubos que se llevan a la vez a la borda. */
const BUCKETS_PER_TRIP = 2;
/** Destilaciones en cola como máximo. */
const MAX_DISTILL_QUEUE = 3;

/** ¿Escasea el agua potable? (depósitos casi secos y menos de una botella por cabeza). */
function waterScarce(sim: Simulation): boolean {
  return sim.state.utilities.waterL < WATER_PER_DRINK * 2 && storageCount(sim, 'agua_potable') < presentCount(sim);
}

/**
 * Cadena para conseguir agua cuando los depósitos se secan (receta "Destilar agua de mar"):
 * con un cubo lleno en la mano o en los almacenes, al fogón a destilar; con un cubo vacío en la
 * mano, a la borda a llenarlo; si hay cubos vacíos en el almacén, a por ellos; y si no hay ningún
 * cubo, se fabrica uno en el banco de trabajo. Todo con materiales de los almacenes.
 */
function waterPlan(sim: Simulation, npc: NpcState, prio: number): Plan | null {
  if (!fit(npc) || npc.sick) return null;
  const k = kitchen(sim);
  if (!k || (fuelMinutes(k) <= 0 && !fuelInStorage(sim, k))) return null;
  const stove = stoveSpot(sim, k);
  if (!stove) return null;
  const distilling = k.queue.filter((j) => j.recipeId === 'destilar').length;
  const carry = npc.carry?.id;
  if (carry === 'cubo_agua' || (storageCount(sim, 'cubo_agua') > 0 && distilling < MAX_DISTILL_QUEUE && !blocked(sim, npc, 'destilar'))) {
    return { kind: 'trabajar', prio, target: stove.pos, moduleId: k.id, data: { job: 'destilar', anim: 'cocinar', faceYaw: stove.faceYaw }, duration: 6 };
  }
  if (stormNow(sim)) return null; // con este oleaje nadie se asoma a la borda
  if (carry === 'cubo') {
    const spot = railSpotNear(sim, npc.pos.x, undefined, npc.pos.y);
    if (spot) return { kind: 'trabajar', prio, target: spot.pos, data: { job: 'llenar_cubo', faceYaw: spot.yaw, matchesRole: false }, duration: 3 };
    return null;
  }
  if (distilling >= MAX_DISTILL_QUEUE) return null;
  const withBucket = storageModules(sim).find((m) => m.fire <= 0 && countItem(m.inventory, 'cubo') > 0)
    ?? sim.state.ship.modules.find((m) => m.status !== 'construction' && m.fire <= 0 && countItem(m.inventory, 'cubo') > 0);
  if (withBucket && !blocked(sim, npc, 'coger_cubo')) {
    const spot = storageSpot(sim, withBucket) ?? moduleSpot(sim, withBucket)?.pos ?? null;
    if (spot) return { kind: 'trabajar', prio, target: spot, moduleId: withBucket.id, data: { job: 'coger_cubo', matchesRole: false }, duration: 1 };
  }
  // Sin cubos a bordo: fabricar uno en el banco con lo que haya en los almacenes.
  if (!withBucket && storageCount(sim, 'cubo_agua') === 0) {
    const r = RECIPES['cubo'];
    const bench = sim.state.ship.modules.find((m) => m.type === 'banco_trabajo' && m.status === 'active' && m.fire <= 0 && !m.queue.some((j) => j.recipeId === 'cubo'));
    if (r && bench && !Object.keys(missingFor(storageInvs(sim), r.inputs)).length && !blocked(sim, npc, 'fabricar:cubo')) {
      const t = workTarget(sim, bench);
      if (t) return { kind: 'trabajar', prio, target: t.pos, moduleId: bench.id, data: { job: 'fabricar', recipe: 'cubo', anim: 'reparar', faceYaw: t.faceYaw }, duration: 12 };
    }
  }
  return null;
}

/** ¿La tarea recoge algo con las manos (y por tanto necesita tenerlas libres)? */
function planTakesCarry(plan: Plan): boolean {
  const job = plan.kind === 'trabajar' ? plan.data?.job : undefined;
  return (
    (plan.kind === 'comer' && plan.data?.stage === 'recoger') ||
    (plan.kind === 'beber' && plan.data?.stage === 'botella') ||
    (plan.kind === 'apagar' && plan.data?.stage === 'coger') ||
    job === 'coger_cubo' ||
    job === 'ordenar' ||
    job === 'bandeja' ||
    // Asar: el pescado que lleve va a la despensa y de ahí al fuego.
    job === 'asar'
  );
}

/** ¿La tarea usa justo lo que lleva en la mano? */
function planUsesCarry(plan: Plan, id: ItemId): boolean {
  const job = plan.kind === 'trabajar' ? plan.data?.job : undefined;
  if (plan.kind === 'comer') return ITEMS[id]?.category === 'comida';
  if (plan.kind === 'beber') return id === 'agua_potable';
  if (plan.kind === 'apagar') return id === 'cubo' || id === 'cubo_agua';
  if (job === 'llenar_cubo') return id === 'cubo';
  if (job === 'destilar') return id === 'cubo_agua';
  return job === 'guardar';
}

/**
 * El habitante deja en los almacenes lo que lleva en la mano si la nueva tarea no lo usa (nunca se
 * pierde nada). La ración o la botella que lleva para tomársela la conserva salvo que necesite las
 * manos para coger otra cosa; una pila de comida o de botellas (de una bandeja o una caja) es
 * material para guardar, como los cubos y lo demás: solo la conserva la tarea que la usa.
 */
function stashCarry(sim: Simulation, npc: NpcState, plan: Plan): void {
  const c = npc.carry;
  if (!c) return;
  if (!planTakesCarry(plan)) {
    if (planUsesCarry(plan, c.id)) return;
    if (c.qty === 1 && (ITEMS[c.id]?.category === 'comida' || c.id === 'agua_potable')) return;
  }
  storeOrDrop(sim, [c], npc.pos, 'Objetos');
  npc.carry = null;
}

/* ---- Ordenar: cajas sueltas al almacén ---- */

/** Huecos libres en almacén y despensa. */
function storageFreeSlots(sim: Simulation): number {
  let n = 0;
  for (const m of storageModules(sim)) if (m.inventory) for (const sl of m.inventory.slots) if (!sl) n++;
  return n;
}

/**
 * Quien no tiene nada mejor que hacer recoge las cajas sueltas de cubierta (capturas que no
 * cabían, botín, productos de las estaciones) y guarda su contenido en el almacén si cabe.
 */
function tidyPlan(sim: Simulation, npc: NpcState, prio: number): Plan | null {
  if (!sim.state.crates.length || blocked(sim, npc, 'ordenar') || stormNow(sim)) return null;
  let best: { crate: LooseCrate; spot: Vec3 } | null = null;
  let bestD = Infinity;
  for (const c of sim.state.crates) {
    if (!c.inventory.slots.some((sl) => sl && storageRoom(sim, sl.id) > 0)) continue;
    if (sim.state.npcs.some((n) => n.id !== npc.id && (n.task?.data as TaskData | undefined)?.['crateId'] === c.id)) continue;
    const d = dist2(npc.pos, c.pos) + Math.abs(c.pos.y - npc.pos.y) * 4;
    if (d >= bestD) continue;
    const spot = snapReachable(sim, c.pos, 2.5);
    if (!spot) continue;
    best = { crate: c, spot };
    bestD = d;
  }
  if (!best) return null;
  return {
    kind: 'trabajar',
    prio,
    target: best.spot,
    data: { job: 'ordenar', crateId: best.crate.id, matchesRole: false, faceYaw: yawTo(best.spot, best.crate.pos) },
    duration: 2,
  };
}

/** Segundo paso de ordenar: llevar lo que tiene en la mano al almacén con sitio. */
function storePlan(sim: Simulation, npc: NpcState, prio: number): Plan | null {
  const c = npc.carry;
  if (!c) return null;
  const m = storageModules(sim)
    .filter((mm) => mm.fire <= 0 && mm.inventory && spaceFor(mm.inventory, c.id) > 0)
    .sort((a, b) => (a.type === 'almacen' ? -1 : 1) - (b.type === 'almacen' ? -1 : 1))[0];
  const spot = m ? storageSpot(sim, m) : null;
  if (!m || !spot) return null;
  return { kind: 'trabajar', prio, target: spot, moduleId: m.id, data: { job: 'guardar', matchesRole: false }, duration: 2 };
}

/* ---- Bandejas de producción (vivero, grúa, ahumadero) al almacén ---- */

/** Unidades en la bandeja de un módulo que caben ya en los almacenes. */
function trayUnits(sim: Simulation, m: ModuleInstance): number {
  let n = 0;
  for (const sl of m.inventory?.slots ?? []) if (sl && storageRoom(sim, sl.id) > 0) n += sl.qty;
  return n;
}

/**
 * Vaciar la bandeja de un módulo de producción en el almacén (a por una pila, y luego a guardarla
 * con `storePlan`). `mine`: solo las bandejas de su puesto (pescador → vivero, recolector → grúa,
 * cocinero → ahumadero) a partir de `TRAY_PICKUP_UNITS`; si no, cualquiera con algo dentro.
 */
function trayPlan(sim: Simulation, npc: NpcState, prio: number, mine: boolean): Plan | null {
  if (blocked(sim, npc, 'bandeja')) return null;
  const storm = stormNow(sim);
  let best: { m: ModuleInstance; units: number } | null = null;
  for (const m of sim.state.ship.modules) {
    const role = TRAY_MODULES[m.type];
    if (!role || !m.inventory || m.status === 'construction' || m.fire > 0) continue;
    if (mine && role !== npc.role) continue;
    if (storm && moduleHasSky(sim, m)) continue;
    const units = trayUnits(sim, m);
    if (units <= 0 || (mine && units < TRAY_PICKUP_UNITS && m.inventory.slots.some((x) => !x))) continue;
    if (sim.state.npcs.some((n) => n.id !== npc.id && (n.task?.data as TaskData | undefined)?.['trayId'] === m.id)) continue;
    if (!best || units > best.units) best = { m, units };
  }
  if (!best) return null;
  const t = workTarget(sim, best.m);
  if (!t) return null;
  const matches = TRAY_MODULES[best.m.type] === npc.role;
  return { kind: 'trabajar', prio, target: t.pos, moduleId: best.m.id, data: { job: 'bandeja', trayId: best.m.id, matchesRole: matches, faceYaw: t.faceYaw }, duration: 2 };
}

/* ---- Ahumadero ---- */

/** Ahumadero operativo con sitio en la cola. */
function smokehouse(sim: Simulation): ModuleInstance | null {
  return sim.state.ship.modules.find((m) => m.type === 'ahumadero' && m.status === 'active' && m.fire <= 0 && m.queue.length < SMOKE_QUEUE_MAX) ?? null;
}

/**
 * El cocinero lleva el pescado crudo que sobra al ahumadero (3 pescados + 1 de leña por tanda,
 * pagados con los almacenes): reserva un par para el fogón si este puede cocinar y no se gasta la
 * madera que el fogón necesita para seguir encendido.
 */
function smokePlan(sim: Simulation, npc: NpcState): Plan | null {
  if (stormNow(sim) || blocked(sim, npc, 'ahumar')) return null;
  const k = smokehouse(sim);
  const r = RECIPES['ahumar'];
  if (!k || !r) return null;
  const stove = kitchen(sim);
  const stoveOk = !!stove && (fuelMinutes(stove) > 0 || !!fuelInStorage(sim, stove));
  const raw = storageCount(sim, 'pescado_crudo');
  if (raw < (r.inputs['pescado_crudo'] ?? 3) + (stoveOk ? SMOKE_KEEP_RAW : 0)) return null;
  // Si el fogón vive de la madera de los almacenes, que le quede para una carga.
  const woodForStove = stove && fuelMinutes(stove) < 45 && storageCount(sim, 'combustible') === 0 ? 3 : 0;
  if (storageCount(sim, 'madera') < (r.inputs['madera'] ?? 0) + woodForStove) return null;
  if (Object.keys(missingFor(storageInvs(sim), r.inputs)).length) return null;
  const t = workTarget(sim, k, ['ahumadero']);
  if (!t) return null;
  return { kind: 'trabajar', prio: PRIO.trabajar, target: t.pos, moduleId: k.id, data: { job: 'ahumar', recipe: r.id, anim: 'cocinar', faceYaw: t.faceYaw }, duration: 6 / workMult(sim, npc) };
}

function cookPlan(sim: Simulation, npc: NpcState): Plan | null {
  const k = kitchen(sim);
  // Sin cocina (o sin llegar al fogón), aún puede ahumar.
  if (!k) return smokePlan(sim, npc) ?? trayPlan(sim, npc, PRIO.trabajar, true);
  const stove = stoveSpot(sim, k);
  if (!stove) return smokePlan(sim, npc) ?? trayPlan(sim, npc, PRIO.trabajar, true);
  // Sin agua a bordo, lo primero es destilar agua de mar.
  if (waterScarce(sim)) {
    const w = waterPlan(sim, npc, PRIO.trabajar);
    if (w) return w;
  }
  const wm = workMult(sim, npc);
  const low = foodLow(sim);
  if (fuelMinutes(k) < 45 && (k.queue.length > 0 || low) && fuelInStorage(sim, k) && !blocked(sim, npc, 'leña')) {
    return { kind: 'trabajar', prio: PRIO.trabajar, target: stove.pos, moduleId: k.id, data: { job: 'leña', anim: 'cocinar', faceYaw: stove.faceYaw }, duration: 5 / wm };
  }
  if (k.queue.length < 2 && low && fuelMinutes(k) > 0 && !blocked(sim, npc, 'cocinar')) {
    const r = chooseRecipe(sim);
    if (r) return { kind: 'trabajar', prio: PRIO.trabajar, target: stove.pos, moduleId: k.id, data: { job: 'cocinar', recipe: r, anim: 'cocinar', faceYaw: stove.faceYaw }, duration: 25 / wm };
  }
  // El pescado crudo que sobra, al ahumadero; y el ahumado ya listo, de su bandeja al almacén.
  const smoke = smokePlan(sim, npc) ?? trayPlan(sim, npc, PRIO.trabajar, true);
  if (smoke) return smoke;
  if (k.queue.some((j) => !waitsForPlayer(k, j)) && fuelMinutes(k) > 0) {
    return { kind: 'trabajar', prio: PRIO.trabajar, target: stove.pos, moduleId: k.id, data: { job: 'vigilar', anim: 'cocinar', faceYaw: stove.faceYaw }, duration: 30 };
  }
  const u = sim.state.utilities;
  if (storageCount(sim, 'agua_potable') < 3 && u.waterL > Math.max(12, u.water.capacityL * 0.35) && !blocked(sim, npc, 'botellas')) {
    const tank = sim.state.ship.modules.find((m) => m.type === 'deposito' && m.status !== 'construction' && m.fire <= 0);
    const t = tank ? workTarget(sim, tank) : null;
    if (tank && t) return { kind: 'trabajar', prio: PRIO.trabajar, target: t.pos, moduleId: tank.id, data: { job: 'botellas', matchesRole: false, faceYaw: t.faceYaw }, duration: 6 / wm };
  }
  return null;
}

function seedFor(sim: Simulation): ItemId | null {
  const veg = storageCount(sim, 'semilla_hortaliza');
  const flax = storageCount(sim, 'semilla_lino');
  if (!veg && !flax) return null;
  if (veg && (storageCount(sim, 'hortaliza') < 8 || !flax)) return 'semilla_hortaliza';
  if (flax && storageCount(sim, 'fibra') < 12) return 'semilla_lino';
  return veg ? 'semilla_hortaliza' : 'semilla_lino';
}

function gardenPlan(sim: Simulation, npc: NpcState): Plan | null {
  const storm = stormNow(sim);
  let best: { m: ModuleInstance; plot: number; job: string; rank: number } | null = null;
  for (const m of sim.state.ship.modules) {
    if (m.status !== 'active' || !m.plots.length || m.fire > 0) continue;
    if (storm && moduleHasSky(sim, m)) continue;
    m.plots.forEach((p, i) => {
      let job: string | null = null;
      let rank = 9;
      if (p.dead || p.pest) {
        job = 'cuidar';
        rank = 0;
      } else if (p.crop && p.growth >= 1) {
        job = 'cosechar';
        rank = 1;
      } else if (!p.crop && seedFor(sim) && (moduleHasSky(sim, m) || sim.state.unlocks.includes('invernadero'))) {
        job = 'sembrar';
        rank = 2;
      }
      if (job && !blocked(sim, npc, `${job}:${m.id}:${i}`) && (!best || rank < best.rank)) best = { m, plot: i, job, rank };
    });
  }
  if (!best) return null;
  const b = best as { m: ModuleInstance; plot: number; job: string };
  const prop = propsOf(sim, b.m.id).find((p) => p.kind === 'bancal' && p.index === b.plot);
  const spot = prop ? propSpot(sim, prop) : moduleSpot(sim, b.m)?.pos ?? null;
  if (!spot) return null;
  return {
    kind: 'trabajar',
    prio: PRIO.trabajar,
    target: spot,
    moduleId: b.m.id,
    data: { job: b.job, plot: b.plot, anim: 'cultivar', matchesRole: npc.role === 'jardinero', faceYaw: prop ? yawTo(spot, prop) : undefined },
    duration: 10 / workMult(sim, npc),
  };
}

/**
 * ¿Merece la pena gastar repuestos en este módulo? Averías, fugas, condición < 50 o un daño que
 * un evento de avería exige reparar.
 */
function needsFixing(sim: Simulation, m: ModuleInstance): boolean {
  if (m.status === 'construction' || m.fire > 0) return false;
  if (m.status === 'broken' || m.leak || m.condition < 50) return true;
  return m.condition < REPAIR_THRESHOLD && isBreakdownTarget(sim, m.id);
}

/** Recetas de repuestos: qué fabricar (y dónde) para conseguir una pieza que falta. */
const PART_CHAIN: Record<string, { recipe: string; station: string }[]> = {
  kit_reparacion: [
    { recipe: 'kit_reparacion', station: 'banco_trabajo' },
    { recipe: 'tornillos', station: 'banco_trabajo' },
  ],
  pieza_mecanica: [
    // En el taller (con energía) sale más barata; si el taller no puede (averiado, sin energía o
    // sin plano), el banco hace una improvisada: así una avería nunca bloquea su propia reparación.
    { recipe: 'pieza_mecanica', station: 'taller' },
    { recipe: 'pieza_improvisada', station: 'banco_trabajo' },
    { recipe: 'placa_metal', station: 'banco_trabajo' },
    { recipe: 'tornillos', station: 'banco_trabajo' },
  ],
};

/** ¿Se está fabricando ya ese repuesto en alguna estación? */
function partInProduction(sim: Simulation, part: string): boolean {
  // Tu pieza esperando martillazos no cuenta: el repuesto de la nave no puede esperar a que la remates.
  return sim.state.ship.modules.some((m) => m.queue.some((j) => !waitsForPlayer(m, j) && (RECIPES[j.recipeId]?.outputs[part] ?? 0) > 0));
}

/**
 * El mecánico fabrica el repuesto que le falta con materiales de los almacenes (o el paso
 * intermedio que le falta a alguna receta que sí podría hacer: tornillería, placas). Solo cuenta
 * las estaciones que pueden trabajar ahora (el taller necesita energía). Devuelve null si no hay
 * nada que pueda fabricar.
 */
function partsPlan(sim: Simulation, npc: NpcState, part: string): Plan | null {
  const chain = PART_CHAIN[part];
  if (!chain || partInProduction(sim, part)) return null;
  const invs = storageInvs(sim);
  const stationFor = (step: { recipe: string; station: string }) =>
    sim.state.ship.modules.find(
      (m) =>
        m.type === step.station &&
        m.status === 'active' &&
        m.fire <= 0 &&
        (step.station !== 'taller' || m.powered) &&
        m.queue.length < 6 &&
        !m.queue.some((j) => j.recipeId === step.recipe),
    ) ?? null;
  const plan = (r: string, station: ModuleInstance): Plan | null => {
    if (blocked(sim, npc, `fabricar:${r}`)) return null;
    const t = workTarget(sim, station);
    return t ? { kind: 'trabajar', prio: PRIO.trabajar, target: t.pos, moduleId: station.id, data: { job: 'fabricar', recipe: r, anim: 'reparar', faceYaw: t.faceYaw }, duration: 12 / workMult(sim, npc) } : null;
  };
  // Recetas que dan el repuesto y que se pueden hacer ahora (desbloqueadas y con estación lista).
  const finals = chain.filter((s) => {
    const r = RECIPES[s.recipe];
    return !!r && (r.outputs[part] ?? 0) > 0 && (!r.unlock || sim.state.unlocks.includes(r.unlock)) && !!stationFor(s);
  });
  for (const s of finals) {
    if (Object.keys(missingFor(invs, RECIPES[s.recipe]!.inputs)).length) continue;
    const p = plan(s.recipe, stationFor(s)!);
    if (p) return p;
  }
  // Pasos intermedios: solo lo que de verdad le falta a alguna de esas recetas.
  const need: Record<ItemId, number> = {};
  for (const s of finals) Object.assign(need, missingFor(invs, RECIPES[s.recipe]!.inputs));
  for (const s of chain) {
    const r = RECIPES[s.recipe];
    if (!r || (r.outputs[part] ?? 0) > 0 || (r.unlock && !sim.state.unlocks.includes(r.unlock))) continue;
    if (!Object.keys(r.outputs).some((id) => need[id]) || Object.keys(missingFor(invs, r.inputs)).length) continue;
    const st = stationFor(s);
    const p = st ? plan(r.id, st) : null;
    if (p) return p;
  }
  return null;
}

function mechanicPlan(sim: Simulation, npc: NpcState): Plan | null {
  const storm = stormNow(sim);
  const cands = sim.state.ship.modules
    .filter((m) => needsFixing(sim, m))
    .filter((m) => !(storm && moduleHasSky(sim, m)))
    .sort((a, b) => (a.status === 'broken' ? 0 : a.leak ? 1 : 2) - (b.status === 'broken' ? 0 : b.leak ? 1 : 2) || a.condition - b.condition);
  let missingPart: { m: ModuleInstance; part: string } | null = null;
  for (const m of cands) {
    if (blocked(sim, npc, `reparar:${m.id}`)) continue;
    const info = repairInfo(sim, m.id, { by: 'npc' });
    if (!info.ok) {
      if (!missingPart && info.part) missingPart = { m, part: info.part };
      continue;
    }
    const t = workTarget(sim, m);
    if (!t) continue;
    return { kind: 'trabajar', prio: PRIO.trabajar, target: t.pos, moduleId: m.id, data: { job: 'reparar', anim: 'reparar', faceYaw: t.faceYaw }, duration: 30 / workMult(sim, npc) };
  }
  if (missingPart && npc.role === 'mecanico') {
    const craft = partsPlan(sim, npc, missingPart.part);
    if (craft) return craft;
    if (!partInProduction(sim, missingPart.part)) {
      const target = moduleLabel(missingPart.m);
      const what = missingPart.part === 'pieza_mecanica' ? 'piezas mecánicas' : 'kits de reparación';
      const how = missingPart.part === 'pieza_mecanica' ? 'chatarra, placas y tornillería para hacer una en el banco' : 'madera, tornillería y cuerda para hacer uno en el banco';
      complain(sim, npc, `Necesito ${what} para arreglar ${target}, o ${how}.`, `${npc.name}: «Para reparar ${target} necesito ${what} en el almacén, o ${how}»`);
    }
  }
  return null;
}

/**
 * Reparaciones que no pueden esperar a la mañana: un depósito que pierde agua (o un incendio ya
 * apagado que dejó una fuga). El mecánico se levanta si tiene con qué arreglarlo.
 */
function urgentRepairPlan(sim: Simulation, npc: NpcState): Plan | null {
  if (sim.state.utilities.waterL < 2) return null;
  const leak = sim.state.ship.modules.find((m) => m.leak && m.status !== 'construction' && m.fire <= 0);
  if (!leak || blocked(sim, npc, `reparar:${leak.id}`)) return null;
  const p = mechanicPlan(sim, npc);
  if (!p) return null;
  if (p.moduleId !== leak.id && (p.data?.job !== 'fabricar')) return null;
  p.prio = PRIO.urgente;
  p.say = 'Una fuga no puede esperar a mañana.';
  return p;
}

/** Unidades de un objeto que aún caben en los almacenes (almacén y despensa). */
function storageRoom(sim: Simulation, id: ItemId): number {
  let n = 0;
  for (const m of storageModules(sim)) if (m.inventory) n += spaceFor(m.inventory, id);
  return n;
}

/** Pescado crudo a partir del cual el pescador deja la caña (no tiene sentido que se pudra en cajas). */
const FISH_STOCK_CAP_PER_NPC = 4;

function fishPlan(sim: Simulation, npc: NpcState): Plan | null {
  if (stormNow(sim) || blocked(sim, npc, 'pescar')) return null;
  if (storageRoom(sim, 'pescado_crudo') < 2) {
    complain(sim, npc, 'El almacén está a rebosar: no cabe ni un pez más.', `${npc.name}: «Los almacenes están llenos: haría falta otro almacén»`);
    return null;
  }
  const spots = railSpots(sim).filter((s) => s.side !== 0 && Math.abs(s.pos.y - 3.2) < 0.5);
  const free = spots.filter((s) => !sim.state.npcs.some((n) => n.id !== npc.id && n.task?.targetPos && dist2(n.task.targetPos, s.pos) < 1.5));
  const list = free.length ? free : spots;
  if (!list.length) return null;
  const s = sim.rng.pick(list);
  const session = sim.rng.range(60, 90);
  return {
    kind: 'trabajar',
    prio: PRIO.trabajar,
    target: s.pos,
    data: { job: 'pescar', anim: 'pescar', matchesRole: npc.role === 'pescador', faceYaw: s.yaw, catches: 0 },
    duration: session,
  };
}

/** Resto más interesante al alcance de la borda (las balsas primero). */
function hookTarget(sim: Simulation, npc: NpcState, raftsOnly = false): Plan | null {
  const b = hullBounds(sim);
  let best: { id: number; spot: RailSpot; score: number } | null = null;
  const drift = driftSpeed(sim);
  for (const d of sim.state.debris) {
    const raft = (d.survivors ?? 0) > 0;
    if (raftsOnly && !raft) continue;
    if (Math.abs(d.pos.z) - b.halfW > HOOK_RANGE - 2) continue;
    if (sim.state.npcs.some((n) => n.id !== npc.id && n.task?.data && (n.task.data as TaskData)['debrisId'] === d.id)) continue;
    // Dónde estará cuando lleguemos (aprox.).
    const eta = Math.min(8, dist2(npc.pos, { x: d.pos.x, y: 0, z: d.pos.z }) / NPC_WALK_SPEED);
    const fx = d.pos.x - drift * (eta + 3);
    if (fx < b.sternX - 6 || fx > b.bowX + 30) continue;
    const spot = railSpotNear(sim, clamp(fx, b.sternX + 1, b.bowX - 1), Math.sign(d.pos.z));
    if (!spot) continue;
    const reach = Math.hypot(spot.pos.x - fx, spot.pos.z - d.pos.z);
    if (reach > COLLECT_RANGE - 3) continue;
    const score = reach + (raft ? -100 : 0) + (d.eventId !== undefined ? -20 : 0);
    if (!best || score < best.score) best = { id: d.id, spot, score };
  }
  if (!best) return null;
  const isRaft = (sim.state.debris.find((d) => d.id === best!.id)?.survivors ?? 0) > 0;
  return {
    kind: 'trabajar',
    prio: isRaft ? PRIO.balsa : PRIO.trabajar,
    target: best.spot.pos,
    data: { job: 'gancho', debrisId: best.id, anim: 'gancho', matchesRole: npc.role === 'recolector', faceYaw: best.spot.yaw, waitUntil: -1 },
    duration: 3,
    ...(isRaft ? { say: '¡Una balsa! ¡Voy con el gancho!' } : {}),
  };
}

function hookPlan(sim: Simulation, npc: NpcState): Plan | null {
  if (stormNow(sim) || blocked(sim, npc, 'gancho')) return null;
  // Con los almacenes llenos, lo rescatado acabaría en cajas por la cubierta.
  if (storageFreeSlots(sim) < 2 && storageRoom(sim, 'madera') < 4) {
    complain(sim, npc, 'No queda sitio en el almacén para nada más.', `${npc.name}: «Los almacenes están llenos: haría falta otro almacén»`);
    return null;
  }
  return hookTarget(sim, npc);
}

function buildPlan(sim: Simulation, npc: NpcState): Plan | null {
  if (blocked(sim, npc, 'construir')) return null;
  const st = sim.state;
  const helpers = (id: number) => st.npcs.filter((n) => n.id !== npc.id && n.task?.kind === 'construir' && n.task.targetModuleId === id).length;
  const storm = stormNow(sim);
  for (const m of st.ship.modules) {
    // Obras nuevas y mejoras en obras (el módulo sigue en uso mientras se mejora).
    const upgrading = m.status !== 'construction' && !!m.upgrade && m.fire <= 0;
    if ((m.status !== 'construction' && !upgrading) || helpers(m.id) >= MAX_BUILDERS) continue;
    const c = moduleCenter(m, st.ship.width);
    const p = { x: c.x, y: c.y, z: c.z };
    if (storm && !isIndoorAt(sim, p)) continue;
    const spot = snapReachable(sim, p, 6);
    if (!spot) continue;
    return { kind: 'construir', prio: PRIO.construir, target: spot, moduleId: m.id, data: { anim: 'construir', faceYaw: yawTo(spot, c) }, duration: 60 };
  }
  if (st.ship.expansion && helpers(-1) < MAX_BUILDERS && !storm) {
    const spot = snapReachable(sim, expansionWorkPoint(sim), 4);
    if (spot) return { kind: 'construir', prio: PRIO.construir, target: spot, moduleId: -1, data: { anim: 'construir', faceYaw: -Math.PI / 2 }, duration: 60 };
  }
  return null;
}

function workPlan(sim: Simulation, npc: NpcState): Plan | null {
  if (npc.sick || npc.injured) return null;
  if (npc.needs.mood < 15) {
    complain(sim, npc, 'No pienso mover un dedo hasta que mejoren las cosas.', `${npc.name} se niega a trabajar: su ánimo está por los suelos`);
    return null;
  }
  // El generador, antes de que se apague: el mecánico (o, si no hay, quien atiende las máquinas).
  if (npc.role === 'mecanico' || fuelKeeper(sim) === npc) {
    const fuel = generatorFuelPlan(sim, npc, PRIO.trabajar);
    if (fuel) return fuel;
  }
  let p: Plan | null = null;
  switch (npc.role) {
    case 'cocinero':
      p = cookPlan(sim, npc);
      break;
    case 'jardinero':
      p = gardenPlan(sim, npc);
      break;
    case 'mecanico':
      p = mechanicPlan(sim, npc) ?? buildPlan(sim, npc);
      break;
    case 'pescador':
      // Primero el pescado del vivero, al almacén. Con la despensa bien surtida de pescado, rescata
      // restos en vez de seguir pescando.
      p = trayPlan(sim, npc, PRIO.trabajar, true) ?? (storageCount(sim, 'pescado_crudo') < presentCount(sim) * FISH_STOCK_CAP_PER_NPC + 4 ? fishPlan(sim, npc) : null);
      break;
    case 'recolector':
      // Lo que la grúa ha subido a su bandeja, al almacén; y si no, al gancho.
      p = trayPlan(sim, npc, PRIO.trabajar, true) ?? hookPlan(sim, npc);
      break;
    default:
      p = buildPlan(sim, npc);
  }
  if (p) return p;
  // Si no hay nada propio que hacer: obras y, si la despensa no llega, a pescar.
  p = buildPlan(sim, npc);
  if (p) return p;
  if (npc.role !== 'pescador' && needsFishing(sim)) {
    const f = fishPlan(sim, npc);
    if (f) {
      // De relleno: cede ante una obra nueva o una tarea de su puesto (si la despensa no está vacía).
      if (!needsFishing(sim, 1)) f.prio = PRIO.relleno;
      if (sim.rng.chance(0.5)) f.say = sim.rng.pick(fishingLines(sim, npc));
      return f;
    }
  }
  p = tidyPlan(sim, npc, PRIO.relleno) ?? trayPlan(sim, npc, PRIO.relleno, false);
  if (p) return p;
  if (npc.role === 'libre' || npc.role === 'pescador') return hookPlan(sim, npc);
  return null;
}

/**
 * Pesca de supervivencia fuera del horario de trabajo (o con hambre y la despensa vacía): antes
 * que contemplar el mar con la tripa vacía, se echa la caña. No de noche ni con tormenta.
 */
function survivalFishPlan(sim: Simulation, npc: NpcState, prio: number): Plan | null {
  if (npc.sick || npc.injured || !fit(npc) || npc.needs.energy < 15) return null;
  const hour = hourOf(sim.state.time);
  if (hour < 6 || hour >= 21) return null;
  const p = fishPlan(sim, npc);
  if (!p) return null;
  p.prio = prio;
  p.duration = Math.min(p.duration ?? 60, 60);
  if (sim.rng.chance(0.6)) p.say = sim.rng.pick(fishingLines(sim, npc));
  return p;
}

/**
 * Lo que dice al salir a pescar para comer: «la despensa está vacía» solo si de verdad no queda nada
 * que comer a bordo (y tiene hambre); si queda algo, pero poco para tantos, que pesca de relleno.
 */
function fishingLines(sim: Simulation, npc: NpcState): readonly string[] {
  return npc.needs.hunger < 40 && !foodAboard(sim) ? LINES.hungryFish : LINES.lowFoodFish;
}

/* ---- Ocio ---- */

function leisurePlan(sim: Simulation, npc: NpcState): Plan {
  const storm = stormNow(sim);
  const hour = hourOf(sim.state.time);
  const night = isNightFor(npc, hour);
  if (npc.injured || npc.sick) {
    return { kind: 'ocio', prio: PRIO.ocio, target: null, data: { job: 'reposo' }, duration: 20 };
  }
  const weights: Record<string, number> = { quieto: 1 };
  const partner = chatPartner(sim, npc);
  if (partner && !blocked(sim, npc, 'charlar')) weights['charlar'] = (npc.trait === 'hablador' ? 6 : 3) + (relationBetween(npc, partner) >= FRIEND_AT ? 2 : 0);
  weights['sentarse'] = 2;
  if (!storm && !night) {
    weights['mirar'] = 2;
    weights['pasear'] = 2;
  }
  // La sala común es el sitio preferido para el rato libre (también con tormenta: está a cubierto).
  if (loungeModules(sim).length && !blocked(sim, npc, 'sala')) weights['sala'] = 7;
  const pick = sim.rng.weighted(weights) ?? 'quieto';
  switch (pick) {
    case 'sala': {
      const p = loungePlan(sim, npc);
      if (p) return p;
      memoOf(sim, npc).blocked['sala'] = sim.state.time + 30; // llena o sin paso: otra cosa un rato
      break;
    }
    case 'charlar': {
      const p = partner!;
      const near = snapReachable(sim, { x: p.pos.x + Math.sin(sim.rng.range(0, 6.28)) * 1.1, y: p.pos.y, z: p.pos.z + Math.cos(sim.rng.range(0, 6.28)) * 1.1 }, 2) ?? snapReachable(sim, p.pos, 2);
      if (near) return { kind: 'charlar', prio: PRIO.ocio, target: near, data: { partner: p.id, lead: true }, duration: sim.rng.range(12, 20) };
      break;
    }
    case 'sentarse': {
      const seat = freeSeat(sim, npc);
      if (seat) return { kind: 'ocio', prio: PRIO.ocio, target: seat.pos, data: { job: 'sentarse', seatKey: seat.key }, duration: sim.rng.range(20, 40) };
      break;
    }
    case 'mirar': {
      const s = sim.rng.pick(railSpots(sim).length ? railSpots(sim) : [null]);
      if (s) return { kind: 'ocio', prio: PRIO.ocio, target: s.pos, data: { job: 'mirar', faceYaw: s.yaw }, duration: sim.rng.range(10, 20) };
      break;
    }
    case 'pasear': {
      const p = deckSpot(sim);
      if (p) return { kind: 'ocio', prio: PRIO.ocio, target: p, data: { job: 'pasear' }, duration: sim.rng.range(5, 15) };
      break;
    }
    default:
      break;
  }
  if (storm && !isIndoorAt(sim, npc.pos)) {
    const spot = indoorSpot(sim, npc.pos);
    if (spot) return { kind: 'refugio', prio: PRIO.refugio, target: spot, duration: 30 };
  }
  return { kind: 'ocio', prio: PRIO.ocio, target: null, data: { job: 'quieto' }, duration: sim.rng.range(6, 14) };
}

/**
 * Alguien con quien charlar: presente, despierto y sin nada urgente, a menos de 25 m. Se busca antes
 * a los amigos y a quien congenia (cuentan como si estuvieran más cerca), nunca a un rival, y a
 * alguien con quien hay roces solo si los dos están de buen humor (para intentar arreglarlo).
 */
function chatPartner(sim: Simulation, npc: NpcState): NpcState | null {
  let best: NpcState | null = null;
  let bestScore = Infinity;
  for (const n of sim.state.npcs) {
    if (n.id === npc.id || !isPresent(n)) continue;
    if (n.activity === 'sleeping' || n.activity === 'walking') continue;
    const k = n.task?.kind;
    if (k && k !== 'ocio') continue;
    if (Math.abs(n.pos.y - npc.pos.y) > 1.5) continue;
    const rel = relationBetween(npc, n);
    if (rel <= RIVAL_AT) continue;
    if (rel <= BAD_AT && Math.min(npc.needs.mood, n.needs.mood) < 60) continue;
    const d = dist2(n.pos, npc.pos);
    if (d >= 25) continue;
    const score = d - rel / 8 - npcChemistry(npc, n) * 3;
    if (score < bestScore) {
      bestScore = score;
      best = n;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Decisión                                                            */
/* ------------------------------------------------------------------ */

function blocked(sim: Simulation, npc: NpcState, key: string): boolean {
  return (memoOf(sim, npc).blocked[key] ?? -Infinity) > sim.state.time;
}

function fit(npc: NpcState): boolean {
  return !npc.injured && npc.needs.health > 30;
}

/** Módulo en llamas que necesita más manos (o null). */
function fireToFight(sim: Simulation, npc: NpcState): ModuleInstance | null {
  if (!fit(npc)) return null;
  let best: ModuleInstance | null = null;
  let bestN = Infinity;
  for (const m of burningModules(sim)) {
    const n = sim.state.npcs.filter((o) => o.id !== npc.id && o.task?.kind === 'apagar' && o.task.targetModuleId === m.id).length;
    if (n >= MAX_FIREFIGHTERS) continue;
    if (blocked(sim, npc, `apagar:${m.id}`)) continue;
    if (n < bestN) {
      bestN = n;
      best = m;
    }
  }
  return best;
}

/** Punto alcanzable junto al fuego (dentro de la habitación o delante del equipo). */
function fireSpot(sim: Simulation, m: ModuleInstance): Vec3 | null {
  const spot = moduleSpot(sim, m)?.pos ?? null;
  if (spot && distanceToModule(sim, m, spot) <= FIRE_REACH) return spot;
  // Cualquier nodo alcanzable pegado a las celdas del módulo.
  for (const c of moduleCells(m)) {
    if (c.level !== m.level) continue;
    const cc = cellCenter(c.x, c.z, sim.state.ship.width);
    const p = snapReachable(sim, { x: cc.x, y: levelY(c.level), z: cc.z }, 4);
    if (p && distanceToModule(sim, m, p) <= FIRE_REACH) return p;
  }
  return null;
}

/** Punto de la borda que menos rodeo supone para ir desde `from` y volver al fuego (`to`). */
function railForFire(sim: Simulation, from: Vec3, to: Vec3 | null): RailSpot | null {
  let best: RailSpot | null = null;
  let bestD = Infinity;
  const leg = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z) + Math.abs(a.y - b.y) * 3;
  for (const s of railSpots(sim)) {
    const d = leg(from, s.pos) + (to ? leg(s.pos, to) : 0);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/** Almacén alcanzable con un cubo para el fuego (lleno primero; vacío solo si se puede ir a la borda). */
function bucketSource(sim: Simulation, npc: NpcState): { m: ModuleInstance; id: ItemId; spot: Vec3 } | null {
  for (const id of ['cubo_agua', 'cubo'] as const) {
    if (id === 'cubo' && stormNow(sim)) continue; // con este oleaje nadie se asoma a la borda
    const src = findSource(sim, id, npc.pos);
    const spot = src?.m ? sourceSpot(sim, src) : null;
    if (src?.m && spot) return { m: src.m, id, spot };
  }
  return null;
}

/**
 * Siguiente paso contra el fuego. Con un cubo lleno en la mano, al fuego a arrojarlo; con uno
 * vacío, a la borda a llenarlo; si hay cubos en los almacenes, a por uno; y si no, a sofocarlo a
 * mano (mantas, pisotones), mucho más despacio. La tarea sigue apuntando al módulo en llamas.
 */
function firePlan(sim: Simulation, npc: NpcState, m: ModuleInstance): Plan | null {
  const base = { kind: 'apagar' as const, prio: PRIO.apagar, moduleId: m.id };
  const carry = npc.carry?.id;
  if (carry === 'cubo_agua') {
    const spot = fireSpot(sim, m);
    return spot ? { ...base, target: spot, data: { stage: 'arrojar' }, duration: 1 } : null;
  }
  // Con el cubo vacío: a la borda más a mano para ir y volver al fuego (si ya casi está apagado,
  // se remata a mano sin soltar el cubo).
  if (carry === 'cubo' && !stormNow(sim) && m.fire > NPC_BUCKET_EXTINGUISH / 2) {
    const rail = railForFire(sim, npc.pos, fireSpot(sim, m));
    if (rail) return { ...base, target: rail.pos, data: { stage: 'llenar', faceYaw: rail.yaw }, duration: 1 };
  }
  const b = carry === 'cubo' || blocked(sim, npc, 'cubo_fuego') ? null : bucketSource(sim, npc);
  if (b) return { ...base, target: b.spot, data: { stage: 'coger', sourceId: b.m.id, bucket: b.id }, duration: 1 };
  const spot = fireSpot(sim, m);
  return spot ? { ...base, target: spot, data: { stage: 'sofocar' }, duration: 999 } : null;
}

/** Fin de un paso con cubo (cogerlo, llenarlo o arrojarlo) y encadenado del siguiente. */
function fireStep(sim: Simulation, npc: NpcState, m: ModuleInstance, stage: string): void {
  const d = td(npc);
  const now = sim.state.time;
  if (stage === 'coger') {
    const src = findModule(sim, d['sourceId'] as number);
    const id = d['bucket'] as ItemId;
    const got = src ? takeFromStorage(sim, id, 1, src) : 0;
    if (got) npc.carry = { id, qty: 1 };
    else memoOf(sim, npc).blocked['cubo_fuego'] = now + 10; // otro se lo llevó: a mano, de momento
  } else if (stage === 'llenar') {
    if (npc.carry?.id === 'cubo') {
      npc.carry = { id: 'cubo_agua', qty: npc.carry.qty };
      sim.bus.emit('sfx', { name: 'llenar_cubo', x: npc.pos.x, y: npc.pos.y + 1, z: npc.pos.z });
    }
  } else if (stage === 'arrojar') {
    if (npc.carry?.id === 'cubo_agua' && distanceToModule(sim, m, npc.pos) <= FIRE_REACH + 0.5) {
      m.fire = Math.max(0, m.fire - NPC_BUCKET_EXTINGUISH);
      npc.carry = { id: 'cubo', qty: npc.carry.qty };
      const c = moduleCenter(m, sim.state.ship.width);
      sim.bus.emit('sfx', { name: 'apagar', x: c.x, y: c.y + 1, z: c.z });
      if (sim.rng.chance(0.4)) sayFrom(sim, npc, LINES.firefight);
    }
  }
  if (!(m.fire > 0)) {
    bondAfterFire(sim, npc, m);
    if (sim.rng.chance(0.5)) sayFrom(sim, npc, LINES.fireOut);
    finishTask(sim, npc);
    return;
  }
  const next = firePlan(sim, npc, m);
  if (!next || !startPlan(sim, npc, next)) abortTask(sim, npc, `apagar:${m.id}`, 5);
}

/**
 * El fuego está apagado: quien lo ha apagado se lleva mejor con quien seguía a su lado con los cubos
 * (`CRISIS_RELATION`, una vez por pareja: el primero que termina hace el balance).
 */
function bondAfterFire(sim: Simulation, npc: NpcState, m: ModuleInstance): void {
  for (const o of sim.state.npcs) {
    if (o !== npc && isPresent(o) && o.task?.kind === 'apagar' && o.task.targetModuleId === m.id) nudgeRelation(sim, npc, o, CRISIS_RELATION);
  }
}

/** Emergencias que se adelantan a la tarea en curso. */
function emergencyPlan(sim: Simulation, npc: NpcState): Plan | null {
  const cur = npc.task?.kind;
  const curPrio = td(npc).prio;
  if (cur === 'partir' || cur === 'expedicion') return null;
  const fire = cur === 'apagar' ? null : fireToFight(sim, npc);
  if (fire) {
    const p = firePlan(sim, npc, fire);
    if (p) {
      const lugar = moduleLabel(fire);
      p.say = hashPick(LINES.fireAlarm, npc.id + fire.id).replace('{lugar}', lugar);
      return p;
    }
    memoOf(sim, npc).blocked[`apagar:${fire.id}`] = sim.state.time + 10;
  }
  if (cur === 'apagar') return null;
  const desperate = (npc.needs.thirst < 12 && (cur === 'beber' || !!drinkPlan(sim, npc, 0))) || (npc.needs.hunger < 12 && (cur === 'comer' || !!bestFood(sim, npc.pos)));
  if (stormNow(sim) && cur !== 'refugio' && !desperate && !isIndoorAt(sim, npc.pos)) {
    // ¿Va de camino a un interior? Entonces no hace falta cambiar.
    const tp = npc.task?.targetPos;
    if (!(tp && isIndoorAt(sim, tp) && td(npc).phase === 'go')) {
      const spot = indoorSpot(sim, npc.pos);
      if (spot) return { kind: 'refugio', prio: PRIO.refugio, target: spot, duration: 60 };
    }
  }
  const disc = discussionOf(sim, npc.id);
  if (disc && sim.state.time < disc.argueUntil && cur !== 'discutir' && curPrio < PRIO.discutir && npc.activity !== 'sleeping') {
    const other = sim.state.npcs.find((n) => n.id === disc.other);
    if (other && isPresent(other)) {
      const near = snapReachable(sim, { x: other.pos.x + 1, y: other.pos.y, z: other.pos.z }, 2) ?? snapReachable(sim, other.pos, 2);
      if (near) return { kind: 'discutir', prio: PRIO.discutir, target: near, data: { partner: other.id }, duration: Math.max(5, disc.argueUntil - sim.state.time) };
    }
  }
  // Balsa de náufragos: el recolector (o quien no tenga puesto) acude con el gancho; si se escapa
  // y el jugador no la ha enganchado, acude también quien sea valiente. Los demás dan la voz de alarma.
  if (curPrio < PRIO.balsa && npc.activity !== 'sleeping' && !stormNow(sim) && fit(npc)) {
    const rescuer = npc.role === 'recolector' || npc.role === 'libre';
    const brave = (traitOf(npc).braveryMult ?? 1) > 1;
    if (rescuer ? sim.state.debris.some((d) => (d.survivors ?? 0) > 0) : brave && escapingRaft(sim)) {
      const p = hookTarget(sim, npc, true);
      if (p) {
        if (!rescuer) p.say = sim.rng.pick(LINES.raftEscaping);
        return p;
      }
    }
  }
  return null;
}

/** Minutos que se deja al jugador para rescatar una balsa antes de que acuda cualquiera. */
export const RAFT_PLAYER_FIRST_MIN = 25;
/** Margen por delante de la proa a partir del cual una balsa "se escapa" (m). */
const RAFT_ESCAPE_AHEAD = 6;

/**
 * ¿Hay una balsa con náufragos en su última oportunidad? Cuando llega a la altura de la proa
 * (navegando pasa el casco en unos 15 min) o lleva un buen rato flotando junto al barco fondeado
 * sin que nadie la enganche. Antes, la iniciativa es del jugador (y del recolector).
 */
function escapingRaft(sim: Simulation): boolean {
  const b = hullBounds(sim);
  const now = sim.state.time;
  return sim.state.debris.some((d) => {
    if (!(d.survivors ?? 0)) return false;
    if (d.pos.x < b.bowX + RAFT_ESCAPE_AHEAD) return true;
    const ev = d.eventId !== undefined ? sim.state.events.active.find((e) => e.id === d.eventId) : undefined;
    return !!ev && now - ev.startedAt > RAFT_PLAYER_FIRST_MIN;
  });
}

/** El habitante despierto más cercano da la voz de alarma al ver una balsa de náufragos. */
function alertRafts(sim: Simulation): void {
  const lm = lifeMemo(sim);
  for (const d of sim.state.debris) {
    if (!(d.survivors ?? 0) || lm.raftsAlerted.has(d.id)) continue;
    const b = hullBounds(sim);
    if (d.pos.x > b.bowX + 40) continue; // aún muy lejos
    let best: NpcState | null = null;
    let bestD = Infinity;
    for (const n of sim.state.npcs) {
      if (!isPresent(n) || n.activity === 'sleeping') continue;
      const dd = Math.hypot(n.pos.x - d.pos.x, n.pos.z - d.pos.z);
      if (dd < bestD) {
        bestD = dd;
        best = n;
      }
    }
    if (!best) continue;
    lm.raftsAlerted.add(d.id);
    const lado = d.pos.z < 0 ? 'babor' : 'estribor';
    say(sim, best, hashPick(LINES.raftAlert, `${best.id}${d.id}`).replace('{lado}', lado), 8);
    // Se vuelve hacia la balsa si está parado (no si camina o está sentado a la mesa).
    if (td(best).phase === 'act' && !isSeated(best)) best.yaw = yawTo(best.pos, { x: d.pos.x, z: d.pos.z });
  }
  // Olvidar balsas que ya no existen.
  if (lm.raftsAlerted.size > 16) for (const id of [...lm.raftsAlerted]) if (!sim.state.debris.some((d) => d.id === id)) lm.raftsAlerted.delete(id);
}

function shouldSleep(sim: Simulation, npc: NpcState): { prio: number; nap: boolean } | null {
  const hour = hourOf(sim.state.time);
  if (npc.needs.energy < 15) return { prio: PRIO.dormirAgotado, nap: !isNightFor(npc, hour) };
  if (isNightFor(npc, hour)) return { prio: PRIO.dormir, nap: false };
  return null;
}

function isMealTime(hour: number): boolean {
  return MEAL_HOURS.some((h) => hour >= h && hour < h + 1);
}

/** Elige lo más importante que hacer ahora. */
function decide(sim: Simulation, npc: NpcState): Plan | null {
  const n = npc.needs;
  const hour = hourOf(sim.state.time);
  const mem = memoOf(sim, npc);
  const e = emergencyPlan(sim, npc);
  if (e) return e;
  const candidates: Plan[] = [];
  const add = (p: Plan | null) => {
    if (p) candidates.push(p);
  };
  // Necesidades urgentes. `remedy`: hay con qué saciarlas ahora mismo (beber, destilar, comer).
  let remedy = false;
  if (n.thirst < 20 && !blocked(sim, npc, 'beber')) {
    const p = drinkPlan(sim, npc, PRIO.beberUrgente);
    if (p) add(p);
    else {
      complainThirst(sim, npc);
      // Sin agua a bordo: a destilar agua de mar (si hay fogón y cubos, o con qué hacerlos).
      const w = waterPlan(sim, npc, PRIO.beber);
      add(w);
      remedy = !!w;
    }
    remedy ||= !!p;
  }
  if (n.hunger < 25 && !blocked(sim, npc, 'comer')) {
    const p = eatPlan(sim, npc, PRIO.comerUrgente);
    if (p) add(p);
    else complainHunger(sim, npc);
    remedy ||= !!p;
  }
  const sl = shouldSleep(sim, npc);
  if (sl) {
    // Agotado pero con sed o hambre urgentes y algo a mano: primero beber o comer, luego a la cama.
    // (Si no, se levanta para beber, a medio camino el agotamiento le devuelve a la cama, se vuelve
    // a levantar… y muere de sed con los depósitos llenos.)
    const prio = sl.prio === PRIO.dormirAgotado && remedy ? PRIO.beber - 1 : sl.prio;
    add(sleepPlan(sim, npc, prio, sl.nap));
    if (!npc.bed && sl.prio === PRIO.dormir) complain(sim, npc, 'No tengo cama: dormiré en el suelo de la bodega.', `${npc.name}: «No tengo cama: necesitamos un camarote o un dormitorio»`);
  }
  if ((npc.sick || npc.injured) && !blocked(sim, npc, 'descansar')) {
    add(restPlan(sim, npc));
    if (npc.sick && sim.rng.chance(0.3)) complain(sim, npc, sim.rng.pick(LINES.sick), `${npc.name} está ${npcAdj(npc, 'enfermo')}: un botiquín, la enfermería o guardar cama ${isFemaleNpc(npc) ? 'la' : 'lo'} curarían`);
  }
  if (n.thirst < 45 && !blocked(sim, npc, 'beber')) add(drinkPlan(sim, npc, PRIO.beber));
  let starving = false;
  if ((n.hunger < 40 || (isMealTime(hour) && n.hunger < 75 && sim.state.time - mem.lastMealAt > 180)) && !blocked(sim, npc, 'comer')) {
    const p = eatPlan(sim, npc, PRIO.comer);
    if (p) add(p);
    else if (n.hunger < 40) {
      complainHunger(sim, npc);
      starving = true;
    }
  }
  // Con hambre y nada que comer: a pescar (antes que el trabajo o el ocio).
  if (starving && !sl) add(survivalFishPlan(sim, npc, PRIO.comer));
  if (isWorkHour(hour) && !sl) add(workPlan(sim, npc));
  else {
    if (npc.role === 'mecanico' && !npc.sick && !npc.injured && n.energy > 10) add(urgentRepairPlan(sim, npc));
    // Fuera de horario: el generador no se apaga de noche con bidones en el almacén. Despierto, quien
    // lo atiende lo deja cargado hasta mañana; dormido, solo se levanta si está a punto de apagarse.
    if (!sl && fuelKeeper(sim) === npc && !npc.sick && !npc.injured) add(generatorFuelPlan(sim, npc, PRIO.trabajar));
    add(urgentFuelPlan(sim, npc));
  }
  // Fuera de horario, si la despensa no da ni para una ración por cabeza, se pesca igualmente.
  if (!isWorkHour(hour) && !sl && !starving && needsFishing(sim, 1)) add(survivalFishPlan(sim, npc, PRIO.trabajar));
  if (!candidates.length) return sl ? null : leisurePlan(sim, npc);
  candidates.sort((a, b) => b.prio - a.prio);
  return candidates[0]!;
}

/* ------------------------------------------------------------------ */
/* Quejas                                                              */
/* ------------------------------------------------------------------ */

function complain(sim: Simulation, npc: NpcState, line: string, notice?: string): void {
  const now = sim.state.time;
  if (now - npc.lastComplaintAt < COMPLAINT_COOLDOWN) return;
  npc.lastComplaintAt = now;
  say(sim, npc, line, 8);
  const lm = lifeMemo(sim);
  if (notice && now - lm.complainAt > 20) {
    lm.complainAt = now;
    sim.notify(notice, 'warn');
  }
}

/** Hay comida (o agua) a bordo pero donde no se llega: la queja lo dice, para que el jugador abra paso. */
function complainHunger(sim: Simulation, npc: NpcState): void {
  if (foodAboard(sim)) complain(sim, npc, 'No llego a la comida del almacén…', `${npc.name}: «No llego a la comida del almacén: algo bloquea el paso»`);
  else complain(sim, npc, sim.rng.pick(LINES.hungry), `${npc.name}: «No queda comida en los almacenes»`);
}

function complainThirst(sim: Simulation, npc: NpcState): void {
  if (waterAboard(sim)) complain(sim, npc, 'No llego al agua…', `${npc.name}: «No llego al agua de los depósitos: algo bloquea el paso»`);
  else complain(sim, npc, sim.rng.pick(LINES.thirsty), `${npc.name}: «No queda agua potable a bordo»`);
}

/* ------------------------------------------------------------------ */
/* Acción en curso                                                     */
/* ------------------------------------------------------------------ */

function finishTask(sim: Simulation, npc: NpcState): void {
  clearTask(sim, npc);
  memoOf(sim, npc).nextDecideAt = sim.state.time;
}

/**
 * ¿Debe levantarse de la cama por hambre o sed (< `below`)? Solo si hay algo que comer o beber a
 * bordo (o de día, pescar): levantarse para nada le haría entrar en un bucle de despertarse y
 * volver a acostarse. Se comprueba solo cuando la necesidad ya es crítica (es barato).
 */
function mustGetUpFor(sim: Simulation, npc: NpcState, below: number): boolean {
  const n = npc.needs;
  const h = hourOf(sim.state.time);
  const day = h >= 6 && h < 21;
  if (n.thirst < below && (!!drinkPlan(sim, npc, 0) || (day && !!waterPlan(sim, npc, 0)))) return true;
  if (n.hunger < below) {
    if (bestFood(sim, npc.pos)) return true;
    // A pescar (con las fuerzas justas para tenerse en pie: si no, `survivalFishPlan` no lo deja y
    // volvería a la cama en el acto).
    if (day && fit(npc) && !stormNow(sim) && n.energy >= 15) return true;
  }
  return false;
}

function tickGo(sim: Simulation, npc: NpcState, dt: number): void {
  const t = npc.task!;
  const d = td(npc);
  const now = sim.state.time;
  const mem = memoOf(sim, npc);
  if (typeof d.deadline === 'number' && now > d.deadline) {
    if (t.kind === 'partir') depart(sim, npc); // el bote no espera: embarca donde esté
    else abortTask(sim, npc, d.job ?? t.kind, 15);
    return;
  }
  if (!npc.path.length) {
    if (t.targetPos && dist2(npc.pos, t.targetPos) > 0.3) {
      if (!planPath(sim, npc, t.targetPos)) {
        if (t.kind === 'partir') depart(sim, npc);
        else abortTask(sim, npc, d.job ?? t.kind, 20);
        return;
      }
    } else {
      arrive(sim, npc);
      return;
    }
  }
  npc.activity = 'walking';
  const arrived = walk(sim, npc, dt, walkSpeed(npc, t.kind === 'apagar' || t.kind === 'refugio' || d.prio >= PRIO.balsa));
  if (arrived) {
    arrive(sim, npc);
    return;
  }
  // Atascos: si no se acerca al siguiente punto en 3 min, replanificar (dos veces como mucho).
  const wp = npc.path[0];
  if (wp) {
    const dd = dist2(npc.pos, wp) + Math.abs(npc.pos.y - wp.y);
    if (npc.path.length !== mem.progressLeft) {
      mem.progressLeft = npc.path.length;
      mem.progressDist = dd;
      mem.progressAt = now;
    } else if (dd < mem.progressDist - 0.05) {
      mem.progressDist = dd;
      mem.progressAt = now;
    } else if (now - mem.progressAt > 3) {
      lifeMemo(sim).stats.replans++;
      mem.replans++;
      mem.progressAt = now;
      mem.progressDist = Infinity;
      ensureOnNav(sim, npc);
      if (mem.replans > 2 || !t.targetPos || !planPath(sim, npc, t.targetPos)) abortTask(sim, npc, d.job ?? t.kind, 20);
    }
  }
}

function tickAct(sim: Simulation, npc: NpcState, dt: number): void {
  const t = npc.task!;
  const d = td(npc);
  const now = sim.state.time;
  const hour = hourOf(now);
  const until = t.until ?? now;
  switch (t.kind as TaskKind) {
    case 'dormir': {
      npc.activity = 'sleeping';
      const n = npc.needs;
      const fire = fit(npc) && fireToFight(sim, npc);
      const starving = mustGetUpFor(sim, npc, 10);
      const night = isNightFor(npc, hour);
      const rested = d['nap'] ? n.energy >= 60 : !night && n.energy >= 30;
      // El mecánico se levanta para una fuga, y quien atiende el generador para que no se apague
      // (comprobado cada 10 min).
      let urgent = false;
      const mem = memoOf(sim, npc);
      if (n.energy > 40 && now >= mem.nextDecideAt) {
        mem.nextDecideAt = now + DECIDE_EVERY;
        urgent = (npc.role === 'mecanico' && !!urgentRepairPlan(sim, npc)) || !!urgentFuelPlan(sim, npc);
      }
      if (fire || starving || rested || urgent || (!night && n.energy >= 98)) {
        finishTask(sim, npc);
        if (!night && !fire && !starving && sim.rng.chance(0.3)) sayFrom(sim, npc, ['¡Buenos días!', 'Qué bien he dormido.', '*bostezo*']);
      }
      return;
    }
    case 'descansar': {
      npc.activity = 'sleeping';
      if ((!npc.sick && !npc.injured) || now >= until || mustGetUpFor(sim, npc, 15) || (fit(npc) && fireToFight(sim, npc))) finishTask(sim, npc);
      return;
    }
    case 'comer':
      if (now >= until) {
        finishEating(sim, npc);
        finishTask(sim, npc);
      }
      return;
    case 'beber':
      if (now >= until) {
        finishDrinking(sim, npc);
        finishTask(sim, npc);
      }
      return;
    case 'trabajar':
      // Dando un paso a un lado (p. ej. para dejarle el fogón al jugador) sin dejar el trabajo.
      if (npc.path.length) {
        npc.activity = 'walking';
        if (walk(sim, npc, dt, walkSpeed(npc))) {
          npc.activity = workActivity(d);
          if (d.faceYaw !== undefined) npc.yaw = d.faceYaw;
        }
        return;
      }
      stepAsideFromStove(sim, npc);
      tickWork(sim, npc, dt);
      return;
    case 'construir': {
      const id = t.targetModuleId ?? -2;
      const mm = id === -1 ? null : findModule(sim, id);
      const site = id === -1 ? sim.state.ship.expansion : mm && (mm.status === 'construction' || (mm.upgrade && mm.fire <= 0)) ? mm : null;
      if (!site || now >= until) {
        finishTask(sim, npc);
        return;
      }
      npc.activity = 'building';
      chatter(sim, npc, LINES.build);
      return;
    }
    case 'apagar': {
      const m = findModule(sim, t.targetModuleId ?? -1);
      if (!m || !(m.fire > 0)) {
        if (m) bondAfterFire(sim, npc, m);
        if (m && sim.rng.chance(0.5)) sayFrom(sim, npc, LINES.fireOut);
        finishTask(sim, npc);
        return;
      }
      if (!fit(npc)) {
        abortTask(sim, npc, `apagar:${m.id}`, 5);
        return;
      }
      npc.activity = 'firefighting';
      const stage = (d.stage as string | undefined) ?? 'sofocar';
      if (stage !== 'sofocar') {
        if (now >= until) fireStep(sim, npc, m, stage);
        return;
      }
      if (distanceToModule(sim, m, npc.pos) > FIRE_REACH + 0.5) {
        abortTask(sim, npc, `apagar:${m.id}`, 5);
        return;
      }
      // Sin cubo: sofocarlo a mano es lento (y, mientras haya cubos a bordo, mejor ir a por uno).
      m.fire = Math.max(0, m.fire - FIREFIGHT_RATE * (traitOf(npc).braveryMult ?? 1) * dt);
      if (sim.rng.chance(0.02 * dt)) sayFrom(sim, npc, LINES.firefight);
      return;
    }
    case 'refugio':
      npc.activity = 'sheltering';
      if (!stormNow(sim) || now >= until || npc.needs.thirst < 12 || npc.needs.hunger < 12) finishTask(sim, npc);
      else if (sim.rng.chance(0.01 * dt)) sayFrom(sim, npc, (traitOf(npc).stormFear ?? 1) > 1 ? LINES.stormFear : LINES.storm);
      return;
    case 'charlar': {
      const other = sim.state.npcs.find((n) => n.id === d['partner']);
      if (!other || !isPresent(other) || other.activity === 'sleeping' || now >= until) {
        const mem = memoOf(sim, npc);
        // Quien propuso la charla hace balance (una vez por charla): casi siempre se llevan mejor.
        const talked = now - (until - ((d['duration'] as number | undefined) ?? 0));
        if (d['lead'] && other && talked >= 5) {
          const delta = chatOutcome(sim, npc, other);
          nudgeRelation(sim, npc, other, delta);
          if (delta < 0) sayFrom(sim, npc, LINES.friction);
        }
        mem.chatAt = now;
        mem.blocked['charlar'] = now + 90;
        finishTask(sim, npc);
        return;
      }
      npc.activity = 'socializing';
      npc.yaw = yawTo(npc.pos, other.pos);
      // El otro también charla (si estaba libre).
      if (!other.task || other.task.kind === 'ocio') {
        if (other.task?.kind !== 'charlar') {
          startPlan(sim, other, { kind: 'charlar', prio: PRIO.ocio, target: null, data: { partner: npc.id }, duration: Math.max(3, until - now) });
        }
      }
      if (sim.rng.chance(0.08 * dt)) {
        const friend = relationBetween(npc, other) >= FRIEND_AT;
        const pool = friend ? [...LINES.friendChat.map((l) => l.replace('{nombre}', other.name)), ...LINES.chat] : npc.trait === 'hablador' ? [...LINES.chat, ...(LINES.trait['hablador'] ?? [])] : LINES.chat;
        sayFrom(sim, npc, pool);
      }
      return;
    }
    case 'discutir': {
      const disc = discussionOf(sim, npc.id);
      const other = disc ? sim.state.npcs.find((n) => n.id === disc.other) : undefined;
      if (!disc || now >= disc.argueUntil || !other || !isPresent(other)) {
        finishTask(sim, npc);
        return;
      }
      npc.activity = 'socializing';
      npc.yaw = yawTo(npc.pos, other.pos);
      if (sim.rng.chance(0.12 * dt)) sayFrom(sim, npc, LINES.argue);
      return;
    }
    case 'ocio':
      if (d.job === 'sala') {
        tickLounge(sim, npc, now >= until);
        return;
      }
      npc.activity = npc.injured ? 'injured' : 'idle';
      if (now >= until) finishTask(sim, npc);
      else if (d.job !== 'reposo') chatter(sim, npc, [...LINES.leisure, ...(LINES.trait[npc.trait] ?? []), ...tieLines(sim, npc)]);
      return;
    default:
      if (now >= until) finishTask(sim, npc);
  }
}

/**
 * Un rato en la sala común: en el sofá (leyendo o descansando) o jugando a la mesa (charlando con
 * los demás jugadores, o haciendo un solitario si no hay nadie).
 */
function tickLounge(sim: Simulation, npc: NpcState, done: boolean): void {
  const t = npc.task!;
  const d = td(npc);
  const m = findModule(sim, t.targetModuleId ?? -1);
  if (done || !m || m.status !== 'active' || m.fire > 0) {
    endLounge(sim, npc);
    finishTask(sim, npc);
    return;
  }
  if (d['game'] === true) {
    const others = playersAt(sim, m, npc).filter((o) => td(o).phase === 'act');
    npc.activity = others.length ? 'socializing' : 'idle';
    if (d.faceYaw !== undefined) npc.yaw = d.faceYaw;
    chatter(sim, npc, others.length ? LINES.game : LINES.solitaire);
    return;
  }
  npc.activity = 'idle';
  chatter(sim, npc, d['read'] ? LINES.read : [...LINES.sofa, ...tieLines(sim, npc)]);
}

/** Minutos de pesca (sin modificadores) entre capturas de un habitante. */
export const NPC_CATCH_MINUTES: readonly [number, number] = [45, 75];

function tickWork(sim: Simulation, npc: NpcState, dt: number): void {
  const t = npc.task!;
  const d = td(npc);
  const now = sim.state.time;
  const until = t.until ?? now;
  npc.activity = workActivity(d);
  switch (d.job) {
    case 'pescar': {
      if (stormNow(sim) || now >= until) {
        finishTask(sim, npc);
        return;
      }
      // Ritmo: una captura cada 45–75 min de pesca efectiva (región, banco de peces, rasgo y ánimo).
      const mem = memoOf(sim, npc);
      if (mem.fishNeed <= 0) mem.fishNeed = sim.rng.range(NPC_CATCH_MINUTES[0], NPC_CATCH_MINUTES[1]);
      mem.fishWork += dt * fishingMultiplier(sim) * workMult(sim, npc);
      if (mem.fishWork >= mem.fishNeed) {
        mem.fishWork -= mem.fishNeed;
        mem.fishNeed = sim.rng.range(NPC_CATCH_MINUTES[0], NPC_CATCH_MINUTES[1]);
        const c = rollCatch(sim);
        storeOrDrop(sim, [c], npc.pos, 'Capturas');
        d['catches'] = ((d['catches'] as number | undefined) ?? 0) + c.qty;
        if (c.id === 'pescado_crudo') {
          onFishCaught(sim, c.qty);
          if (sim.rng.chance(0.5)) say(sim, npc, c.qty > 1 ? '¡Dos de golpe!' : '¡Uno más para la cena!');
        } else say(sim, npc, `Vaya… ${itemName(c.id).toLowerCase()}.`);
      }
      chatter(sim, npc, LINES.work.pescador);
      return;
    }
    case 'gancho': {
      const id = d['debrisId'] as number;
      const deb = sim.state.debris.find((x) => x.id === id);
      if (!deb) {
        finishTask(sim, npc);
        return;
      }
      npc.yaw = yawTo(npc.pos, { x: deb.pos.x, z: deb.pos.z });
      if (now < until) return;
      const dist = Math.hypot(deb.pos.x - npc.pos.x, deb.pos.z - npc.pos.z);
      if (dist <= COLLECT_RANGE - 1) {
        const raft = (deb.survivors ?? 0) > 0;
        npcCollectDebris(sim, id, npc.pos);
        say(sim, npc, raft ? '¡Agarraos, os subo!' : hashPick(LINES.work.recolector, `${npc.id}${id}`));
        memoOf(sim, npc).blocked['gancho'] = now + sim.rng.range(20, 40);
        finishTask(sim, npc);
        return;
      }
      // Aún lejos: esperar a que la corriente lo acerque (como mucho 15 min).
      if ((d['waitUntil'] as number) < 0) d['waitUntil'] = now + 15;
      if (deb.pos.x > npc.pos.x - 2 && now < (d['waitUntil'] as number)) {
        t.until = now + 1;
        return;
      }
      // Se le ha escapado con la deriva: no es un fallo, busca otro enseguida.
      if (sim.rng.chance(0.5)) say(sim, npc, sim.rng.pick(['¡Se me ha escapado!', 'Vaya, no llego…', 'Demasiado lejos.']));
      memoOf(sim, npc).blocked['gancho'] = now + 3;
      finishTask(sim, npc);
      return;
    }
    case 'vigilar': {
      const k = findModule(sim, t.targetModuleId ?? -1);
      if (!k || !k.queue.length || now >= until) {
        finishTask(sim, npc);
        return;
      }
      chatter(sim, npc, LINES.work.cocinero);
      return;
    }
    default:
      break;
  }
  if (now < until) {
    chatter(sim, npc, LINES.work[npc.role] ?? LINES.work.libre);
    return;
  }
  // Fin del trabajo: el efecto real se aplica al terminar.
  const m = t.targetModuleId !== undefined ? findModule(sim, t.targetModuleId) : undefined;
  const plot = d['plot'] as number;
  switch (d.job) {
    case 'reparar':
      if (m) {
        const r = repair(sim, m.id, { by: 'npc' });
        if (r.ok) {
          say(sim, npc, '¡Arreglado!');
          sim.notify(`${npc.name} ha reparado ${moduleLabel(m)}`, 'good');
        } else memoOf(sim, npc).blocked[`reparar:${m.id}`] = now + 60;
      }
      break;
    case 'sembrar': {
      const seed = seedFor(sim);
      if (m && seed && !plant(sim, m.id, plot, seed, { by: 'npc' }).ok) memoOf(sim, npc).blocked[`sembrar:${m.id}:${plot}`] = now + 120;
      break;
    }
    case 'cosechar':
      if (m && !harvest(sim, m.id, plot, { by: 'npc' }).ok) memoOf(sim, npc).blocked[`cosechar:${m.id}:${plot}`] = now + 60;
      else if (m) say(sim, npc, '¡Buena cosecha!');
      break;
    case 'cuidar':
      if (m && !tendPlot(sim, m.id, plot).ok) memoOf(sim, npc).blocked[`cuidar:${m.id}:${plot}`] = now + 60;
      break;
    case 'botellas': {
      const u = sim.state.utilities;
      let filled = 0;
      while (filled < 3 && u.waterL - WATER_PER_DRINK >= Math.max(8, u.water.capacityL * 0.25)) {
        if (depositToStorage(sim, 'agua_potable', 1) > 0) break;
        u.waterL -= WATER_PER_DRINK;
        filled++;
      }
      memoOf(sim, npc).blocked['botellas'] = now + 120;
      break;
    }
    case 'ordenar':
    case 'bandeja': {
      const next = storePlan(sim, npc, d.prio);
      finishTask(sim, npc);
      if (!next || !startPlan(sim, npc, next)) {
        if (npc.carry) {
          storeOrDrop(sim, [npc.carry], npc.pos, 'Objetos');
          npc.carry = null;
        }
      }
      return;
    }
    case 'llenar_cubo':
    case 'coger_cubo': {
      if (d.job === 'llenar_cubo' && npc.carry?.id === 'cubo') {
        npc.carry = { id: 'cubo_agua', qty: npc.carry.qty };
        sim.bus.emit('sfx', { name: 'llenar_cubo', x: npc.pos.x, y: npc.pos.y + 1, z: npc.pos.z });
      }
      // Siguiente paso de la cadena del agua (a la borda o al fogón).
      const next = waterPlan(sim, npc, d.prio);
      finishTask(sim, npc);
      if (next && !startPlan(sim, npc, next)) memoOf(sim, npc).blocked[next.data?.job ?? 'trabajar'] = now + 10;
      return;
    }
    case 'cocinar':
    case 'leña':
    case 'combustible':
      break;
    default:
      break;
  }
  finishTask(sim, npc);
}

function chatter(sim: Simulation, npc: NpcState, lines: readonly string[]): void {
  const mem = memoOf(sim, npc);
  const now = sim.state.time;
  if (now < mem.chatterAt) return;
  mem.chatterAt = now + sim.rng.range(40, 110);
  if (sayingNow(npc, now)) return;
  sayFrom(sim, npc, lines);
}

/* ------------------------------------------------------------------ */
/* Necesidades, ánimo y salud                                          */
/* ------------------------------------------------------------------ */

/** ¿Está tumbado en una cama o camilla de verdad? (el suelo de la bodega no cuenta). */
function onBed(npc: NpcState): boolean {
  const k = npc.task?.kind;
  const d = td(npc);
  if (k === 'descansar') return typeof d['restModuleId'] === 'number' || d['bed'] === true;
  return k === 'dormir' && d['bed'] === true;
}

/**
 * Módulo de la cama o camilla en la que está tumbado (null en el suelo o despierto): la camilla de
 * la enfermería que reservó al descansar, o su propia cama.
 */
function bedModuleOf(sim: Simulation, npc: NpcState): ModuleInstance | null {
  if (npc.activity !== 'sleeping' || !onBed(npc)) return null;
  const rest = td(npc)['restModuleId'];
  if (npc.task?.kind === 'descansar' && typeof rest === 'number') return findModule(sim, rest) ?? null;
  return npc.bed ? (findModule(sim, npc.bed.moduleId) ?? null) : null;
}

function nearFire(sim: Simulation, npc: NpcState): boolean {
  for (const m of burningModules(sim)) {
    if (m.level !== levelOfY(npc.pos.y)) continue;
    if (distanceToModule(sim, m, npc.pos) < 1.5) return true;
  }
  return false;
}

/** Un factor del ánimo de un habitante (para explicarlo en la interfaz). */
export interface MoodFactor {
  /** Texto corto en español ("Duerme en un camarote", "Tiene hambre"…). */
  label: string;
  /** Puntos que suma o resta al ánimo objetivo. */
  value: number;
}

/**
 * Factores del ánimo de un habitante (docs/SISTEMAS.md §11): base 60 + rasgo, cama, comida
 * caliente y comedor recientes, tormenta, hambre, sed, salud, charla y discusiones. El ánimo
 * tiende a su suma a 4 puntos por hora.
 */
export function npcMoodFactors(sim: Simulation, npc: NpcState): MoodFactor[] {
  const mem = memoOf(sim, npc);
  const now = sim.state.time;
  const tr = traitOf(npc);
  const n = npc.needs;
  const out: MoodFactor[] = [{ label: 'Ánimo de base', value: 60 }];
  const add = (label: string, value: number) => {
    if (value) out.push({ label, value });
  };
  add(`Carácter: ${npcTraitName(npc).toLowerCase()}`, tr.moodBias ?? 0);
  // La cama y el comedor cuentan según su confort (las mejoras lo suben): camarote 4 + 2 × confort,
  // dormitorio 2 + 2 × confort, comedor 2 × confort − 1, sala común 2 × confort.
  const home = npc.task?.kind === 'descansar' ? ((td(npc)['homeBed'] as { moduleId: number } | null) ?? null) : npc.bed;
  const homeMod = home ? findModule(sim, home.moduleId) : undefined;
  if (homeMod?.type === 'camarote') add(`Duerme en ${homeMod.tier && homeMod.tier > 1 ? `un ${moduleDisplayName(homeMod).toLowerCase()}` : 'un camarote propio'}`, 4 + COMFORT_MOOD * moduleStat(homeMod, 'comfort'));
  else if (homeMod?.type === 'dormitorio') add(`Tiene litera en el ${homeMod.tier && homeMod.tier > 1 ? moduleDisplayName(homeMod).toLowerCase() : 'dormitorio'}`, 2 + COMFORT_MOOD * moduleStat(homeMod, 'comfort'));
  else if (!home) add('No tiene cama', -15);
  if (now - mem.ateCookedAt < 8 * 60) add('Ha comido caliente', 8);
  if (now - mem.comedorAt < 8 * 60) add('Ha comido en el comedor', COMFORT_MOOD * mem.comedorComfort - 1);
  if (now - mem.loungeAt < LOUNGE_MOOD_HOURS * 60 && mem.loungeComfort > 0) add('Ha pasado un rato en la sala común', COMFORT_MOOD * mem.loungeComfort);
  // Amigos y rivales cerca (los dos despiertos, en el mismo nivel).
  if (isPresent(npc) && npc.activity !== 'sleeping') {
    const friends: NpcState[] = [];
    let rival: NpcState | null = null;
    for (const o of sim.state.npcs) {
      if (o.id === npc.id || !together(npc, o)) continue;
      const v = relationBetween(npc, o);
      if (v >= FRIEND_AT) friends.push(o);
      else if (v <= RIVAL_AT && (!rival || v < relationBetween(npc, rival))) rival = o;
    }
    if (friends.length === 1) add(`Está con ${isFemaleNpc(friends[0]!) ? 'su amiga' : 'su amigo'} ${friends[0]!.name}`, FRIEND_MOOD);
    else if (friends.length > 1) add(`Está con sus amig${friends.every(isFemaleNpc) ? 'as' : 'os'}`, FRIENDS_MOOD);
    if (rival) add(`Tiene cerca a ${rival.name}, con quien no se soporta`, RIVAL_MOOD);
  }
  if (mem.grief && now < mem.grief.until) add(`Llora la muerte de ${mem.grief.female ? 'su amiga' : 'su amigo'} ${mem.grief.name}`, GRIEF_MOOD);
  if (stormNow(sim)) add((tr.stormFear ?? 1) > 1 ? 'La tormenta le aterra' : 'La tormenta le inquieta', -10 * (tr.stormFear ?? 1));
  if (n.hunger < 30) add('Tiene hambre', -15);
  if (n.thirst < 30) add('Tiene sed', -15);
  if (npc.sick) add(`Está ${npcAdj(npc, 'enfermo')}`, -10);
  else if (npc.injured) add(`Está ${npcAdj(npc, 'herido')}`, -10);
  if (now - mem.chatAt < 4 * 60) add('Ha charlado hace poco', 5);
  // Una discusión enrarece el ambiente: más a los implicados, algo a todos los demás.
  if (discussionOf(sim, npc.id)) add('Está en plena discusión', -10);
  else if (activeEvent(sim, 'discusion')) add('Hay mal ambiente a bordo', -DISCUSSION_MOOD_SPILL);
  return out;
}

/** Ánimo hacia el que tiende el habitante (0..100). */
export function npcMoodTarget(sim: Simulation, npc: NpcState): number {
  let t = 0;
  for (const f of npcMoodFactors(sim, npc)) t += f.value;
  return clamp(t, 0, 100);
}

function tickNeedsOf(sim: Simulation, npc: NpcState, dt: number): void {
  const h = dt / 60;
  const n = npc.needs;
  const tr = traitOf(npc);
  const mem = memoOf(sim, npc);
  const sleeping = npc.activity === 'sleeping';
  const k = sleeping ? 0.5 : 1;
  n.hunger = clamp(n.hunger - NPC_RATES.hungerPerHour * (tr.hungerMult ?? 1) * k * h, 0, 100);
  n.thirst = clamp(n.thirst - NPC_RATES.thirstPerHour * k * h, 0, 100);
  // Cama, camilla o suelo: el confort de la habitación (camarote acogedor) repone algo más, como al
  // jugador (`bedComfortBonus`), y la enfermería equipada cura antes (`healingBedMults`).
  const bedMod = sleeping ? bedModuleOf(sim, npc) : null;
  if (sleeping) n.energy = clamp(n.energy + (onBed(npc) ? NPC_RATES.sleepBedPerHour + bedComfortBonus(bedMod) : NPC_RATES.sleepFloorPerHour) * h, 0, 100);
  else {
    const effort = npc.activity === 'firefighting' || npc.activity === 'building' || npc.activity === 'working' ? 1.15 : 1;
    n.energy = clamp(n.energy - NPC_RATES.energyPerHour * (tr.energyMult ?? 1) * effort * h, 0, 100);
  }
  // Salud.
  let dmg = 0;
  if (n.hunger <= 0 || n.thirst <= 0) {
    dmg += NPC_RATES.starvingDamagePerHour;
    mem.lastHarm = n.thirst <= 0 ? 'sed' : 'hambre';
  }
  if (npc.sick) {
    dmg += NPC_RATES.sickDamagePerHour * (sleeping && onBed(npc) ? SICK_DAMAGE_RESTING : 1);
    if (!(n.hunger <= 0 || n.thirst <= 0)) mem.lastHarm = 'enfermedad';
  }
  if (nearFire(sim, npc)) {
    dmg += NPC_RATES.fireDamagePerHour;
    mem.lastHarm = 'fuego';
  }
  // Solo cura más rápido la camilla de una enfermería con energía (igual que para el jugador).
  const heal = npc.task?.kind === 'descansar' ? healingBedMults(sim, bedMod) : null;
  const healing = !!heal && heal.regen > 1;
  if (dmg > 0) n.health = clamp(n.health - dmg * h, 0, 100);
  else if (n.hunger > 30 && n.thirst > 30) n.health = clamp(n.health + NPC_RATES.regenPerHour * (heal?.regen ?? 1) * (sleeping ? 1.5 : 1) * h, 0, 100);
  // Aviso (una vez) de que está grave, para que el jugador pueda intervenir a tiempo.
  if (dmg > 0 && n.health > 0 && n.health < GRAVE_HEALTH && !mem.graveWarned) {
    mem.graveWarned = true;
    warnGrave(sim, npc, mem.lastHarm);
  } else if (n.health >= GRAVE_REARM) mem.graveWarned = false;
  if (npc.injured && n.health >= INJURY_HEALED_AT) {
    npc.injured = false;
    say(sim, npc, 'Ya estoy mucho mejor.');
  }
  // La enfermedad solo se cura con tratamiento: camilla de la enfermería o guardando cama (el
  // botiquín la cura al instante desde el diálogo). Mientras tanto puede contagiar a quien esté cerca.
  if (npc.sick) {
    const resting = sleeping && onBed(npc);
    const cureRate = healing ? CURE_PER_HOUR_INFIRMARY : resting ? CURE_PER_HOUR_RESTING : 0;
    // La enfermería equipada acorta la enfermedad en su `healMult` (las horas cuentan ×1,5).
    const cureHours = h * (healing ? heal!.heal : 1);
    if (cureRate > 0 && sim.rng.chance(1 - Math.pow(1 - cureRate, cureHours))) {
      npc.sick = false;
      say(sim, npc, '¡Por fin se me ha pasado la fiebre!');
      onNpcCured(sim, npc, healing ? 'enfermeria' : 'cama');
    } else spreadSickness(sim, npc, h);
  }
  // Ánimo.
  const target = npcMoodTarget(sim, npc);
  const delta = target - n.mood;
  n.mood = clamp(n.mood + Math.sign(delta) * Math.min(Math.abs(delta), NPC_RATES.moodPerHour * h), 0, 100);
}

/**
 * Contagio leve: un enfermo puede pegárselo a quien esté a su lado o duerma en su misma habitación.
 * El contagiado abre su propio evento de enfermedad (o, si ya hay uno, enferma igualmente y queda
 * anotado en el diario).
 */
export function spreadSickness(sim: Simulation, npc: NpcState, hours: number): void {
  if (!isPresent(npc)) return;
  const p = 1 - Math.pow(1 - CONTAGION_PER_HOUR, hours);
  const room = npc.activity === 'sleeping' ? npc.task?.targetModuleId : undefined;
  for (const o of sim.state.npcs) {
    if (o === npc || o.sick || !isPresent(o)) continue;
    const near = Math.abs(o.pos.y - npc.pos.y) < 1.5 && dist2(o.pos, npc.pos) < CONTAGION_RANGE;
    const sameRoom = room !== undefined && o.activity === 'sleeping' && o.task?.targetModuleId === room;
    if (!(near || sameRoom) || !sim.rng.chance(p)) continue;
    if (!startEvent(sim, 'enfermedad', { npcId: o.id, cause: `contagio de ${npc.name}`, scripted: true })) {
      o.sick = true;
      sim.log(`${o.name} se ha contagiado de ${npc.name}: está ${npcAdj(o, 'enfermo')} y necesita reposo o un botiquín.`, 'warn');
    }
  }
}

/** Entrada de peligro en el diario: un habitante está grave y morirá si nadie hace nada. */
function warnGrave(sim: Simulation, npc: NpcState, cause: string): void {
  const name = npc.name;
  let text: string;
  switch (cause) {
    case 'hambre':
      text = bestFood(sim, npc.pos)
        ? `${name} está ${npcAdj(npc, 'desfallecido')} de hambre: necesita comer cuanto antes.`
        : foodAboard(sim)
          ? `${name} está ${npcAdj(npc, 'desfallecido')} de hambre y no llega a la comida del almacén: despeja el paso o llévale algo de comer.`
          : `${name} está ${npcAdj(npc, 'desfallecido')} de hambre y no queda comida en los almacenes. ¡Pesca o cocina algo ya!`;
      break;
    case 'sed':
      text = drinkPlan(sim, npc, 0)
        ? `${name} se muere de sed: necesita beber cuanto antes.`
        : waterAboard(sim)
          ? `${name} se muere de sed y no llega al agua: despeja el paso al depósito o llévale una botella.`
          : `${name} se muere de sed: hace falta agua en los depósitos o botellas en el almacén.`;
      break;
    case 'enfermedad':
      text = `${name} empeora por momentos: necesita un botiquín, una camilla en la enfermería o guardar cama.`;
      break;
    case 'fuego':
      text = `${name} sufre quemaduras graves: ¡apagad ese fuego!`;
      break;
    default:
      text = `${name} está ${npcAdj(npc, 'herido')} de gravedad: un botiquín le salvaría.`;
  }
  sim.log(text, 'danger');
  sayFrom(sim, npc, LINES.grave[cause] ?? LINES.grave['heridas']!, 10);
}

const DEATH_TEXT: Record<string, string> = {
  hambre: 'ha muerto de hambre',
  sed: 'ha muerto de sed',
  enfermedad: 'no ha superado la enfermedad',
  fuego: 'ha muerto en el incendio',
  heridas: 'ha muerto por sus heridas',
};

function killNpc(sim: Simulation, npc: NpcState): void {
  const st = sim.state;
  const mem = memoOf(sim, npc);
  cleanupTask(sim, npc);
  if (npc.carry) spawnCrate(sim, { ...npc.pos }, [npc.carry], `Pertenencias de ${npc.name}`);
  for (const m of st.ship.modules) m.beds.forEach((o, i) => (o === npc.id ? (m.beds[i] = null) : null));
  st.npcs = st.npcs.filter((n) => n.id !== npc.id);
  lifeMemo(sim).npcs.delete(npc.id);
  // Luto: todos lo sienten; sus amigos, mucho más (y durante días).
  const friends = st.npcs.filter((o) => relationBetween(o, npc) >= FRIEND_AT);
  for (const o of st.npcs) {
    const friend = friends.includes(o);
    o.needs.mood = clamp(o.needs.mood - 20 - (friend ? FRIEND_GRIEF : 0), 0, 100);
    if (friend) memoOf(sim, o).grief = { name: npc.name, female: isFemaleNpc(npc), until: st.time + GRIEF_HOURS * 60 };
    if (o.relations) delete o.relations[npc.id];
  }
  sim.log(`${npc.name} ${DEATH_TEXT[mem.lastHarm] ?? DEATH_TEXT['heridas']}. La tripulación está de luto.`, 'danger');
  if (friends.length) {
    const amig = [npc, ...friends].every((n) => isFemaleNpc(n)) ? 'amigas' : 'amigos';
    sim.log(`${joinNames(friends.map((f) => f.name))} ${friends.length > 1 ? 'lloran' : 'llora'} a ${npc.name} más que nadie: eran grandes ${amig}.`, 'warn', false);
    for (const f of friends) say(sim, f, `No puedo creer que ${npc.name} ya no esté…`, 10);
  }
  sim.bus.emit('sfx', { name: 'muerte', x: npc.pos.x, y: npc.pos.y + 1, z: npc.pos.z });
  onNpcDied(sim, npc);
}

/* ------------------------------------------------------------------ */
/* Expediciones (las lanza events.ts)                                  */
/* ------------------------------------------------------------------ */

/** Habitantes que pueden salir de expedición (sanos, presentes y descansados), los más idóneos primero. */
export function availableForExpedition(sim: Simulation): NpcState[] {
  const rank: Record<NpcRole, number> = { libre: 0, recolector: 1, pescador: 2, jardinero: 3, mecanico: 4, cocinero: 5 };
  return sim.state.npcs
    .filter((n) => isPresent(n) && !n.sick && !n.injured && n.needs.health >= 60 && n.needs.energy >= 25 && n.task?.kind !== 'partir' && n.task?.kind !== 'apagar')
    .sort((a, b) => rank[a.role] - rank[b.role] || b.needs.energy - a.needs.energy);
}

/** Manda a un habitante hacia la borda para embarcar en el bote. */
export function sendOnExpedition(sim: Simulation, npc: NpcState, eventId: number, returnAt: number): void {
  const spot = railSpotNear(sim, npc.pos.x, undefined, npc.pos.y);
  const ok = startPlan(sim, npc, { kind: 'partir', prio: PRIO.expedicion, target: spot?.pos ?? null, data: { eventId, returnAt, faceYaw: spot?.yaw }, say: sim.rng.pick(LINES.depart) });
  if (!ok || !npc.task) {
    npc.task = { kind: 'partir', data: { phase: 'act', prio: PRIO.expedicion, deadline: NO_DEADLINE, eventId, returnAt } };
    depart(sim, npc);
  } else {
    // Se embarca como muy tarde a los 15 min (aunque no llegue a la borda).
    td(npc).deadline = Math.min(td(npc).deadline, sim.state.time + 15);
  }
}

function depart(sim: Simulation, npc: NpcState): void {
  const d = td(npc);
  const eventId = d['eventId'] as number;
  const returnAt = d['returnAt'] as number;
  cleanupTask(sim, npc);
  npc.path = [];
  npc.activity = 'away';
  npc.awayUntil = returnAt;
  npc.say = null;
  npc.task = { kind: 'expedicion', data: { phase: 'act', prio: PRIO.expedicion, deadline: NO_DEADLINE, eventId } };
}

/** Vuelta de la expedición: reaparece junto a la borda, cansado y con hambre. */
export function returnFromExpedition(sim: Simulation, npc: NpcState): void {
  const spot = railSpotNear(sim, 0, undefined, 3.2);
  const p = spot?.pos ?? snapReachable(sim, sim.collision.safeSpawn(), 6) ?? npc.pos;
  npc.pos = { ...p };
  npc.yaw = spot ? spot.yaw + Math.PI : npc.yaw;
  npc.awayUntil = null;
  npc.task = null;
  npc.path = [];
  npc.activity = npc.injured ? 'injured' : 'idle';
  npc.needs.hunger = clamp(npc.needs.hunger - 15, 0, 100);
  npc.needs.thirst = clamp(npc.needs.thirst - 20, 0, 100);
  npc.needs.energy = clamp(npc.needs.energy - 20, 0, 100);
  npc.needs.mood = clamp(npc.needs.mood + 6, 0, 100);
  say(sim, npc, sim.rng.pick(LINES.back));
  memoOf(sim, npc).nextDecideAt = sim.state.time + 2;
}

/** events.ts avisa de que un evento ha terminado: se sueltan las tareas que dependían de él. */
export function onNpcEventEnded(sim: Simulation, ev: ActiveEvent): void {
  if (ev.type !== 'discusion') return;
  for (const n of sim.state.npcs) {
    if (n.task?.kind === 'discutir') {
      clearTask(sim, n);
      memoOf(sim, n).nextDecideAt = sim.state.time;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Nuevos habitantes                                                   */
/* ------------------------------------------------------------------ */

const USEFUL_ROLES: NpcRole[] = ['pescador', 'recolector', 'jardinero', 'cocinero', 'mecanico'];

function pickRole(sim: Simulation): NpcRole {
  const have = new Set(sim.state.npcs.map((n) => n.role));
  const missing = USEFUL_ROLES.filter((r) => !have.has(r));
  return missing.length ? missing[0]! : 'libre';
}

export interface SurvivorOptions {
  pos?: Vec3;
  /** De dónde viene: náufragos (balsa), una isla, una estructura, vecinos de Puerto Esperanza (puerto)… */
  origin?: 'balsa' | 'isla' | 'estructura' | 'puerto' | 'otro';
  role?: NpcRole;
  name?: string;
  /**
   * Sin entrada propia en el diario: quien lo llama la integra en la suya (p. ej. el rescate de una
   * balsa), para no repetir tres avisos casi iguales. Ver `survivorJoinText`.
   */
  quiet?: boolean;
}

/** Aviso de no tener cama (vacío si la tiene). */
function noBedNote(npc: NpcState): string {
  return npc.bed ? '' : ' No queda ninguna cama libre: construye un camarote o un dormitorio.';
}

/**
 * «Inés se une a la tripulación (habladora, pescadora).» para uno o varios habitantes nuevos, con
 * el aviso de cama si alguno no la tiene.
 */
export function survivorJoinText(npcs: NpcState[]): string {
  if (!npcs.length) return '';
  const beds = npcs.some((n) => !n.bed) ? ' No queda cama para todos: construye un camarote o un dormitorio.' : '';
  if (npcs.length === 1) return `${npcs[0]!.name} se une a la tripulación ${npcIntro(npcs[0]!)}.${noBedNote(npcs[0]!)}`;
  const who = npcs.map((n) => `${n.name} ${npcIntro(n)}`);
  return `Se unen a la tripulación ${who.slice(0, -1).join(', ')} y ${who[who.length - 1]}.${beds}`;
}

/**
 * Crea un habitante nuevo (náufrago rescatado, superviviente de una isla…): nombre libre de
 * `NPC_NAMES`, rasgo y aspecto aleatorios, puesto que falte en el barco y cama si la hay.
 */
export function spawnSurvivor(sim: Simulation, opts: SurvivorOptions = {}): NpcState | null {
  const st = sim.state;
  const used = new Set(st.npcs.map((n) => n.name));
  const free = NPC_NAMES.filter((n) => !used.has(n));
  const name = opts.name ?? (free.length ? sim.rng.pick(free) : `${sim.rng.pick(NPC_NAMES)} ${sim.rng.int(2, 9)}º`);
  const traitIds = Object.keys(TRAITS);
  const trait = sim.rng.pick(traitIds);
  const role = opts.role ?? pickRole(sim);
  const near = opts.pos ? railSpotNear(sim, opts.pos.x, Math.sign(opts.pos.z) || undefined, 3.2) : null;
  const pos = near?.pos ?? snapReachable(sim, opts.pos ?? sim.collision.safeSpawn(), 6) ?? sim.collision.safeSpawn();
  const npc = makeNpc(`npc${sim.nextId()}`, name, role, trait, { ...pos }, sim.rng.int(0, 9999), sim.day);
  // Los que suben a la vez (los náufragos de una balsa, los vecinos del puerto) no quedan unos encima
  // de otros: cada uno, en el hueco libre más cercano (`PERSONAL_SPACE`).
  npc.pos = { ...freeSpotNear(sim, npc, npc.pos) };
  npc.yaw = near ? near.yaw + Math.PI : sim.rng.range(-Math.PI, Math.PI);
  // Un náufrago llega agotado; un vecino del puerto, descansado y con ganas (y mirando al jugador).
  const fromPort = opts.origin === 'puerto';
  if (fromPort) npc.yaw = yawTo(npc.pos, st.player.pos);
  npc.needs = fromPort ? { hunger: 85, thirst: 85, energy: 85, mood: 75, health: 100 } : { hunger: 35, thirst: 25, energy: 40, mood: 55, health: 70 };
  st.npcs.push(npc);
  assignBeds(sim);
  // El saludo, distinto del que acaba de decir quien ha subido con él.
  const lines = fromPort ? LINES.newcomer : LINES.rescued;
  const fresh = lines.filter((l) => !st.npcs.some((o) => o !== npc && o.say && o.say.until > st.time && o.say.text === l));
  say(sim, npc, sim.rng.pick(fresh.length ? fresh : lines), 8);
  memoOf(sim, npc).nextDecideAt = st.time + 3;
  if (!opts.quiet) sim.log(survivorJoinText([npc]), 'good');
  return npc;
}

/* ------------------------------------------------------------------ */
/* Tick                                                                */
/* ------------------------------------------------------------------ */

export function tickNpcs(sim: Simulation, dt: number): void {
  if (dt <= 0) return;
  const st = sim.state;
  const lm = lifeMemo(sim);
  const now = st.time;
  // Cambios del barco: recolocar y replanificar rutas.
  const rev = st.ship.revision;
  const shipChanged = lm.rev !== rev;
  if (shipChanged || now - lm.bedsAt > 30) {
    assignBeds(sim);
    lm.bedsAt = now;
  }
  // Presupuesto de búsquedas de ruta del paso (ver «Decisión»).
  const searches0 = lm.stats.pathSearches;
  for (const npc of [...st.npcs]) {
    if (!st.npcs.includes(npc)) continue;
    // De expedición: no se simula a bordo (salvo red de seguridad si nadie le trae de vuelta).
    if (!isPresent(npc)) {
      if (npc.awayUntil !== null && now > npc.awayUntil + 120 && !st.events.active.some((e) => (e.data as { npcIds?: string[] }).npcIds?.includes(npc.id))) returnFromExpedition(sim, npc);
      continue;
    }
    if (shipChanged) {
      ensureOnNav(sim, npc);
      if (npc.path.length && npc.task?.targetPos) lm.stalePaths.add(npc.id);
    }
    // Rutas por rehacer tras un cambio del barco, con el presupuesto de búsquedas del paso: todas a
    // la vez costaban 10–30 ms en el paso en que termina una obra o una mejora en un barco grande.
    if (lm.stalePaths.has(npc.id) && lm.stats.pathSearches - searches0 < PATH_SEARCHES_PER_TICK) {
      lm.stalePaths.delete(npc.id);
      if (npc.path.length && npc.task?.targetPos) {
        lm.stats.replans++;
        if (!planPath(sim, npc, npc.task.targetPos)) abortTask(sim, npc, td(npc).job ?? npc.task.kind, 10);
      }
    }
    tickNeedsOf(sim, npc, dt);
    if (npc.needs.health <= 0) {
      killNpc(sim, npc);
      continue;
    }
    if (npc.say && npc.say.until <= now) npc.say = null;
    const mem = memoOf(sim, npc);
    // Emergencias cada minuto.
    if (now >= mem.emergencyAt) {
      mem.emergencyAt = now + 1;
      const e = emergencyPlan(sim, npc);
      if (e && e.prio > td(npc).prio) {
        if (!startPlan(sim, npc, e)) memoOf(sim, npc).blocked[e.kind] = now + 5;
      }
    }
    // Charla con el jugador: se queda quieto y le mira (sin perder su tarea ni su ruta). Lo urgente
    // (fuego, refugio, sed o hambre graves, agotamiento) no espera.
    const holdUntil = lm.holds.get(npc.id);
    if (holdUntil !== undefined) {
      if (holdUntil <= now || npc.activity === 'sleeping' || td(npc).prio >= PRIO.urgente) lm.holds.delete(npc.id);
      else {
        if (!isSeated(npc)) npc.yaw = yawTo(npc.pos, st.player.pos);
        continue;
      }
    }
    // Tarea en curso.
    if (npc.task) {
      if (td(npc).phase === 'go') tickGo(sim, npc, dt);
      else tickAct(sim, npc, dt);
    }
    // Decisión. Si en este paso ya se han buscado muchas rutas (todos deciden a la vez: al acabar una
    // tormenta, a la hora de comer…), espera al siguiente paso; las emergencias no esperan (arriba).
    const busy = lm.stats.pathSearches - searches0 >= PATH_SEARCHES_PER_TICK;
    if (!busy && (!npc.task || (now >= mem.nextDecideAt && npc.activity !== 'sleeping' && npc.task.kind !== 'partir'))) {
      mem.nextDecideAt = now + DECIDE_EVERY + sim.rng.range(0, 3);
      const plan = decide(sim, npc);
      if (plan && (!npc.task || (!samePlan(plan, npc) && plan.prio > td(npc).prio + 4))) {
        // La comida que lleva en la mano vuelve al almacén si ya no tiene hambre.
        if (npc.carry && plan.kind !== 'comer' && npc.needs.hunger > 70 && ITEMS[npc.carry.id]?.category === 'comida') {
          storeOrDrop(sim, [npc.carry], npc.pos, 'Comida');
          npc.carry = null;
        }
        if (!startPlan(sim, npc, plan)) {
          memoOf(sim, npc).blocked[(plan.data?.job as string | undefined) ?? plan.kind] = now + 10;
          if (!npc.task) startPlan(sim, npc, { kind: 'ocio', prio: PRIO.ocio, target: null, data: { job: 'quieto' }, duration: 5 });
        }
      } else if (!npc.task) {
        startPlan(sim, npc, { kind: 'ocio', prio: PRIO.ocio, target: null, data: { job: 'quieto' }, duration: 5 });
      }
    }
    // Si estorba al jugador (o está en el punto de uso del fogón sin cocinar), un pasito a un lado.
    tickStepAside(sim, npc, dt);
    greet(sim, npc);
  }
  // Las relaciones se enfrían sin trato (también las de quien está de expedición: siguen simétricas).
  for (const npc of st.npcs) decayRelations(sim, npc, dt);
  alertRafts(sim);
  lm.rev = rev;
}

/**
 * El jugador está hablando con este habitante: que espere `minutes` minutos de juego quieto y
 * mirándole (la interfaz lo renueva mientras dura el diálogo). Devuelve false si no puede atender
 * (no está a bordo, duerme o anda con algo urgente).
 */
export function holdNpc(sim: Simulation, npcId: string, minutes = 2): boolean {
  const npc = sim.state.npcs.find((n) => n.id === npcId);
  if (!npc || !isPresent(npc) || npc.activity === 'sleeping' || td(npc).prio >= PRIO.urgente) return false;
  lifeMemo(sim).holds.set(npcId, sim.state.time + Math.max(0, minutes));
  return true;
}

/** ¿El plan es lo mismo que ya está haciendo? (misma tarea, mismo oficio y mismo módulo). */
function samePlan(plan: Plan, npc: NpcState): boolean {
  const t = npc.task;
  if (!t || t.kind !== plan.kind) return false;
  return (plan.data?.job ?? null) === (td(npc).job ?? null) && (plan.moduleId ?? null) === (t.targetModuleId ?? null);
}

/** Saluda al jugador cuando pasa cerca (con enfriamiento). */
function greet(sim: Simulation, npc: NpcState): void {
  const p = sim.state.player;
  if (p.sleeping || !p.alive || npc.activity === 'sleeping') return;
  // En plena emergencia nadie se para a dar los buenos días.
  const k = npc.task?.kind;
  if (k === 'apagar' || k === 'refugio' || k === 'discutir') return;
  if (Math.abs(p.pos.y - npc.pos.y) > 1.5 || dist2(p.pos, npc.pos) > 2.6) return;
  const mem = memoOf(sim, npc);
  const now = sim.state.time;
  if (now - mem.greetAt < 180 || sayingNow(npc, now)) return;
  mem.greetAt = now;
  say(sim, npc, greetingLine(sim, npc, sim.rng.next()));
}

function greetingLine(sim: Simulation, npc: NpcState, r: number): string {
  const hour = hourOf(sim.state.time);
  let lines: string[];
  if (npc.needs.mood < 40) lines = LINES.greetGrumpy;
  else if (hour >= 5 && hour < 13) lines = LINES.greetMorning;
  else if (hour >= 13 && hour < 20) lines = LINES.greetAfternoon;
  else lines = LINES.greetNight;
  return lines[Math.floor(r * lines.length) % lines.length]!;
}

/* ------------------------------------------------------------------ */
/* Diálogo y comandos                                                  */
/* ------------------------------------------------------------------ */

/** Qué está haciendo (texto para la interfaz). */
export function npcStatusText(sim: Simulation, npc: NpcState): string {
  if (!isPresent(npc)) return 'De expedición';
  const t = npc.task;
  const d = t ? td(npc) : null;
  const go = d?.phase === 'go';
  const mod = t?.targetModuleId !== undefined ? findModule(sim, t.targetModuleId) : undefined;
  const at = mod ? moduleLabel(mod) : 'el barco';
  switch (t?.kind) {
    case 'dormir':
      return go ? 'Va a dormir' : 'Durmiendo';
    case 'descansar':
      return go ? 'Va a descansar' : 'Reposando';
    case 'comer':
      return go ? (d?.stage === 'recoger' ? 'Va a por comida' : 'Va a sentarse a comer') : 'Comiendo';
    case 'beber':
      return go ? 'Va a beber' : 'Bebiendo';
    case 'apagar':
      switch (d?.stage) {
        case 'coger':
          return 'Va a por un cubo para el fuego';
        case 'llenar':
          return go ? 'Corre a la borda a llenar el cubo' : 'Llenando el cubo de agua de mar';
        case 'arrojar':
          return go ? `Corre al fuego con un cubo de agua` : `Echando agua al fuego en ${at}`;
        default:
          return go ? `Corre a apagar el fuego en ${at}` : `Sofocando el fuego en ${at}`;
      }
    case 'refugio':
      return go ? 'Busca refugio' : 'Refugiado de la tormenta';
    case 'construir':
      return go ? 'Va a ayudar en la obra' : 'Ayudando en la obra';
    case 'charlar':
      return 'Charlando';
    case 'discutir':
      return 'Discutiendo';
    case 'partir':
      return 'Embarca en el bote';
    case 'trabajar':
      switch (d?.job) {
        case 'cocinar':
        case 'vigilar':
          return go ? 'Va a la cocina' : 'Cocinando';
        case 'asar':
          return go ? 'Va a asar un pescado' : 'Asando pescado';
        case 'ahumar':
          return go ? 'Lleva pescado al ahumadero' : 'Ahumando pescado';
        case 'bandeja': {
          const of = at.startsWith('el ') ? `del ${at.slice(3)}` : `de ${at}`;
          return go ? `Va a vaciar la bandeja ${of}` : `Vacía la bandeja ${of}`;
        }
        case 'ordenar':
          return 'Recoge una caja de cubierta';
        case 'guardar':
          return 'Guarda cosas en el almacén';
        case 'coger_cubo':
          return 'Va a por cubos para el agua';
        case 'llenar_cubo':
          return go ? 'Lleva cubos a la borda' : 'Llenando cubos de agua de mar';
        case 'destilar':
          return go ? 'Lleva agua de mar al fogón' : 'Destilando agua de mar';
        case 'fabricar':
          return go ? 'Va a fabricar repuestos' : 'Fabricando repuestos';
        case 'leña':
          return 'Echando leña al fogón';
        case 'botellas':
          return 'Rellenando botellas de agua';
        case 'sembrar':
          return 'Sembrando en el huerto';
        case 'cosechar':
          return 'Cosechando';
        case 'cuidar':
          return 'Cuidando los bancales';
        case 'reparar':
          return go ? `Va a reparar ${at}` : `Reparando ${at}`;
        case 'combustible':
          return `Recargando ${at}`;
        case 'pescar':
          return go ? 'Va a pescar' : 'Pescando desde la borda';
        case 'gancho':
          return 'Rescatando restos con el gancho';
        default:
          return 'Trabajando';
      }
    case 'ocio':
      switch (d?.job) {
        case 'sala': {
          if (go) return 'Va a la sala común';
          if (d['game'] === true) {
            const others = mod ? playersAt(sim, mod, npc).filter((o) => td(o).phase === 'act') : [];
            return others.length ? `Jugando a las cartas con ${joinNames(others.map((o) => o.name))}` : 'Haciendo un solitario en la sala común';
          }
          return d['read'] ? 'Leyendo en la sala común' : 'Descansando en el sofá de la sala común';
        }
        case 'sentarse':
          return 'Descansando un rato';
        case 'mirar':
          return 'Contemplando el mar';
        case 'pasear':
          return 'Paseando por cubierta';
        case 'reposo':
          return npc.injured ? 'Herido, guardando reposo' : 'Guardando reposo';
        default:
          return 'Sin nada que hacer';
      }
    default:
      return npc.activity === 'walking' ? 'Caminando' : 'Sin nada que hacer';
  }
}

function petitionLines(sim: Simulation, npc: NpcState): string[] {
  const out: string[] = [];
  switch (npc.role) {
    case 'cocinero': {
      const k = kitchen(sim);
      if (!k) out.push('Sin cocina no puedo hacer mi trabajo. ¿Construimos una?');
      else if (!fuelInStorage(sim, k) && fuelMinutes(k) <= 0) out.push('No queda leña ni combustible para el fogón.');
      else if (!chooseRecipe(sim) && foodLow(sim)) out.push('Si me traes pescado crudo u hortalizas, prepararé algo caliente.');
      break;
    }
    case 'jardinero':
      if (!sim.state.ship.modules.some((m) => m.plots.length && m.status === 'active')) out.push('Me encantaría tener un huerto a bordo.');
      else if (!seedFor(sim)) out.push('Faltan semillas en el almacén.');
      else if (sim.state.utilities.waterL < 2) out.push('Las plantas necesitan agua de los depósitos.');
      break;
    case 'mecanico': {
      const broken = sim.state.ship.modules.find((m) => needsFixing(sim, m) && !repairInfo(sim, m.id, { by: 'npc' }).ok);
      if (broken) {
        const part = repairInfo(sim, broken.id, { by: 'npc' }).part;
        // «en el almacén»: el gatito no coge piezas de tu mochila (repairInfo by npc), solo de ahí.
        out.push(`Para ${moduleLabel(broken)} faltan ${part === 'pieza_mecanica' ? 'piezas mecánicas' : 'kits de reparación'} en el almacén.`);
      }
      break;
    }
    case 'pescador':
      if (stormNow(sim)) out.push('Con esta mar no se puede pescar.');
      break;
    case 'recolector':
      if (!sim.state.debris.length) out.push('No flota nada útil cerca, ahora mismo.');
      break;
    default:
      if (!sim.state.ship.modules.some((m) => m.status === 'construction')) out.push('Si empiezas una obra, te echo una mano.');
  }
  return out;
}

/**
 * Frase que explica el factor de ánimo que más pesa (por la etiqueta de `npcMoodFactors`). La cama,
 * el hambre, la sed, la salud y su propia discusión ya tienen sus frases en `talkTo`.
 */
const MOOD_COMPLAINTS: readonly [RegExp, string][] = [
  [/tormenta/, 'Esta tormenta me tiene con el alma en vilo.'],
  [/mal ambiente/, 'Con tanta discusión a bordo, aquí no hay quien viva.'],
  [/Carácter/, 'No me hagas caso, hoy lo veo todo negro.'],
];

/** Conversación con un habitante: frases según su estado y opciones disponibles. */
export function talkTo(sim: Simulation, npcId: string): NpcTalk | null {
  const st = sim.state;
  const npc = st.npcs.find((n) => n.id === npcId);
  if (!npc) return null;
  const key = `${npc.id}:${Math.floor(st.time / 30)}`;
  const lines: string[] = [];
  if (!isPresent(npc)) {
    lines.push(`${npc.name} está de expedición. Volverá hacia las ${npc.awayUntil !== null ? clock(npc.awayUntil) : '…'}.`);
    return { npcId, name: npc.name, role: npc.role, roleName: npcRoleName(npc, npc.role), trait: npcTraitName(npc), mood: npc.needs.mood, lines, options: [] };
  }
  const r = (() => {
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
    return (Math.abs(h) % 1000) / 1000;
  })();
  if (npc.activity === 'sleeping') lines.push('Zzz… ¿Eh? Ah, eres tú… Déjame dormir un poco más.');
  else lines.push(greetingLine(sim, npc, r));
  lines.push(`Ahora mismo: ${npcStatusText(sim, npc).toLowerCase()}.`);
  const n = npc.needs;
  const disc = discussionOf(sim, npc.id);
  if (disc) {
    const other = st.npcs.find((o) => o.id === disc.other);
    lines.push(`No soporto a ${other?.name ?? 'ese'}. Lo de ${disc.topic} no tiene nombre.`);
  }
  if (n.hunger < 30) lines.push(bestFood(sim, npc.pos) ? 'Tengo un hambre que me muero.' : foodAboard(sim) ? 'Tengo hambre y no llego a la comida del almacén: algo bloquea el paso.' : 'Tengo hambre y no queda nada de comer en los almacenes.');
  if (n.thirst < 30) lines.push(drinkPlan(sim, npc, 0) ? 'Necesito beber algo.' : waterAboard(sim) ? 'Tengo sed y no llego al agua: algo bloquea el paso.' : 'Tengo sed y los depósitos están secos.');
  if (n.energy < 20) lines.push(`Estoy ${npcAdj(npc, 'agotado')}: necesito dormir.`);
  if (!npc.bed) lines.push('No tengo cama. El suelo de la bodega está frío y duro.');
  if (npc.sick) lines.push('Me encuentro fatal… un botiquín o la enfermería me vendrían de maravilla.');
  if (npc.injured) lines.push('Me hice daño y aún me duele. Un vendaje me ayudaría.');
  // Amigos y rivales a bordo.
  const ties = closestTies(sim, npc);
  if (ties.friend) lines.push(hashPick([`Me llevo de maravilla con ${ties.friend.name}.`, `${ties.friend.name} y yo somos uña y carne.`, `Sin ${ties.friend.name}, este barco no sería lo mismo.`], key));
  if (ties.rival && ties.rival.id !== disc?.other) lines.push(hashPick([`No soporto a ${ties.rival.name}: mejor ni me ${isFemaleNpc(ties.rival) ? 'la' : 'lo'} nombres.`, `Con ${ties.rival.name} no hay manera de entenderse.`], key));
  const mem0 = memoOf(sim, npc);
  if (mem0.grief && st.time < mem0.grief.until) lines.push(`Echo mucho de menos a ${mem0.grief.name}…`);
  lines.push(...petitionLines(sim, npc));
  if (lines.length <= 2 && n.mood >= 60) lines.push(hashPick(LINES.trait[npc.trait] ?? LINES.leisure, key));
  if (n.mood < 30) lines.push('La verdad, el ánimo por aquí está por los suelos.');
  // Lo que más le pesa (si está desanimado y no lo ha dicho ya).
  if (n.mood < 45) {
    // El factor negativo de más peso que no tenga ya su propia frase.
    const why = npcMoodFactors(sim, npc)
      .filter((f) => f.value < 0)
      .sort((a, b) => a.value - b.value)
      .map((f) => MOOD_COMPLAINTS.find(([re]) => re.test(f.label))?.[1])
      .find((x): x is string => !!x);
    if (why && !lines.includes(why)) lines.push(why);
  }

  const inv = st.player.inventory;
  const options: NpcTalk['options'] = [];
  if (disc) options.push({ id: 'mediar', label: 'Mediar en la discusión', enabled: true });
  const medkit = countItem(inv, 'botiquin') > 0;
  const bandage = countItem(inv, 'vendaje') > 0;
  if (npc.sick || npc.injured || n.health < 80) {
    options.push({ id: 'curar', label: 'Curar con un botiquín', enabled: medkit });
    if (npc.injured || n.health < 80) options.push({ id: 'vendar', label: 'Poner un vendaje', enabled: bandage });
  }
  options.push({ id: 'charlar', label: 'Charlar un rato', enabled: npc.activity !== 'sleeping' });
  options.push({ id: 'dar', label: 'Darle algo del inventario', enabled: true });
  for (const role of Object.keys(ROLES) as NpcRole[]) {
    if (role === npc.role) continue;
    options.push({ id: `rol:${role}`, label: `Puesto: ${npcRoleName(npc, role)}`, enabled: true });
  }
  return { npcId, name: npc.name, role: npc.role, roleName: npcRoleName(npc, npc.role), trait: npcTraitName(npc), mood: npc.needs.mood, lines, options };
}

function clock(t: number): string {
  const m = Math.floor(((t % 1440) + 1440) % 1440);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Opción de diálogo elegida por el jugador. */
export function npcOption(sim: Simulation, npcId: string, optionId: string): ActionResult {
  const st = sim.state;
  const npc = st.npcs.find((n) => n.id === npcId);
  if (!npc) return fail('Ya no está a bordo');
  if (!isPresent(npc)) return fail(`${npc.name} está de expedición`);
  if (!st.player.alive || st.player.sleeping) return fail('Ahora no puedes');
  if (optionId.startsWith('rol:')) return setRole(sim, npcId, optionId.slice(4) as NpcRole);
  // Temas de «Charlar» (ola 2): qué necesita, el mundo y su oficio.
  if (optionId.startsWith('tema:')) return topicReply(sim, npc, optionId.slice(5));
  const inv = st.player.inventory;
  const mem = memoOf(sim, npc);
  switch (optionId) {
    case 'mediar': {
      const r = mediateDiscussion(sim, npcId);
      if (r.ok) say(sim, npc, 'Tienes razón… lo siento. Hagamos las paces.');
      return r;
    }
    case 'curar': {
      if (!(npc.sick || npc.injured || npc.needs.health < 80)) return fail(`${npc.name} está bien, no necesita un botiquín`);
      const slot = inv.slots.findIndex((s) => s?.id === 'botiquin');
      if (slot < 0) return fail('No tienes ningún botiquín');
      takeFromSlot(inv, slot, 1);
      const wasSick = npc.sick;
      npc.sick = false;
      npc.injured = false;
      npc.needs.health = clamp(npc.needs.health + 40, 0, 100);
      npc.needs.mood = clamp(npc.needs.mood + 5, 0, 100);
      say(sim, npc, '¡Gracias! Ya me siento mucho mejor.');
      if (wasSick) onNpcCured(sim, npc, 'botiquin');
      sim.bus.emit('sfx', { name: 'curar', x: npc.pos.x, y: npc.pos.y + 1, z: npc.pos.z });
      if (npc.task?.kind === 'descansar') finishTask(sim, npc);
      return { ok: true, msg: `Atiendes a ${npc.name} con el botiquín` };
    }
    case 'vendar': {
      const slot = inv.slots.findIndex((s) => s?.id === 'vendaje');
      if (slot < 0) return fail('No tienes vendajes');
      if (!npc.injured && npc.needs.health >= 80) return fail(`${npc.name} no está ${npcAdj(npc, 'herido')}`);
      takeFromSlot(inv, slot, 1);
      npc.needs.health = clamp(npc.needs.health + 15, 0, 100);
      npc.injured = false;
      say(sim, npc, 'Así está mejor, gracias.');
      return { ok: true, msg: `Le pones un vendaje a ${npc.name}` };
    }
    case 'charlar': {
      if (npc.activity === 'sleeping') return fail(`${npc.name} está durmiendo`);
      const now = st.time;
      const recent = now - mem.chatAt < 180;
      mem.chatAt = now;
      if (!recent) npc.needs.mood = clamp(npc.needs.mood + 6, 0, 100);
      say(sim, npc, sim.rng.pick([...LINES.chat, ...(LINES.trait[npc.trait] ?? [])]));
      return { ok: true, msg: recent ? `Charlas otro rato con ${npc.name}` : `Charlas un rato con ${npc.name}: se le ve más animado` };
    }
    case 'dar':
      return fail('Elige qué darle desde tu inventario');
    default:
      return fail('Esa opción no está disponible');
  }
}

/** Cambia el puesto de trabajo de un habitante. */
export function setRole(sim: Simulation, npcId: string, role: NpcRole): ActionResult {
  const npc = sim.state.npcs.find((n) => n.id === npcId);
  if (!npc) return fail('Ya no está a bordo');
  if (!ROLES[role]) return fail('Ese puesto no existe');
  const roleName = npcRoleName(npc, role).toLowerCase();
  if (npc.role === role) return fail(role === 'libre' ? `${npc.name} ya no tiene puesto` : `${npc.name} ya es ${roleName}`);
  npc.role = role;
  if (npc.task?.kind === 'trabajar' || npc.task?.kind === 'construir') finishTask(sim, npc);
  memoOf(sim, npc).blocked = {};
  if (isPresent(npc)) say(sim, npc, role === 'libre' ? '¡Entendido! Echaré una mano donde haga falta.' : `¡Entendido! Ahora soy ${roleName}.`);
  return { ok: true, msg: role === 'libre' ? `${npc.name} se queda sin puesto: ayudará donde haga falta` : `${npc.name} pasa a ser ${roleName}` };
}

/**
 * El jugador le da un objeto de su inventario: comida, bebida o medicina la usa en el acto si la
 * necesita; lo demás lo guarda en el almacén (o en una caja si no cabe). Nunca se pierde nada.
 */
export function giveItem(sim: Simulation, npcId: string, slot: number): ActionResult {
  const st = sim.state;
  const npc = st.npcs.find((n) => n.id === npcId);
  if (!npc) return fail('Ya no está a bordo');
  if (!isPresent(npc)) return fail(`${npc.name} está de expedición`);
  const inv = st.player.inventory;
  if (!Number.isInteger(slot) || slot < 0 || slot >= inv.slots.length) return fail('Ranura no válida');
  const s = inv.slots[slot];
  if (!s) return fail('No hay nada en esa ranura');
  const def = ITEMS[s.id];
  if (!def) return fail('Objeto desconocido');
  const n = npc.needs;
  const c = def.consume;
  if (c && (def.category === 'comida' || def.category === 'bebida')) {
    const useful = ((c.hunger ?? 0) > 0 && n.hunger < 92) || ((c.thirst ?? 0) > 0 && n.thirst < 92);
    if (!useful) return fail(`${npc.name} no tiene hambre ni sed ahora`);
    // Solo se rechaza el agua de mar (como al beberla el jugador, `actions.consumeItem`): una comida
    // algo salada, como el pescado ahumado (sed −3), se come igual.
    if (s.id === 'cubo_agua' || /salada/i.test(c.verb ?? '')) return fail(`${npc.name} no piensa beber agua salada`);
    takeFromSlot(inv, slot, 1);
    n.hunger = clamp(n.hunger + (c.hunger ?? 0), 0, 100);
    n.thirst = clamp(n.thirst + (c.thirst ?? 0), 0, 100);
    n.energy = clamp(n.energy + (c.energy ?? 0), 0, 100);
    n.mood = clamp(n.mood + 4, 0, 100);
    const mem = memoOf(sim, npc);
    mem.lastMealAt = st.time;
    if (COOKED_FOOD.has(s.id)) mem.ateCookedAt = st.time;
    const thanks = LINES.eat[def.id];
    if (thanks?.length) {
      const fresh = thanks.filter((l) => l !== mem.lastEatLine);
      mem.lastEatLine = hashPick(fresh.length ? fresh : thanks, `${npc.id}:${st.time}`);
      say(sim, npc, mem.lastEatLine);
    } else say(sim, npc, '¡Gracias!');
    if (s.id === 'pescado_crudo' && !npc.sick && sim.rng.chance(RAW_FISH_SICK)) {
      if (!startEvent(sim, 'enfermedad', { npcId: npc.id, cause: 'comió pescado crudo', scripted: true })) npc.sick = true;
    }
    return { ok: true, msg: `${npc.name} acepta ${def.name.toLowerCase()} y te lo agradece` };
  }
  if (def.category === 'medicina' && c) {
    if (!(npc.sick || npc.injured || n.health < 90)) return fail(`${npc.name} está bien, guárdalo para cuando haga falta`);
    takeFromSlot(inv, slot, 1);
    n.health = clamp(n.health + (c.health ?? 0), 0, 100);
    const wasSick = npc.sick;
    if (c.cures) npc.sick = false;
    if (npc.injured && (c.cures || def.id === 'vendaje')) npc.injured = false;
    say(sim, npc, '¡Gracias! Ya me siento mejor.');
    if (wasSick && !npc.sick) onNpcCured(sim, npc, def.id === 'botiquin' ? 'botiquin' : 'medicina');
    return { ok: true, msg: `${npc.name} se cura con ${def.name.toLowerCase()}` };
  }
  // Materiales, herramientas, semillas…: al almacén.
  const taken = takeFromSlot(inv, slot);
  if (!taken) return fail('No hay nada en esa ranura');
  storeOrDrop(sim, [taken], npc.pos, 'Objetos');
  say(sim, npc, 'Lo guardo en el almacén.');
  return { ok: true, msg: `${npc.name} guarda ${taken.qty}× ${def.name} en el almacén` };
}

/* ------------------------------------------------------------------ */
/* Charla con carácter (ola 2): presentación y temas de conversación   */
/* ------------------------------------------------------------------ */
/*
 * La primera vez que hablas con un gatito se presenta con su carácter (`npcIntroLines`, lo pide
 * tutorial.startTalk). «Charlar» ofrece 2–3 temas según el contexto (`npcTopics`): qué necesita
 * (su encargo, lo que pide el tutorial o una queja), algo del mundo (la hoja, la capitana Duarte,
 * el faro o el puerto, con pistas del cuaderno) y su oficio o su ánimo. Las frases se eligen por
 * hash (no gastan `sim.rng`) y no se repiten seguidas.
 */

/**
 * Para la bienvenida (tutorial.beginWelcome): coloca a un habitante en `from` (el punto alcanzable
 * más cercano) y lo manda andando hasta `to`, donde se queda mirando al jugador un rato. Sin `to`
 * (o si no hay ruta) se queda en `from` mirándole. false si no hay sitio alcanzable cerca.
 */
export function stageNpcAt(sim: Simulation, npc: NpcState, from: Vec3, to?: Vec3): boolean {
  if (!isPresent(npc)) return false;
  const p = snapReachable(sim, from, 2.5);
  if (!p) return false;
  clearTask(sim, npc);
  npc.pos = { ...p };
  const player = sim.state.player.pos;
  npc.yaw = yawTo(npc.pos, player);
  const dest = to ? snapReachable(sim, to, 1.5) : null;
  // Se acerca andando y espera (sin decidir otra cosa durante el paseo).
  memoOf(sim, npc).nextDecideAt = sim.state.time + 8;
  const walking = dest ? startPlan(sim, npc, { kind: 'ocio', prio: PRIO.ocio, target: dest, data: { job: 'quieto', faceYaw: yawTo(dest, player) }, duration: 6 }) : false;
  if (dest && !walking) {
    // Sin ruta: aparece ya a tu lado.
    npc.pos = { ...dest };
    npc.yaw = yawTo(dest, player);
  }
  return true;
}

/** ¿Está diciendo algo de verdad? (el «!» de aviso de tutorial.ts no cuenta: se le puede hablar encima). */
function sayingNow(npc: NpcState, now: number): boolean {
  return !!npc.say && npc.say.until > now && npc.say.text !== CALLOUT;
}

/**
 * Segunda frase de la presentación, según el carácter: cálida y con gracia, como mucho dos frases
 * cortas (el gruñón refunfuña, pero se le coge cariño; el miedoso se alegra de no estar solo).
 */
const INTRO_TRAIT: Readonly<Record<string, string>> = {
  optimista: '¡Qué alegría tenerte a bordo! Lo pasaremos genial.',
  grunon: 'Si necesitas algo, me avisas. Pero no toques mi taza.',
  madrugador: 'Me levanto antes que el sol. ¡Un día te enseño el amanecer!',
  // Sin bostezo aquí: si luego te pide algo, su muletilla ya es «*Bostezo*».
  dormilon: 'Si me oyes roncar, tú ni caso.',
  gloton: 'Tú y yo nos llevaremos bien. ¿Traes algo de picar?',
  trabajador: 'Si hay faena, cuenta conmigo. ¡Y si no, me la invento!',
  hablador: '¿Sabías que las ballenas cantan? ¡Luego te cuento!',
  miedoso: 'Qué bien que estés aquí. Así me asusto menos.',
  valiente: 'Si hay jaleo, llámame. ¡Yo te cubro!',
};

/** Presentación de un gatito la primera vez que hablas con él (dos frases cortas). */
export function npcIntroLines(npc: NpcState): string[] {
  const role = npcRoleName(npc, npc.role);
  const art = isFemaleNpc(npc) ? 'la' : 'el';
  let who: string;
  if (npc.trait === 'grunon') who = npc.role === 'libre' ? `Hmm. Soy ${npc.name}, sin puesto fijo.` : `Hmm. Soy ${npc.name}, ${art} ${role.toLowerCase()}.`;
  else if (npc.trait === 'miedoso') who = npc.role === 'libre' ? `Ho-hola… soy ${npc.name}.` : `Ho-hola… soy ${npc.name}, ${art} ${role.toLowerCase()}.`;
  else who = npc.role === 'libre' ? `¡Hola! Soy ${npc.name}. Ayudo donde haga falta.` : `¡Hola! Soy ${npc.name}, ${art} ${role.toLowerCase()}.`;
  return [who, INTRO_TRAIT[npc.trait] ?? `¡${npcAdj(npc, 'Encantado')} de conocerte!`];
}

/** Tema de conversación de «Charlar». */
export interface NpcTopic {
  id: string;
  label: string;
  glyph: string;
}

/** Pregunta sobre el oficio de cada uno. */
const ROLE_TOPIC: Readonly<Record<NpcRole, string>> = {
  cocinero: '¿Qué se cocina?',
  mecanico: '¿Cómo va el barco?',
  jardinero: '¿Cómo va el huerto?',
  pescador: '¿Pican hoy?',
  recolector: '¿Qué trae el mar?',
  libre: '¿Qué tal el día?',
};

type WorldStage = 'hoja' | 'capitana' | 'faro' | 'puerto';

/** Por dónde va el hilo del cuaderno del Albatros (para preguntar por el mundo). */
function worldStage(sim: Simulation): WorldStage {
  const s = sim.state.story;
  if (s?.arrived) return 'puerto';
  if (s?.revealed) return 'faro';
  return (s?.pages.length ?? 0) === 0 ? 'hoja' : 'capitana';
}

const WORLD_LABEL: Readonly<Record<WorldStage, string>> = {
  hoja: '¿Y esa hoja?',
  capitana: '¿Y la capitana Duarte?',
  faro: '¿Y el faro?',
  puerto: '¿Y ahora qué?',
};

/*
 * Una sola frase por respuesta: con el arranque de su carácter (`WORLD_LEAD`) quedan, como mucho,
 * dos frases cortas.
 */
const WORLD_LINES: Readonly<Record<WorldStage, readonly string[]>> = {
  hoja: ['¡Es del cuaderno de la capitana Duarte, léela!', 'Una hoja del Albatros: ábrela con Tab y clic derecho.', 'Huele a sal y a aventura, ¡léela ya!'],
  capitana: ['Dejó hojas en cofres y naufragios: ¡ojo al mar!', 'Junta sus hojas: {n} más y sabrás su rumbo.', 'Buscaba un puerto más allá del faro.', 'De día flotan cofres a la deriva: ¡mira a proa!'],
  faro: ['Más allá del faro está Puerto Esperanza.', 'El rumbo de la capitana se fija en el timón.', 'Cuando el faro quede a popa, busca la luz verde.'],
  puerto: ['¡Lo logramos, y el mar sigue siendo nuestro!', 'Puerto Esperanza… ¡qué fiesta aquella!', 'La capitana estaría orgullosa de todos.'],
};

/** Arranque corto de cada carácter al hablar del mundo. */
const WORLD_LEAD: Readonly<Record<string, string>> = { grunon: 'Bah. ', miedoso: 'Uy… ', hablador: '¡Uh, eso! ', gloton: 'Mmm… ', dormilon: '*Bostezo* ' };

/** Lo que dice quien no necesita nada, según su carácter. */
const NOTHING_TRAIT: Readonly<Record<string, string>> = {
  optimista: '¡Nada! Con verte sonreír me basta.',
  grunon: 'Silencio y una taza caliente. Bueno, y tu visita.',
  madrugador: 'Acostarme prontito, que mañana madrugo.',
  dormilon: 'Una siesta. Bien larga, a poder ser.',
  gloton: 'Un guiso calentito. O dos, ya puestos.',
  trabajador: '¡Más faena, que me aburro!',
  hablador: '¡Alguien con quien charlar! Ah, ya estás tú.',
  miedoso: 'Que no haya tormentas. Ni una, por favor.',
  valiente: '¡Una aventura! Pero de las buenas.',
};

/** Cómo está cuando el ánimo va regular o mal. */
const MOOD_MEH = ['Regular… un guiso me animaría.', 'Ni fu ni fa, la verdad.', 'Podría ir mejor… y peor.'];
const MOOD_LOW = ['La verdad, no es mi mejor día.', 'Ando con el ánimo por los suelos.', 'Necesito un respiro… y un abrazo.'];

/** Última frase dicha y turnos de charla por gatito (para no repetirse seguido). */
const topicMemos = new WeakMap<Simulation, Map<string, { last: string; n: number }>>();

function topicMemo(sim: Simulation, npcId: string): { last: string; n: number } {
  let m = topicMemos.get(sim);
  if (!m) topicMemos.set(sim, (m = new Map()));
  let e = m.get(npcId);
  if (!e) m.set(npcId, (e = { last: '', n: 0 }));
  return e;
}

/** Elige una frase por hash sin repetir la anterior del mismo gatito. */
function pickFresh(sim: Simulation, npc: NpcState, topic: string, lines: readonly string[]): string {
  const m = topicMemo(sim, npc.id);
  m.n++;
  const fresh = lines.filter((l) => l !== m.last);
  const line = hashPick(fresh.length ? fresh : lines, `${sim.state.seed}:${npc.id}:${topic}:${m.n}`);
  m.last = line;
  return line;
}

/** Temas de «Charlar» con un gatito (vacío si no puede charlar: fuera o dormido). */
export function npcTopics(sim: Simulation, npcId: string): NpcTopic[] {
  const npc = sim.state.npcs.find((n) => n.id === npcId);
  if (!npc || !isPresent(npc) || npc.activity === 'sleeping') return [];
  return [
    { id: 'tema:necesitas', label: '¿Qué necesitas?', glyph: 'star' },
    { id: 'tema:mundo', label: WORLD_LABEL[worldStage(sim)], glyph: 'compass' },
    { id: 'tema:oficio', label: troubled(npc) ? '¿Estás bien?' : (ROLE_TOPIC[npc.role] ?? '¿Qué tal el día?'), glyph: 'smile' },
  ];
}

/** Enfermo, herido o de bajón: el tercer tema pasa de su oficio a cómo está. */
function troubled(npc: NpcState): boolean {
  return !!npc.sick || !!npc.injured || npc.needs.mood < 35;
}

/** «¿Qué necesitas?»: su encargo, lo que te pide el tutorial, una petición o nada (según carácter). */
function needLines(sim: Simulation, npc: NpcState): string[] {
  let q: { say: string; ready: boolean; action?: unknown } | undefined;
  try {
    q = sim.quests().find((x) => x.npcId === npc.id);
  } catch {
    q = undefined;
  }
  if (q && !q.ready) return [q.say];
  if (q && q.ready && !q.action) return ['¡Ya lo tienes! Dámelo con «Entregar».'];
  const call = tutorialCallout(sim);
  if (call && call.npcId === npc.id && call.step !== 'bienvenida') {
    const w = sim.state.welcome;
    if (w && !w.asked.includes(call.step)) w.asked.push(call.step);
    return [askLine(npc, call.step)];
  }
  const asks = petitionLines(sim, npc);
  if (asks.length) return asks;
  return [NOTHING_TRAIT[npc.trait] ?? '¡Nada, gracias! Estoy bien.'];
}

/** Pregunta por el mundo: la hoja, la capitana Duarte, el faro o el puerto (con pistas). */
function worldLines(sim: Simulation, npc: NpcState): string[] {
  const stage = worldStage(sim);
  const left = Math.max(1, PAGES_TO_REVEAL - (sim.state.story?.pages.length ?? 0));
  const lead = WORLD_LEAD[npc.trait] ?? '';
  return WORLD_LINES[stage].map((l) => `${lead}${l.replace('{n}', String(left))}`);
}

/** Su oficio (con buen ánimo) o cómo se siente (si va regular o mal). */
function tradeLines(npc: NpcState): string[] {
  if (npc.injured) return ['Me duele la pata. ¿Me vendas?', 'Ay… cojeo, pero aquí sigo.'];
  if (npc.sick) return ['*Atchís* Ando algo malito…', 'Una sopita y a la camilla, creo.'];
  const m = npc.needs.mood;
  if (m >= 60) return [...(LINES.work[npc.role] ?? LINES.leisure), ...(LINES.trait[npc.trait] ?? [])];
  if (m >= 35) return MOOD_MEH;
  if (npc.needs.hunger < 30) return ['Tengo un hambre que me muero.'];
  if (!npc.bed) return ['Sin cama no hay quien sonría.'];
  return MOOD_LOW;
}

/** Respuesta a un tema de «Charlar» (la dice en su bocadillo); anima como charlar. */
function topicReply(sim: Simulation, npc: NpcState, topic: string): ActionResult {
  if (npc.activity === 'sleeping') return fail(`${npc.name} está durmiendo`);
  let lines: string[];
  if (topic === 'necesitas') lines = needLines(sim, npc);
  else if (topic === 'mundo') lines = worldLines(sim, npc);
  else if (topic === 'oficio') lines = tradeLines(npc);
  else return fail('Esa opción no está disponible');
  say(sim, npc, pickFresh(sim, npc, topic, lines));
  const mem = memoOf(sim, npc);
  const recent = sim.state.time - mem.chatAt < 180;
  mem.chatAt = sim.state.time;
  if (!recent) npc.needs.mood = clamp(npc.needs.mood + 6, 0, 100);
  return { ok: true, msg: recent ? '' : `${npc.name} se anima con la charla` };
}


