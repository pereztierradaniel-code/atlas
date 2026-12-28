// Lectura tolerante de los archivos de videos-redes: pueden faltar, estar a medias o traer algo inesperado.
export type Obj = Record<string, unknown>;
export const obj = (x: unknown): Obj => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Obj) : {});
export const lista = (x: unknown): Obj[] => (Array.isArray(x) ? x.filter((y) => y && typeof y === 'object') : []) as Obj[];
export const REDES: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram' };
