# Ciudad Flotante — Arquitectura técnica

Documento de referencia para desarrollar y ampliar el juego. El diseño de juego está en
[GDD.md](GDD.md) y el diseño detallado de cada sistema en [SISTEMAS.md](SISTEMAS.md).

## 1. Decisiones técnicas

| Tema | Decisión | Motivo |
|---|---|---|
| Plataforma | Navegador de escritorio (WebGL2) | Se juega sin instalar nada; adaptable a escritorio con Electron/Tauri más adelante. |
| Motor | Three.js 0.186 + TypeScript estricto + Vite 7 | Control total, build rápido, sin dependencias pesadas. |
| Estilo | «Juguete pulido» (referencia Super Mario Odyssey; la misma dirección que los iconos 3D): formas gordas y redondas, normales lisas por ángulo de arista (`src/render/smooth.ts`), cantos biselados y sombreado cartoon global de todos los Lambert (`src/render/toon.ts`: rampa de 3 tonos, luz de borde y brillo de barniz solo en lo curvo; las telas, mates), sombras de color desde la luz ambiente (`src/render/world/atmosphere.ts`), colores vivos de `src/render/palette.ts`, gatitos con MeshToonMaterial e interfaz con tema náutico cartoon (`src/ui/theme.css`) | Aspecto de juego pulido y alegre sin coste: ni pasadas extra ni llamadas de dibujo. |
| Simulación | Pura (sin three.js ni DOM), determinista (RNG con estado guardado) | Testeable con Vitest, guardado fiable, ampliable. |
| Mundo | Cuadrícula de celdas de 4 m × 3 niveles, módulos rectangulares | Construcción clara, validación robusta, geometría generada. |
| Física | Propia y simple: superficies por celda + AABBs | Suficiente para un barco; sin motor físico externo. |
| IA | Necesidades + utilidad + máquina de estados; A* en rejilla fina de 0,5 m | Habitantes coherentes con coste bajo. |
| Guardado | JSON del `GameState` en `localStorage`, con versión y migración; se guarda solo al ocultar o cerrar la página | Simple y transparente. |
| Audio | WebAudio procedural | Sin ficheros de audio que descargar. |

## 2. Capas y flujo de datos

```
            ┌──────────── src/sim (puro) ─────────────┐
 input ───► │ Simulation (fachada de comandos)        │ ──► EventBus (notify, shipChanged, sfx…)
            │  GameState  ← sistemas: weather, voyage,│
            │  utilities, stations, construction,     │
            │  needs, npc, debris, events, tutorial    │
            │  Geometría derivada: layout, nav, física │
            └──────────────────────────────────────────┘
                    ▲ comandos            │ lectura de estado
                    │                     ▼
  src/game: Game (bucle, modos) · PlayerController · Interaction · tools
  src/render: Renderer (cielo, mar, clima) · ShipView · NpcView · DebrisView · PlayerAvatar
  src/ui: UI (HUD, paneles, menús) · src/build: BuildMode · src/audio: Audio
```

Reglas:
1. **La simulación es la única dueña del estado.** La UI y los controladores leen `ctx.sim.state`
   y cambian el estado solo mediante comandos de `Simulation` (devuelven `ActionResult`).
   Excepción: `PlayerController` escribe `player.pos/yaw/pitch` (la física del jugador es de presentación).
2. **Nada de `Math.random` en `src/sim`**: usar `sim.rng`.
3. **Unidades**: tiempo en minutos de juego (1 s real = 1 min de juego; ×14 durmiendo),
   metros en coordenadas locales del barco (x proa, z manga, y arriba).
4. **El barco está en el origen**: el mar se desplaza. `shipRoot` (balanceo) contiene todo lo
   que vive a bordo; `worldRoot` contiene lo que flota (restos, avistamientos).
5. **Geometría derivada**: `sim.layout` (paredes, puertas, rampas, props, colisionadores),
   `sim.nav` y `sim.collision` se recalculan cuando cambia `ship.revision` (llamar `sim.shipChanged()`).
6. **Nunca se pierden objetos**: inventario lleno o demolición → `spawnCrate` (cajas sueltas).

## 3. Contratos clave

