# Ciudad Flotante — Diseño de sistemas

Valores iniciales de equilibrio. Todo el texto visible está en español. Tiempo: minutos de juego
(1 s real = 1 min). "h" = hora de juego.

---

## 1. Supervivencia del jugador (`needs.ts`, `actions.ts`) — área sim-survival

### Necesidades (0..100, ver `NEED_RATES` en `constants.ts`)
- **Hambre** −5,5/h; **sed** −8,5/h. Durmiendo, ambas a la mitad.
- **Energía** −4,6/h despierto. Durmiendo: cama +15/h, camilla de enfermería +15/h, suelo +8/h.
  Si llega a 0 el jugador se desmaya: duerme 3 h en el suelo donde esté (aviso de peligro).
- **Calor corporal**: tiende (30/h) a un objetivo según el entorno:
  `tEf = temperaturaAire + (interior ? 12 : 0) + (a ≤4 m de una cocina encendida ? 10 : 0)`
  `− (exterior ? 6·lluvia + 4·viento : 0) + (exterior y con abrigo ? 12·protección/0,6 : 0)`
  `objetivo = clamp(tEf·3,2 + 10, 0, 100)`. Interior = celda `indoor` del layout (habitación o bodega).
- **Salud**: daño por hambre 0 (−9/h), sed 0 (−12/h), calor < 20 (−7/h × (20−calor)/20),
  enfermedad (−3/h), energía 0 (−2/h). Regenera +2,5/h si hambre > 40, sed > 40, energía > 15,
  calor > 30 y sano; ×3 en camilla de enfermería. Fuego a < 1,5 m: −10/h.
- **Enfermedad**: `player.sick` = horas restantes (comida cruda 30 %, agua salada). Dura 18 h o
  hasta usar un botiquín.
- **Muerte**: salud ≤ 0 → `alive=false`, `deathCause` en texto, `bus.emit('playerDied')`, entrada de diario.
- **Avisos** (una vez al cruzar el umbral, se rearman al recuperarse): hambre < 25 y < 10,
  sed < 25 y < 10, energía < 20, calor < 30, salud < 30.

### Sueño
- `sleep(moduleId, bed)`: módulo activo con camas, cama libre o asignada al jugador (si es de un
  habitante presente: "Esa cama es de X"). Solo si energía < 80 o es de noche (≥ 21 h o < 5 h).
- Mientras duerme, el tiempo va ×14 (`Simulation.timeScale`).
- Despierta solo cuando energía ≥ 98 y son entre 6 y 20 h, o por una emergencia real: incendio a
  bordo, inicio de tormenta, sed/hambre críticas, salud en peligro o un golpe que hiera. Un evento
  puede forzarlo con `data.wakePlayer`. Lo demás (avistamientos, averías leves, fugas…) se anota y se
  resume al despertar: «Mientras dormías: …».
- Las camillas de la enfermería solo curan ×3 (y la enfermedad ×2) si la enfermería tiene energía
  (`isHealingBedPowered`); si no, son camas normales.

### Objetos (`useItem`)
- Comida/bebida/medicina: aplica `consume` (limitar 0..100), enfermedad por probabilidad,
  `cures`, deja `leaves`. Mensaje "Comes Pescado asado".
- Planos: desbloquean `unlocks`, se consumen, `bus.emit('unlocked')` + diario.
- Ropa: se equipa (`player.clothing`), intercambia con la que hubiera.
- Herramientas: no se consumen ("Selecciónala en la barra rápida").
- `moveItem`: la ranura de combustible solo acepta objetos con `fuel`; no se mete nada en obras.
- `takeAll`, `dropItem` (caja a los pies), `drinkFromTank` (1 L → sed +40), `fillBottle` (1 L → 1 Botella).

---

## 2. Clima (`weather.ts`) — sim-survival

- Estados: despejado (240–600 min), nublado (180–420), lluvia (90–240), tormenta (90–180),
  niebla (120–300). El siguiente se elige con los pesos de la región (sin dos tormentas seguidas).
- Parámetros que se suavizan hacia el objetivo (≈ 1/30 por min):

| clima | nubes | lluvia | niebla | viento | ola (m) |
|---|---|---|---|---|---|
| despejado | 0,15 | 0 | 0 | 0,3 | 0,6 |
| nublado | 0,7 | 0 | 0,1 | 0,45 | 0,9 |
| lluvia | 0,9 | 0,7 | 0,2 | 0,55 | 1,2 |
| tormenta | 1 | 1 | 0,3 | 1 | 2,6 |
| niebla | 0,6 | 0 | 0,85 | 0,15 | 0,5 |

- Temperatura: `base región + 5·clamp(sunElevation, −1, 1) − 4·lluvia − 3·viento`.
- Aviso de barómetro 60–90 min antes de una tormenta (una vez).
- Relámpagos en tormenta: probabilidad 0,15/min → `lightning = 0,4` y `sfx 'trueno'`.

## 3. Viaje (`voyage.ts`) — sim-survival

- Velocidad: 0 si fondeado; si no `CRUISE_SPEED × región.speedMult + motor activo con energía (+3)`.
- Distancia en millas: `velocidad × dt/60`.
- A 10 millas del final de la región: `nextChoices = región.next` y aviso "elige rumbo en el timón".
  Antes de 6 días jugados no se ofrecen regiones de peligro ≥ 4 si hay alternativa; el piloto
  automático elige la menos peligrosa al principio y sigue la corriente después.
  Al llegar: entra en `chosenNext ?? nextChoices[0]`, diario "Entramos en …" con descripción.
- Fondeo: `anchoredUntil` → al pasar, "Levamos anclas".
- Avistamientos (`voyage.sightings`, los crea events.ts): avanzan hacia popa a
  `VISUAL_DRIFT × velocidad/6` m/min y desaparecen al caducar.

## 4. Tutorial (`tutorial.ts`) — sim-survival

- **Ritmo:** de uno en uno, sin bloquear, con ≥ 20 min de juego entre completar el consejo a la vista y mostrar el siguiente. Se marcan con `markTutorial`. Un paso hecho por adelantado, con otro consejo en pantalla, no lo esconde ni lo marca como «¡Hecho!».
- **Orden:** no son estrictamente secuenciales. Cada paso tiene un «tiene sentido ahora» y un «es oportuno ahora», y los oportunos van primero. Ejemplos de oportuno: dormir al anochecer con sueño (desde las 20 h), de noche o con energía < 40; el timón con una decisión pendiente; reparar si hay daños; comer o beber si falta.
- **'dormir' es aplazable:** mientras no sea oportuno, solo sale si no queda otro pendiente aplicable.
- **Textos:** describen acciones físicas y teclas, no menús.

| id | texto | se completa |
|---|---|---|
| mover | WASD para moverte, Mayús para correr, Espacio para saltar. | el jugador se aleja 5 m |
| gancho | Selecciona el gancho (1) y haz clic sobre los restos que flotan junto al barco. | `collectDebris` |
| comer | Elige la comida o la botella de agua en la barra rápida (números o rueda) y pulsa F o clic derecho. | `useItem` de comida/bebida |
| cuaderno | Abre la mochila con Tab y haz clic derecho sobre la hoja del cuaderno del Albatros (o F en la barra rápida). | `readDocument` o hojas ya leídas |
| almacen | Guarda lo que no necesites en el almacén (E sobre las estanterías). | mover objetos a un almacén |
| fabricar | En el banco de trabajo puedes fabricar herramientas: prueba con una caña. | cualquier fabricación |
| pescar | Con la caña, desde la borda: clic para lanzar y clic cuando pique. | `catchFish` |
| cocinar | Cocina el pescado en la cocina (necesita leña). | termina un trabajo de cocina |
| beber | Bebe del depósito de la bodega o rellena botellas allí. | `drinkFromTank` o `fillBottle` |
| dormir | Pulsa E sobre la cama: de noche, hasta el amanecer; de día, hasta que estés descansado. | `sleep` |
| construir | Pulsa B para el modo construcción: amplía el barco. | `placeModule` |
| mejorar | En el modo construcción (B), la herramienta Mejorar (U)…; añade «Ahora puedes pagar: …». Solo si hay una mejora pagable. | encargar una mejora, o una ya hecha |
| plantar | Construye un huerto y planta semillas: necesitan agua de los depósitos. | `plant` |
| timon | Sube al puente: en el timón decides el rumbo y respondes a los avistamientos. | `chooseRoute` o `eventChoice` |
| reparar | Las tormentas y averías dañan el barco: repara con martillo + kit o llave + pieza. | `repair` |

## 5. Guardado (`save.ts`) — sim-survival

- Ranuras: `auto`, `manual`, `manual2`, `manual3`. Clave `ciudad-flotante:save:<ranura>` con
  `{ meta: SaveSlotInfo, state }`. `list()` lee solo `meta`.
- `deserialize`: valida y **rellena campos ausentes** con los de `createNewGame` (fusión profunda),
  aplica migraciones por `version`. Errores claros si está dañado.
- Gestiona errores de cuota.
- Guardado automático (ranura `auto`, lo hace `Game`): al empezar cada día, cada 5 minutos reales de partida (sin contar la pausa) y, sin aviso, al ocultar o cerrar la página (`visibilitychange`/`pagehide`). Al recargar, cerrar la pestaña o publicar una versión nueva, el menú principal ofrece «Continuar». «Salir sin guardar» no escribe nada.
- Sin almacenamiento local (iframe de origen opaco, modo privado estricto), el menú principal avisa una vez; los guardados automáticos no se intentan y guardar a mano explica el motivo.

---

## 6. Energía y agua (`utilities.ts`) — sim-economy

- **Generador**: si está encendido y activo, quema combustible de su ranura (`fuelBurn` minutos;
  madera 40, bidón 360) cuando hay un déficit que las baterías no pueden cubrir o cuando estas bajan
  del 30 % (`GEN_RESTART_FRACTION`); entonces las llena del todo a plena potencia y para. Así las
  baterías guardan el sol del día para la noche y un generador más potente pasa menos horas en
  marcha. Produce 5 kW (×0,7 si condición < 50).
