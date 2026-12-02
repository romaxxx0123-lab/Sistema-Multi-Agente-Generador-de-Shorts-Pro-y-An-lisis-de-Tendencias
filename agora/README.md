# Ágora — civilización emergente de mini-agentes

Isla 3D donde cada NPC es un agente autónomo con cuerpo, memoria, vínculos y planes.
Empiezan con madera y piedras; con el tiempo descubren oficios, levantan negocios,
conspiran, se emparejan, tienen hijos, votan presidente y, si llegan, fundan un imperio.

Los agentes **no llaman a ningún LLM**: todo corre local, determinista y gratis.

## Correr

```bash
npm install
npm run dev            # abre el juego en el navegador (http://localhost:5173)
npm run build          # typecheck + build estático en dist/
npm run pagina         # build para publicar como página: el juego en un archivo, three.js desde su CDN (dist-artifact/)
```

Al abrir aparece la pantalla de inicio: el número de isla (cada número es una isla distinta, siempre igual) y desde
cuándo verla: el desembarco, veinticinco años, medio siglo o un siglo después (esos años se viven completos, sin
dibujar, con una barra de avance y lo último que marcó a la isla). En el teléfono, los paneles salen de a uno desde abajo (Alma y Pueblo) y se acerca con dos dedos.

La primera vez aparece una guía corta: siete pasos que avanzan con lo que hacés (tocar a alguien, cambiar el
tiempo, usar un don), con una marca sobre a quién tocar y un resaltado en lo que se explica. Se puede saltar, no
vuelve a salir (se recuerda en el navegador) y se la pide de nuevo con «?» en la barra de arriba.

## Jugar: sos la isla

Nadie obedece, pero la isla puede cambiar lo que les pasa. Abajo está la barra de **dones**, con la fuerza de la
isla (se junta sola mientras corre el tiempo):

| Don | Fuerza | Qué hace (y cómo reaccionan) |
|---|---|---|
| Lluvia | 30 | Llueve unas horas: reverdece lo comido, se apagan los fuegos, nadie pasa sed y la tierra rinde más unos días. También llueve sola, más o menos una vez por semana. |
| Frutos | 25 | Se apunta un lugar: sus arbustos amanecen cargados de bayas; quien lo ve se alegra y lo recuerda. |
| Inspirar | 20 | Se apunta a alguien (o al que tenés elegido): descubre el paso siguiente de lo que viene practicando, entiende de golpe lo que estaba aprendiendo o se le afina la mano. |
| Náufrago | 45 | El mar trae a alguien a una playa; si lo ayudan, lo cargan o lo dejan, lo decide cada uno. |
| Rayo | 35 | Se apunta un lugar: parte un árbol o prende una casa de madera (la de piedra aguanta); asusta a los que están cerca, y los vecinos deciden si vienen con baldes. |

En el teléfono los dones sin blanco piden dos toques, para no gastarlos por error. Lo que hace la isla queda en la
crónica en violeta.

Lo que pasa se ve y se oye: carteles que suben desde el lugar (un nacimiento, una boda, una casa nueva, una pelea),
avisos arriba que llevan la cámara hasta ahí, un estandarte en cada edad nueva y en cada **hito** (dieciséis, del
primer fuego al imperio, en el panel del pueblo), y gestos sobre la gente que está cerca de la cámara (charla,
duerme, hachea, construye, pelea). El sonido se hace en el momento, sin archivos: el mar, el viento, la lluvia,
pájaros de día, grillos de noche, el fuego que crepita, campanas y acordes cuando pasa algo; «♪» lo apaga. Desde
el desembarco, la partida empieza con la cámara entrando desde el mar.

Prueba sin gráficos (¿la colonia sobrevive y progresa sola?):

```bash
./node_modules/.bin/esbuild src/headless.ts --bundle --platform=node --format=cjs --outfile=/tmp/h.cjs
node /tmp/h.cjs 150 7     # años, semilla
```

Controles: arrastrar gira · rueda (o dos dedos) acerca · clic o toque elige un alma · WASD mueve · F sigue ·
espacio pausa · 1–6 velocidad · Esc (o clic derecho) suelta un don apuntado.

