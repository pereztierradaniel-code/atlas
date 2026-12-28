import { describe, expect, it } from 'vitest';
import type { OfficeWorker, RoomId } from '../src/shared/oficina';
import { STARTUP_TEAM } from '../src/shared/oficina';
import { ENTRADA, libre, longitud, puntoEn, ruta, zonaDe } from '../src/client/pages/oficina/caminos';
import { duracion, gesto } from '../src/client/pages/oficina/gestos';
import { ESCALON_MS, actualizar, andando, avanzar, enMarcha, opacidad, semilla, type Movimiento } from '../src/client/pages/oficina/movimiento';
import { MUEBLES, PASILLO, ROOMS, SITIOS, colocar, room, type Pt } from '../src/client/pages/oficina/plano';

const SALAS: RoomId[] = ['control', 'reuniones', 'principal', 'archivador', 'ordenador', 'fumadores'];

function worker(id: string, sala: RoomId, extra: Partial<OfficeWorker> = {}): OfficeWorker {
  const cfg = STARTUP_TEAM.find((t) => t.id === id) ?? STARTUP_TEAM[0]!;
  return { id, nombre: cfg.nombre, puesto: cfg.puesto, sala, estado: 'descansando', actividad: '', paso: null, desde: '2026-11-12T22:00:00.000Z', acciones: [], alerta: false, temporal: false, aspecto: cfg.aspecto, ...extra };
}
const equipo = (sala: RoomId) => STARTUP_TEAM.map((t) => worker(t.id, sala));

/** Puntos del camino cada 0,05 casillas. */
function muestras(r: Pt[]): Pt[] {
  const largo = longitud(r);
  const out: Pt[] = [];
  for (let d = 0; d <= largo; d += 0.05) out.push(puntoEn(r, d));
  out.push(r[r.length - 1]!);
  return out;
}

/** ¿El paso de `a` a `b` (que cambia de zona) cruza por una puerta de esa sala? */
function cruzaPorPuerta(sala: RoomId, a: Pt, b: Pt): boolean {
  const r = room(sala);
  const medio = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return r.puertas.some((p) => {
    const horizontal = p.lado === 'norte' || p.lado === 'sur';
    const linea = p.lado === 'norte' ? r.y : p.lado === 'sur' ? r.y + r.d : p.lado === 'oeste' ? r.x : r.x + r.w;
    const t = horizontal ? medio.x : medio.y;
    return Math.abs((horizontal ? medio.y : medio.x) - linea) < 0.1 && t >= p.desde && t <= p.hasta;
  });
}

const TODOS_LOS_MUEBLES = [...Object.values(MUEBLES).flat(), ...PASILLO];
const dentroDeMueble = (p: Pt) => TODOS_LOS_MUEBLES.some((m) => p.x > m.x + 0.01 && p.x < m.x + m.w - 0.01 && p.y > m.y + 0.01 && p.y < m.y + m.d - 0.01);

describe('caminos', () => {
  it('la entrada está en el pasillo y se puede pisar', () => {
    expect(zonaDe(ENTRADA)).toBeNull();
    expect(libre(ENTRADA)).toBe(true);
  });

  it('empieza y acaba en los puntos pedidos, y medir y recorrer cuadran', () => {
    const a = SITIOS.fumadores[0]!;
    const b = SITIOS.principal[0]!;
    const r = ruta(a, b);
    expect(r[0]).toEqual({ x: a.x, y: a.y });
    expect(r[r.length - 1]).toEqual({ x: b.x, y: b.y });
    const largo = longitud(r);
    expect(largo).toBeGreaterThanOrEqual(Math.hypot(a.x - b.x, a.y - b.y));
    expect(puntoEn(r, -1)).toEqual(r[0]);
    expect(puntoEn(r, 0)).toEqual(r[0]);
    expect(puntoEn(r, largo + 5)).toEqual(r[r.length - 1]);
  });

  it('de cualquier sitio a cualquier otro: solo se cambia de sala por una puerta y nunca se atraviesa un mueble', () => {
    const sitios = SALAS.flatMap((sala) => SITIOS[sala].map((s) => ({ sala, s })));
    let comprobados = 0;
    for (const desde of sitios) {
      for (const hasta of sitios) {
        if (desde === hasta) continue;
        const r = ruta(desde.s, hasta.s);
        const pts = muestras(r);
        const largo = longitud(r);
        for (let i = 1; i < pts.length; i++) {
          const antes = zonaDe(pts[i - 1]!);
          const ahora = zonaDe(pts[i]!);
          if (antes !== ahora) {
            // Nunca de sala a sala directamente: siempre hay pasillo en medio.
            expect(antes === null || ahora === null, `${desde.sala}→${hasta.sala}: salta de ${antes} a ${ahora}`).toBe(true);
            const sala = (antes ?? ahora)!;
            expect(cruzaPorPuerta(sala, pts[i - 1]!, pts[i]!), `${desde.sala}→${hasta.sala}: atraviesa un muro de ${sala} en ${pts[i]!.x.toFixed(2)},${pts[i]!.y.toFixed(2)}`).toBe(true);
          }
          // Los extremos pueden tocar un mueble (sentarse en el banco); el resto del camino, no.
          const d = i * 0.05;
          if (d > 0.7 && d < largo - 0.7) expect(dentroDeMueble(pts[i]!), `${desde.sala}→${hasta.sala}: pisa un mueble en ${pts[i]!.x.toFixed(2)},${pts[i]!.y.toFixed(2)}`).toBe(false);
        }
        comprobados++;
      }
    }
    expect(comprobados).toBeGreaterThan(500);
  }, 30_000);

  it('moverse dentro de la sala principal no sale de ella', () => {
    const r = ruta(SITIOS.principal[0]!, SITIOS.principal[4]!);
    expect(muestras(r).every((p) => zonaDe(p) === 'principal')).toBe(true);
  });

  it('las salas están conectadas por el pasillo: de fumadores a reuniones se pasa por él', () => {
    const zonas = new Set(muestras(ruta(SITIOS.fumadores[0]!, SITIOS.reuniones[0]!)).map(zonaDe));
    expect([...zonas].sort((a, b) => String(a).localeCompare(String(b)))).toEqual(['fumadores', null, 'reuniones'].sort((a, b) => String(a).localeCompare(String(b))));
  });
});