- **Panel solar**: 1,2 kW × luz diurna × (1 − 0,65·nubes) × factor de condición.
- La enfermería solo consume 0,3 kW con alguien en una camilla. Una batería averiada conserva su
  carga pero no carga ni descarga hasta repararla.
- **Demanda**: taller (1,5 kW, solo con cola; sin electricidad trabaja a mano, ver §7), potabilizadora (2 kW, si el agua no está llena),
  enfermería (0,3 kW), motor (4 kW, encendido y navegando), huerto interior con lámparas
  (0,15 kW por parcela creciendo, requiere `invernadero`).
- **Baterías**: 20 kWh cada una; cargan con el excedente y descargan (≤ 10 kW por batería).
- `satisfaction = min(1, (generación + descarga disponible) / demanda)`; `powered = satisfaction > 0,5`
  para cada consumidor activo y encendido. Las estaciones trabajan a velocidad × satisfaction.
- **Agua**: capacidad = depósitos (120 L) + colectores (20 L). Entradas: colector 8 L/h × lluvia
  (solo a cielo abierto), potabilizadora 4 L/h × satisfaction. Pérdidas: fuga 6 L/h, depósito
  dañado (< 50) 1 L/h. Consumo de huertos/habitantes lo restan sus sistemas. Límite 0..capacidad.
  Un habitante bebe unos 0,18 L/h: una potabilizadora básica da para unas 15–20 personas con sus
  huertos; con más tripulación hace falta la mejora (7 L/h), otra potabilizadora o lluvia.
- `togglePower` enciende/apaga generadores y consumidores.

## 7. Estaciones y cultivos (`stations.ts`) — sim-economy

- Estación por tipo: `banco_trabajo`→banco, `taller`→taller, `cocina`→cocina; `null`→mano.
- Pago de ingredientes: **inventario del jugador y luego almacenes y bandejas** (`payInventories`).
- `queueCraft`: consume al encolar, máximo 8 trabajos. La cocina avisa si no hay combustible.
- `tickStations`: el primer trabajo avanza `dt × velocidad` (banco siempre; taller con energía a
  velocidad × satisfacción y, sin ella, a mano al 25 % (`WORKSHOP_HAND_SPEED`, aviso informativo una
  sola vez): el plano del día 1 sirve desde que se construye y el generador lo hace ir 4 veces más rápido;
  cocina quemando combustible de su ranura). Al terminar, los productos van a la bandeja de la
  estación → si no caben, al almacén → si no, a una caja. Aviso "Pescado asado listo en la cocina".
- `cancelCraft` devuelve los ingredientes al jugador.
- Los encargos del jugador van delante de los de habitantes (`by: 'npc'`), que conservan su avance.
- **El minijuego decide (ronda 8).** Banco: lo que encarga el jugador NO avanza con el tiempo, solo con
  martillazos buenos (`hammerStrike(sim, id, good)`, espera `HAMMER_COOLDOWN_MIN` entre golpes). Cada
  pieza pide `hammerHitsFor(r)` = 3 a 7 golpes según su tiempo (tornillería 3, caña 4, kit 5, botiquín 6,
  abrigo 7); golpe bueno: `hits + 1` y `progress = hits / need × tiempo`; con el último sale ya. Golpe
  flojo: nada (sonido `herramienta_falla`). Sin golpes no se fabrica nunca: la pieza espera en la cola
  con su avance y el tiempo salta lo tuyo y sigue con lo de los gatitos. `stationSkill` 'martillo' trae
  `coolLeft`, `hits` y `need` mientras haya una pieza tuya; en `stationStatus().jobs` tus piezas del
  banco llevan `etaMin = null`, `hits` y `need` (estado «Esperando martillazos»). Guardados viejos: una
  pieza a medias pasa a golpes por su avance, hacia abajo (`job.hits`, opcional; SAVE_VERSION 1).
- Cocina: tu plato que se voltea (`flippable`: lo que se cocina para comer) se asa hasta el final de su
  ventana (`flipWindow`) y ahí espera, sin gastar leña, a la vuelta (`flipFood`); el tiempo sigue con lo
  de detrás. A tiempo: +15 % (`FLIP_BONUS`); tarde (`stationSkill` 'pasada'): vuelta sin adelanto.
  Mientras espera, su `etaMin` es null (sin cuenta atrás congelada) y no suma a la hora de lo de detrás.
  Lo de los gatitos y destilar agua van solos, como siempre.
- `waitsForPlayer(m, job)`: ¿ese trabajo espera al jugador (tu pieza del banco o tu plato sin vuelta)?
  El tiempo no lo mueve, así que quien lea la cola para decidir (los gatitos) debe saltarlo.
- Depuración (`src/game/debug.ts`): `cmd.martillar(n = 99, moduleId?)` da n golpes buenos respetando la
  espera; `cmd.voltear(moduleId?)` espera a la ventana y voltea. Las escenas los usan tras unos golpes
  reales con el ratón (`scripts/escenas/lib.mjs`: `encargar`, `martillar`, `voltear`, `echarLena`).
- Las cajas se dejan siempre en un punto transitable (`safeDropPoint`): nunca en un hueco de escalera,
  una rampa ni dentro de un mueble.
- **Huerto**: con luz (a cielo abierto: ritmo completo de día y 30 % de noche; interior: solo con
  `invernadero` y energía). Consume agua de la red (`waterPerHour`); sin agua acumula `dryHours`
  y muere al llegar a `dryHoursToDie`. Con plaga no crece. Madura con `growth ≥ 1`.
- `plant` (semilla del inventario del jugador), `harvest` (cosecha + semillas al jugador),
  `tendPlot` (retira plantas muertas o la plaga).

## 8. Construcción y reparación (`construction.ts`) — sim-economy

- `checkPlace` = `checkPlacement` + `missing` (coste contra `payInventories`). Si falta algo,
  `ok=false` y `reason = "Faltan: 3× Madera"`. Un huerto sin cielo abierto necesita el plano de
  lámparas de cultivo.
- Validación fina (`src/sim/reach.ts`): ninguna pieza puede dejar sin acceso una habitación, un mueble
  interactivo o una escalera que antes lo tenía (recorrido de la rejilla con el radio del jugador).
- `placeModule`: paga, crea la obra (`status='construction'`), `sim.shipChanged()`.
- Obras: `progreso += dt / buildTime × (1 + 0,75 × habitantes ayudando)`; el jugador con martillo
  (`helpBuild`) cuenta como ×2 mientras ayuda. Al terminar: activo, `shipChanged()`, diario.
- `checkDemolishModule` / `demolish`: reembolso 100 % si está en obra, 50 % si no; contenido +
  reembolso a una caja en el centro del módulo; libera camas; despierta al jugador si dormía ahí.
- Ampliación del casco: `HULL_EXPANSION` (plano `casco`, +2 celdas por proa, máx. 18). Coste base
  (60 de madera, 16 placas y 24 de tornillería: el gran proyecto de madera de la etapa avanzada)
  × (1 + ampliaciones hechas); `cancelExpansion` devuelve lo pagado.
- Al terminar o desmontar, jugador, habitantes y cajas mal situados pasan al punto transitable más
  cercano (nadie cae a la bodega al terminar una escalera).
- `checkDemolishModule` también informa del agua y la carga que se perderían (`losses`). Obra
  especial `ship.expansion`; `helpBuild(-1, …)` ayuda en ella.
- Desgaste: máquinas funcionando pierden 1 de condición cada 5 h según su carga; a 0 → averiadas ("Desgaste").
  Piden repuestos tras unas 25 h de funcionamiento: un gasto continuo de piezas y kits.
- Si falta el repuesto, el motivo dice dónde conseguirlo. La pieza mecánica también se improvisa en el
  banco de trabajo (más cara), así que una avería nunca bloquea su propia reparación.
- `repairInfo` / `repair`: máquinas (`def.machine`) → llave inglesa + pieza mecánica; estructuras →
  martillo + kit de reparación. Restaura condición 100, quita avería y fuga. No con fuego activo.

---

## 9. Restos, pesca y cubo (`debris.ts`) — sim-life

- Aparecen por delante de la proa (x ≈ proa + 60 m), a 3–26 m del costado, a razón de
  `región.debrisPerHour`; derivan hacia popa a `VISUAL_DRIFT × velocidad/6` (casi quietos si se
  está fondeado). Máx. 14. Botín tirado al aparecer (`DEBRIS_LOOT`). Se eliminan tras la popa.
- Equilibrio (ronda de pruebas 2): de 3 a 5 restos/h según la región (templadas 5, cementerio 5,
  sargazos/tormentas/faro 4,5, archipiélago 4, boreal 3,5, esperanza 3) y menos botín por pieza
  (tablones 1–3 de madera, restos 2–3 de chatarra, plástico de 1 en 1, red 1–3 de fibra, bidón con
  combustible el 40 %, barril el 8 %). La entrada media por hora baja un 30–40 % en madera, un
  17–30 % en chatarra, un 35–50 % en plástico y fibra y casi un 60 % en combustible.
- `collectDebris`: comprueba distancia generosa (≤ `HOOK_RANGE` + 6 m), da el botín (cajas si no
  cabe), estadística, tutorial. Las balsas con náufragos los suben a bordo.
- `fishBiteDelay`: 8–22 s ÷ `región.fishMult` (÷2,5 con banco de peces).
- `catchFish`: 85 % pescado (20 % dos), 6 % chatarra, 4 % tela, 3 % conserva, 2 % cuerda.
- `fillBucket`: cubo → cubo de agua de mar.

## 10. Eventos (`events.ts`) — sim-life

Director: cada 150–300 min tira dados con los pesos de la región (con enfriamientos por tipo y
condiciones previas). El día mínimo de cada tipo se cuenta en horas jugadas, así que la primera noche
no hay crisis; con el jugador dormido no hay avistamientos. Guion inicial garantizado:
- Día 1, 13:00 → **naufragio** con el primer plano pendiente (`BLUEPRINT_ORDER`).
- Día 2, 10:00 → **náufragos** (balsa con 1 superviviente).
- Día 3, 11:00 → **mercante**. Día 4, 10:00 → **isla**. Día 5, 16:00 → **naufragio** con el siguiente plano.
Los avistamientos del guion esperan a que el jugador despierte.