**Tiempo:** cada paso son 15 minutos de la isla. Velocidad I = un paso cada 6,7 s (un día ≈ 11 min, al ritmo de
RimWorld: se ve a cada uno caminar, trabajar, charlar); II = 1, III = 6, IV = 40 y V = 240 pasos por segundo para
dejar pasar años. Se camina a paso de persona: el pueblo se cruza en una hora, rodeando lagos y barrancos. La velocidad
nunca recorta detalle: cada paso se simula completo para cada habitante; si la compu no da abasto, el reloj va
más lento. Un día de la isla tiene ritmo humano: se duerme de noche (unas 8 h), se trabaja por jornadas y
quien vive lejos duerme en su taller o al raso antes que caminar media noche.
`?seed=S&warp=N` en la URL salta la pantalla de inicio: isla S, N años ya vividos (mismo detalle, sin dibujar).

## Los primeros días (`src/landing.ts`)

Nada aparece hecho. Los catorce llegan a las 8:30 en una barca que queda varada en la playa más cercana al claro
(se ve, y con los años se pone gris). El primer día nadie levanta nada: cada uno sale a reconocer la isla según su
carácter (agua dulce, el bosque, las bayas, piedra, lo alto para ver la isla entera); el primero que encuentra cada
cosa queda en la crónica y en su memoria, y de paso junta leña o bayas. Al caer la tarde vuelven al claro: alguien
enciende el primer fuego, se charla alrededor y todos duermen en ronda junto a él (la primera noche une y se
recuerda de viejo). Cada uno se decide a levantar su choza entre el día 2 y el 5 (el trabajador y el ambicioso,
antes), y la primera es humilde: troncos y ramas, sin herramientas. A oscuras no se levantan paredes. Cuando ya
nadie duerme al raso, el fuego se deja apagar; la ronda de piedras queda en medio de la plaza.

El ritmo después también es de gente: nadie se junta con alguien que conoce hace menos de 14 días; granjas,
talleres, pozo, almacén y mercado esperan a que casi todos tengan techo, cada uno a su tiempo y según cuánta gente
hay para usarlos (catorce almas no sostienen siete granjas), una casa recién hecha no se rehace antes de un año, y
cada era pide haber vivido la anterior un tiempo mínimo (el caserío, una semana; los oficios, un año más).

## La larga marcha: de las letras a las estrellas

Después de la escritura el árbol sigue: **ciencia** (la universidad), **imprenta** (libros: se aprende más rápido en
la escuela y en las charlas), **máquina de vapor** (fábricas con chimeneas que humean: acero, cemento y máquinas),
**hormigón**, **medicina moderna** (el hospital cura más rápido y los que nacen viven más), **electricidad** (la
usina: faroles en cada puerta, ventanas blancas de noche, se puede construir a oscuras y hay menos incendios),
**radio** (la antena: lo importante lo sabe toda la isla el mismo día), **computación** (el laboratorio),
**robótica** (las obras y los talleres rinden mucho más), **cohetes** (la plataforma de lanzamiento: cada tanto
despega un cohete y la isla entera mira el cielo) y **fusión** (la usina se vuelve un sol chico). La ciencia y la
imprenta salen como todo lo demás, de practicar un oficio; lo que viene después no sale de un golpe de suerte: **se
investiga durante años**. Cada día, quien trabajó en la universidad o el laboratorio (a sueldo del tesoro), en la
fábrica, o en la fragua, la botica y la cantera sabiendo lo que hace falta, suma una jornada al invento más avanzado
de los que puede encarar; el que completa lo que faltaba se lleva el descubrimiento. Uno curioso y con oficio rinde
más, el laboratorio y los libros de la imprenta aceleran, y el don de inspirar a un investigador adelanta meses.
El panel del pueblo muestra qué se está investigando y cuánto falta. Ningún náufrago trae estos saberes de afuera.
Las obras grandes llevan semanas (no caben más de una cuadrilla trabajando a la vez) y las torres de hormigón y vidrio
suben planta por planta (cada una tiene que fraguar). El gobierno sólo encarga lo que la isla sabe conseguir; si una
obra pública lleva un mes parada, el tesoro compra en tiendas y almacenes lo que le falta y lo hace llevar, y si en
un año no avanzó, se abandona y no traba a las demás. Cada cohete cuesta acero, circuitos y una máquina que el tesoro
compra a la fábrica y al laboratorio: despega uno cada pocos meses. Los talleres contratan de verdad: quien ayudó a
levantar un edificio se lleva el mérito, pero no ocupa un puesto de trabajo en él.

La arquitectura acompaña: muros de **hormigón** y de **vidrio y acero**, techos de chapa, terrazas y paneles solares,
y edificios de hasta catorce plantas (con ascensor) que de noche se prenden ventana por ventana; en lo alto, una luz
roja que titila. Lo moderno no se levanta con troncos: la universidad es de piedra para arriba; la fábrica, el
hospital, la usina y el laboratorio, de ladrillo o más.