- `src/sim/types.ts` — todo el estado serializable.
- `src/sim/Simulation.ts` — comandos públicos y orden del `tick`.
- `src/sim/ship.ts` — coordenadas, rotaciones, layout, validación de construcción.
- `src/sim/physics.ts` / `src/sim/nav.ts` — física del jugador y navegación de habitantes.
- `src/game/context.ts` — `GameContext` que reciben controladores, UI, construcción y audio.
- `src/game/types.ts` — paneles, avisos, resaltado, ajustes.
- `src/core/EventBus.ts` — eventos de presentación.

Convención de orientación (three.js): `yaw` = `rotation.y`; adelante = `(-sin yaw, 0, -cos yaw)`.
Props: el frente del modelo mira a -z local con `rot = 0`; el eje largo va en x local.

## 4. Riesgos técnicos identificados y mitigación

| Riesgo | Mitigación |
|---|---|
| Rendimiento con barcos grandes (muchas paredes y props) | Geometría estática fusionada por material y nivel; reconstrucción solo al cambiar la distribución; pool limitado de luces puntuales. |
| Geometría generada incoherente (paredes dobles, puertas tapadas) | Una sola función (`computeLayout`) define paredes/puertas/rampas para física, IA y render; tests. |
| Construcciones que aíslan zonas | Validación de conectividad antes de construir y de demoler (`checkPlacement`, `checkDemolish`). |
| Personaje atravesando paredes o cayendo al mar | Colisión círculo-AABB con subpasos; barandillas con colisión alta; red de seguridad de reaparición. |
| Habitantes atascados | Rejilla fina con radio de agente, enlaces de escalera explícitos, replanificación y tareas con tiempo límite. |
| Guardados rotos al ampliar el juego | `version` + migración, relleno de campos que falten con valores por defecto. |
| Demasiados sistemas a la vez | Secuencia por fases con tests y pruebas en navegador real (Playwright) en cada paso. |
| Simulación costosa al dormir (×14) | Pasos de 0,5 min; IA con decisiones espaciadas; rutas cacheadas. |

## 5. Secuencia de desarrollo

1. **Base** (hecho): tipos, datos, modelo del barco, física, navegación, fachada, bucle, stubs, tests.
2. **Sistemas en paralelo** por archivos disjuntos (ver §6), cada uno con tests y capturas.
3. **Integración**: partida completa jugable de principio a fin, corrección de fallos.
4. **Pulido**: equilibrio, rendimiento, tutorial, accesibilidad, textos.
5. **Ampliaciones futuras** (GDD §13): biomas nuevos, relaciones entre habitantes, más módulos.

## 6. Reparto de archivos

| Área | Archivos |
|---|---|
| sim-survival | `src/sim/actions.ts`, `needs.ts`, `weather.ts`, `voyage.ts`, `tutorial.ts`, `save.ts`, `tests/survival.test.ts` |
| sim-economy | `src/sim/stations.ts`, `utilities.ts`, `construction.ts`, `tests/economy.test.ts` |
| sim-life | `src/sim/npc.ts`, `events.ts`, `debris.ts`, `tests/life.test.ts` |
| render-world | `src/render/Renderer.ts`, `src/render/world/**` |
| render-ship | `src/render/ShipView.ts`, `NpcView.ts`, `PlayerAvatar.ts`, `DebrisView.ts`, `src/render/ship/**` |
| game-player | `src/game/PlayerController.ts`, `Interaction.ts`, `src/game/tools/**` |
| ui | `src/ui/**` (salvo `base.css`, compartido) |
| build-mode | `src/build/**` |
| audio | `src/audio/**` |
| núcleo (integración) | `src/core/**`, `src/data/**`, `src/sim/{types,constants,ship,physics,nav,inventory,helpers,time,newGame,Simulation}.ts`, `src/game/{Game,context,types,Input,debug}.ts`, `src/main.ts`, `src/ui/base.css` |

### Módulos de presentación de la interfaz de videojuego (olas 1 y 2)

