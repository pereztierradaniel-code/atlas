import { HTTPException } from 'hono/http-exception';
import type { ZodType } from 'zod';

export class ApiError extends HTTPException {
  constructor(status: 400 | 403 | 404 | 409 | 422 | 429 | 502 | 503, message: string, readonly details?: unknown) {
    super(status, { message });
  }
}

export const notFound = (what = 'Recurso') => new ApiError(404, `${what} no encontrado`);

/** Valida con zod y lanza un 400 con los errores por campo. */
export function validate<S extends ZodType>(schema: S, data: unknown): ReturnType<S['parse']> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const issue of r.error.issues) {
      const key = issue.path.join('.') || '_';
      fields[key] ??= issue.message;
    }
    throw new ApiError(400, 'Datos no válidos', { fields });
  }
  return r.data as ReturnType<S['parse']>;
}

export async function readJson(req: { json: () => Promise<unknown> }): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new ApiError(400, 'El cuerpo de la petición no es JSON válido');
  }
}
