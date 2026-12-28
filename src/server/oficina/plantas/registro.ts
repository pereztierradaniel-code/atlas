// Registro de las plantas de la App Oficina. De aquí salen los pisos (`floors.ts`) y los alias con los
// que Atlas reconoce a qué planta delegar (`atlas-motor/delegacion.ts`).
// Añadir una planta = añadir una entrada aquí.

import { homedir } from 'node:os';
import { join } from 'node:path';
import { ESTUDIO_TEAM, STARTUP_TEAM, type WorkerConfig } from '@shared/oficina';

/** Qué modelos usa la planta para sus subagentes. mixto = Claude y gratuitos de OpenRouter. */
export type PerfilModelos = 'claude' | 'gratuito' | 'mixto';

export interface PlantaDef {
  /** Id interno. El piso 1 sigue siendo `startup` para no perder su historial guardado. */
  id: string;
  numero: number;
  nombre: string;
  /** Formas de nombrarla que Dani puede usar (sin distinguir mayúsculas ni tildes). */
  alias: string[];
  /** Carpeta de trabajo. null = aún sin carpeta (preparada o en obras). */
  cwd: string | null;
  /** Lista para recibir tareas. */
  operativa: boolean;
  /** Definida (tablas, interfaces) pero desactivada todavía. */
  preparada: boolean;
  /** Modelo del coordinador (p. ej. «claude-opus-5-5» u «or:auto»). null = sin coordinador. */
  modeloCoordinador: string | null;
  perfilModelos: PerfilModelos;
  /** Equipo fijo. El primero es el coordinador. */
  equipoBase: WorkerConfig[];
  /** Skills que encienden el modo completo (ver `isFullModeRequest`). */
  triggers: string[];
  /** Orden de la cadena de ideas-negocio (ids del equipo, sin el coordinador). */
  cadena: string[];
  /** Trabaja sin que Dani mire (avisa solo al acabar). */
  segundoPlano: boolean;
  /** Al reiniciar, reanuda sola las tareas interrumpidas. */
  reanudarAuto: boolean;
  /** Solo se le habla por su chat: no recibe tareas delegadas (el trabajo lo lanza otro). */
  soloChat?: boolean;
}

export const TOTAL_PLANTAS = 5;

export const MODELO_INVESTIGACION_POR_DEFECTO = 'claude-opus-5-5';

export function registroPlantas(env: Record<string, string | undefined> = process.env): PlantaDef[] {
  const plantas: PlantaDef[] = [
    {
      id: 'startup',
      numero: 1,
      nombre: 'Investigación',
      alias: [
        'planta de investigación',
        'piso de investigación',
        'investigación',
        'piso 1',
        'planta 1',
        'piso uno',
        'planta uno',
        'primera planta',
        'primer piso',
        // Nombre anterior: se sigue entendiendo.
        'start up',
        'startup',
      ],
      cwd: env.OFICINA_STARTUP_DIR || join(homedir(), 'Documents', 'Investigaciones'),
      operativa: true,
      preparada: false,
      modeloCoordinador: env.OFICINA_INVESTIGACION_MODELO || MODELO_INVESTIGACION_POR_DEFECTO,
      perfilModelos: 'mixto',
      equipoBase: STARTUP_TEAM,
      // «founder:» y «founder-» para no confundir la palabra suelta «founder».
      triggers: ['ideas-negocio', 'consejo-investigacion', 'roast-room', 'founder:', 'founder-'],
      cadena: ['buscador', 'clientes', 'viabilidad', 'critico'],
      segundoPlano: false,
      reanudarAuto: false,
    },
    {
      id: 'piso-2',
      numero: 2,
      nombre: 'Tareas automatizadas',
      alias: ['planta de tareas automatizadas', 'piso de tareas automatizadas', 'tareas automatizadas', 'piso 2', 'planta 2', 'piso dos', 'planta dos', 'segunda planta', 'segundo piso'],
      cwd: null,
      operativa: false,
      preparada: true,
      modeloCoordinador: 'or:auto',
      perfilModelos: 'gratuito',
      equipoBase: [],
      triggers: [],
      cadena: [],
      segundoPlano: true,
      reanudarAuto: true,
    },
    {
      id: 'piso-3',
      numero: 3,
      nombre: 'Rutinas',
      alias: ['planta de rutinas', 'piso de rutinas', 'rutinas', 'piso 3', 'planta 3', 'piso tres', 'planta tres', 'tercera planta', 'tercer piso'],
      cwd: null,
      operativa: false,
      preparada: true,
      modeloCoordinador: 'or:auto',
      perfilModelos: 'gratuito',
      equipoBase: [],
      triggers: [],
      cadena: [],
      segundoPlano: true,
      reanudarAuto: false,
    },
    {
      // El trabajo lo lanza el vigilante de videos-redes; el piso lo enseña (ver estudio-video.ts).
      id: 'estudio-video',
      numero: 4,
      nombre: 'Estudio de vídeo',
      alias: ['estudio de vídeo', 'estudio de vídeos', 'planta de vídeos', 'piso de vídeos', 'piso 4', 'planta 4', 'piso cuatro', 'planta cuatro', 'cuarta planta', 'cuarto piso'],
      cwd: env.OFICINA_ESTUDIO_DIR || join(homedir(), 'Documents', 'Codigo', 'Automatizaciones', 'videos-redes'),
      operativa: true,
      preparada: false,
      modeloCoordinador: null,
      perfilModelos: 'claude',
      equipoBase: ESTUDIO_TEAM,
      triggers: [],
      cadena: [],
      segundoPlano: true,
      reanudarAuto: false,
      soloChat: true,
    },
  ];
  for (let n = plantas.length + 1; n <= TOTAL_PLANTAS; n++) {
    plantas.push({
      id: `piso-${n}`,
      numero: n,
      nombre: `Piso ${n}`,
      alias: [`piso ${n}`, `planta ${n}`],
      cwd: null,
      operativa: false,
      preparada: false,
      modeloCoordinador: null,
      perfilModelos: 'claude',
      equipoBase: [],
      triggers: [],
      cadena: [],
      segundoPlano: false,
      reanudarAuto: false,
    });
  }
  return plantas;
}