/** Avanza a pasos de 50 ms hasta que todos paran (o se acaba la paciencia). */
function hastaParar(m: Movimiento, maxMs = 60000): Movimiento {
  let t = 0;
  while (enMarcha(m) && t < maxMs) {
    m = avanzar(m, 50);
    t += 50;
  }
  return m;
}

describe('movimiento', () => {
  it('la primera vez coloca a todos en su sitio, sin andar', () => {
    const colocados = colocar(equipo('fumadores'));
    const m = actualizar(null, colocados);
    expect(enMarcha(m)).toBe(false);
    for (const c of colocados) expect(m.get(c.worker.id)).toMatchObject({ x: c.x, y: c.y, pose: c.pose, ruta: null });
    expect(avanzar(m, 100)).toBe(m);
  });

  it('al cambiar de sala salen de uno en uno, andan de pie y llegan a su mesa sentados', () => {
    const inicio = actualizar(null, colocar(equipo('fumadores')));
    const destino = colocar(equipo('principal'));
    let m = actualizar(inicio, destino);
    expect(enMarcha(m)).toBe(true);
    expect([...m.values()].map((a) => a.espera).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4].map((k) => k * ESCALON_MS));

    // Nadie da saltos: el primero empieza a andar justo desde donde estaba.
    const primero = [...m.values()].find((a) => a.espera === 0)!;
    const antes = inicio.get(primero.worker.id)!;
    m = avanzar(m, 50);
    const ahora = m.get(primero.worker.id)!;
    expect(Math.hypot(ahora.x - antes.x, ahora.y - antes.y)).toBeLessThan(0.3);
    expect(ahora.pose).toBe('pie');
    expect(andando(ahora)).toBe(true);

    m = hastaParar(m);
    expect(enMarcha(m)).toBe(false);
    for (const c of destino) expect(m.get(c.worker.id)).toMatchObject({ x: c.x, y: c.y, pose: 'sentado', ruta: null });
  });

  it('quien está sentado esperando su turno para salir sigue sentado hasta que se levanta', () => {
    const inicio = actualizar(null, colocar(equipo('principal')));
    const m = avanzar(actualizar(inicio, colocar(equipo('reuniones'))), 50);
    const ultimo = [...m.values()].sort((a, b) => b.espera - a.espera)[0]!;
    expect(ultimo.pose).toBe('sentado');
    expect(andando(ultimo)).toBe(false);
  });

  it('si cambia el destino a medio camino, sigue desde donde está', () => {
    let m = actualizar(actualizar(null, colocar([worker('coordinador', 'fumadores')])), colocar([worker('coordinador', 'principal')]));
    for (let i = 0; i < 30; i++) m = avanzar(m, 50);
    const medio = m.get('coordinador')!;
    expect(medio.ruta).not.toBeNull();
    const giro = actualizar(m, colocar([worker('coordinador', 'archivador')])).get('coordinador')!;
    expect({ x: giro.x, y: giro.y }).toEqual({ x: medio.x, y: medio.y });
    expect(giro.ruta![0]).toEqual({ x: medio.x, y: medio.y });
    expect(giro.espera).toBe(0);
  });

  it('si solo cambia el estado (misma sala), nadie se mueve', () => {
    const inicio = actualizar(null, colocar(equipo('principal')));
    const m = actualizar(inicio, colocar(equipo('principal').map((w) => ({ ...w, estado: 'trabajando' as const }))));
    expect(enMarcha(m)).toBe(false);
    expect(m.get('buscador')!.worker.estado).toBe('trabajando');
  });

  it('la gente de paso entra por la entrada y, al acabar, se va por ella y desaparece', () => {
    const fijos = [worker('coordinador', 'reuniones')];
    const jurado = [1, 2, 3].map((n) => worker(`roast-${n}`, 'reuniones', { temporal: true }));
    const inicio = actualizar(null, colocar(fijos));

    let m = actualizar(inicio, colocar([...fijos, ...jurado]));
    const nuevo = m.get('roast-1')!;
    expect({ x: nuevo.x, y: nuevo.y }).toEqual(ENTRADA);
    expect(nuevo.entra).toBe(true);
    expect(opacidad(nuevo)).toBe(0);
    m = hastaParar(m);
    expect(zonaDe(m.get('roast-3')!)).toBe('reuniones');
    expect(opacidad(m.get('roast-3')!)).toBe(1);

    m = actualizar(m, colocar(fijos));
    expect(m.get('roast-2')!.sale).toBe(true);
    expect(m.get('roast-2')!.destino).toEqual(ENTRADA);
    m = hastaParar(m);
    expect([...m.keys()]).toEqual(['coordinador']);
  });

  it('con movimiento reducido, todos aparecen en su sitio y los que se van desaparecen', () => {
    const inicio = actualizar(null, colocar([...equipo('fumadores'), worker('roast-1', 'reuniones', { temporal: true })]));
    const destino = colocar(equipo('principal'));
    const m = actualizar(inicio, destino, true);
    expect(enMarcha(m)).toBe(false);
    expect(m.size).toBe(5);
    for (const c of destino) expect(m.get(c.worker.id)).toMatchObject({ x: c.x, y: c.y });
  });
});

