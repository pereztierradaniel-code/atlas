import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/server/db/db';
import type { Corredor, EntradaCorredor } from '../src/server/oficina/equipo/corredores';
import { Ejecutor } from '../src/server/oficina/equipo/ejecutor';
import { leerEspecialista, textoEspecialistas } from '../src/server/oficina/equipo/especialistas';
import { TaskStore } from '../src/server/oficina/tareas/almacen';
import { TaskBus } from '../src/server/oficina/tareas/bus';

let dir: string;
const ficha = (nombre: string, descripcion: string, cuerpo: string) => `---\r\nname: ${nombre}\r\ndescription: ${descripcion}\r\nmodel: sonnet\r\n---\r\n\r\n${cuerpo}\r\n`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'especialistas-'));
  mkdirSync(join(dir, '.claude', 'agents'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'agentes-suplentes'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'agents', 'critico.md'), ficha('critico', 'Rebate conclusiones.', 'Buscas puntos débiles.'));
  writeFileSync(join(dir, '.claude', 'agentes-suplentes', 'analista-x.md'), ficha('analista-x', 'Suplente. Señales de X.', 'Solo público.'));
  writeFileSync(join(dir, '.claude', 'secreto.md'), 'no');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function montar() {
  const llamadas: EntradaCorredor[] = [];
  const corredor: Corredor = {
    async ejecutar(e) {
      llamadas.push(e);
      return { resultado: 'ok', tokensIn: 1, tokensOut: 1, coste: 0 };
    },
  };
  const bus = new TaskBus(new TaskStore(openDatabase(':memory:')));
  const ejecutor = new Ejecutor({ bus, corredor: () => corredor, cwd: dir });
  const tarea = bus.crearTarea({ planta: 'startup', origen: 'atlas', instruccion: 'Investiga', mensajeId: 'm1' }).tarea;
  return { llamadas, ejecutor, tarea };
}
const sub = (especialista?: string) => ({ id: 'a', rol: 'Crítico', modelo: 'claude-sonnet', instruccion: 'Rebate esto', ...(especialista ? { especialista } : {}) });

describe('especialistas de la planta', () => {
  it('lee fijos y suplentes, y no sale de esas carpetas', () => {
    expect(leerEspecialista(dir, 'critico')).toMatchObject({ suplente: false, instrucciones: 'Buscas puntos débiles.' });
    expect(leerEspecialista(dir, 'analista-x')?.suplente).toBe(true);
    expect(leerEspecialista(dir, '../secreto')).toBeNull();
    expect(leerEspecialista(dir, 'no-existe')).toBeNull();
  });

  it('el coordinador recibe la lista, con los suplentes aparte', () => {
    const t = textoEspecialistas(dir);
    expect(t).toMatch(/critico.*claude-sonnet.*Rebate/);
    expect(t.indexOf('Suplentes')).toBeLessThan(t.indexOf('analista-x'));
    expect(textoEspecialistas(join(dir, 'nada'))).toBe('');
  });

  it('el subagente recibe las instrucciones de su especialista', async () => {
    const { llamadas, ejecutor, tarea } = montar();
    await ejecutor.lanzar(tarea.id, [sub('critico')]);
    expect(llamadas[0]!.instruccion).toContain('Buscas puntos débiles.');
    expect(llamadas[0]!.instruccion).toContain('Rebate esto');
  });

  it('un especialista inexistente no lanza nada', async () => {
    const { llamadas, ejecutor, tarea } = montar();
    const r = await ejecutor.lanzar(tarea.id, [sub('inventado')]);
    expect(r.ok).toBe(false);
    expect(llamadas).toHaveLength(0);
  });
});
