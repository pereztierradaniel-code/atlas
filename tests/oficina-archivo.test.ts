import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { listarInformes } from '../src/server/oficina/archivo';
import { defaultFloors } from '../src/server/oficina/floors';
import { Office } from '../src/server/oficina/office';

let raiz: string;
let inv: string;
let vault: string;

function escribe(file: string, text: string) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

const coordinador = (ambito: string, recomendada: string | null) =>
  JSON.stringify({ ambito, tema: ambito, conclusion: { recomendada }, ideas: [{ id: 'I1', nombre: 'Tienda de bicis' }, { id: 'I2', nombre: 'Huerto compartido' }] });

beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), 'oficina-archivo-'));
  inv = join(raiz, 'Investigaciones');
  vault = join(raiz, 'SegundoCerebro');
  mkdirSync(join(inv, 'informes'), { recursive: true });
  mkdirSync(vault, { recursive: true });
});
afterEach(() => rmSync(raiz, { recursive: true, force: true }));

describe('archivador de informes', () => {
  it('sin carpeta de informes devuelve una lista vacía', () => {
    rmSync(join(inv, 'informes'), { recursive: true });
    expect(listarInformes(inv, vault)).toEqual([]);
  });

  it('saca fecha, ámbito, página, nota e idea ganadora, del más reciente al más antiguo', () => {
    escribe(join(inv, 'informes', '2026-11-01 Ideas de negocio - Ocio en Lugo.md'), '# Ideas\n\nPágina privada: https://claude.ai/artifact/abc123XYZ\n');
    escribe(join(inv, 'informes', '2026-11-10 Empleo media jornada Monforte.md'), '# Empleo\n\nSin página\n');
    escribe(join(inv, 'informes', 'notas sueltas.md'), 'sin fecha: no es un informe');
    escribe(join(inv, 'trabajo', '2026-11-01-ideas-ocio', 'coordinador.json'), coordinador('Ocio en Lugo', 'I2'));
    escribe(join(vault, 'Investigaciones', '2026-11-01 Ideas de negocio - Ocio en Lugo.md'), 'nota');

    const lista = listarInformes(inv, vault);
    expect(lista.map((i) => i.fecha)).toEqual(['2026-11-10', '2026-11-01']);
    expect(lista[1]!).toEqual({
      id: '2026-11-01 Ideas de negocio - Ocio en Lugo',
      fecha: '2026-11-01',
      ambito: 'Ocio en Lugo',
      ganadora: 'Huerto compartido',
      web: 'https://claude.ai/artifact/abc123XYZ',
      nota: 'Investigaciones/2026-11-01 Ideas de negocio - Ocio en Lugo.md',
    });
    expect(lista[0]!).toMatchObject({ ambito: 'Empleo media jornada Monforte', ganadora: null, web: null, nota: null });
  });

  it.each([
    'Proyectos/Hotel/Investigacion',
    'Empresa/Marketing/Hotel Demo',
    'Empresa/Marketing/Hotel Demo/Investigacion',
    'Personal/Profesional',
    'Sistema/Seguridad',
  ])('enlaza la nota del informe guardada junto a su proyecto (%s)', (carpeta) => {
    escribe(join(inv, 'informes', '2026-11-07 Redes.md'), '# x');
    escribe(join(vault, ...carpeta.split('/'), '2026-11-07 Redes.md'), 'nota');
    expect(listarInformes(inv, vault)[0]!.nota).toBe(`${carpeta}/2026-11-07 Redes.md`);
  });

  it('si está en Investigaciones y junto al proyecto, manda Investigaciones', () => {
    escribe(join(inv, 'informes', '2026-11-07 Redes.md'), '# x');
    escribe(join(vault, 'Empresa', 'Marketing', 'Hotel Demo', '2026-11-07 Redes.md'), 'copia');
    escribe(join(vault, 'Investigaciones', '2026-11-07 Redes.md'), 'nota');
    expect(listarInformes(inv, vault)[0]!.nota).toBe('Investigaciones/2026-11-07 Redes.md');
  });

  it('con copia en la estructura vieja y en la nueva, enlaza la nueva', () => {
    escribe(join(inv, 'informes', '2026-11-07 Redes.md'), '# x');
    escribe(join(vault, 'Proyectos', 'Hotel', '2026-11-07 Redes.md'), 'vieja');
    escribe(join(vault, 'Empresa', 'Marketing', 'Hotel Demo', '2026-11-07 Redes.md'), 'nueva');
    expect(listarInformes(inv, vault)[0]!.nota).toBe('Empresa/Marketing/Hotel Demo/2026-11-07 Redes.md');
  });

  it('con dos informes de proyectos distintos enlaza cada uno con el suyo', () => {
    escribe(join(inv, 'informes', '2026-11-07 Redes.md'), '# x');
    escribe(join(inv, 'informes', '2026-11-08 Router.md'), '# x');
    escribe(join(vault, 'Empresa', 'Marketing', 'Hotel Demo', '2026-11-07 Redes.md'), 'nota');
    escribe(join(vault, 'Sistema', 'Seguridad', '2026-11-08 Router.md'), 'nota');
    expect(listarInformes(inv, vault).map((i) => i.nota)).toEqual(['Sistema/Seguridad/2026-11-08 Router.md', 'Empresa/Marketing/Hotel Demo/2026-11-07 Redes.md']);
  });

  it('con dos trabajos el mismo día elige el del mismo ámbito', () => {
    escribe(join(inv, 'informes', '2026-11-05 Ideas de negocio - Turismo.md'), '# x');
    escribe(join(inv, 'trabajo', '2026-11-05-ideas-ocio', 'coordinador.json'), coordinador('Ocio', 'I2'));
    escribe(join(inv, 'trabajo', '2026-11-05-ideas-turismo', 'coordinador.json'), coordinador('Turismo', 'I1'));
    expect(listarInformes(inv, vault)[0]!.ganadora).toBe('Tienda de bicis');
  });

  it('ignora enlaces que no son páginas de claude.ai y JSON rotos', () => {
    escribe(join(inv, 'informes', '2026-11-06 Ideas de negocio - Rara.md'), 'Página: https://ejemplo.com/artifact/abc123 javascript:alert(1)');
    escribe(join(inv, 'trabajo', '2026-11-06-ideas-rara', 'coordinador.json'), '{ roto');
    expect(listarInformes(inv, vault)[0]!).toMatchObject({ web: null, ganadora: null });
  });

  it('la ruta del piso devuelve los informes sin rutas del disco; los pisos en obras dan 404', async () => {
    escribe(join(inv, 'informes', '2026-11-01 Ideas de negocio - Ocio.md'), '# x');
    const ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: vault }));
    const office = new Office(ctx, { floors: defaultFloors({ OFICINA_STARTUP_DIR: inv }), recordDir: null });
    const app = createApp(ctx, { ai: null, office });
    const headers = { host: '127.0.0.1:4310' };
    const res = await app.request('/api/oficina/startup/informes', { headers });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(raiz.replace(/\\/g, '\\\\'));
    expect((JSON.parse(text) as { informes: { ambito: string }[] }).informes[0]!.ambito).toBe('Ocio');
    expect((await app.request('/api/oficina/piso-2/informes', { headers })).status).toBe(404);
  });
  it('un informe suelto en .html (sin .md) sale en el archivador con su documento; si hay .md del mismo nombre, van juntos', () => {
    escribe(join(inv, 'informes', '2026-11-23 Hotel Demo - Investigacion redes.html'), '<html>hotel</html>');
    escribe(join(inv, 'informes', '2026-11-14 Leads negocios.md'), '# leads');
    escribe(join(inv, 'informes', '2026-11-14 Leads negocios.html'), '<html>leads</html>');
    const lista = listarInformes(inv, vault, 60, { floorId: 'startup' });
    expect(lista.map((r) => r.ambito)).toEqual(['Hotel Demo - Investigacion redes', 'Leads negocios']);
    expect(lista[0]!.documento).toBe('/api/oficina/startup/informes/archivo/2026-11-23%20Hotel%20Demo%20-%20Investigacion%20redes.html');
    expect(lista[1]!.documento).toBe('/api/oficina/startup/informes/archivo/2026-11-14%20Leads%20negocios.html');
  });

  it('la ruta sirve el .html suelto con CSP y rechaza nombres raros', async () => {
    escribe(join(inv, 'informes', '2026-11-23 Hotel Demo.html'), '<html>hotel</html>');
    const ctx = createContext(loadConfig({ databasePath: ':memory:', vaultPath: vault }));
    const office = new Office(ctx, { floors: defaultFloors({ OFICINA_STARTUP_DIR: inv }), recordDir: null });
    const app = createApp(ctx, { ai: null, office });
    const headers = { host: '127.0.0.1:4310' };
    const ok = await app.request('/api/oficina/startup/informes/archivo/' + encodeURIComponent('2026-11-23 Hotel Demo.html'), { headers });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain('hotel');
    expect(ok.headers.get('content-security-policy')).toBeTruthy();
    const malo = await app.request('/api/oficina/startup/informes/archivo/' + encodeURIComponent('..\secreto.html'), { headers });
    expect(malo.status).toBe(400);
  });
});
