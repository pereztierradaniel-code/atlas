import { describe, expect, it } from 'vitest';
import { detectGame, isUsefulShortcut, matchesQuery, normalizeSettings, officeUrl, parseAcf, parseLibraryFolders, pickDisplay } from '../electron/logic.mjs';

const d = (id: number, w: number, h: number) => ({ id, bounds: { x: 0, y: 0, width: w, height: h } });

describe('pickDisplay', () => {
  const laptop = d(1, 1920, 1080);
  const tv = d(2, 3840, 2160);
  it('usa la pantalla guardada si sigue conectada', () => {
    expect(pickDisplay([laptop, tv], 1, 1)?.id).toBe(1);
  });
  it('sin guardada, prefiere la mayor que no sea la principal (la tele)', () => {
    expect(pickDisplay([laptop, tv], null, 1)?.id).toBe(2);
  });
  it('si la guardada se desconectó, cae a la tele o a la principal', () => {
    expect(pickDisplay([laptop, tv], 9, 1)?.id).toBe(2);
    expect(pickDisplay([laptop], 9, 1)?.id).toBe(1);
  });
  it('sin pantallas devuelve null', () => {
    expect(pickDisplay([], null, 1)).toBeNull();
  });
});

describe('detectGame', () => {
  it('detecta procesos instalados en carpetas de juegos', () => {
    expect(detectGame([{ name: 'chrome.exe', path: 'C:\\Program Files\\Google\\chrome.exe' }, { name: 'eldenring.exe', path: 'D:\\SteamLibrary\\steamapps\\common\\ELDEN RING\\eldenring.exe' }])).toBe('eldenring.exe');
  });
  it('ignora lanzadores y anticheats dentro de esas carpetas', () => {
    expect(detectGame([{ name: 'EasyAntiCheat.exe', path: 'C:\\steamapps\\common\\X\\EasyAntiCheat.exe' }])).toBeNull();
  });
  it('respeta la lista del usuario sin importar mayúsculas ni .exe', () => {
    expect(detectGame([{ name: 'Valorant-Win64-Shipping.exe', path: null }], ['valorant-win64-shipping'])).toBe('Valorant-Win64-Shipping.exe');
  });
  it('nada que detectar', () => {
    expect(detectGame([{ name: 'code.exe', path: 'C:\\code.exe' }])).toBeNull();
  });
});