Las edades nuevas, cada una con su saber difundido, su obra en pie y su tiempo mínimo: **de la ciencia**, **del
vapor**, **eléctrica**, **moderna** (con hospital y un cuarto de las casas de hormigón o vidrio), **digital** (con
laboratorio y antena) y **de las estrellas** (con la fusión y el primer cohete en el cielo). Lo ganado en esta larga
marcha no se pierde por un mal año: cada edad pide sólo lo suyo. Una isla típica llega a las estrellas entre los 80 y
los 100 años. Para verlas sin esperar: «Un siglo después» en la pantalla de inicio (lleva varios minutos: mientras
tanto se lee lo último que marcó a la isla) y la velocidad VI (tan rápido como dé la compu).

## Cómo piensa un NPC (`src/mind.ts`)

- **Metas en competencia** (sed, hambre, dolor, sueño, miedo, cobijo, oficio, fundar, compañía,
  pareja, hijo, venganza, poder, orden, robar…). Cada una puntúa su urgencia; hay compromiso
  (histéresis) para no cambiar de idea sin motivo.
- **Planificación medio-fin**: `acquire()` encadena hacia atrás. *Me duele el codo → necesito
  remedio → no tengo monedas → vendo tablas → necesito madera → talo.* Elige tienda pesando
  amistad, precio y distancia (va a la botica del amigo).