describe('gestos', () => {
  const sentado = { pose: 'sentado' as const, andando: false, zona: 'principal' as RoomId };

  it('trabajando en su mesa teclea; si revisa algo, lee; si espera, descansa', () => {
    expect(gesto(worker('clientes', 'principal', { estado: 'trabajando', actividad: 'Busca en internet' }), sentado)).toBe('teclea');
    expect(gesto(worker('coordinador', 'principal', { estado: 'trabajando', actividad: 'Guarda el informe de analista de clientes' }), sentado)).toBe('lee');
    expect(gesto(worker('critico', 'principal', { estado: 'esperando', actividad: 'Espera su turno' }), sentado)).toBe('reposo');
    expect(gesto(worker('buscador', 'principal', { estado: 'terminado' }), sentado)).toBe('reposo');
  });

  it('con un permiso pendiente o una pregunta se queda quieta', () => {
    expect(gesto(worker('viabilidad', 'principal', { estado: 'trabajando', alerta: true }), sentado)).toBe('quieto');
    expect(gesto(worker('coordinador', 'principal', { estado: 'ayuda' }), sentado)).toBe('quieto');
  });

  it('andando camina, y lleva el informe si va a guardarlo al archivador', () => {
    const pasillo = { pose: 'pie' as const, andando: true, zona: null };
    expect(gesto(worker('buscador', 'reuniones', { estado: 'trabajando' }), pasillo)).toBe('anda');
    expect(gesto(worker('coordinador', 'archivador', { estado: 'trabajando', actividad: 'Guarda el informe en el archivador' }), pasillo)).toBe('lleva');
    expect(gesto(worker('coordinador', 'archivador', { estado: 'trabajando' }), { pose: 'pie', andando: false, zona: 'archivador' })).toBe('lleva');
    expect(gesto(worker('coordinador', 'archivador', { estado: 'terminado' }), { pose: 'pie', andando: false, zona: 'archivador' })).toBe('reposo');
  });

  it('en la terraza unos fuman y otros no, siempre los mismos; en la reunión unos hablan y otros leen', () => {
    const terraza = { pose: 'pie' as const, andando: false, zona: 'fumadores' as RoomId };
    const gestos = STARTUP_TEAM.map((t) => gesto(worker(t.id, 'fumadores'), terraza));
    expect(new Set(gestos)).toEqual(new Set(['fuma', 'reposo']));
    expect(STARTUP_TEAM.map((t) => gesto(worker(t.id, 'fumadores'), terraza))).toEqual(gestos);
    expect(gesto(worker('coordinador', 'fumadores'), { ...terraza, pose: 'sentado' })).toBe('reposo');

    const reunion = { pose: 'sentado' as const, andando: false, zona: 'reuniones' as RoomId };
    const enReunion = new Set(STARTUP_TEAM.map((t) => gesto(worker(t.id, 'reuniones', { estado: 'trabajando' }), reunion)));
    expect(enReunion).toEqual(new Set(['habla', 'lee']));
  });

  it('semilla es estable y distinta entre compañeros', () => {
    expect(semilla('buscador')).toBe(semilla('buscador'));
    expect(new Set(STARTUP_TEAM.map((t) => semilla(t.id))).size).toBe(STARTUP_TEAM.length);
  });

  it('el tiempo se lee en lenguaje sencillo', () => {
    expect(duracion(-5)).toBe('0 s');
    expect(duracion(45_000)).toBe('45 s');
    expect(duracion(200_000)).toBe('3 min 20 s');
    expect(duracion(65 * 60_000)).toBe('1 h 05 min');
  });

  it('todas las salas tienen al menos una puerta por la que pasar', () => {
    for (const r of ROOMS) expect(r.puertas.length, r.id).toBeGreaterThan(0);
  });
});