| Módulo | Qué hace |
|---|---|
| `src/ui/transition.ts` | Transiciones de pantalla completa: iris de gatito, fundido, sueño, amanecer y parpadeo (~0,2 s, cortes de cámara sin balanceo). Avanzan con `update(dt)`; `mid` corre con la pantalla tapada. |
| `src/ui/intro.ts` | Intro de partida nueva: planos de cámara con rótulos letra a letra y logotipo final. Se salta con Esc, Espacio, Intro o clic. |
| `src/ui/pitch.ts` | Tono de los sonidos de interfaz (lista y lengüetas). |
| `src/audio/music.ts` | Banda sonora adaptativa: estados, temas y cortinillas a partir del leitmotiv. |
| `src/audio/musicSynth.ts` | Instrumentos sintetizados y notas prerenderizadas. |
| `src/audio/musicPlayer.ts` | Reproducción con lookahead, fundidos y ducking. |
| `src/build/thumbs.ts` | Miniaturas 3D de los módulos para la barra del modo construcción. |
| `src/game/tools/focus.ts` | Foco de cámara de los paneles (cálculo puro y `FocusDriver`). |
| `src/ui/lane.ts` | Carril único de avisos con prioridad, cola, agrupado y congelado (`ui.holdToasts`). Puro, con tests. |
| `src/ui/stage.ts` | Puesta en escena de la intro y la portada: corro de gatitos (guarda y restaura su estado) y tiempo forzado de la intro. |
| `src/sim/progress.ts`, `src/data/ranks.ts`, `src/data/achievements.ts` | Rango de la ciudad, logros y resumen del día (determinista, sin `sim.rng`). |
| `src/ui/progress.ts`, `src/ui/panels/achievements.ts` | Celebración de rango, sello de logro, tarjeta del día, página «Logros» y ficha de rango. |
| `src/sim/collection.ts`, `src/data/fish.ts` | Pecera: 20 especies y 6 tesoros con RNG propio (no cambia la economía de la pesca). |
| `src/ui/collection.ts` | Tarjeta de captura («¡Nuevo!», «¡Récord!») y página «Pecera» del Diario. |
| `src/render/outline.ts`, `src/render/ship/halos.ts`, `src/render/world/ripples.ts`, `src/render/world/foamSkirts.ts`, `src/render/world/windLines.ts` | Pulido de dibujos animados: contorno de tinta, halos y charcos de luz, chapoteos, espuma de restos y líneas de viento. |
| `src/ui/hud-game.css`, `src/ui/station-game.css` | HUD sin cuadro de mandos (medidores ocultos, aviso abajo, revelado de lo terminado) y vista rápida de las estaciones. |

## 7. Pruebas

- `npm test` — tests de simulación (Vitest).
- `npm run typecheck` — TypeScript estricto.
- `node scripts/shot.mjs …` — arranca el juego en Chromium headless (WebGL por software),
  ejecuta pasos con la API de depuración `window.__game` y guarda capturas. Falla si hay errores en consola.
  Opción `--browser-arg=<arg>` (repetible) para argumentos de Chromium, p. ej. `--browser-arg=--disable-3d-apis` para comprobar la pantalla «necesita WebGL 2» (`#app[data-fatal]`).

API de depuración (`window.__game`): `state`, `sim`, `ctx` y `cmd.*`. Cada módulo registra los suyos
con `registerDebug(nombre, fn)` (`src/game/debug.ts`); `Object.keys(__game.cmd)` los lista.

| Área | Comandos |
|---|---|
| Núcleo | `give(id, n)`, `giveAll()`, `unlockAll()`, `setHour(h)`, `teleport(x,y,z)`, `look(yaw,pitch)`, `advance(min)`, `step(frames, dt)`, `key(code, down)`, `mouse(dx, dy)`, `mode(m)`, `newGame(seed)`, `weather(clima, min)`, `route(región)`, `event(tipo)`, `fire(moduleId)`, `survivor()` |
| Jugador | `jugador()` (posición, objetivo, aviso, resaltado, herramientas, últimos avisos), `herramienta(id)`, `resto(tipo, dist, dx, supervivientes)`, `mirarA(x,y,z)`, `mirarResto(id)`, `pulsar(code, frames)`, `picarYa()` |
| Mundo | `vista(px,py,pz,tx,ty,tz,fov)` (cámara libre; sin argumentos vuelve a la del juego), `clima(tipo)` (aspecto instantáneo), `avistamiento(tipo,x,dist,lado,nombre)`, `mundo()`, `delfines(dist)`, `peces(on)`, `decorado()`, `puerto(millas, llegado)` (lleva el barco a Puerto Esperanza; con `llegado`, por defecto, la llegada queda hecha y vista: sin fuegos ni pantalla de llegada ni pausa; con `false` no la toca: si aún no se había llegado, la llegada ocurre como en una partida), `luzVerde(millasRestantes)`, `fiesta()`; `mundo()` incluye puerto, fuegos, farolillos y antialias |
| Construcción | `buildInfo()`, `buildLevel(l)`, `buildSelect(tipo)`, `buildRotate(n)`, `buildDemolish(on)`, `buildUpgrade(on)` (herramienta Mejorar), `buildUpgradeModule(id)` (encarga la mejora o abre la cancelación), `buildCategory(c)`, `buildView(yaw,pitch,dist,tx,tz)`, `buildCellToScreen(nivel,x,z)`, `buildModuleToScreen(id,altura)`, `buildExpand()`, `buildConfirm()` |
| Interfaz | `uiScreen()`, `uiMenu(sub)`, `uiHistoriaVista()` (da por vistas las hojas y la llegada actuales) |
| Audio | `audio()`, `audioMeter()`, `audioPlay(nombre)`, `audioUnlock()`, `audioTest()` (síntesis offline) |
| Modelos | `models()` (lista), `showModel(nombre, dist, lado)` (delante del jugador), `clearModels()` |

