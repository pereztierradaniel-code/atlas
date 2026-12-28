// Uso: tsx scripts/atlas-agent.ts report <id> "<Nombre>" "<frase de lo que hace>"
//      tsx scripts/atlas-agent.ts done <id>
// Avisa a Atlas de que un agente (Claude, Codex, un subagente...) esta trabajando o ha terminado.
// Atlas solo muestra los agentes reportados en los ultimos 3 minutos: repite el aviso si la tarea es larga.

import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';
import { removeAgent, reportAgent } from '../src/server/atlas';

const [cmd, id, name, task] = process.argv.slice(2);
if (!id || (cmd !== 'report' && cmd !== 'done') || (cmd === 'report' && !name)) {
  console.error('Uso: tsx scripts/atlas-agent.ts report <id> "<Nombre>" "<tarea>"  |  done <id>');
  process.exit(2);
}
const ctx = createContext(loadConfig());
if (cmd === 'report') reportAgent(ctx, { id, name: name!, task: task ?? 'En marcha' });
else removeAgent(ctx, id);
