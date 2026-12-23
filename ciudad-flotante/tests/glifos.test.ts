/**
 * Crítica 2, §3: los símbolos de texto que dependían de la fuente del sistema (▶ ▼ ▲ ★ ✓ ✗ ⇧)
 * se dibujan ahora con glifos SVG (`glyph()` / `gl()`), como el resto de la interfaz.
 */
import { describe, expect, it } from 'vitest';
import { glyph, hasGlyph } from '../src/ui/icons';

/** Fuentes de la interfaz como texto (como en tests/audio.test.ts). */
const SOURCES = import.meta.glob(['../src/ui/**/*.ts', '../src/build/*.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Código sin comentarios (los comentarios pueden nombrar el símbolo antiguo). */
function code(rel: string): string {
  const src = SOURCES[`../${rel}`];
  if (src === undefined) throw new Error(`sin fuente: ${rel}`);
  return src
    .split('\n')
    .filter((l: string) => !/^\s*(\*|\/\/|\/\*)/.test(l))
    .join('\n');
}

describe('símbolos de texto pasados a glifos SVG', () => {
  it('existen los glifos nuevos (flechas de teclado, Mayús, «sigue» y tendencia)', () => {
    for (const n of ['chevron-down', 'arrows-v', 'arrows-h', 'shift', 'tri-up', 'tri-down']) {
      expect(hasGlyph(n), n).toBe(true);
      expect(glyph(n)).toMatch(/^<svg /);
    }
  });

  it('diálogo, confort, diario y construcción ya no pintan símbolos de la fuente', () => {
    for (const f of ['src/ui/panels/npc.ts', 'src/ui/panels/station.ts', 'src/ui/panels/inventory.ts', 'src/build/hud.ts']) {
      expect(code(f), f).not.toMatch(/'[▶▼▲★✓✗]|⇧Tab/);
    }
  });

  it('las pistas de teclado de los menús dibujan las flechas', () => {
    const menus = code('src/ui/menus.ts');
    expect(menus).toMatch(/gl\('arrows-v'\)/);
    expect(menus).toMatch(/gl\('arrows-h'\)/);
    expect(menus).not.toMatch(/kbd\('[↑↓←→]/);
  });
});