Parámetros de URL: `?autostart` (partida nueva directa), `seed=N`, `quality=baja|media|alta`.

## 8. Modelos hechos con Blender

Los modelos que ganan con un modelado de verdad (biseles, superficies de revolución, cuerdas,
personajes con esqueleto) se generan con **Blender 5.2 sin interfaz** (módulo `bpy` de PyPI)
mediante scripts deterministas guardados en el repositorio. Los `.glb` resultantes también se
guardan en el repositorio, así que el juego no necesita Blender para compilar.

- `scripts/blender/cf.py` — biblioteca común: primitivas low-poly (`box`, `cylinder`, `lathe`,
  `tube`, `torus`, `prism`, `sphere`), color por vértice con la paleta del juego (`paint`,
  `paint_faces`, `jitter_colors`), `bevel`, `join`, `model(partes, nombre)` y exportación.
  Explica las convenciones: Blender (x, y, z) → juego (x, z, −y); frente de un mueble = +Y en
  Blender (−z en el juego); origen en la base; color lineal; sin normales (las calcula el juego).
  También `sweep` y `rope` (barridos y cabos), `rounded` (perfiles redondeados) y `mate(...)` (telas).
- `scripts/blender/gj.py` — el mismo kit en coordenadas del juego, con los lados según el radio
  (`sides`, `lod(k)`) y el canto redondeado solo (`gbox`, `gcyl`, `glathe`…): muebles, taller y máquinas.
- `scripts/blender/juguete.py` — reutiliza los constructores de los iconos (`icons/items/`) para los
  objetos de la mano y los restos, con menos detalle y un tope de triángulos por pieza.
- `scripts/blender/models/<archivo>.py` — cada uno define `build()` y crea objetos raíz cuyo
  nombre es el del modelo en el juego (único entre todos los archivos).
- `npm run models [-- archivo …]` (`scripts/blender/build.mjs`) — exporta la paleta
  (`palette.json`), ejecuta Blender (`build.py`; instala `bpy` con `setup.sh` si falta) y optimiza
  cada `.glb`: sin normales en mallas estáticas, vértices soldados, cuantización y compresión
  meshopt. También escribe `src/assets/models/manifest.json` (triángulos y caja envolvente en
  coordenadas del juego), que comprueba `tests/assets.test.ts`.
- `src/render/assets.ts` — los `.glb` van incrustados (`?inline`) y `preloadModels()` los
  decodifica al arrancar (`main.ts`). `modelGeometry(nombre)` da la geometría fusionada (posición y
  color) para `GeoBuilder.appendGeometry`; `modelObject(nombre)` da una copia (con esqueleto y
  material mate si no trae materiales); `modelAnimations(nombre)` da sus clips. Si un modelo
  falta, devuelven `null` y la vista usa su versión procedimental.
- Presupuesto (el juego es solo para PC): ≤ 3000 triángulos por objeto (el valor por defecto de
  `build.py`), ≤ 6000 por mueble, máquina o zarpa protagonista (`MAX_TRIS` en su script) y ≤ 14 000 el
  gatito; todos los `.glb` juntos, ≤ 3,5 MB (hoy 1,4 MB). Barco inicial: 81 000 triángulos fusionados (203 000 contando contornos, casco y aparejos) en las mismas 86 mallas.
