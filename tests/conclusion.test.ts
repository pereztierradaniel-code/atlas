import { describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { concluir, plantilla, type DiaMetricas } from '../src/shared/logic/conclusion';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { createApp } from '../src/server/app';
import type { AiProvider } from '../src/server/ai/provider';
import { addDays } from '../src/shared/time';

const D = '2026-12-07';
const vacio = (date: string): DiaMetricas => ({ date, sueno: null, proyectos: null, daily: null, gimnasio: null, tareas: null, animo: null, energia: null, franjas: [] });
const dia = (date: string, o: Partial<DiaMetricas>): DiaMetricas => ({ ...vacio(date), ...o });
const historia = (o: Partial<DiaMetricas>) => Array.from({ length: 30 }, (_, i) => dia(addDays(D, -30 + i), o));

describe('conclusión: cifras puras', () => {
  it('sin datos: no hay cifra ni causa, y dice qué falta', () => {
    const c = concluir(vacio(D), []);
    expect(c.cifra).toBeNull();
    expect(c.causa).toBeNull();
    expect(c.faltan).toEqual(expect.arrayContaining(['Sueño', 'Ánimo', 'Gimnasio']));
    expect(plantilla(c).frase).toMatch(/Faltan datos/);
  });

  it('compara con la media de 30 días: lo que sube suma y lo que baja resta', () => {
    const c = concluir(dia(D, { sueno: 360, animo: 4, daily: 0.8, proyectos: 120 }), historia({ sueno: 450, animo: 3, daily: 0.5, proyectos: 60 }));
    const sueno = c.factores.find((f) => f.clave === 'sueno')!;
    expect(sueno.media).toBe(450);
    expect(sueno.aporte).toBeLessThan(0);
    expect(c.factores.find((f) => f.clave === 'animo')!.aporte).toBeGreaterThan(0);
    expect(c.cifra).toBeGreaterThanOrEqual(0);
    expect(c.cifra).toBeLessThanOrEqual(100);
  });

  it('la causa es el factor que más pesa, con sus cifras reales', () => {
    const c = concluir(dia(D, { sueno: 330, animo: 3 }), historia({ sueno: 450, animo: 3 }));
    expect(c.causa).toMatch(/Sueño/);
    expect(c.causa).toMatch(/2 h menos/);
    expect(plantilla(c).probar.join(' ')).toMatch(/acostarte|dormir/i);
  });

  it('sin historia no se inventa la causa: solo se dan las cifras de hoy', () => {
    const c = concluir(dia(D, { sueno: 420, animo: 4 }), []);
    expect(c.causa).toBeNull();
    expect(c.factores.every((f) => f.aporte === 0)).toBe(true);
    expect(plantilla(c).frase).not.toMatch(/porque|causa/i);
  });
});

const H = { 'content-type': 'application/json', 'x-personal-os': '1', host: '127.0.0.1:4310' };
const montar = (ai: AiProvider | null): { ctx: AppContext; app: Hono } => {
  const ctx = createContext(loadConfig({ databasePath: ':memory:', ai: { provider: 'none', apiKey: undefined, model: 'x', dailyLimit: 5 } }));
  return { ctx, app: createApp(ctx, { ai }) };
};
const get = async (app: Hono, date: string) => {
  const r = await app.request(`/api/conclusion?date=${date}`, { headers: H });
  return { status: r.status, body: (await r.json()) as any };
};

describe('conclusión: API', () => {
  it('sin datos dice qué falta (sin IA)', async () => {
    const { app } = montar(null);
    const r = await get(app, D);
    expect(r.status).toBe(200);
    expect(r.body.cifra).toBeNull();
    expect(r.body.texto.origen).toBe('plantilla');
    expect(r.body.texto.frase).toMatch(/Faltan datos/);
  });

  it('con datos lee sueño y ánimo reales y la IA redacta una sola vez al día', async () => {
    let llamadas = 0;
    const ia: AiProvider = {
      name: 'falsa',
      complete: async () => {
        llamadas++;
        return JSON.stringify({ frase: 'Día algo por debajo de tu media por el sueño.', bien: ['Ánimo estable'], probar: ['Acuéstate 30 min antes'] });
      },
    };
    const { ctx, app } = montar(ia);
    for (let i = 1; i <= 10; i++) {
      const d = addDays(D, -i);
      ctx.repos.sleep.insert({ date: d, bedTime: `${addDays(d, -1)}T22:30:00.000Z`, wakeTime: `${d}T06:00:00.000Z`, quality: null, origin: 'manual', note: null });
    }
    ctx.repos.sleep.insert({ date: D, bedTime: `${addDays(D, -1)}T23:30:00.000Z`, wakeTime: `${D}T05:30:00.000Z`, quality: null, origin: 'manual', note: null });
    ctx.db.prepare("INSERT INTO mood_logs (id, date, slot, mood, energy, origin, created_at, updated_at) VALUES ('m1', ?, '10', 4, 3, 'web', 'x', 'x')").run(D);

    const r = await get(app, D);
    const sueno = r.body.factores.find((f: any) => f.clave === 'sueno');
    expect(sueno).toMatchObject({ hoy: 360, media: 450 });
    expect(r.body.franjas).toEqual([{ slot: '10', mood: 4, energy: 3 }]);
    expect(r.body.texto).toMatchObject({ origen: 'ia', frase: 'Día algo por debajo de tu media por el sueño.' });
    await get(app, D);
    expect(llamadas).toBe(1);
  });
});
