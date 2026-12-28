import { describe, expect, it } from 'vitest';
import type { OfficeWorker, RoomId } from '../src/shared/oficina';
import { STARTUP_TEAM } from '../src/shared/oficina';
import {
  FLOOR,
  MUEBLES,
  PANTALLAS,
  PASILLO,
  PUESTO_FIJO,
  ROOMS,
  SITIOS,
  colocar,
  dentro,
  detras,
  huella,
  iso,
  ordenar,
  room,
  sillas,
  solapan,
  U,
} from '../src/client/pages/oficina/plano';
import { ESCENAS, escena } from '../src/client/pages/oficina/escenas';
import { anchoEtiqueta } from '../src/client/pages/oficina/Persona';

const SALAS: RoomId[] = ['control', 'reuniones', 'principal', 'archivador', 'ordenador', 'fumadores'];

function worker(id: string, sala: RoomId, extra: Partial<OfficeWorker> = {}): OfficeWorker {
  const cfg = STARTUP_TEAM.find((t) => t.id === id) ?? STARTUP_TEAM[0]!;
  return {
    id,
    nombre: cfg.nombre,
    puesto: cfg.puesto,
    sala,
    estado: 'descansando',
    actividad: '',
    paso: null,
    desde: '2026-11-12T22:00:00.000Z',
    acciones: [],
    alerta: false,
    temporal: false,
    aspecto: cfg.aspecto,
    ...extra,
  };
}
const equipo = (sala: RoomId) => STARTUP_TEAM.map((t) => worker(t.id, sala));
const clave = (c: { x: number; y: number }) => `${c.x.toFixed(2)},${c.y.toFixed(2)}`;

describe('proyección isométrica', () => {
  it('x baja a la derecha, y baja a la izquierda y z sube', () => {
    expect(iso(0, 0)).toEqual({ x: 0, y: 0 });
    expect(iso(1, 0)).toEqual({ x: U, y: U / 2 });
    expect(iso(0, 1)).toEqual({ x: -U, y: U / 2 });
    expect(iso(2, 2, 1)).toEqual({ x: 0, y: U });
  });
});

describe('planta del piso 1', () => {
  it('tiene las 6 salas, dentro del piso y sin pisarse', () => {
    expect(ROOMS.map((r) => r.id).sort()).toEqual([...SALAS].sort());
    for (const r of ROOMS) expect(dentro(r, FLOOR), r.id).toBe(true);
    for (const a of ROOMS) for (const b of ROOMS) if (a !== b) expect(solapan(a, b), `${a.id}/${b.id}`).toBe(false);
  });

  it('las puertas caen dentro de su muro', () => {
    for (const r of ROOMS) {
      for (const p of r.puertas) {
        const [min, max] = p.lado === 'norte' || p.lado === 'sur' ? [r.x, r.x + r.w] : [r.y, r.y + r.d];
        expect(p.desde, r.id).toBeGreaterThan(min);
        expect(p.hasta, r.id).toBeLessThan(max);
        expect(p.hasta).toBeGreaterThan(p.desde);
      }
    }
  });

  it('muebles, sillas y sitios quedan dentro de su sala y los muebles no se pisan', () => {
    for (const id of SALAS) {
      const r = room(id);
      const cosas = [...MUEBLES[id], ...sillas(id)];
      for (const c of cosas) expect(dentro(c, r), c.id).toBe(true);
      for (const a of cosas) for (const b of cosas) if (a !== b) expect(solapan(a, b), `${a.id}/${b.id}`).toBe(false);
      for (const s of SITIOS[id]) expect(dentro(huella(s), r), `${id} ${clave(s)}`).toBe(true);
    }
    for (const p of PASILLO) {
      expect(dentro(p, FLOOR)).toBe(true);
      for (const r of ROOMS) expect(solapan(p, r), `${p.id}/${r.id}`).toBe(false);
    }
  });

  it('nadie de pie atraviesa un mueble y los sentados quedan delante de su asiento', () => {
    for (const id of SALAS) {
      const cosas = [...MUEBLES[id], ...sillas(id)];
      for (const s of SITIOS[id]) for (const c of cosas) expect(solapan(huella(s), c), `${id} ${clave(s)} / ${c.id}`).toBe(false);
    }
  });

  it('hay sitio para todos: 5 mesas, 8 sillas de reunión y terraza para el equipo', () => {
    expect(SITIOS.principal.length).toBe(5);
    expect(SITIOS.reuniones.filter((s) => s.silla).length).toBe(8);
    expect(SITIOS.fumadores.length).toBeGreaterThanOrEqual(STARTUP_TEAM.length);
    for (const id of SALAS) expect(SITIOS[id].length, id).toBeGreaterThanOrEqual(2);
    expect(new Set(SALAS.flatMap((id) => SITIOS[id].map((s) => `${id}:${clave(s)}`))).size).toBe(SALAS.reduce((n, id) => n + SITIOS[id].length, 0));
  });

  it('las pantallas cuelgan de muros del fondo y caben en ellos', () => {
    for (const p of PANTALLAS) {
      const r = room(p.sala);
      expect(r.abierta, p.sala).toBeFalsy();
      const [min, max] = p.lado === 'norte' ? [r.x, r.x + r.w] : [r.y, r.y + r.d];
      expect(p.desde).toBeGreaterThanOrEqual(min);
      expect(p.hasta).toBeLessThanOrEqual(max);
      for (const d of r.puertas.filter((q) => q.lado === p.lado)) expect(p.hasta <= d.desde || p.desde >= d.hasta, `${p.sala} tapa la puerta`).toBe(true);
    }
  });
});