- Aspecto «juguete pulido»:
  - Normales lisas por ángulo de arista (`src/render/smooth.ts`): `smoothByCrease` promedia, con peso por
    ángulo y área, las caras que se tocan con menos de `CREASE_DEG` = 48°; `modelCrease()` (assets.ts) lo
    sube en rocas (60°) y lomas de la isla (70°), que quedan redondas, y lo baja en los icebergs (24°). `GeoBuilder` da a lo redondo su normal exacta y los lados que
    pide su radio (`roundSides`: la cuerda se separa del arco menos de 3 mm, tope 28). `faceted` en un
    cilindro conserva las caras (tuercas, postes); `ring(..., half)` hace solo la media caña visible.
  - Bisel: en Blender, `bevel` (con un corte y 48° ya se ve redondo; dos, en cantos de más de 18 mm).
    En código, `GeoBuilder.bevel` (metros; 44 triángulos por caja en vez de 12): solo muebles y objetos.
  - Brillo de barniz solo en lo curvo (`src/render/toon.ts`): se activa con la curvatura medida en
    pantalla, así que cubierta, paredes y casco no hacen manchas. Mate: `defines: { TOON_MATE: '' }` para
    un material entero, y `cf.mate(...)` para una pieza (viaja en el alfa del color por vértice y el juego
    la marca con una normal corta, `MATTE_NORMAL`).
  - Pelaje y ojos del gatito: los dibuja el sombreador (`src/render/ship/catPaint.ts`), con borde nítido a
    cualquier distancia. Un cambio de dibujo se hace en dos sitios del archivo: `furMarks` (TypeScript,
    para las pruebas) y `pelMarcas` (GLSL).
  - Lo que el gatito lleva en la pata (tercera persona) sale de `src/render/heldItem.ts`: los mismos
    modelos que en primera persona, a escala de juguete.
- Comparar el aspecto antes y después: `scripts/escenas/escaparate.mjs` saca siempre las mismas vistas
  (`VISTAS=banco,fogon OUT=carpeta node scripts/shot.mjs --query "autostart&seed=1&quality=alta" --script
  scripts/escenas/escaparate.mjs`). Hay que mirarlas en calidad alta: la baja no dibuja contornos.
- Modelos que van medio hundidos: se modelan con la superficie del agua a una altura fija sobre su base (que se apoya en z = 0, como en todos) y la vista los baja esa altura.
  - Restos flotantes `resto_<tipo>_<v>` (restos.py): `DEBRIS_LIFT` = 1 m en src/render/ship/debrisModels.ts.
  - Piezas del mundo `mundo_*` (mundo.py): `WORLD_LIFT` = 3 m en src/render/world/models.ts, que las funde con el Kit mediante `Pieces`.
  - La fauna lleva el eje del cuerpo a `DOLPHIN_AXIS` y `FISH_AXIS` (marine.ts).
  - Para comparar con el procedimental en el navegador: `restosBlender(false|true)`, `mundoBlender(false|true)` y `faunaBlender()`.
- La variación de color (`jitter_colors`) es por pieza entera (tabla, duela), no por cara: sobre superficies lisas los parches por cara quedan mal, e impedían soldar vértices.
- Modelo en mano (primera persona):
  - Archivos: scripts/blender/models/mano.py (`vm_brazo`) y herramientas.py (`vm_<pieza>`; los materiales, `vm_<itemId>`).
  - Se modelan en el marco del puño de src/game/tools/models.ts (mango = eje Z en el origen, +Y hacia delante) y se exportan subidos `VM_LIFT` = 1 m para respetar la base apoyada.
  - `appendHandModel()` los fusiona en la misma malla de cada pieza, con los mismos pivotes, anclajes, poses y escala (viewmodel.ts no cambia). Si faltan, se dibuja el procedimental; `setBlenderHandModels(false)` lo fuerza para comparar.
  - El garfio lanzado y el pez capturado (effects.ts) usan los mismos modelos a través de buildGrapnel/buildFish.
  - Tinte: `appendHandModel(b, nombre, color)` MULTIPLICA el color de cada vértice por el del objeto (`tintedGeometry`, cacheado). Lo que debe tomar el color (cinta de los planos, saquito de semillas) se modela en blanco, y se conservan las sombras y `jitter_colors`.
  - Planos: el rollo (`vm_plano_rollo`) es papel azul de plano, igual para todos, como el icono; solo la cinta (`vm_plano_cinta`) lleva el color de cada plano.
  - Brazo (`vm_brazo`): zarpa de gatito atigrado naranja (rayas, almohadillas rosas, uñitas y mechones de pelo bajo el puño de la camisa de la tripulación), con el mismo marco, pivote y anclajes que la mano anterior. El puño de la manga va en la muñeca (con FOV 72 el antebrazo sale de pantalla a 1–4 cm) y la manga mide 1,1 m para que su extremo no se vea con ningún FOV del menú. Con FOV menor de 72°, viewmodel.ts acerca y encoge el modelo en mano (`VM_FOV`) para que el puño siga en cuadro.
