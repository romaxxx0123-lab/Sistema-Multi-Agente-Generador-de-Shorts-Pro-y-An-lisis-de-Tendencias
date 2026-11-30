# Ágora — civilización emergente de mini-agentes

Isla 3D donde cada NPC es un agente autónomo con cuerpo, memoria, vínculos y planes.
Empiezan con madera y piedras; con el tiempo descubren oficios, levantan negocios,
conspiran, se emparejan, tienen hijos, votan presidente y, si llegan, fundan un imperio.

Los agentes **no llaman a ningún LLM**: todo corre local, determinista y gratis.

## Correr

```bash
npm install
npm run dev            # abre el juego en el navegador
npm run build          # typecheck + build estático en dist/
```

Prueba sin gráficos (¿la colonia sobrevive y progresa sola?):

```bash
./node_modules/.bin/esbuild src/headless.ts --bundle --platform=node --format=cjs --outfile=/tmp/h.cjs
node /tmp/h.cjs 150 7     # años, semilla
```

Controles: arrastrar gira · rueda acerca · clic elige un alma · WASD mueve · F sigue · espacio pausa · 1–5 velocidad.

## Cómo piensa un NPC (`src/mind.ts`)

- **Metas en competencia** (sed, hambre, dolor, sueño, miedo, cobijo, oficio, fundar, compañía,
  pareja, hijo, venganza, poder, orden, robar…). Cada una puntúa su urgencia; hay compromiso
  (histéresis) para no cambiar de idea sin motivo.
- **Planificación medio-fin**: `acquire()` encadena hacia atrás. *Me duele el codo → necesito
  remedio → no tengo monedas → vendo tablas → necesito madera → talo.* Elige tienda pesando
  amistad, precio y distancia (va a la botica del amigo).
- **Creencias, no omnisciencia**: sólo usa edificios que vio o le contaron.
- **Teoría de la mente**: sospechas sobre otros; las calumnias pueden volver al calumniado.
- **Cuerpo**: lesiones por parte (codo, mano, espalda…), dolor que frena, fiebre, curación.

## Mapa del código

| Archivo | Qué hace |
|---|---|
| `core.ts` | tiempo, azar determinista, ruido, crónica |
| `world.ts` | isla, recursos, A* y campo de distancia al agua |
| `agent.ts` | el NPC: rasgos, necesidades, cuerpo, memoria, opiniones |
| `economy.ts` | bienes, saberes, edificios, precios |
| `mind.ts` | metas, planificador y primitivas de acción |
| `society.ts` | charla, rumor, mentira, peleas, conjuras, elecciones, gobierno |
| `sim.ts` | ciclo diario, nacimientos, muertes, herencias, eras |
| `render.ts` / `ui.ts` / `style.css` | 3D con Three.js y HUD de juego (no web) |

## Estado

- Simulación: núcleo completo; **en ajuste el balance de supervivencia** (comida/agua/natalidad).
- Gráficos y HUD escritos, **sin verificar aún en navegador**.
