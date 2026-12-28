// Datos de ejemplo de la Fase 1. En la Fase 2 se sustituyen por datos reales (/api/atlas/*).

import type { AtlasChatAttachment } from '@shared/atlas';
import type { SistemaEstado } from '@shared/sistema';

export interface MockTask {
  id: number;
  title: string;
  time?: string;
  done: boolean;
}

export const mockTasks: MockTask[] = [
  { id: 1, title: 'Sesión DJ', done: true },
  { id: 2, title: 'Revisar portfolio', done: false },
  { id: 3, title: 'Reunión Investigación', time: '18:00', done: false },
  { id: 4, title: 'Informe del hotel', done: false },
];

export const mockSistema: SistemaEstado = {
  cpu: 34,
  memoria: { usada: 9.2e9, total: 15e9 },
  grafica: { uso: 12, temp: 82 },
  disco: { libre: 43.5e9, total: 510e9 },
  bateria: { pct: 88, enchufado: true },
  pesado: { nombre: 'chrome', bytes: 2.1e9 },
};

export type DashKey = 'saldo' | 'tareas' | 'proyectos';

export const mockDash = {
  tareas: { done: 3, total: 5, next: 'Siguiente: Reunión 18:00' },
  proyectos: [
    { name: 'Jarvis', pct: 18 },
    { name: 'Investigación', pct: 30 },
    { name: 'Portfolio', pct: 45 },
  ],
  gastos: [40, 70, 55, 90, 35, 60],
};

export interface MockApp {
  id: string;
  name: string;
  kind: 'app' | 'archivo' | 'carpeta';
}

export const mockFavorites: MockApp[] = [
  { id: 'chrome', name: 'Navegador', kind: 'app' },
  { id: 'mail', name: 'Correo', kind: 'app' },
  { id: 'calendar', name: 'Calendario', kind: 'app' },
  { id: 'serato', name: 'Serato DJ', kind: 'app' },
  { id: 'files', name: 'Archivos', kind: 'carpeta' },
];

export const mockSearchable: MockApp[] = [
  ...mockFavorites,
  { id: 'cv', name: 'CV Nombre Apellido.pdf', kind: 'archivo' },
  { id: 'practicas', name: 'Prácticas', kind: 'carpeta' },
  { id: 'vscode', name: 'Código', kind: 'app' },
  { id: 'telegram', name: 'Telegram', kind: 'app' },
];

export interface ChatMsg {
  id: string | number;
  /** tool = linea corta de lo que hace el motor (leer, permiso concedido...). */
  from: 'user' | 'atlas' | 'tool';
  text: string;
  /** Resultado de una tarea de la oficina (botón «Abrir»). */
  adjunto?: AtlasChatAttachment;
}

export const initialChat: ChatMsg[] = [
  { id: 1, from: 'user', text: 'Pásame el currículum que guardé' },
  { id: 2, from: 'atlas', text: 'Lo tengo en Profesional. Te lo abro en el portátil.' },
];
