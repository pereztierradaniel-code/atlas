// Esfuerzo del modelo elegido al abrir una terminal: orden de arranque, guardado y validación.

import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/server/db/db';
import { construirArranque, type Ejecutables } from '../src/server/terminales/proveedores';
import { TerminalStore } from '../src/server/terminales/sesiones';
import { ESFUERZOS, esfuerzoValido } from '../src/shared/terminales';

const E: Ejecutables = { claude: 'claude.exe', node: 'node.exe', codexJs: 'codex.js', opencode: 'opencode.exe', powershell: 'powershell.exe' };
const args = (boton: string, op = {}) => construirArranque(boton, E, {}, op).args;
const ID = '11111111-1111-4111-8111-111111111111';

describe('esfuerzo del modelo', () => {
  it('Claude lo recibe con --effort, también al reanudar', () => {
    const a = args('claude-opus', { esfuerzo: 'xhigh', sesionCliId: ID, reanudar: true });
    expect(a[a.indexOf('--effort') + 1]).toBe('xhigh');
    expect(a).toContain('--resume');
  });

  it('Codex lo recibe como configuración, antes del subcomando', () => {
    const a = args('codex', { esfuerzo: 'low', sesionCliId: ID, reanudar: true });
    const i = a.indexOf('model_reasoning_effort="low"');
    expect(a[i - 1]).toBe('-c');
    expect(i).toBeLessThan(a.indexOf('resume'));
  });

  it('por defecto no se pasa nada: manda la configuración de cada CLI', () => {
    expect(args('claude-opus')).not.toContain('--effort');
    expect(args('codex').join(' ')).not.toContain('model_reasoning_effort');
  });

  it('solo valen los niveles de la lista y en las CLI que lo admiten', () => {
    expect(ESFUERZOS.map((e) => e.id)).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(esfuerzoValido('claude', 'max')).toBe(true);
    expect(esfuerzoValido('codex', 'high')).toBe(true);
    expect(esfuerzoValido('opencode', 'high')).toBe(false);
    expect(esfuerzoValido('powershell', 'high')).toBe(false);
    expect(esfuerzoValido('claude', '--dangerously-skip-permissions')).toBe(false);
    expect(() => args('oc-glm', { esfuerzo: 'high' })).toThrow();
  });

  it('se guarda con la terminal para usarlo al reanudar', () => {
    const store = new TerminalStore(openDatabase(':memory:'));
    expect(store.crear({ botonId: 'claude-opus', carpeta: 'C:/x', esfuerzo: 'high' }).esfuerzo).toBe('high');
    expect(store.crear({ botonId: 'codex', carpeta: 'C:/x' }).esfuerzo).toBeNull();
  });
});
