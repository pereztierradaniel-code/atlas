// Prueba real de la IA del dashboard con la sesion de Claude Code: npx tsx scripts/ia-smoke.ts [foto]
import { readFileSync } from 'node:fs';
import { ClaudeCodeProvider } from '../src/server/ai/provider';

const p = new ClaudeCodeProvider(process.env.AI_MODEL ?? 'claude-haiku-5-5');
const t0 = Date.now();
console.log('1) texto:', await p.complete({ system: 'Responde en una frase en español.', messages: [{ role: 'user', content: '¿Cuántas kcal tiene un plátano mediano?' }] }), `(${Date.now() - t0} ms)`);
const schema = { type: 'object', additionalProperties: false, required: ['reply'], properties: { reply: { type: 'string' } } };
console.log('2) json:', await p.complete({ system: 'Eres un asistente de nutrición.', messages: [{ role: 'user', content: 'Dame un consejo corto.' }], jsonSchema: schema }));
const foto = process.argv[2];
if (foto) {
  const mediaType = /\.png$/i.test(foto) ? 'image/png' : /\.webp$/i.test(foto) ? 'image/webp' : 'image/jpeg';
  const itemSchema = { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'grams', 'kcalPer100'], properties: { name: { type: 'string' }, grams: { type: 'number' }, kcalPer100: { type: 'number' } } } } } };
  console.log('3) foto:', await p.complete({ system: 'Estimas alimentos visibles en una foto de comida (nombre en español, gramos, kcal/100 g).', messages: [{ role: 'user', content: 'Estima los alimentos de esta comida.' }], image: { mediaType, base64: readFileSync(foto).toString('base64') }, jsonSchema: itemSchema }));
}