describe('orden de dibujo (de atrás hacia delante)', () => {
  it('las salas se pintan sin que una del fondo tape a una de delante', () => {
    const orden = ordenar(ROOMS.map((r) => ({ r, id: r.id }))).map((o) => o.id);
    for (let i = 0; i < orden.length; i++) {
      for (let j = i + 1; j < orden.length; j++) {
        const a = room(orden[i]!);
        const b = room(orden[j]!);
        expect(detras(b, a) && !detras(a, b), `${b.id} debería ir antes que ${a.id}`).toBe(false);
      }
    }
    expect(orden.indexOf('reuniones')).toBeLessThan(orden.indexOf('principal'));
    expect(orden.indexOf('ordenador')).toBeLessThan(orden.indexOf('fumadores'));
  });

  it('silla → persona → mesa en el lado del fondo; mesa → silla → persona en el de delante', () => {
    const mesa = MUEBLES.reuniones.find((x) => x.tipo === 'mesaReunion')!;
    const [fondo, delante] = [SITIOS.reuniones[0]!, SITIOS.reuniones[4]!];
    const sillaDe = (s: { x: number; y: number }) => sillas('reuniones').find((c) => Math.abs(c.x + 0.3 - s.x) < 0.01 && Math.abs(c.y + 0.3 - s.y) < 0.01)!;
    const items = [
      { id: 'persona-delante', r: huella(delante) },
      { id: 'mesa', r: mesa },
      { id: 'persona-fondo', r: huella(fondo) },
      { id: 'silla-delante', r: sillaDe(delante) },
      { id: 'silla-fondo', r: sillaDe(fondo) },
    ];
    expect(ordenar(items).map((x) => x.id)).toEqual(['silla-fondo', 'persona-fondo', 'mesa', 'silla-delante', 'persona-delante']);
  });

  it('ordena bien una sala entera con todo el equipo sentado', () => {
    for (const sala of ['principal', 'reuniones', 'fumadores'] as const) {
      const items = [...MUEBLES[sala], ...sillas(sala)].map((x) => ({ id: x.id, r: x as { x: number; y: number; w: number; d: number } }));
      for (const c of colocar(equipo(sala))) items.push({ id: c.worker.id, r: huella(c) });
      const out = ordenar(items);
      expect(out.length).toBe(items.length);
      for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) expect(detras(out[j]!.r, out[i]!.r) && !detras(out[i]!.r, out[j]!.r), `${sala}: ${out[j]!.id} antes que ${out[i]!.id}`).toBe(false);
    }
  });
});

