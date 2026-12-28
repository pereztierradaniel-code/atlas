// Modo demostración y grabación.
// - Grabación: con OFICINA_GRABAR=1, cada evento de oficina de un piso se añade a un .jsonl (solo los
//   campos mínimos de events.ts, sin prompts). Así una ideas-negocio real queda lista para repetirla.
// - Demostración: reproduce una grabación (o la de ejemplo de abajo) contra la máquina de estados del
//   piso, sin tocar el chat ni gastar tokens. Sirve para probar la interfaz.

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OfficeEvent, ToolUseLite } from './events';

/** Un paso grabado: `t` = milisegundos desde el principio. */
export interface RecordedStep {
  t: number;
  ev: OfficeEvent;
}

export class Recorder {
  private start = new Map<string, { file: string; at: number }>();

  constructor(
    private dir: string,
    private now: () => Date = () => new Date(),
  ) {}

  /** Empieza un archivo nuevo para ese piso (al encender el modo completo). */
  begin(floorId: string): string {
    mkdirSync(this.dir, { recursive: true });
    const stamp = this.now().toISOString().replace(/[:.]/g, '-');
    const file = join(this.dir, `${floorId}-${stamp}.jsonl`);
    this.start.set(floorId, { file, at: this.now().getTime() });
    return file;
  }

  write(floorId: string, ev: OfficeEvent): void {
    const cur = this.start.get(floorId) ?? (this.begin(floorId), this.start.get(floorId)!);
    const step: RecordedStep = { t: this.now().getTime() - cur.at, ev };
    appendFileSync(cur.file, `${JSON.stringify(step)}\n`, 'utf8');
  }
}

export function readRecording(file: string): RecordedStep[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as RecordedStep);
}

/** Reproduce pasos con temporizadores. `speed` 10 = diez veces más rápido. */
export class DemoPlayer {
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor(
    private steps: RecordedStep[],
    private onStep: (ev: OfficeEvent) => void,
    private onDone: () => void,
  ) {}

  play(speed = 1): void {
    this.stop();
    const k = Math.max(0.1, speed);
    for (const s of this.steps) this.timers.push(setTimeout(() => this.onStep(s.ev), s.t / k));
    const last = this.steps.at(-1)?.t ?? 0;
    this.timers.push(setTimeout(() => this.onDone(), last / k + 50));
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
}

// ---------------------------------------------------------------- grabación de ejemplo

let seq = 0;
const id = (p: string) => `demo-${p}-${++seq}`;
const tool = (name: string, input: ToolUseLite['input'] = {}, toolId = id(name.toLowerCase())): ToolUseLite => ({ id: toolId, name, input });

/** Una ideas-negocio completa (unos 3 min a velocidad 1), con búsquedas de cada agente y la reunión final. */
export function sampleIdeasNegocio(): RecordedStep[] {
  seq = 0;
  const steps: RecordedStep[] = [];
  let t = 0;
  const at = (dt: number, ev: OfficeEvent) => {
    t += dt;
    steps.push({ t, ev });
  };
  const askId = 'demo-ask-1';

  at(500, { k: 'tools', parent: null, uses: [tool('Skill', { skill: 'ideas-negocio' })] });
  at(2500, { k: 'tools', parent: null, uses: [tool('AskUserQuestion', {}, askId)] });
  at(9000, { k: 'results', parent: null, ids: [askId] });
  at(1500, { k: 'tools', parent: null, uses: [tool('Write', { file_path: 'trabajo/2026-11-12-ideas-demo/contexto.md' })] });

  const chain: [string, string, string[]][] = [
    ['buscador', 'Buscador de oportunidades', ['problemas sin resolver peluquerías España', 'quejas clientes peluquería reddit', 'tendencias belleza 2026 INE']],
    ['clientes', 'Analista de clientes', ['cuánto pagan por corte a domicilio', 'reseñas peluquería a domicilio Madrid']],
    ['viabilidad', 'Analista de viabilidad', ['licencia peluquería requisitos ayuntamiento', 'coste alquiler local 40 m2 Madrid', 'ayudas autónomos 2026']],
    ['critico', 'Revisor crítico', ['competidores peluquería a domicilio app', 'fracaso startups belleza a domicilio']],
  ];
  for (const [rol, desc, queries] of chain) {
    const agentId = `demo-agent-${rol}`;
    at(1500, { k: 'tools', parent: null, uses: [tool('Agent', { description: desc, subagent_type: 'general-purpose', rol }, agentId)] });
    at(2000, { k: 'tools', parent: agentId, uses: [tool('Skill', { skill: 'agent-reach' })] });
    for (const q of queries) {
      at(3500, { k: 'tools', parent: agentId, uses: [tool('WebSearch', { query: q })] });
      at(3000, { k: 'tools', parent: agentId, uses: [tool('WebFetch', { url: 'https://www.ine.es/' })] });
    }
    at(3000, { k: 'results', parent: null, ids: [agentId] });
    at(1200, { k: 'tools', parent: null, uses: [tool('Write', { file_path: `trabajo/2026-11-12-ideas-demo/${rol}.md` })] });
  }

  const coordId = 'demo-agent-coordinador';
  at(1500, { k: 'tools', parent: null, uses: [tool('Agent', { description: 'Coordinador', subagent_type: 'general-purpose', rol: 'coordinador' }, coordId)] });
  at(12000, { k: 'results', parent: null, ids: [coordId] });
  at(2500, { k: 'tools', parent: null, uses: [tool('Bash')] });
  at(3000, { k: 'tools', parent: null, uses: [tool('Write', { file_path: 'informes/2026-11-12 Ideas de negocio - demo.md' })] });
  at(3000, { k: 'end', ok: true });
  return steps;
}