- Personajes con esqueleto: gatitos cartoon CHIBI (`models/personas.py` → modelo `persona`, `ANIMATIONS = True`, `MAX_TRIS = 14000`):
  - Proporciones de enanito (estilo Mario Odyssey / Animal Crossing): ~1,27 m con orejas, cabezota de ~0,57 m (≈ 45 % de la altura) más ancha que el cuerpo, tronco de pera, patitas cortas y gorditas, bracitos con manoplas grandes y cola mullida. Las piezas se modelan con las medidas «de diseño» de antes y `chibi_warp` las transforma: cada hueso tiene una escala (`CHIBI`) alrededor de su articulación y cada vértice se mueve con la mezcla de las de sus huesos (sin costuras); los huesos se transforman igual, así que los giros de los clips siguen valiendo. `CHIBI_DIMS` da las medidas resultantes que usan las poses.
  - Una malla con piel, sombreado liso (MeshToonMaterial con rampa de 4 bandas y normales del modelo). Materiales: skin (pelaje), shirt, pants, shoes (sin uso), hair (mechones), hat, coat, eyes (iris), parpado, detalle y botones; el color por vértice multiplica el del material.
  - Pelaje: `furFor(look)` elige uno de los 7 tipos de `FURS` (`CharacterLook.fur`, que sale de la apariencia), y `furColor` pinta rayas, manchas, hocico, calcetines y puntas a partir de la posición de reposo llevada a coordenadas de diseño (`designPoint`, la inversa de `CHIBI` por zona). Se calcula una vez por tipo.
  - Piezas en huesos hijos de la cabeza: mechones, pompón y gorros (los mechones de la coronilla se ocultan bajo un gorro). Párpados: la pieza 'parpados' se añade al índice al parpadear y al dormir.
  - Huesos: los mismos nombres que el rig procedimental más cola_1..3 y oreja_i/oreja_d, con medidas chibi: cadera a 0,41 m, rodilla a 0,19 m, hombros a 0,62 m y muñeca a 0,40 m (±0,24).
  - Un clip por pose (`CLIPS`, los 29 de siempre), con cola y orejas animadas (`CAT_MOOD`). Los de pie y los de andar y correr apoyan el pie más bajo en el suelo. Andar: pasitos cortos y rápidos (más amplitud de cadera para la pierna corta) con rebote. En el apoyo la cadera barre a velocidad constante, y `STRIDE` (metros por ciclo: andar 0,59, correr 0,82; medida en tests/arte_personajes.test.ts) sincroniza la fase con la distancia para que el pie no patine.
  - Encaje con los muebles: sentado (silla 0,45 m, sofá 0,44, taburete) el gatito se SUBE al asiento (`SEAT_Z`): pelvis a la altura del cojín y patitas colgando por delante del borde, balanceándose. Tumbado, la raíz va en los pies de la cama (`bedPose`) y el clip corre el cuerpo `LIE_SHIFT` = 0,55 m hacia la cabecera para que la cabezota quede en la almohada; la manta del modelo es un bulto redondo (medio cilindro) de los pies de la cama al cuello. De pie en la cocina (0,96 m) y el banco (~0,9) trabaja de puntillas con los bracitos en alto y abiertos a los lados de la cabezota (por delante quedarían tapados por ella). Bocadillo a ~1,45 m de pie y ~1,6 m sentado (`BUBBLE_HEAD_Y` de NpcView.ts).
  - Retrato 2D del panel de habitante (`src/ui/panels/npc.ts`): cuerpo entero chibi (cabezota, cuerpecito de pera más estrecho, manoplas, patitas y colita).
  - `src/render/ship/characterModel.ts` funde las primitivas en una plantilla compartida: una llamada de dibujo por personaje, con color e índice propios según el `CharacterLook`.
  - Lo anima un AnimationMixer con fundidos de 0,25 s. La herramienta va en `mano_d` (bajo el puño, a 0,32 m en reposo), la caja en `pecho` (delante de la barriguita, bajo la cabezota) y la manta en `raiz`.
  - Si el modelo falta, `CharacterRig` usa el rig procedimental (`setCharacterModels(false)` lo fuerza), que conserva las medidas de antes (1,9 m).