Tipos (todos con título, descripción, objetivos y entrada de diario; `worldEventStarted/Ended`):
1. **tormenta** — se crea cuando `weather.kind` pasa a tormenta. El daño escala con el tiempo jugado
   (× min(1,5; 0,5 + días/10)). La fase de daños dura como mucho 12 h (si vence, fracaso). Cada hora, cada módulo expuesto
   (cielo abierto o habitación en nivel ≥ 1) tiene 25 % × (ola/2,6) de perder 10–30 de condición;
   los depósitos pueden empezar a perder agua (30 %); un rayo puede incendiar un módulo del nivel
   superior (2 %/h). Al terminar: fase de daños hasta reparar lo que quede < 50 (o 12 h).
2. **naufragio** — avistamiento. Opciones en el timón: "Detenerse a rescatar (1 h)" → fondeo 60 min
   y 5–8 restos ricos alrededor (cofre con plano en el guion; 15 % al azar) / "Seguir rumbo". Caduca en
   120 min. El rescate dura lo que el fondeo: al levar anclas se cierra con un único aviso, «Levamos anclas y dejamos atrás el pecio… (rescatados n de m restos)». Al rescatarlo todo se leva el ancla en el acto.
3. **isla** — avistamiento. "Fondear y enviar una expedición (3 h)" (requiere un habitante
   disponible) → 1–2 habitantes fuera; al volver: madera, fruta, fibra, semillas, 25 % plano,
   15 % nuevo habitante, 10 % herido. Alternativa: seguir rumbo.
4. **náufragos** — balsa (`debris` 'balsa') con 1–2 supervivientes; objetivo "Lanza el gancho a la
   balsa". "Echar el ancla (45 min)" hace que remen hasta ≤ 15 m de la borda. Si pasa de largo: fracaso.
5. **avería** — una máquina activa se avería (llave + pieza). Sin máquinas: un daño estructural (35).
   Nunca el taller, la única fuente de energía ni el banco sin repuesto a bordo. Objetivos por pasos;
   a las 24 h el mecánico hace un apaño (máquina al 40 %, fracaso parcial).
6. **incendio** — en la cocina (si tiene fuego), el generador (si funciona) u otra habitación.
   Empieza al 40 %, crece 9/h, quema condición y contenido, se propaga a vecinos si > 60. El jugador
   apaga −35 por cubo; los habitantes (máx. 2) −20 por cubo que llenan en la borda, o 0,8/min sin cubo.
7. **banco de peces** — 120 min de pesca rápida.
8. **mercante** — barco junto al costado 120 min; 4 ofertas de `TRADE_OFFERS` (cada una una vez).
9. **plaga** — 1–3 parcelas con plaga; si no se retira en 24 h, mueren.
10. **fuga** — un depósito pierde agua hasta repararlo.
11. **enfermedad** — un habitante enferma; solo se cura con tratamiento (botiquín, enfermería ~4 h o
    guardar cama ~12 h). Pierde 2,5 de salud/h (1/h en cama) y puede contagiar (3 %/h). Fracaso si muere
    o baja de 40 de salud.
12. **discusión** — dos habitantes con ánimo < 45 discuten; hablar con uno para mediar.
13. **estructura** — plataforma/faro misterioso (desde el día 6): expedición de 2 h con componentes y
    plano al 50 %.

Además: la tormenta lanza golpes de mar (6–12 de daño al jugador en cubierta abierta, heridas a
habitantes a la intemperie); la avería estructural pierde 0,8 de condición por hora y metro de ola
hasta repararse; una discusión resta 3 de ánimo al resto; el director reduce a ×0,35 el peso del
último tipo de evento para dar variedad.

`eventChoice`, `trade`, `extinguish` (requiere cubo de agua de mar; lo devuelve vacío).

## 11. Habitantes (`npc.ts`) — sim-life

- Necesidades: hambre −5/h (× rasgo), sed −7/h, energía −4,5/h; dormir +14/h en cama (+1 por punto de confort por encima de 3, hasta +4, como el jugador) / +8 (suelo).
  Salud −6/h con hambre o sed a 0, −2/h enfermos. Mueren a 0 (diario, ánimo −20 al resto).
- Ánimo tiende (4/h) a `60 + rasgo + cama (camarote +10, dormitorio +4, sin cama −15) + comida
  cocinada reciente (+8) + comedor (+5) − tormenta (10 × miedo) − hambre/sed < 30 (−15 c/u)
  − enfermo/herido (−10) + charla reciente (+5)`.
- Prioridades (se reevalúan cada ~10 min o al acabar la tarea):
  1. expedición; 2. incendio (van a apagarlo: −5/min cada uno); 3. tormenta y a la intemperie →
  a cubierto; 4. dormir (22–6 h, o energía < 15) en su cama (sin cama, en un interior);
  5. comer (hambre < 40, o en las comidas 8/14/20 h con < 75): toman comida de los almacenes
  (guiso > sopa > asado > conserva > fruta > hortaliza > crudo) y comen en una mesa 20 min;
  6. beber (sed < 45) en un depósito (1 L); 7. trabajar (8–20 h) según el puesto;
  8. ocio: pasear por cubierta, charlar (bocadillos), sentarse.
- Puestos: **cocinero** (cocina con lo que hay en los almacenes y repone leña), **jardinero**
  (siembra, cosecha, retira plagas), **mecánico** (repara con repuestos del almacén, recarga el
  generador —de día cuando le quedan < 90 min; desde las 16 h lo deja lleno hasta la próxima jornada;
  de noche se levanta si va a apagarse con consumidores encendidos; prefiere bidones y deja la madera al
  fogón—, ayuda en obras), **pescador** (pesca desde la borda, 1 pez/45–75 min), **recolector**
  (gancho: rescata el resto más cercano cada 20–40 min), **libre** (ayuda en obras / ocio).
  Los habitantes pagan con los **almacenes**, nunca con el inventario del jugador.
- Movimiento: rutas con `sim.nav.findPath`, 1,4 m/min de juego; `yaw = atan2(−dx, −dz)`. Cada habitante se despierta con un desfase propio de 0–25 min y, si en un paso ya se han buscado 4 rutas, las decisiones que no corren prisa esperan al siguiente.
- Camas: asignación automática a camas libres (camarote primero).
- Diálogo (`talkTo`): saludo según ánimo, qué hace, quejas (hambre, sin cama, enfermo), petición.
  Opciones: mediar, curar (botiquín), cambiar de puesto (`setRole`), dar objeto (`giveItem`).
- Nuevos habitantes (`spawnSurvivor`): nombre libre de `NPC_NAMES`, rasgo y aspecto aleatorios.
- Prioridades vitales: si están agotados pero tienen sed o hambre urgentes y algo con qué saciarlas,
  primero beben o comen. Solo usan fuentes alcanzables: si no llegan a la comida preferida pasan a la
  siguiente, y la queja dice «No llego…». Quien cocina trabaja a un lado del fogón y deja sitio al
  jugador. Rasgo y puesto concuerdan con el género del nombre.
- Supervivencia autónoma: pescan de relleno si quedan menos de 3 raciones por habitante (también
  fuera de horario si hay escasez); asan el pescado crudo en el fogón antes de comerlo; si los
  depósitos se secan, llenan un cubo en la borda y destilan en la cocina (fabrican el cubo si falta);
  comen y beben de las cajas sueltas y las ordenan en el almacén; con los almacenes llenos dejan de
  pescar y de rescatar y lo avisan.
- Balsas: el habitante despierto más cercano da la voz de alarma; si la balsa se escapa, la rescata
  el recolector, quien no tiene puesto o un habitante valiente.
- Salud: aviso en el diario cuando alguien está grave (< 35); la enfermedad solo se cura con
  tratamiento (ver §10); regeneración 2/h (×1,5 dormido; en la camilla de una enfermería con energía, ×3 × su healMult, como el jugador: `healingBedMults`). Los factores del ánimo son consultables
  (`npcMoodFactors`) y el diálogo explica lo que más pesa.

---

## 12. Presentación

### Mundo (`Renderer`) — render-world
Océano low-poly con olas de Gerstner (la misma función en CPU para `waterHeight`), espuma en
crestas, estela, desplazamiento según la velocidad; cielo con gradiente por hora y región, sol,
luna, estrellas, nubes low-poly; niebla; lluvia y relámpagos; balanceo del barco (`shipRoot`)
según el oleaje; avistamientos (naufragio, isla, mercante, estructura); calidad baja/media/alta.
Puerto Esperanza (`harbor.ts`, `harborModels.ts`, `glow.ts`, `celebration.ts`):
- **Aproximación:** con rumbo 'esperanza' y 40 millas o menos para el final de la región, la gran luz verde asoma en el horizonte (≈ 2,5 km, casi por la proa). En la bocana esperan una boya roja a babor y una verde a estribor.
- **El puerto:**
  - Pantalanes iluminados a ambos lados de un canal de 90 m.
  - Grupos de barcos-hogar amarrados, con pasarelas, casitas de colores, huertos colgantes y farolillos.
  - La torre de la luz verde en su islote, con el muelle principal y el Albatros amarrado.
  - Botes que van y vienen por el canal, y gaviotas.
  - De noche, mil luces cálidas con su reflejo.
- **Colocación:** todo se sitúa con el estado del viaje (26 m de agua por milla) y es determinista.
- **Celebración:** al llegar (`story.arrived` pasa a true), unos 80 s de fuegos artificiales y una suelta de farolillos. La primera noche (21–23 h) el puerto repite la fiesta. `renderer.onFirework` avisa de cada estallido (sonido 'fuego_artificial').
- **Mercado:** en el puerto, los mercantes son el mercado flotante del muelle.

Calidad: el antialias depende del contexto WebGL; `renderer.needsReloadFor(q)` avisa de que hay que recargar.