describe('colocar personitas', () => {
  it('en la sala principal cada uno va a su mesa, llegue en el orden que llegue', () => {
    const c = colocar([...equipo('principal')].reverse());
    for (const p of c) {
      const s = SITIOS.principal[PUESTO_FIJO[p.worker.id]!]!;
      expect({ x: p.x, y: p.y, pose: p.pose }).toEqual({ x: s.x, y: s.y, pose: 'sentado' });
    }
  });

  it('nunca pone a dos en el mismo sitio, en ninguna sala', () => {
    for (const sala of SALAS) {
      const c = colocar(equipo(sala));
      expect(new Set(c.map(clave)).size, sala).toBe(STARTUP_TEAM.length);
    }
  });

  it('roast-room: el coordinador y las 7 personas de paso caben sentados en la sala de reuniones', () => {
    const gente = [worker('coordinador', 'reuniones'), ...Array.from({ length: 7 }, (_, i) => worker(`roast-${i + 1}`, 'reuniones', { temporal: true }))];
    const c = colocar(gente);
    expect(c.every((p) => p.pose === 'sentado')).toBe(true);
    expect(new Set(c.map(clave)).size).toBe(8);
    // El coordinador preside: silla del fondo, en el centro.
    expect(clave(c[0]!)).toBe(clave(SITIOS.reuniones[0]!));
  });

  it('si la sala se llena, los que sobran quedan de pie dentro de la sala y sin amontonarse', () => {
    const gente = Array.from({ length: 14 }, (_, i) => worker(`extra-${i}`, 'archivador'));
    const c = colocar(gente);
    expect(new Set(c.map(clave)).size).toBe(14);
    for (const p of c) expect(dentro(huella(p), room('archivador')), clave(p)).toBe(true);
  });

  it('reparte bien un piso mezclado (simulación: coordinador al ordenador, el resto a fumar)', () => {
    const gente = STARTUP_TEAM.map((t) => worker(t.id, t.id === 'coordinador' ? 'ordenador' : 'fumadores'));
    const c = colocar(gente);
    expect(clave(c[0]!)).toBe(clave(SITIOS.ordenador[0]!));
    for (const p of c) expect(dentro(huella(p), room(p.worker.sala))).toBe(true);
  });
});

describe('escenas de ejemplo (vista previa sin servidor)', () => {
  it('cada escena es una actividad válida que se puede colocar', () => {
    expect(ESCENAS.length).toBeGreaterThanOrEqual(5);
    for (const e of ESCENAS) {
      const a = escena(e.id);
      expect(a.progreso).toBeGreaterThanOrEqual(0);
      expect(a.progreso).toBeLessThanOrEqual(100);
      const c = colocar(a.workers);
      expect(new Set(c.map((p) => `${p.worker.sala}:${clave(p)}`)).size, e.id).toBe(a.workers.length);
      expect(new Set(a.workers.map((w) => w.id)).size).toBe(a.workers.length);
    }
  });
  it('apagado = todos en fumadores; roast = 7 de paso en reuniones', () => {
    expect(escena('apagado').workers.every((w) => w.sala === 'fumadores' && w.estado === 'descansando')).toBe(true);
    const roast = escena('roast').workers.filter((w) => w.temporal);
    expect(roast.length).toBe(7);
    expect(roast.every((w) => w.sala === 'reuniones')).toBe(true);
  });
});

describe('etiqueta de la personita', () => {
  it('crece con el texto y tiene un mínimo', () => {
    expect(anchoEtiqueta('Coordinador')).toBeGreaterThan(anchoEtiqueta('Crítico'));
    expect(anchoEtiqueta('')).toBeGreaterThanOrEqual(18);
  });
});
