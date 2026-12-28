// Prueba real de OpenRouter: lista los modelos gratuitos con su puntuación, elige uno, hace una llamada real
// y muestra el estado de la cuenta (/api/v1/key). Necesita OPENROUTER_API_KEY en .env.
// Uso: npx.cmd tsx scripts/openrouter-smoke.ts

import { AlmacenMemoria } from '../src/server/openrouter/almacen';
import { Catalogo, listaDeEntorno } from '../src/server/openrouter/catalogo';
import { ClienteOpenRouter, claveDesdeEntorno } from '../src/server/openrouter/cliente';
import { ordenar } from '../src/server/openrouter/puntuacion';
import { Rotador } from '../src/server/openrouter/rotador';

const apiKey = claveDesdeEntorno();
if (!apiKey) {
  console.error('Falta OPENROUTER_API_KEY en .env.');
  process.exit(1);
}

const cliente = new ClienteOpenRouter({ apiKey });
const almacen = new AlmacenMemoria();
const filtro = {
  favoritos: listaDeEntorno(process.env.OPENROUTER_FAVORITOS),
  excluidos: listaDeEntorno(process.env.OPENROUTER_EXCLUIDOS),
};

try {
  const catalogo = new Catalogo(cliente, almacen, { filtro });
  await catalogo.cargar();
  const ordenados = ordenar(catalogo.listar(true), almacen.leerStats(), filtro, Date.now());
  console.log(`Modelos gratuitos con herramientas: ${ordenados.length}`);
  for (const { modelo, puntos } of ordenados.slice(0, 15)) {
    console.log(`  ${String(puntos).padStart(7)}  ${modelo.id}  (contexto ${modelo.contexto}${modelo.razonamiento ? ', razonamiento' : ''})`);
  }

  const rotador = new Rotador(() => ordenados.map((o) => o.modelo.id), almacen, {
    alAvisar: (a) => console.warn('AVISO:', a.mensaje),
  });
  console.log('Modelo elegido:', rotador.elegir() ?? '(ninguno)');

  const t0 = Date.now();
  const r = await rotador.ejecutar((modelo, restanteMs) =>
    cliente.chat({ model: modelo, messages: [{ role: 'user', content: 'Responde solo con la palabra: listo' }], max_tokens: 50 }, restanteMs),
  );
  console.log(`Respuesta de ${r.modelo} (${Date.now() - t0} ms):`, r.valor.mensaje.content);
  console.log('Cabeceras de límite:', r.valor.limites);

  const k = await cliente.clave();
  console.log('Estado de la cuenta:', { gratuita: k.gratuita, uso: k.uso, limite: k.limite, limiteRestante: k.limiteRestante });
  console.log('Cambios de modelo:', almacen.cambios());
} catch (e) {
  console.error('Fallo:', (e as Error).message);
  process.exitCode = 1;
}