### Barco (`ShipView`, `NpcView`, `PlayerAvatar`, `DebrisView`) — render-ship
Casco procedural con proa y popa, cubiertas de tablones, paredes con puertas y ventanas,
barandillas, escaleras, techos, todos los props, plantas según crecimiento, fuego, humo de
averías, obras con andamios, cajas sueltas, luces interiores nocturnas (pool de luces),
resaltado del objetivo y vista en corte. Personajes low-poly animados con bocadillos.
- Reconstrucción incremental: firma por nivel y por columna de celdas (`chunkOfX`). Solo se rehace lo que cambia; si son varios niveles, se reparten entre frames (`rebuildBudgetMs`). Estructura y muebles van en mallas separadas. Los daños solo oscurecen colores (etiqueta de módulo por vértice), sin reconstruir.
- Niveles de mejora visibles en cada mueble (`propModel(kind, dims, tier, moduleType)`), con placa de latón II/III y altillo del almacén (`ship/tiers.ts`). Las mejoras en obras (`module.upgrade`) muestran andamio o caballete y un cartel con el nivel destino y su barra de progreso.
- Módulos especializados: sofá, mesa de juegos con taburetes y quinqué, estantería de libros (con estufa en el nivel 2), ahumadero (humo y brasas mientras ahúma), vivero (agua, peces y burbujas con energía), grúa articulada (`craneView`: gira hacia `prodTarget` sin cruzar habitaciones, lanza el gancho e iza la red) y radar (antena que gira en marcha; la del mástil del puente, también).
- Habitantes en la sala común: juegan a las cartas en su taburete (`anim 'jugar'`) y leen en el sofá (`read`).

### Control e interacción — game-player
Primera persona por defecto (V cambia a tercera), carrera, salto, cabeceo suave; E interactúa
(paneles, dormir, hablar), clic usa la herramienta (gancho, caña, cubo, martillo), R repara,
clic derecho o F usa el consumible seleccionado. Modelo en mano en primera persona.
- **Sensaciones:**
  - Carteles flotantes «+N objeto» y «+N necesidad» (tools/popups.ts).
  - Sacudida de cámara por impacto (`TOOL_SHAKE`, `PlayerController.shake`) y muelle del aterrizaje con rebote.
  - Margen de salto de 0,1 s (`COYOTE_TIME`) y pausa de impacto de 0,06 s en los martillazos (`HIT_STOP`).
  - «!» sobre el corcho en la picada, saltito al sacar un objeto y gesto de reposo de la zarpa.
  - El ajuste `cameraMotion` (0..1) escala balanceo, rebote y sacudidas.
- **Habilidad (src/game/tools/minigame.ts; la simulación no cambia):**
  - Pelea con el pez (`ReelGame`): mantener el clic tira y soltarlo afloja. Arriba del todo se rompe el sedal; si se acaba el tiempo, el pez se escapa.
  - Una pelea perfecta da otra tirada de `sim.catchFish` y suma a la racha. Sin clic en la picada, todo funciona como antes.
  - La viveza del pez sube con los días y el tamaño: 0,08 + 0,04 por día (hasta 0,32 más) + 0,45 × tamaño.
  - Gancho: una diana verde o roja marca dónde cae el garfio. Barril, cofre y balsa se recogen en 2,1 s sin tirones, y cada tirón a tiempo adelanta 0,42 s.

### Interfaz — ui
HUD discreto, barra rápida, avisos, paneles de inventario/fabricación/diario/estado del barco,
estaciones, almacenes, cajas, habitantes, timón (rumbo y avistamientos), comercio, menús principal,
de pausa y de muerte, ajustes, tutorial no intrusivo, iconos SVG propios.
Interfaz de videojuego (olas 1 y 2): materiales físicos (madera, latón, papel, lona, corcho),
letra Fredoka, contornos azul tinta, entradas con muelle y cursor de zarpa (`theme.css`, `*-game.css`).
- **Paneles acoplados** a la derecha (≥ 1000 px; centrados si la ventana es más estrecha):
  - Teclado: flechas/WASD mueven un aro de latón entre ranuras, recetas y botones; Intro/Espacio aceptan; Q/E cambian de lengüeta; Esc cierra.
  - Con el panel abierto, los rótulos («Día N», «¡Encargo cumplido!»), los avisos y lo recogido pasan a una columna bajo el reloj, en el 40 % izquierdo (`.hud-side`). Las fichas de sucesos y encargos se esconden hasta cerrarlo.
  - Con un panel, un solo aviso: el peligro más reciente, si lo hay.
  - Con un menú, la pausa, la portada o la intro delante, los avisos que no son de peligro esperan sin caducar. «Partida guardada» desde el menú no se repite al volver.
- **Carril único de avisos** (`src/ui/lane.ts`, ola 2): prioridad peligro > aviso > logro/encargo > información.
  - Dos a la vista como mucho (uno con un panel). Lo que no cabe espera en cola: la información, 6 s; los logros, 12 s; el peligro, siempre.
  - Uno más importante desplaza al menos importante (vuelve a la cola si apenas se había visto). Los repetidos se agrupan con «×N», también en la cola.
  - `ui.holdToasts(segundos)` congela el carril durante un «momento» (cámara, tarjeta de un pez): solo pasa el peligro y nada caduca; `holdToasts(0)` lo suelta.
  - Lo recogido se agrupa: el mismo objeto suma; objetos distintos seguidos (< 1,2 s) comparten fila (hasta 3 iconos).
  - Un trabajo terminado en el banco, el taller, la cocina o el ahumadero salta a la vista en grande (`.hud-reveal`: icono con rayos, «¡Martillo!» y dónde está), no como aviso.
- **HUD sin cuadro de mandos** (`hud-game.css`): las necesidades se esconden llenas y aparecen por debajo del 60 % o 3,5 s tras un cambio brusco; sin números (están en el título); el icono tiembla si está baja. Con un panel abierto se apartan.
- **Aviso de acción:** con la caña, el gancho o el cubo apuntando (o pescando) va abajo, por encima de la barra, y deja libre el retículo y el corcho (`.hud-prompt.aim`).
- **Tutorial:** sin contador; calla con el carril congelado, con un peligro a la vista o durante un suceso de peligro o aviso.
- **Leyendas de teclas** (paneles y modo construcción): solo las 6 primeras veces que se abre un panel (4 en construcción). Después, un botón «?» (o la tecla ?) en el panel y H en construcción las enseñan. Se guarda en `localStorage`.
- **Mantener pulsado** una ranura mueve de una en una (sustituye a Ctrl+clic; Ctrl y Mayús siguen funcionando sin anunciarse). Arrastrar lleva una pila a otra ranura.
- **Estaciones en vista rápida** (`panels/station.ts`, `station-game.css`): panel estrecho (≤ 580 px), carrusel de recetas, la elegida con lo que pide y un único botón grande. Lo que está en marcha y lo terminado van en tiras de una línea; cola, nivel, eficiencia y el fogón completo, en el pliegue «Más». Sin madera en la mochila: «Tu mochila no tiene madera».
- **Diario manuscrito** (`panels/inventory.ts`): entradas por día con la hora del barco («Día 1» · 07:00), sucesos como notas adhesivas y sellos de tinta solo de lo conseguido (`diaryStamps`).
- **Foco de cámara** (`src/game/tools/focus.ts`): al abrir un panel ligado al mundo, la cámara deja el objeto en el 40 % izquierdo.
  - Estaciones: se encuadra el mueble al que se mira (fogón o despensa), desde su frente y girando como mucho 40° hacia el jugador.
  - Habitantes: primer plano en tres cuartos. Inventario: de frente a tu gatito.
  - Nunca atraviesa paredes ni techos.
  - Con `cameraMotion` = 0 no hay deslizamiento: el corte se hace tras un parpadeo de ~0,2 s (transición 'parpadeo').
- **E sobre un mueble con un gatito delante** (en su sitio de uso): manda el mueble si la mira lo alcanza a menos de `NPC_SHIELD` = 1,6 m por detrás del gatito. Para hablarle, se le mira a la cabeza.
- **Diálogo de RPG y ficha** (`panels/npc.ts`):
  - Texto letra a letra con voz de gatito (`voz_gato` con pitch).
  - Opciones numeradas 1–9 y cursor; «Dar objeto» abre la mochila.
  - Ficha de tripulante con puesto y relaciones.
  - Esc da un paso atrás: cierra «Dar objeto» o la ficha antes que la charla.
- **Carta náutica** (`panels/helm.ts`): pergamino con regiones, ruta e instrumentos de latón; flechas + Intro eligen rumbo.
- **Portada, menús, intro y transiciones** (`menus.ts`, `intro.ts`, `transition.ts`):
  - Tableros de madera con hoja cosida y opciones con zarpa.
  - Iris de gatito, fundido, sueño (con nana), amanecer y parpadeo.
  - La intro acaba con el logotipo y una fanfarria corta (`logo_fanfarria`).
  - Ola 2 (`src/ui/stage.ts`): la intro fuerza el tiempo (tormenta que amaina, nublado y vuelta al real) y lo restaura al acabar o saltarla. En «unos gatitos sin hogar» la tripulación posa en corro de cara a la cámara y vuelve luego a lo suyo. Cierra con el cuaderno en las zarpas.
  - La portada encuadra a la tripulación en cubierta (posan mientras se ve la portada). «Continuar» va primero si hay partida.
  - La llegada a Puerto Esperanza y el lector de hojas usan el mismo tablero y la misma hoja cosida.
- **Comida a mano:** lo que se coge de una bandeja va a la barra rápida si es comida o bebida. Si la barra está llena, cede un material a la mochila.
- **F o clic derecho durante un trago** se guardan y se toman al acabar.
- **Sonidos con tono:** `ui_hover` sube 1 + 0,03·puesto al recorrer una lista (`src/ui/pitch.ts`). `ui_tab` va a 1,06 hacia delante y a 1 hacia atrás.