- Iconos 3D de los objetos (`scripts/blender/icons/`, `npm run icons`):
  - `studio.py`: estudio «juguete» común a todos (plástico satinado con barniz, bisel de sombreado, luz cálida + relleno frío + contraluz blanco, AO suave, sombra de contacto discreta y contorno exterior de tinta #1b2227). Cámara ortográfica 3/4 fija (acimut −28°, elevación 30°) con encuadre por la silueta proyectada (8,5 % de margen); solo cambia el modelo y su pose. API: `render_icon(construir, png, size=256, pose=[(eje, grados)…], webp=…, threads=N, preview=True|False, style={…})`. Durante `construir`, `cf.jitter_colors` no hace nada (bajo el barniz se ve como parches): los detalles van en geometría. Determinista.
  - De dónde sale cada icono: `icons/items/<categoría>.py` con `ICONS = {id: construir | (construir, pose[, estilo])}`; si un objeto no está (o su constructor falla, salvo que ya tenga icono en `src/assets/icons`: entonces se deja el que había y la ejecución acaba con error), el respaldo de `icons/respaldo.py` (los modelos de mano de herramientas.py y una hoja de cuaderno con el número en relieve).
  - `npm run icons [-- id …]` escribe `src/assets/icons/<id>.webp` (256 px, calidad 85; ~11 KB cada uno, ~560 KB los 51) y `manifest.json` (fuente y bytes de cada uno). `--threads N` limita los hilos, `--preview` hace una vista previa rápida (a /tmp/cf-iconos si no se da `--out`), `--hoja F` compone una hoja de revisión (madera 48 px, kraft 72 px, papel 150 px) y `--solo-respaldo` ignora icons/items/. El posproceso (contorno, sombra, WebP) usa el python3 del sistema con PIL (`CF_POST_PY` para otro).
  - `src/ui/icons.ts`: `import.meta.glob('../assets/icons/*.webp', ?inline)`; cada data URL se convierte UNA vez en un blob URL al cargar el módulo, e `itemIcon(id)` devuelve un SVG 48×48 corto con `<image href="blob:…">` (cacheado). Sin render, el dibujo pintado (`paintedItemIcon`) es el respaldo. Para `<img>` (carteles «+N» de popups.ts) se usa `itemIconUrl(id)`: un SVG cargado como imagen no carga el blob de dentro. tests/ui.test.ts comprueba que todos tienen render, la longitud de la cadena, el manifiesto y el respaldo.
- Muebles y máquinas del barco (props; `models/muebles.py` y `models/maquinas.py`):
  - `prop_<kind>` sustituye SOLO la geometría sólida «base» de `propModel` (src/render/ship/props.ts). Se modela en coordenadas del juego con las medidas del colisionador de data/modules.ts, y `fitToDims` lo ajusta a las del layout (desplaza los bordes enteros y estira solo el centro).
  - Anclajes, cristal, luces, contenido por tramos, piezas y placa salen siempre del procedimental, que se sigue construyendo. Lo que el builder añade tras `extras()` (detalles de cada nivel de mejora, objetos sobre la mesa, tierra y riego del bancal) se pinta sobre el modelo.
  - `prop_<kind>@<nivel>` sustituye toda la geometría sólida de ese nivel (el depósito, más alto en el 2 y forrado en el 3). Sin él, un nivel que cambia la base (builder sin `extras()`) sigue siendo procedimental.
  - Piezas: `prop_<kind>_<pieza>` sustituye la parte móvil (`_rueda` del timón; `_movil`, el cuerpo que vibra del generador y del motor) o una pieza de `parts` por su nombre (`prop_radar_antenna`…). Lleva el mismo pivote y se exporta subida `PIECE_LIFT` = 1 m.
  - `setBlenderProps(false)` (o `cmd.mueblesBlender(false)`) fuerza el procedimental para comparar. tests/arte_muebles.test.ts comprueba medidas, alturas de uso, anclajes, niveles, colisionador, techo, mallas fusionadas y el respaldo.
