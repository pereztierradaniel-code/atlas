// Estimación de una comida a partir de una foto. La usan la web (/api/ai/meal-photo) y el iPhone
// (/ios/foto). Solo estima: no guarda nada; el registro lo confirma el usuario aparte.

import { z } from 'zod';
import type { AppContext } from './context';
import { runAi, type AiProvider } from './ai/provider';
import { ApiError, validate } from './http';

export const itemComidaSchema = z.object({
  name: z.string().min(1).max(80),
  grams: z.number().min(0).max(5000),
  kcalPer100: z.number().min(0).max(900),
  proteinPer100: z.number().min(0).max(100),
  carbsPer100: z.number().min(0).max(100),
  fatPer100: z.number().min(0).max(100),
});
export type ItemComida = z.infer<typeof itemComidaSchema>;

export async function estimarComidaFoto(ctx: AppContext, ai: AiProvider | null, image: string): Promise<ItemComida[]> {
  const [, mediaType, base64] = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(image) ?? [];
  if (!mediaType || !base64) throw new ApiError(400, 'Imagen no válida');
  const out = await runAi(ctx, ai, {
    system:
      'Estimas de forma orientativa los alimentos visibles en una foto de comida. Devuelve una lista con nombre en espanol, gramos estimados y valores nutricionales aproximados por 100 g. Son estimaciones visuales, no mediciones. Si no ves comida, devuelve una lista vacia.',
    messages: [{ role: 'user', content: 'Estima los alimentos y cantidades de esta comida.' }],
    image: { mediaType: mediaType as 'image/jpeg', base64 },
    jsonSchema: {
      type: 'object', additionalProperties: false, required: ['items'],
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['name', 'grams', 'kcalPer100', 'proteinPer100', 'carbsPer100', 'fatPer100'],
            properties: {
              name: { type: 'string' }, grams: { type: 'number' }, kcalPer100: { type: 'number' },
              proteinPer100: { type: 'number' }, carbsPer100: { type: 'number' }, fatPer100: { type: 'number' },
            },
          },
        },
      },
    },
  });
  let json: unknown;
  try {
    json = JSON.parse(out);
  } catch {
    throw new ApiError(502, 'La respuesta de la IA no tenía el formato esperado');
  }
  return validate(z.object({ items: z.array(itemComidaSchema).max(20) }), json).items;
}