### Construcción — build-mode
- **Vista:** exterior orbital, que se reencuadra al redimensionar la ventana o ampliar el casco conservando el zoom elegido. Selector de nivel con corte.
- **Paleta:** costes, estadísticas, bloqueos y nivel máximo de mejora.
- **Fantasma:** validación con su motivo y una pista, en un cartelito de madera junto a la pieza (ola 2). En la grúa, las celdas del borde salen en verde y se dibuja el arco de su alcance sobre el agua.
- **Rotación (R).**
- **Herramienta Mejorar (U):** lista de módulos mejorables y ficha con efectos, coste y tiempo. Pide confirmación y muestra el progreso. Cancelar devuelve todo lo pagado.
- **Demolición con confirmación:** reembolso, contenido y pérdidas de agua o carga.
- **Ampliación del casco** con su coste escalado.
- **Barra con miniaturas 3D** (`src/build/thumbs.ts`): cada módulo se pinta una vez como un diorama, poco a poco y con su propio contexto WebGL. Sin WebGL, el icono de siempre.
- **Ficha flotante** sobre la pieza elegida con el detalle; la barra solo lleva nombre corto, coste, candado y plano que falta.
- **Corte de niveles:** los superiores al elegido se ocultan en la vista.
- **Partículas `Burst`** (ghost.ts): serrín y polvo al colocar; tablas y polvo al desmontar.

### Audio — audio
Ambiente de mar, viento, lluvia, truenos, crujidos, efectos de herramientas y UI; procedural.
- **Fuentes continuas del barco:**
  - Generador, motor, potabilizadora, torno, fogón e incendios.
  - Grúa: suena distinta al izar, al lanzar y al recoger cable.
  - Radar: ping suave en cada barrido.
  - Vivero: aireadores, que callan con la bandeja llena.
  - Ahumadero, mientras tiene encargos.
  - Sala común: murmullo con dos o más despiertos; la estufa del nivel 2 arde siempre.
- **Radio y radar:** los avisos «Radio: …» y «El radar detecta/marca…» suenan por el altavoz del radar.
- **Llegada a Puerto Esperanza** (evento 'llegada' o `story.arrived`): una música breve que suena una sola vez y sustituye a la fanfarria y a la sirena del mercado del muelle.
- **Ambiente de la región esperanza:** el muelle (más gente de día y en la fiesta), las campanas del puerto, las boyas y las gaviotas.
- **Banda sonora adaptativa** (`music.ts`, `musicSynth.ts`, `musicPlayer.ts`; ola 1):
  - Leitmotiv propio: vals de 16 compases en mayor con el gancho sol–MI. Todos los temas salen de él.
  - Temas: título (menú), día (90 bpm, ukelele y marimba), noche (caja de música y arpa), construcción (pizzicato) y peligro (re menor, con tormenta o fuego).
  - Cortinillas: encargo cumplido (sustituye a la fanfarria), avistamiento, nuevo habitante y amanecer.
  - Piezas de 1–2 min con silencios de 30–90 s. Título, construcción y peligro entran ya.
  - Fundido cruzado al cambiar de estado. Calla con la música de la llegada.
  - Ducking bajo `voz_gato`, `voz`, avisos importantes y el panel de un habitante. En pausa suena más baja y apagada.
  - `settings.musicVolume` (0 = ninguna voz) se lee en cada frame.
  - Notas prerenderizadas en JS y cacheadas (un búfer y una ganancia por nota), con lookahead y reverb de convolución.
  - Depuración: `audio().musica`, `audioMusic('dia' | 'encargo'…)` y `audioTest({ music: true })`.

### Efectos de sonido por bus (`sfx`)
- Simulación: interruptor, encargo, fabricar, fabricado, cocinado, plantar, cosechar, cuidar,
  obra_iniciada, obra_terminada, demoler, reparar, averia, trueno, comer, beber, curar, plano,
  equipar, dormir, despertar, desmayo, soltar, llenar.
- Jugador: paso, salto, aterrizar, aterrizar_fuerte, gancho_impulso, gancho, chapoteo,
  chapoteo_corcho, mordisqueo, tirar_cabo, recoger, cana, picada, carrete, escapado, martillo, llave, agua_fuego.
  `toolUsed.tool` ∈ gancho | cana | cubo | cubo_agua | martillo | llave.
- Interfaz y construcción: ui_abrir, ui_cerrar, ui_clic, ui_click, ui_error, ui_mover; y desde la ola 1 ui_hover (≤ 1 cada 70 ms), ui_tab, ui_ok, ui_pop, ui_swoosh y voz_gato (sílaba de maullido; `pitch` opcional en el evento, ≤ 1 cada 55 ms). Todos aceptan `pitch`. Los `ui_*` desconocidos caen en el más parecido.

---
- Ronda 2: `mejora_terminada`, `pagina` y `fuego_artificial` (con x, y, z: retardo de distancia/343 s y menos agudos lejos). Sonidos propios del audio: `grua_lanzar`, `grua_saca`, `radio`, `radar_contacto`, `llegada`, `campana_puerto`, `campana_boya` y `cartas`. tests/audio.test.ts recorre src y falla si un sfx emitido no tiene receta.

## 13. Mejoras de instalaciones (GDD §7)

- Cada módulo mejorable tiene niveles (`ModuleDef.upgrades`, hasta nivel 3) con coste, tiempo de obra
  y efectos (`ModuleEffects`): capacidades (`storageSlots`, `waterCapacity`, `batteryKWh`…),
  producciones (`waterGen`, `powerGen`), confort y multiplicadores (`workSpeed`, `fuelEfficiency`,
  `growthMult`, `waterUseMult`, `healMult`, `wearMult`).
- Todos los sistemas leen los valores efectivos con `moduleStat` / `moduleMult` (`src/sim/moduleStats.ts`).
- La mejora se encarga en el modo construcción (herramienta Mejorar, U): se paga al empezar, el módulo
  sigue funcionando con su nivel actual mientras dura la obra (`module.upgrade`), los habitantes libres
  y el martillo del jugador ayudan, y al terminar sube `module.tier` (inventarios ampliados).

| Módulo | Nivel 2 | Nivel 3 |
|---|---|---|
| Almacén | 32 huecos | 48 huecos (Plano: Ampliación del casco) |
| Depósito | 220 L | 340 L (Plano: Potabilizadora) |
| Generador | 8 kW, combustible ×1,3 | 11 kW, ×1,6 (4 piezas y 5 componentes) |
| Huerto | agua ×0,6, crecimiento ×1,2 | crecimiento ×1,5 (Plano: Lámparas de cultivo) |
| Cocina | ×1,5 velocidad y leña, 18 huecos | — |
| Taller | ×1,6 velocidad, desgaste ×0,7 | — |
| Banco | ×1,5 velocidad, 10 huecos | — |
| Camarote / dormitorio / comedor / sala común | más confort | — |
| Colector | 12 L/h con lluvia (8 el básico), 35 L | — |
| Potabilizadora | 7 L/h (4 la básica), desgaste ×0,7 | — |
| Batería / panel | 40 kWh (20) / 1,8 kW (1,2) | — |
| Enfermería, motor, ahumadero, vivero, grúa | una mejora cada uno | — |

- Costes (ronda de pruebas 2): el nivel 2 cuesta al menos lo que el módulo (en valor de materiales) y
  tarda al menos su obra; el nivel 3, al menos 1,5 veces el nivel 2 y pide un plano o piezas del
  taller. Así las mejoras llegan escalonadas con la exploración. El camarote acogedor (2 de tela y 10
  de madera) se paga con lo del almacén inicial aunque la primera obra sea un camarote, un colector o un
  comedor, para presentar la herramienta el primer día.
- Confort: el del dormitorio con taquillas (3) no pasa del de una cama básica, así que no da más
  descanso, solo ánimo; el comedor no añade sillas; la estufa de la sala común es de adorno (no
  calienta: `warmthEnvironment` solo cuenta la cocina encendida).

- Precisiones de las mejoras (§13): la obra de mejora se pausa mientras el módulo arde. Cancelarla devuelve el 100 % al jugador (si no cabe, en una caja a sus pies). Al desmontar se recupera el 50 % de las mejoras terminadas y el 100 % de la que esté en obras. Los habitantes ayudan en las mejoras igual que en las obras.
- Energía (§6): `fuelMinutes` da los minutos de funcionamiento según la eficiencia (`runOnFuel`). La grúa consume 0,4 kW y el radar 0,3 kW mientras estén encendidos y operativos (`isGruaReady`, `gruaWorkRate`, `isRadarActive`).
- Camas y enfermería: una cama en una habitación con más confort que un camarote básico (3) repone +1 de energía por hora por cada punto de más, hasta +4. El camarote acogedor da 17/h y el HUD muestra «Cama acogedora». La enfermería equipada multiplica la curación por su healMult (×1,5).
- Viaje: con un radar en marcha, el barómetro avisa de la tormenta 3 h antes. El motor mejorado da +5 nudos.
- Guardado: las partidas sin `story` (anteriores a la ronda 2) se migran con tier=1, upgrade=null, relations={}, la historia por defecto y la hoja 1 a bordo, con su entrada en el diario. En las partidas actuales esos campos se validan; si faltan, se dejan ausentes. SAVE_VERSION no cambia.

## 14. Módulos especializados (GDD §13, prioridad futura)

- **Sala común** (vivienda): confort 4; los habitantes pasan allí su ocio y mejora su ánimo y su
  relación.
- **Ahumadero** (cubierta, cielo abierto): receta «Ahumar pescado» (3 crudos + 1 madera → 3 ahumados
  en 60 min; 37,5 con el tiro doble). El ahumado da 34 de hambre (el asado, 30) y −2 de sed, no hay
  que cocinarlo, se apila de 20 en 20 y trabaja solo, sin fogón que vigilar ni leña de la cocina. A
  cambio gasta más leña por pescado (0,33 frente a 0,2) y no cuenta como comida caliente. No hay
  caducidad de la comida: ningún texto promete que «aguanta».
