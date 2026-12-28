// Lector minimo de .xlsx (primera hoja) sin dependencias: un .xlsx es un zip con XML.
// Solo lo necesario para extractos bancarios: textos compartidos, textos en linea y
// numeros. Cada fila del resultado corresponde a la fila de la hoja (indice = fila - 1)
// y cada celda a su columna (A = 0), con '' en los huecos.

import { inflateRawSync } from 'node:zlib';

// Limites para que un archivo malicioso (bomba zip, filas desorbitadas) no tumbe el servidor.
const MAX_ENTRIES = 2000;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_ROWS = 100_000;
const MAX_COLS = 256;
const TOO_BIG = 'El archivo es demasiado grande o tiene un formato inesperado';

/** Descomprime solo las entradas que elige `want` (el resto del zip no se toca). */
function unzip(buf: Buffer, want: (names: string[]) => string[]): Map<string, Buffer> {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('no es un zip');
  const count = buf.readUInt16LE(end + 10);
  if (count === 0xffff || count > MAX_ENTRIES) throw new Error(TOO_BIG);
  let p = buf.readUInt32LE(end + 16);
  const entries = new Map<string, { method: number; size: number; rawSize: number; local: number }>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('directorio del zip dañado');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const rawSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    entries.set(name, { method, size, rawSize, local });
  }
  const files = new Map<string, Buffer>();
  for (const name of want([...entries.keys()])) {
    const e = entries.get(name)!;
    if (e.size === 0xffffffff || e.rawSize > MAX_ENTRY_BYTES) throw new Error(TOO_BIG);
    if (buf.readUInt32LE(e.local) !== 0x04034b50) throw new Error('entrada del zip dañada');
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const data = buf.subarray(start, start + e.size);
    if (e.method === 0) files.set(name, data);
    else if (e.method === 8) files.set(name, inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }));
    else throw new Error('compresión no admitida');
  }
  return files;
}

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (e[0] !== '#') return named[e.toLowerCase()]!;
    return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}

/** Texto de un nodo <si> o <is>: une todos sus <t> (el texto con formato va en varios trozos). */
const textOf = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1]!)).join('');

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsxRows(buf: Buffer): string[][] {
  let files: Map<string, Buffer>;
  let sheetName: string | undefined;
  try {
    files = unzip(buf, (names) => {
      sheetName = names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
      return [sheetName, 'xl/sharedStrings.xml'].filter((n): n is string => !!n && names.includes(n));
    });
  } catch (err) {
    if ((err as Error).message === TOO_BIG) throw err;
    throw new Error('El archivo no es un Excel (.xlsx) válido');
  }
  if (!sheetName) throw new Error('El archivo no es un Excel (.xlsx) válido: no tiene hojas');
  const shared = [...(files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]!));
  const sheet = files.get(sheetName)!.toString('utf8');

  const rows: string[][] = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNo = Number(/\br="(\d+)"/.exec(rm[1]!)?.[1] ?? rows.length + 1);
    if (rowNo > MAX_ROWS) throw new Error(TOO_BIG);
    const row: string[] = [];
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]!;
      const ref = /\br="([A-Z]+\d*)"/.exec(attrs)?.[1];
      const idx = ref ? colIndex(ref) : row.length;
      if (idx >= MAX_COLS) throw new Error(TOO_BIG);
      const type = /\bt="(\w+)"/.exec(attrs)?.[1];
      const body = cm[2] ?? '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = textOf(body);
      else if (v !== undefined) value = decode(v);
      while (row.length < idx) row.push('');
      row[idx] = value;
    }
    while (rows.length < rowNo - 1) rows.push([]);
    rows[rowNo - 1] = row;
  }
  return rows;
}
