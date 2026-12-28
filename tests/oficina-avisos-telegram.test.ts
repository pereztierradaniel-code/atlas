// Avisos de la oficina por Telegram: una sola vez, cuando la tarea delegada termina o falla.
import { beforeEach, describe, expect, it } from 'vitest';
import type { OfficeTask } from '@shared/oficina';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { avisarTareas, avisosPendientes, type FuenteTareas } from '../src/server/oficina/avisos';

let ctx: AppContext;
beforeEach(() => {
  ctx = createContext(loadConfig({ databasePath: ':memory:' }));
});

function bus() {
  let oyente: (e: { tarea: OfficeTask; antes: OfficeTask['estado'] }) => void = () => undefined;
  const f: FuenteTareas & { cambiar(t: Partial<OfficeTask>, antes: OfficeTask['estado']): void } = {
    on: (_ev, fn) => ((oyente = fn), () => undefined),
    cambiar: (t, antes) => oyente({ tarea: { id: 't1', planta: 'investigacion', instruccion: 'Mercado de la patata', estado: 'pendiente', ...t } as OfficeTask, antes }),
  };
  return f;
}

describe('avisarTareas por Telegram', () => {
  it('manda interrumpida y terminada (con conclusiones), cada una una sola vez', async () => {
    const b = bus();
    const enviados: string[] = [];
    avisarTareas(ctx, b, async (t) => void enviados.push(t), () => 'Investigación');
    b.cambiar({ estado: 'ejecutando' }, 'pendiente');
    b.cambiar({ estado: 'interrumpida' }, 'ejecutando');
    b.cambiar({ estado: 'ejecutando' }, 'interrumpida');
    b.cambiar({ estado: 'terminada', resumen: '- Uno\n- Dos\n- Tres\n- Cuatro' }, 'ejecutando');
    b.cambiar({ estado: 'ejecutando' }, 'terminada'); // reanudada por error: no repite
    b.cambiar({ estado: 'terminada' }, 'ejecutando');
    await Promise.resolve();
    expect(enviados).toHaveLength(2);
    expect(enviados[0]).toContain('quedó interrumpida');
    expect(enviados[1]).toContain('Investigación ha terminado «Mercado de la patata».');
    expect(enviados[1]).toMatch(/· Uno\n· Dos\n· Tres$/);
    // En el panel de Atlas sí sigue el aviso de «interrumpida» (con su botón Reanudar).
    expect(avisosPendientes(ctx).map((a) => a.tipo)).toContain('ayuda');
  });

  it('también avisa una vez si falla', async () => {
    const b = bus();
    const enviados: string[] = [];
    avisarTareas(ctx, b, async (t) => void enviados.push(t), () => 'Investigación');
    b.cambiar({ estado: 'fallida', error: 'sin cuota' }, 'ejecutando');
    b.cambiar({ estado: 'fallida', error: 'sin cuota' }, 'ejecutando');
    await Promise.resolve();
    expect(enviados).toHaveLength(1);
    expect(enviados[0]).toContain('Investigación no pudo terminar «Mercado de la patata»: sin cuota');
  });
});