- **Vivero de peces** (plano de acuicultura): con energía produce pescado en su bandeja cada 150 min.
- **Grúa de rescate** (plano, junto a la borda): con energía rescata sola el resto más cercano de su
  costado a ≤ 30 m unos 28 min por pieza (25 recogiendo cable + 3 de enganche; también balsas de
  náufragos). Automatización.
- **Radar y radio** (plano, cubierta superior): con energía, avistamientos antes y durante más tiempo,
  aviso de tormenta 3 h antes y mensajes de radio de otros barcos en el diario (sin repetir frase en 3 días; los precios anunciados no caducan y los trae el próximo mercante, como mucho dos a la vez).

## 15. Hilo narrativo: el cuaderno del Albatros (GDD §13: misterios del mundo)

- **Las páginas:** siete, del cuaderno de la capitana Elena Duarte (`src/data/story.ts`).
  - La primera está en la mochila al empezar (la encontraste en la carta náutica).
  - Las demás aparecen en cofres de naufragio, estructuras, expediciones, mercantes y cofres a la deriva, preferentemente en su región y en orden.
  - Los cofres a la deriva solo salen de día y con el jugador despierto: aparecen más lejos por la proa, pegados al costado y con aviso.
  - Tras aparecer una página, ninguna otra en 24 h. Si se pierde sin llegar a bordo (el cofre pasa de largo, el pecio queda atrás, el mercante se va sin venderla), no gasta ese enfriamiento ni reinicia la sequía.
- **El rumbo:** leer una página (F o clic derecho) la guarda en el Cuaderno del Diario. Con cinco se conoce el rumbo a **Puerto Esperanza** (el rumbo de la capitana).
  - Se puede fijar en el timón cuando se quiera, y además se ofrece al final de cualquier región.
  - Si el jugador dormía al final de la región, el barco sigue en ella hasta que despierta y decide (media hora despierto, como mucho 14 h).
  - Si se entra de noche o dormido, el barco fondea en la bocana y la llegada es al amanecer.
- **La llegada** (con texto según la hora):
  - Celebración, dos habitantes nuevos y un gran mercado.
  - Pantalla de llegada con el epílogo y las estadísticas de la travesía, tomadas de la instantánea guardada al llegar (`story.arrival`).
  - El barco cruza el fondeadero (unas 140 millas, cerca de un día) y después sigue navegando.

## 16. Relaciones entre habitantes (GDD §13)

- **Afinidad** −100..100 por pareja (`npc.relations`). La ficha del habitante las muestra.
- **Química** de cada pareja (`npcChemistry`, −1..1): sus caracteres (como gruñón–hablador o madrugador–dormilón) más algo personal y fijo.
- **Qué la mueve:**
  - Charlar la sube, más si congenian. De mal humor, si chocan o si ya hay roces, la baja (−4..−8).
  - Compartir mesa y sala común acerca hasta «se llevan bien» (tope 30 y 40; la sala, como mucho una vez cada 8 h por pareja), o deja roces (−3) si no congenian. Con roces, ni la mesa ni la sala acercan.
  - Apagar un fuego juntos une (+6). Discutir la baja (−15).
  - Cuanto más alta (o baja) está, menos se mueve.
  - Sin trato se enfría 1 punto al día (los roces, 0,5).
- **Amistad** (≥ 40): ánimo al estar juntos y más pena si el otro muere.
- **Rivalidad** (≤ −40): ánimo negativo y más discusiones entre esos dos.

## 17. Interfaces nuevas de la ronda de contenido 2 (para interfaz, render, construcción y audio)

Implementado en la simulación y probado. Las áreas de presentación deben conectarlo así.

**Interfaz (c2-ui)**
- `src/ui/icons.ts`: el tipo de evento nuevo `'llegada'` necesita glifo en EVENT_GLYPH (p. ej. `llegada: 'anchor'`).
- Hojas del cuaderno (categoría `'documento'`): en `useVerb` (model.ts), `if (def.category === 'documento') return 'Leer';` antes de `def.consume`. El botón de la mochila usa el glifo `'book'` para planos y documentos. `sim.useItem(slot)` ya lee y archiva la hoja.
- Diario: sección «Cuaderno del Albatros» con `storyStatus(sim)` de `src/sim/actions.ts`. Muestra `summary`; las hojas leídas como `Pág. N · «title»` con `text` (párrafos separados por `\n\n`); las que faltan como `Pág. N · ¿?` con `hint`. Con `revealed && !arrived`, destacar «Rumbo de la capitana: elígelo en el timón».
- Timón: si `opt.captain`, mostrar la insignia `CAPTAIN_COURSE_LABEL` de `src/sim/voyage.ts`. Situar `'esperanza'` en CHART_POS y unirla a la región actual cuando `captainCourseOpen(sim)` sea cierto. Con `barometer().radar`, mostrar `baro.text` en el barómetro del timón y del HUD.
- `widgets.ts`: añadir `'U'` a KEY_LETTERS (herramienta Mejorar).
- Pantalla de final: abrirla con `bus.on('worldEventStarted')` cuando `e.type === 'llegada'`, o al pasar `state.story.arrived` a true. Se rellena con `sim.arrivalSummary()`: title, paragraphs[], epilogue, day, daysAtSea, miles, pagesRead/pagesTotal, crew[], newcomers[], modules, debris, fish, crafted (estadísticas al llegar) y marketEventId. Todo sale de la instantánea de la llegada salvo marketEventId. El botón «Ir al mercado» abre `{ kind: 'trade', eventId: marketEventId }` (un evento 'mercante' normal).
- Ficha del habitante: `sim.npcRelations(npcId)` devuelve `[{id, name, value, label}]`, de mejor a peor.
- Panel de la grúa: `sim.gruaStatus(moduleId)` devuelve status (texto), phase, progress, etaMin, range, inRange y origin. La bandeja es `module.inventory`.
- Vivero: `viveroStatus` (stations.ts) da el avance; el avance de las máquinas automáticas se guarda en `module.prodProgress` y `module.prodTarget`.
- Mejoras: `sim.checkUpgrade(id)`, `sim.startUpgrade(id)`, `sim.cancelUpgrade(id)`. `constructionStatus(id)` describe una mejora en obras con `toTier`. Para los nombres, usar `moduleDisplayName(m)` (moduleStats.ts).
- Los mensajes de radio llegan al diario empezando por «Radio:».
- El aviso compacto con un panel abierto corta los mensajes de más de unos 95 caracteres: conviene que se lean enteros (dos líneas).

**Render del barco (c2-render-ship)**
- Sofá: plazas con `SOFA_SEATS = [-0.55, 0.55]` y `SOFA_SEAT_FORWARD = 0.1` (de npc.ts). Para cada prop `'sofa'` y cada `off`:
  `u = p.u + off·cos(p.rot) − F·sin(p.rot)` y `v = p.v − off·sin(p.rot) − F·cos(p.rot)`; después `localToShip(m, u, v, width)` y `yaw = localYaw(m.rot, p.rot)`.
- Pose de cartas: con `task.data.anim === 'jugar'`, mirando a `task.data.faceYaw`. Con `task.data.read === true`, un libro en la mano.
- Grúa: `gruaTarget(sim, moduleId)` (debris.ts) devuelve `{debrisId, kind, pos:{x,z}, progress}` mientras engancha. Con `gruaStatus(...).phase === 'izando'` sube la carga; `origin` es la punta de la pluma.

**Construcción (c2-build)**
- La herramienta Mejorar va en la tecla U y valida con `sim.checkUpgrade`. Un módulo en mejora sigue en uso.
- El martillo sobre un módulo en mejora ayuda a la obra (Interaction.ts):
  - Con un mueble interactivo (cama, camilla, estación), se ayuda con clic del martillo sobre él, y la E conserva su uso.
  - Sin ninguno (sala común, comedor), la propia sala es el objetivo (`scanFocus`, foco 'site', aviso «Mejora: …»), y también vale mantener E.

**Audio (c2-audio)**
- `'fuego_artificial'` (con x, y, z): cada estallido de los fuegos de la llegada, de 1 a 3 por segundo durante la celebración y la fiesta de 21 a 23 h. Silbido corto y estallido seco con chisporroteo, con retardo y atenuación por distancia como el trueno.
- Sonidos nuevos que emite la simulación: `'mejora_terminada'` (alias de `'obra_terminada'`; mezclarlo con el martillo) y `'pagina'` (leer una hoja). Revisar también los que emiten ahumadero, vivero, grúa, radar y la llegada (buscar `sfx` en src/sim).

- Hecho:
  - Fuegos con retardo, y oclusión de exterior también desde dentro.
  - `mejora_terminada` y `pagina` con receta propia.
  - Grúa, radar, vivero, ahumadero y sala común como fuentes continuas.
  - Radio y radar al recibir el aviso.
  - Música de la llegada y ambiente del puerto.

## 18. Encargos de la tripulación (`quests.ts`)

- **Cuándo:** a las 7:00 desde el día 2; un encargo en los días 2–3 y dos desde el día 4, de habitantes distintos. Tras cumplir o perder uno, llega otro de relevo 2 h después (máximo 3 al día, entre las 7 y las 21 h).
- **Qué:** plantillas por oficio y fase de la partida (días, módulos y planos a bordo). Los de objeto se entregan con «Entregar» en la ficha del habitante (mochila y almacenes); los de acción (pescar, rescatar, reparar, fabricar, construir) se cumplen solos con las estadísticas del jugador.
- **Plazo y premio:** de 6 a 24 h. Al cumplirlo: recompensa útil o un plano aún no aprendido, +12 de ánimo y aprecio (corazones en la ficha) de quien lo pidió. Al vencer: −5 de ánimo.
- **Técnica:** RNG propio derivado de la semilla, el día y el contador (no altera `sim.rng`); campo opcional `state.quests` validado en save.ts. API: `sim.quests()`, `sim.deliverQuest(id)`, `sim.offerQuest(npcId?)`.
- El director de eventos tira cada 130–260 min (`DIRECTOR_INTERVAL`) para reducir el tiempo ocioso.


