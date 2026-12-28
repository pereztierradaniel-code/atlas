// Uso: tsx scripts/reset-password.ts
// Borra la contraseña de Personal OS y cierra todas las sesiones. Despues, abre la app desde este
// equipo y crea una nueva en la pantalla de configuracion. Mientras no haya contraseña, la app solo responde en local.

import { loadConfig } from '../src/server/config';
import { createContext } from '../src/server/context';

const ctx = createContext(loadConfig());
const had = Boolean(ctx.kv.get('auth'));
ctx.kv.delete('auth');
const sessions = ctx.db.prepare('DELETE FROM auth_sessions').run().changes;
console.log(had ? 'Contraseña borrada.' : 'No había contraseña guardada.', `Sesiones cerradas: ${sessions}.`);