describe('ajustes y Steam', () => {
  it('normaliza ajustes inválidos', () => {
    const sinVista = { previewBounds: null, previewDisplayId: null, previewOnTop: false };
    expect(normalizeSettings(null)).toEqual({ displayId: null, officeDisplayId: null, gameMode: true, extraGames: [], ...sinVista });
    expect(normalizeSettings({ displayId: 3, officeDisplayId: 1.5, gameMode: false, extraGames: ['a', 5] })).toEqual({ displayId: 3, officeDisplayId: null, gameMode: false, extraGames: ['a'], ...sinVista });
    expect(normalizeSettings({ officeDisplayId: 7 }).officeDisplayId).toBe(7);
  });
  it('abre la oficina en el piso pedido solo si es un numero valido', () => {
    expect(officeUrl('http://127.0.0.1:4310', 1)).toBe('http://127.0.0.1:4310/oficina?piso=1');
    expect(officeUrl('http://127.0.0.1:4310', '3')).toBe('http://127.0.0.1:4310/oficina?piso=3');
    expect(officeUrl('http://127.0.0.1:4310', '1&x=2')).toBe('http://127.0.0.1:4310/oficina');
    expect(officeUrl('http://127.0.0.1:4310', undefined)).toBe('http://127.0.0.1:4310/oficina');
  });
  it('lee appmanifest y bibliotecas de Steam', () => {
    expect(parseAcf('"AppState"\n{\n\t"appid"\t\t"1245620"\n\t"name"\t\t"ELDEN RING"\n}')).toEqual({ appid: '1245620', name: 'ELDEN RING' });
    expect(parseAcf('basura')).toBeNull();
    expect(parseLibraryFolders('"libraryfolders"{"0"{"path"\t"C:\\\\Program Files (x86)\\\\Steam"}"1"{"path" "D:\\\\SteamLibrary"}}')).toEqual(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
  });
  it('filtra accesos poco útiles y busca sin tildes', () => {
    expect(isUsefulShortcut('Uninstall Foo')).toBe(false);
    expect(isUsefulShortcut('Serato DJ Pro')).toBe(true);
    expect(matchesQuery('CV Nombre Apellido.pdf', 'nombre cv')).toBe(true);
    expect(matchesQuery('Prácticas', 'xyz')).toBe(false);
  });
});

describe('logos de las apps del lanzador', () => {
  const img = (url: string | null) => ({ isEmpty: () => url === null, toDataURL: () => url ?? '', resize: () => img(url) });

  it('un acceso directo prueba su icono, luego el programa y por último el propio acceso (solo los que existen)', async () => {
    const { iconSources } = await import('../electron/launcher.mjs');
    const exists = (p: unknown) => !String(p).includes('falta');
    expect(iconSources('C:/m/Discord.lnk', { icon: 'C:/d/app.ico', target: 'C:/d/Discord.exe' }, exists)).toEqual(['C:/d/app.ico', 'C:/d/Discord.exe', 'C:/m/Discord.lnk']);
    expect(iconSources('C:/m/AMD.lnk', { icon: '', target: '' }, exists)).toEqual(['C:/m/AMD.lnk']);
    expect(iconSources('C:/m/X.lnk', { icon: 'C:/falta.ico', target: 'C:/x.exe' }, exists)).toEqual(['C:/x.exe', 'C:/m/X.lnk']);
    expect(iconSources('C:/doc/informe.pdf', null, exists)).toEqual(['C:/doc/informe.pdf']);
  });

  it('abre los .ico como imagen (no el icono del tipo de archivo) y salta el icono genérico de Windows', async () => {
    const { firstRealIcon } = await import('../electron/launcher.mjs');
    const deps = {
      createFromPath: (p: string) => img(p.endsWith('.ico') ? 'data:ico-real' : null),
      getFileIcon: async (p: string) => img(p.endsWith('.lnk') ? 'data:generico' : 'data:exe-real'),
    };
    expect(await firstRealIcon(['C:/d/app.ico', 'C:/d/Discord.exe'], deps, 'data:generico')).toBe('data:ico-real');
    expect(await firstRealIcon(['C:/m/AMD.lnk'], deps, 'data:generico')).toBeNull();
    expect(await firstRealIcon(['C:/m/AMD.lnk', 'C:/x.exe'], deps, 'data:generico')).toBe('data:exe-real');
  });
});

describe('extractor de logos por lotes', () => {
  it('junta las peticiones que llegan a la vez en una sola ejecución y reparte el resultado', async () => {
    const { iconBatcher } = await import('../electron/launcher.mjs');
    const calls: string[][] = [];
    const get = iconBatcher(async (paths: string[]) => {
      calls.push(paths);
      return Object.fromEntries(paths.map((p) => [p, p.endsWith('falta.lnk') ? null : 'QUJD']));
    }, 5);
    const [a, b, c, a2] = await Promise.all([get('C:/a.lnk'), get('C:/b.exe'), get('C:/falta.lnk'), get('C:/a.lnk')]);
    expect(calls).toEqual([['C:/a.lnk', 'C:/b.exe', 'C:/falta.lnk']]);
    expect(a).toBe('data:image/png;base64,QUJD');
    expect(a2).toBe(a);
    expect(b).toBe('data:image/png;base64,QUJD');
    expect(c).toBeNull();
  });

  it('si el extractor falla, todo queda en null (la interfaz pone el icono de línea)', async () => {
    const { iconBatcher } = await import('../electron/launcher.mjs');
    const get = iconBatcher(async () => {
      throw new Error('powershell no disponible');
    }, 1);
    expect(await get('C:/a.lnk')).toBeNull();
  });
});