## 19. Progresión de la ciudad: rangos, logros y resumen del día (`progress.ts`, `data/ranks.ts`, `data/achievements.ts`)

- **Rangos (6):** Balsa a la deriva → Barco refugio → Aldea flotante → Pueblo flotante → Villa flotante → Ciudad flotante. Cada uno pide habitantes, instalaciones (módulos terminados salvo escalera y puente; la partida empieza con 7), algún módulo concreto, ánimo medio, millas, mejoras o días (tabla en `data/ranks.ts`, calibrada con partidas simuladas de los días 1 a 30). Se sube de uno en uno por tick y nunca se baja.
- **Premio al subir:** objetos útiles (`giveToPlayer`), el siguiente plano en los rangos 3–5, ánimo +6 y bocadillo «¡Hurra!» en la tripulación, línea en el diario y un adorno del barco (banderines, farolillos, gallardete, escudo en la proa, corona en el mástil). Un adorno solo se anuncia si el render lo dibuja (`SHIP_DECOR_DRAWN`).
- **Logros (30):** metas cortas con icono, nombre, pista y color: pesca, restos, fabricación, obras, mejoras, casco, arreglos, fuegos, tormentas, náufragos, hojas del cuaderno, rumbo, llegada, encargos, amistades, habitantes, millas, días y la Pecera (5, 10 y 20 especies, primer pez raro, los 6 tesoros). Cada métrica sale del estado (`metricValue`).
- **Resumen del día:** al cambiar de día se cierra el anterior con lo hecho (peces, restos, fabricado, encargos, millas, obras, arreglos, fuegos, gatitos y especies nuevas, logros y rango). La interfaz lo enseña como la tarjeta «Día N completado» al despertar.
- **Interfaz (`ui/progress.ts`, `ui/panels/achievements.ts`):** celebración de rango (insignia que cae, confeti, fanfarria y cortinilla musical, premio), sello de logro, tarjeta del día, página «Logros» del Diario, ficha de rango en la pestaña Barco y en la postal de pausa. Cola que espera a menús, transiciones, sueño y construcción. Apagada en sesiones automáticas salvo `cmd.progresoCelebrar(true)`.
- **Técnica:** campo opcional `state.progress` validado (`sanitizeProgress`; si está corrupto se recrea en silencio). Las partidas antiguas calculan rango y logros en silencio, sin celebraciones ni premios. No usa `sim.rng`. API: `sim.rank()`, `sim.achievements()`, `sim.daySummary()`; evento `PROGRESS_EVENT` ('rango' | 'logro' | 'dia') con `onProgressEvent(bus, fn)`.

## 20. Pecera: colección de peces y tesoros (`collection.ts`, `data/fish.ts`)

- **20 especies** con rareza (común, poco común, rara, legendaria), regiones, franja horaria (amanecer 5–8 h, día 8–20 h, noche), tiempo, talla en cm y carácter de pelea (nervioso, rápido, tirones, tranquilo…). `bitingNow(sim)` da las que pican aquí y ahora; con banco de peces las no comunes pican más (×1,6).
- **Al picar** (`sim.hookFish()`), se decide la especie y la talla (casi siempre mediana, a veces un ejemplar enorme). La especie cambia cómo pelea el pez en el minijuego y cómo se mueve el corcho; su silueta sube por la barra y sale del agua con su color y tamaño.
- **Al sacarlo** (`catchFish`), se anota la especie (si el enganche sigue fresco, 30 min) con capturas, récord de talla y primera captura. La tarjeta de captura marca «¡Nuevo!» o «¡Récord!». Las especies raras y legendarias suben el ánimo de la tripulación la primera vez, y completar la Pecera también.
- **Tesoros (6):** un cofre abierto por el jugador guarda un tesoro de colección con probabilidad 0,6; los que faltan pesan el triple.
- **Página «Pecera» del Diario:** acuario con ojos de buey, siluetas con pista (dónde y cuándo pican), ficha de cada especie y vitrina de tesoros.
- **Técnica:** RNG propio (semilla ^ contador): no toca `sim.rng`, y la economía de la pesca no cambia (lo comprueba un test de 120 capturas). Campo opcional `state.collection` validado en save.ts. `newSpeciesIn(sim, regionId)` da las especies que faltan en una región.

## 21. Pulido visual de dibujos animados (render, ola 2)

- **Contorno de tinta** (`render/outline.ts`): casco invertido con normales suavizadas en gatitos, muebles y restos. El grosor baja con la distancia y se desvanece entre 52 y 78 m. Es dorado en el objetivo apuntado y no hay contorno en calidad baja.
- **Gradación por hora** inyectada en el tonemapping (`toon.ts`, `gradeFor` en `Renderer.ts`): cálida al atardecer, azulada de noche, apagada con tormenta. Sin pase extra.
- **Luz de noche** (`ship/halos.ts`): halos aditivos en lámparas, faroles, foco del palo y ventanas encendidas, con reflejo en el agua y charcos de luz en cubierta.
- **Agua:**
  - El mar se dibuja a la línea de flotación (`WATERLINE_Y`, igual que `Renderer.waterHeight`).
  - Chapoteos del corcho y del gancho con aros de espuma (`world/ripples.ts`), solo en el mar.
  - Faldón de espuma en los restos flotantes (`world/foamSkirts.ts`).
- **Ambiente:**
  - Líneas de viento a favor del viento (`world/windLines.ts`).
  - Polvo al aterrizar y al correr (`ship/particles.ts`).
  - Muebles y paredes algo más oscuros al pie (`groundShade` en `ship/bake.ts`).
  - Brillo de borde en el pelaje y sombra redonda bajo los gatitos en calidad baja.
- **Depuración:** `cmd.salpicar(x, z, gancho)`, `cmd.viento(n)`, `cmd.pulido(false)` (quita el pulido para medir su coste: unas 8–20 llamadas de dibujo y un 8 % más de triángulos).

## 22. Bienvenida y gatitos que guían (`tutorial.ts`, `npc.ts`, `ui/panels/npc.ts`)

- **Primer minuto:** al acabar la intro, Marina se acerca andando con un «!» y espera a tu lado. Si no te mueves, la charla se abre sola: se presenta en tres frases cortas y te pide el gancho. La caja lleva la cinta «¡A bordo!» y una sola respuesta, «¡A la orden!» (también se salta con Esc). Al cerrarla, Marina se despide desde su bocadillo (`welcomeSendOff`). Si echas a andar, no insiste: mantiene su «!» toda la mañana del día 1.
- **El tutorial lo piden los gatitos:** cada paso tiene un gatito que lo pide según su oficio (`STEP_GIVER`, `tutorialCallout`). Lleva sobre la cabeza un marcador dorado «!» que bota y se ve hasta unos 30 m (`CALLOUT`, dibujado en `render/ship/bubble.ts`). Al hablarle te lo pide a su manera; al cumplirlo te da las gracias en voz alta si estás cerca o al volver a hablarle, con la cinta «¡Bien hecho!» (`deliverThanks`). La guía calla durante una tormenta o con fuego a bordo, salvo lo urgente.
- **Primer encuentro:** cada gatito se presenta una vez, en dos frases según su carácter, con la cinta «¡Nuevo amigo!».
- **Charlar:** tres temas según el contexto (`npcTopics`/`topicReply`): «¿Qué necesitas?» (encargo, paso del tutorial o petición), una pregunta sobre el mundo que cambia con la historia del cuaderno, y su oficio («¿Estás bien?» si está herido, enfermo o de bajón). Las respuestas llevan la muletilla del carácter y no se repiten seguidas; charlar sube el ánimo +6 con enfriamiento. «Ficha» se llama ahora «Sobre <nombre>».
- **Técnica:** frases elegidas por hash FNV, sin `sim.rng`. Campo opcional `state.welcome {stage, met, asked, thanks}` validado en save.ts; las partidas antiguas cargan con la bienvenida hecha y todos los gatitos conocidos. Con `?autostart` (o en un navegador automatizado) la bienvenida es pasiva; `&bienvenida` la fuerza en las capturas.

## 23. Ajustes tras la segunda prueba de juego

- **Adornos del barco por rango** (`render/ship/rankDecor.ts`):
  - Banderines en guirnaldas del palo de proa, farolillos de papel que brillan de noche, gallardete en un mastelero, escudo con cabeza de gato y ancla en las amuras, y corona dorada en el tope.
  - Aparecen con rebote y confeti al subir de rango y se recolocan al ampliar el casco.
  - Se registran en `SHIP_DECOR_DRAWN`, así que la celebración los anuncia como premio.
- **Recompensas sin pisarse:**
  - La tarjeta del pez o del tesoro cuenta en tiempo de juego (`updateCatchCards`), se esconde en pausa o con un panel abierto (`dismissCatchCards`) y congela los avisos mientras se ve.
  - El sello de logro, el rango y la tarjeta del día esperan a que se vaya, y también al revelado de lo fabricado.
  - El nuevo rango sale con viñeta y sin la guía encima.
  - La tarjeta del día sale en el primer despertar tranquilo tras medianoche, aunque te despierte la sed.
  - El resumen concuerda en número («1 Encargo»).
- **Pesca:**
  - Una sola instrucción durante la pelea (la barra del minijuego).
  - El corcho crece con la distancia (×1 hasta 4 m, ×2 desde 8 m).
  - La pesca sin pez dice qué salió («+1 Chatarra»).
  - Tras una especie nueva, J abre el Diario por la Pecera.
- **Avisos:** el gancho no repite en un aviso lo que ya cuentan los «+N» (`quietPickup`); con náufragos, restos vacíos o la mochila llena, sí avisa.
- **Cámara y gatitos:**
  - Un gatito se oculta si la cámara queda a menos de 0,85 m de su eje a la altura del cuerpo: la cabezota chibi ya no llena la pantalla.
  - Sin mira ni aviso durante el momento de recompensa.
  - El aro del resto apuntado no se hunde bajo las olas.
- **Orientación:**
  - Insignia del rango en el reloj del HUD.
  - La carta náutica marca con un pececito cuántas especies de la Pecera faltan en cada región conocida.
  - Sin el aviso gris de la caña dentro del barco.