- **La mente reflexiva** (`src/cognition.ts`), encima de las metas:
  - *Ánimo con causa*: alegría, pena, enojo e inquietud, cada uno con su porqué ("de luto: murió Kael", "enojada
    con Dara: Dara le robó"). Cambia lo que hace: con pena trabaja menos y busca compañía; con enojo, la revancha.
  - *Conciencia* (`src/conscience.ts`): también culpa, vergüenza, orgullo, envidia, gratitud y esperanza, según el
    carácter. El que pegó, robó, se quedó con una bolsa ajena, faltó al velorio de alguien querido o no cumplió lo
    prometido carga culpa, y un día va a pedir perdón (con algo en la mano si le pesa mucho); el otro perdona o no,
    según su corazón y lo grave que fue. Al que lo vieron robar o perdió una pelea delante de todos le da vergüenza
    y evita a la gente. El que levanta su casa o abre su negocio queda orgulloso y lo cuenta. La envidia, según el
    carácter, empuja a progresar ("si Alda pudo, yo también puedo") o a resentir y hablar mal del otro ("como si
    fuera gran cosa").
  - *Lo que sabe* (`src/news.ts`): las noticias no se saben solas. Quien estaba ahí lo vio, la familia se entera
    enseguida y el resto, de boca en boca: en cada charla se cuenta primero lo que más le importa al que escucha.
    Una muerte la sabe la mitad del pueblo a los tres días y casi todos a los diez. Cada uno actúa con lo que sabe:
    el amigo siente la pena cuando se entera (si llega a tiempo, va al velorio; si no, lleva flores a la tumba); se
    visita al enfermo del que uno se enteró; el robado se entera por otro de quién le robó; se desconfía del que
    dicen que robó, y se admira al que encontró al chico perdido.
  - *Promesas*: en una charla puede salir "mañana voy a ayudarte con la casa", "te enseño carpintería" o "paso a
    verte". Se cumplen (más confianza, gratitud) o se rompen (culpa; el otro no lo olvida), salvo que haya excusa.
  - *Sueños de vida*: casa propia, una casa de piedra, abrir un negocio, formar familia, aprender a leer o medicina,
    llegar a presidente, juntar una fortuna, que sus hijos aprendan a leer. Lo orientan durante años (qué levanta,
    con quién habla, cuánto trabaja); cumplirlos alegra, renunciar duele. Cada sueño se parte en pasos (aprender
    mampostería → rehacer la casa en piedra; conocer a alguien → formar pareja → tener un hijo): sabe qué le falta,
    cuánto avanzó, y pone el próximo paso en su día. Si algo lo traba ("no queda tierra libre"), lo concluye.
  - *Plan del día*: a la mañana decide qué piensa hacer y a qué hora (el velorio a las 13, trabajar en el taller,
    llevarle un regalo a quien le debe un favor, ir a aprender con quien sabe). Lo sigue salvo que algo urja más; a
    la noche hace el balance ("hoy no pude ir a ver a Noa").
  - *Reflexión*: cada tantos días repasa lo vivido y concluye: quién es un amigo de verdad, de quién no se fía, a
    quién le tiene miedo, a quién le debe mucho (y entonces le lleva un regalo), qué le falta al pueblo (una botica,
    una escuela). Esas conclusiones cambian a quién le compra, con quién charla y qué quiere abrir.
  - *El porqué*: cada decisión queda dicha en palabras ("iba a atender su fragua, pero tiene sed"; "lo tenía
    pensado para hoy: charlar con Osmo"; "hay que trabajar; sueña con juntar una fortuna").
  - *Charlas con tema*: al que está de luto se lo acompaña; el preocupado se desahoga; quien quiere aprender algo
    le pregunta al que sabe; la alegría se contagia y el enojo se comenta.
  - *Voz interior*: lo que piensa, en primera persona, en los momentos que importan ("Hoy: trabajar en la obra de
    mi casa; a la tarde ir a la boda de Yara y Nilo", "Le robé a Osmo. Si se entera...", "Me enteré tarde de que
    murió Haro. Voy a llevarle flores", "Me falta poco para tener una casa de piedra: aprender mampostería").
    Cuando duda entre dos cosas que pesan casi lo mismo, lo dice: "Dudé entre ir al velorio de Ladis y trabajar.
    Me decidí por ir al velorio de Ladis: Ladis era de los míos".
- **Una vida en cada uno** (`src/life.ts`):
  - *Biografía*: lo que le pasó y a qué edad (nacer, su amigo de la infancia, perderse de chico y que lo
    encontraran, quedar huérfano, aprender un oficio, juntarse, casarse, los hijos, la casa, el negocio, la
    presidencia, las pérdidas, cómo murió). De ahí sale quién es: "albañil · padre de Gimania · huérfano de chico",
    "granjero · abuelo de 3 · de los fundadores · el que rescató a Falk".
  - *Infancia*: los chicos juegan entre ellos (y a veces se pelean y se amigan); así nace el amigo de la infancia,
    que dura toda la vida. Admiran a un grande y quieren ser como él: esa vocación pesa en lo que sueñan de grandes.
  - *El carácter cambia con lo vivido*: al que rescataron se vuelve más compasivo, al que le pegaron le queda miedo,
    el viudo se cierra, el que cumplió su sueño se anima a más, el perdonado se ablanda, los años aplacan la
    ambición; en la mesa familiar los hijos se van pareciendo a los padres.
  - *Lugares con memoria*: donde se casó, donde levantó su casa, donde se le quemó, donde se perdió o encontró a
    alguien. Al pasar, se acuerda ("Por acá encontré a Yara cuando se perdió. Qué lindo recuerdo").
  - *Ratos libres con sentido*: cada uno tiene lo suyo y su lugar (mirar el mar desde la costa, tallar en la puerta
    de casa, cantar en la plaza, jugar a los dados con los amigos, caminar hasta un alto, jugar con el perro). Los
    viejos les cuentan a los chicos su vida, y así la historia del pueblo pasa de una generación a otra.
  - *Familia*: la cena en casa, donde se cuentan el día; el cariño de pareja que se cuida o se enfría; las
    discusiones cuando el día fue malo y la reconciliación; los aniversarios ("Hoy hace dos años que nos casamos").
  - *Cómo ve su vida*: feliz, conforme, con altibajos o desencantado, y por qué ("conforme con su vida: Tilde y sus
    amigos; le pesa no haber podido abrir una granja"). Si siente que no llegó a nada, busca un cambio.
- **Creencias, no omnisciencia**: sólo usa edificios que vio o le contaron.
- **Teoría de la mente**: sospechas sobre otros; las calumnias pueden volver al calumniado.
- **Cuerpo**: lesiones por parte (codo, mano, espalda…), dolor que frena, fiebre, curación.
- **Sociedad**: rumores y calumnias, rencores que se descargan (quien ajusta cuentas se calma), conjuras que
  suman a quienes odian a la misma persona, guardia que detiene a los proscritos, fiado para el que tiene hambre.
- **Encuentros y vínculos**: por el pueblo andan perros sueltos; quien se cruza con uno puede quedárselo y ponerle
  nombre (según su corazón, si está solo, si tiene críos o comida). Hay que darle de comer todos los días; lo sigue,
  duerme en su casa, le hace compañía y le ladra a los ladrones. Cuando se va de viaje unos días (a traer mineral,
  arena o madera de lejos, o a conocer la isla), se lo deja a la familia o le pide a un amigo que se lo cuide; al
  volver lo pasa a buscar, le agradece y le trae algo. Si se lo descuidaron, se acuerda. El perro envejece y muere;
  si muere el dueño, pasa a la familia o lo espera en la puerta.
- **Lo que pasa en el camino** (`src/events.ts`): el mundo pone la situación y cada uno decide según su carácter,
  lo que siente por el otro y cómo está ese día; todo se recuerda.
  - *El náufrago*: el mar deja a alguien golpeado en una playa. El que pasa lo carga al hombro hasta su casa, va a
    buscar a alguien fuerte si no puede solo, le deja agua y sigue de largo, o (si es codicioso y nadie mira) le
    roba la bolsa. Un chico que lo ve corre a avisar a sus padres. En la casa lo atienden (despensa, agua, un
    remedio si alcanza) hasta que se levanta y se queda a vivir, con una deuda de gratitud y a veces un saber que en
    la isla nadie tenía. Si nadie lo ayuda muere en la arena, y a los que pasaron les queda la culpa.
  - *Perderse*: un chico se distrae siguiendo un conejo, un viejo se desorienta, alguien se tuerce el tobillo en el
    monte. Si no vuelve, la familia sale a buscarlo y golpea la puerta de vecinos de confianza (que ayudan o no);
    cada uno barre una zona, el perro sigue el rastro o el del perdido ladra. Quien lo encuentra lo lleva de la mano,
    del brazo o apoyado en el hombro hasta su casa; si nadie lo encuentra, vuelve solo al otro día. Gratitud para el
    que lo trajo y los que ayudaron; rencor para el que no quiso.
  - *La bolsa*: a alguien se le cae la bolsa en el camino; se da cuenta horas después y vuelve sobre sus pasos. Quien
    la encuentra la devuelve (y quizás recibe algo) o se la queda; si alguien lo vio, se sabe, y el dueño la reclama.
  - *Velorios y bodas*: al morir alguien lo velan en su casa familia, amigos y vecinos (y los que acompañan a los
    deudos); al final lo entierran en el cementerio, con cruz de madera o lápida. Los deudos no olvidan quién faltó.
    Una pareja nueva se casa a los pocos días, en el ayuntamiento si hay: invitados con regalos, convite de los
    novios, banderines y farolitos. Cada año los suyos le llevan flores a la tumba.
  - *Visitar al enfermo*: familia y amigos van a ver al que está lastimado o con fiebre; le llevan pan, bayas o un
    remedio, y la compañía también ayuda a curarse.
  - *El incendio*: de noche una brasa o una vela prende una casa de madera o con techo de paja o tablas. Los de la
    casa se despiertan con el humo (antes, si el perro ladra) y gritan; los vecinos que oyen o ven deciden si van, y
    hacen cadena de baldes desde el pozo o la orilla (rinde más con el agua cerca). Si lo apagan, la familia queda
    agradecida con cada uno; si no, la casa se quema (de piedra, sólo el techo), quedan los escombros, un amigo les
    da techo para dormir y la vuelven a levantar en el mismo lugar con ayuda de los vecinos. El fuego puede saltar a
    la casa de al lado. Con las casas de piedra, teja y ladrillo, los incendios se vuelven raros.
- **Política**: se vota por lo que cada uno piensa del candidato; los años en el poder desgastan; los escándalos
  adelantan elecciones; un golpe exitoso pone al golpista en el poder hasta que el pueblo vuelva a votar.

## Arquitectura emergente (`src/design.ts`)

No hay un catálogo fijo de casas. Un edificio es un **diseño** armado con piezas: muro (troncos, tablas, adobe,
piedra, ladrillo), techo (ramas, paja, tablas, teja, losa), forma (cónico, dos aguas, cuatro aguas, terraza,
cúpula), plantas, tamaño, columnas, porche, chimenea, vidrieras y adornos (tallas, rejas). Lo que alguien sabe
limita lo que puede imaginar.

- Al construir, el agente elige entre los diseños que **vio** (o los de su familia), pesando prestigio, costo y gusto.
- Los curiosos y ambiciosos **inventan**: varían un diseño conocido, sobre todo cuando dominan algo que nadie usó
  todavía (vidrio, rejas, cúpula). La crónica lo registra: *"Dara Ocaña diseña una CASA DE PIEDRA CON COLUMNAS"*.
- Los vecinos copian lo que ven: aparecen estilos de familia y de barrio.
- `render.ts` convierte cada diseño en un modelo 3D **la primera vez** que alguien lo construye (texturas por
  facetas según el material) y todas las casas de ese diseño lo comparten.
- Las obras se ven subir: solar, andamios, material apilado y muros que crecen con cada viaje.

## El mundo crece cuando lo necesitan

La isla nace con vetas de barro en las orillas, arenales en la costa y cuevas con mineral en la montaña (cada una
con su modelo), ubicadas donde tendría sentido que estuvieran. Si alguien necesita una y no queda ninguna viva,
aparecen más. Cuando el pueblo se queda sin tierra, ocupan casas vacías, la familia acoge, se
construye en ladera sobre terrazas, y para lo esencial se derriba una casa abandonada.

## Mapa del código

| Archivo | Qué hace |
|---|---|
| `core.ts` | tiempo, azar determinista, ruido, crónica |
| `world.ts` | isla, recursos, campo de distancia al agua y A* con referencias precalculadas (caminos casi óptimos abriendo ~25 veces menos casillas) |
| `agent.ts` | el NPC: rasgos, necesidades, cuerpo, memoria, opiniones |
| `economy.ts` | bienes, saberes, recetas, edificios, precios |
| `design.ts` | diseños: piezas, invención, costo, prestigio, nombres |
| `structures.ts` | obras que se levantan viaje a viaje |
| `mind.ts` | metas, planificador y primitivas de acción |
| `animals.ts` | perros: callejeros, adopción, comida, compañía, cuidado en los viajes |
| `cognition.ts` | ánimo, sueños de vida y su proyecto en pasos, plan del día, reflexión, voz interior, el porqué de cada decisión, charlas con tema |
| `conscience.ts` | culpa y perdón, vergüenza, orgullo, envidia, gratitud, esperanza; cómo le cae lo que se entera; promesas |
| `news.ts` | lo que cada uno sabe: noticias que se ven o corren de boca en boca, por relevancia y confianza |
| `life.ts` | una vida en cada uno: biografía e identidad, infancia, carácter que cambia, lugares con memoria, ratos libres, cena y pareja, balance de vida, dudas en voz alta |
| `landing.ts` | el desembarco: la barca, reconocer la isla el primer día, el fuego del campamento, cuándo se decide cada uno a levantar su choza |
| `events.ts` | náufragos, perdidos, bolsas, velorios, bodas, cementerio, visitas al enfermo, incendios |
| `society.ts` | charla, rumor, mentira, peleas, conjuras, elecciones, gobierno |
| `sim.ts` | ciclo diario, nacimientos, muertes, herencias, eras |
| `render.ts` / `ui.ts` / `style.css` | 3D con Three.js y HUD de juego (no web) |
| `guide.ts` | la guía de la primera vez: pasos que avanzan con lo que hace el jugador |
| `powers.ts` | los dones de la isla (lluvia, frutos, inspirar, náufrago, rayo) y la lluvia natural |
| `dones.ts` | la barra de dones: la fuerza, apuntar con clic o toque |
| `fx.ts` | carteles, avisos con ir-a, estandartes, fogonazo, chispas y gestos, a partir de lo que avisa la simulación |
| `audio.ts` | el sonido, hecho en el momento con Web Audio |
| `hitos.ts` | los dieciséis hitos del pueblo |

## Estado

- El comienzo, verificado sin gráficos en muchas islas: el primer día sólo hay hallazgos y, a la noche, el fuego;
  la primera choza se termina el día 3 y todos tienen techo hacia el día 6; la primera pareja, después de dos
  semanas; caserío en la primera semana, oficios al año, labranza a los dos, comercio a los tres y medio y república
  entre los 10 y los 18 años (hace falta un pueblo de 40 y un presidente).
- Comparado en 24 islas a 20 años contra la versión anterior (los mismos fundadores en cada isla), el ritmo nuevo
  deja la misma población, nacimientos, muertes, peleas, robos y edificios (las diferencias caen dentro de lo que
  varía una isla de otra) y la mitad de hambre.
- Mueren casi sólo de viejos; los gobiernos duran mandatos de años y los golpes son raros.
- El tesoro circula: cobra a todos (también al presidente honesto), paga guardia, ayuda al que pasa hambre y,
  cuando sobra, la ciudad se embellece: se rehacen el ayuntamiento, el mercado y los monumentos con los mejores
  diseños y se levantan monumentos nuevos, pagando jornal y material a los vecinos.