- **Sin emojis:**
  - Las opciones de los menús son solo texto, con un puntero de latón dibujado.
  - Los avisos y las colas usan iconos SVG o texto.
  - Los símbolos de texto (estrellas, marcas, flechas) pasan a glifos dibujados.

## 24. Tercera ronda: vida a bordo y claridad

- **Los gatitos se apartan** (`tickStepAside` en `npc.ts`):
  - Un gatito parado y de pie en plena tarea da un pasito de 0,45–0,8 m a un nodo libre de la rejilla. Lo hace si tiene al jugador a menos de 0,8 m mirándole, o si lleva 0,4 s rozándole.
  - El pasito va a un nodo alcanzable, a la vista, más lejos del jugador y fuera de su línea de avance. Después espera 1,5 s antes de volver a apartarse, para no oscilar.
  - Los sentados, tumbados, dormidos, heridos o en charla no se mueven.
  - El cocinero deja libre el punto de uso del fogón cuando no cocina y se aparta si llegas a 1,2 m.
  - Sin azar ni estado guardado.
- **Vida en cubierta** (`render/ship/deckLife.ts`):
  - 5 gaviotas posadas (cofa, techos, barandillas). Se espantan con el jugador a menos de 4 m o con un chapoteo cerca y vuelven a otra percha a los 6–13 s.
  - Rollos de cuerda planos (4 cm), redes colgadas del casco, macetas en el techo, y un salvavidas y un cubo colgados por encima de 1,45 m.
  - Nada que estorbe el paso ni la borda.
- **Claridad:**
  - La carta marca el peligro con un sello de 1 a 3 olas de color y una palabra («Tranquilo», «Movido», «Peligroso»).
  - Los pececitos de especies por pescar salen solo con 5 especies o más, y solo en las regiones donde pican especies que aquí no.
  - La Pecera da pistas sin abreviaturas («Aquí», nombre de la región, «Todo el mar») y su contador es una placa de latón.
  - Las lengüetas llevan aros de progreso y sellos en vez de fracciones.

## 25. Cuarta ronda: estaciones de juego y construcción limpia

- **Lo fabricado va directo a la mano** (`sim/stations.ts`, `deliverToPlayer`):
  - Lo que fabrica o cocina el jugador va a la barra rápida (herramientas, ropa, medicinas, comida y bebida) o a la mochila.
  - A la bandeja (o despensa, almacén o caja) solo va lo que no cabe y lo que encargan los gatitos (`by: 'npc'`).
  - El aviso termina con el sitio («(a la barra · 3)», «(a la mochila)») y el revelado grande lo dice en corto («Barra · 3», «¡A la mochila!»).
  - Sin azar ni campos nuevos en el guardado: un trabajo sin `by` cuenta como del jugador.
  - Cambio de juego: lo que cocina el jugador ya no cae en la despensa común; los gatitos siguen cocinando para sí.
- **Panel de estación** (`ui/panels/station.ts`, `ui/station-game.css`):
  - La tira de la bandeja solo aparece si hay algo, con un único «Recoger» (banco, taller, ahumadero, vivero y grúa).
  - En la cocina la tira es la «Despensa» y se coge de una en una: un clic no se lleva la comida de todos.
  - Tiempo restante como aro dorado y fuego como barra, sin «mm:ss»; sin leyenda de teclas al pie (la ayuda sigue en «?»).
- **Construcción** (`build/hud.ts`, `build/build-game.css`):
  - Como mucho 3 pistas con teclas dibujadas; las que no caben se ocultan enteras.
  - Sin tooltips del navegador: la tecla va en el cartelito propio del juego («Girar · R»).
  - Con un cartel de confirmación abierto, las pistas se ocultan.
  - En pantallas bajas la chapita «?» sigue a la vista.
- **Gatitos** (`sim/npc.ts`): presentaciones, saludos y charlas más cálidos y cortos (como mucho 2 frases de unas 10 palabras), sin chocar con la hora ni con el tiempo que hace.
- **Cámara y render:**
  - El foco del inventario prefiere ver a tu gatito de frente o de perfil, aunque quede más cerca (`game/tools/focus.ts`).
  - La «cuerda con un cubo» que veía el probador era el cuarterón y el tirador de la puerta del camarote: ahora la hoja se lee como puerta (`render/ship/structure.ts`).
- **Pendiente:**
  - En pantallas estrechas el plano del inventario se abre mucho y estira la cabeza del gatito.
  - El cartel de mejora en construcción sigue largo (`build/confirm.ts`).
  - Si la barra rápida está llena, la comida recién hecha va a la mochila en vez de desplazar un material.

## 26. Rondas 5 a 8: tercera persona, tutorial guiado y estaciones que se juegan

- **Ronda 5** (tercera persona y tutorial):
  - La cámara arranca en tercera persona; los ajustes viejos se migran una vez (`game/types.ts`, `migrateSettings`). V sigue cambiando a primera.
  - Guía en el mundo (`game/guide.ts`): flecha 3D sobre el objetivo, aro en el suelo, flecha de borde con la distancia y ayudas de primera vez (apuntar, picada, pelea, construir). Se puede quitar en el menú («Guía») y repetir («Repetir tutorial»).
  - Tarjeta «Tutorial N/8» con las teclas dibujadas y sello al terminar (`ui/hud.ts`).
- **Ronda 6** (arranque sin esperas):
  - Dos restos de arranque a 13,5 y 17,5 m siguen al barco mientras el paso del gancho está abierto (`sim/debris.ts`, `STARTER_DEBRIS`).
  - Orden del tutorial: mover → gancho → fabricar → pescar → cocinar → comer → beber → dormir → construir, con cartel grande al cambiar de paso.
  - Cámara al hombro para apuntar y pescar; los gatitos que tapan la cámara se ocultan; un gatito con «!» gana al mueble que tiene delante.
  - La cama avisa «Bebe antes» con sed; la tarjeta del día sale solo de 6 a 20 h.
- **Ronda 7** (primeros minutos amables y algo que perseguir):
  - El gancho apunta adonde estará el resto al caer (deriva incluida); +1,5 m de radio mientras dura su paso del tutorial; al fallar, «¡Casi!» (`game/tools/hook.ts`).
  - Primer pez sin carácter, con la zona un 30 % más ancha y un ratón grande «Mantén / Suelta» (`game/tools/fishing.ts`, `minigame.ts`).
  - El gatito y los habitantes se traman y desaparecen cuando la cámara se les pega (`render/PlayerAvatar.ts`, `NpcView.ts`).
  - Tras el 8/8, tarjeta de meta; al terminar una obra, fiesta con recompensa; la mañana del día 2, un cofre a la deriva (`sim/progress.ts`, `sim/surprises.ts`).
  - La sed baja a la mitad durmiendo; la tarjeta dice «Bebe agua» o «Llena la botella» según lo que llevas.
- **Ronda 8** (lo que dijo la usuaria al jugar la v14):
  - **Banco y cocina rehechos** (`ui/panels/station.ts`, `ui/station-game.css`): tablero de nogal con una hoja clavada; cuadrícula 3×4 de baldosas grandes solo con el dibujo (apagadas si no alcanza, silueta con candado si no se conoce, flechas para pasar de página); la receta elegida en grande sobre un tocón, con su nombre, los martillitos de golpes que pide y los materiales como fichas «tienes/necesitas»; un único botón dorado «Fabricar ×1 [E]» con − y +. Selectores estables `data-recipe` y `data-act` (`fabricar`, `cocinar`, `martillar`, `voltear`, `lena`).
  - **El martillo decide** (`sim/stations.ts`, ver §7): tu pieza del banco solo avanza con golpes buenos (`hammerHitsFor`, 3–7 según la receta); sin golpes o con golpes flojos no sale nunca y espera con sus clavos sin frenar lo de los gatitos. Tu plato espera la vuelta al final de su ventana sin gastar leña; tarde se puede voltear sin adelanto.
  - La tarjeta del tutorial pide «Martilla la caña · E Clic» o «Dale la vuelta» mientras toca, y el aviso del banco o del fogón dice «Martillar» o «Dar la vuelta» (`ui/hud.ts`, `game/tools/prompts.ts`). Al aparecer el gesto, el aro de latón salta a él para que Intro martille o voltee (`ui/UI.ts`).
  - Los gatitos no cuentan como «en marcha» lo que espera al jugador (`waitsForPlayer`): no vigilan el fogón por tu plato ni dejan de fabricar un repuesto porque tu pieza lo daría (`sim/npc.ts`).
  - **Caminata tranquila** (`render/ship/characterModel.ts`, `scripts/blender/models/personas.py`): la fase sigue a la distancia con techo de cadencia (`cadence`): andando ~2,1 ciclos/s, corriendo ~2,8, habitantes ~1,5; zancada de andar 0,92 m con rebote, contoneo y brazos en oposición; la carrera con saltito e inclinación. Los pasos suenan al mismo ritmo (`STRIDE_WALK` 0,81, `STRIDE_RUN` 1,02).
  - **Pesca creíble** (`render/PlayerAvatar.ts`, `RodPoser`): la caña con las dos patas, inclinada ~40° sobre la borda hacia el corcho, el sedal con comba; latigazo al lanzar, tirones en la picada, caña curvada y gatito echado atrás en la pelea. Los gatitos de la tripulación que pescan usan la misma capa (`render/NpcView.ts`). Sin carteles mientras vuela o se recoge el corcho.
- **Pendiente:**
  - Aporrear el botón del martillo sin mirar acaba fabricando, aunque despacio: tras un golpe flojo la espera se alarga (`MISS_EXTRA_MS`, ~1 s en total), así que a ciegas una caña tarda ~16 s y a ritmo ~3 s.
  - Una vuelta tarde enseña las mismas tres estrellas que una a tiempo.
  - Pegada en diagonal a la borda, la caña puede atravesar un poste de la barandilla.
  - La escena `scripts/escenas/arranque.mjs` falla en los pasos del gancho desde la ronda 7 (la escena, no el juego).
