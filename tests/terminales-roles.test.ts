// Rol de una terminal de Claude: fichas de `.claude/agents` de la carpeta y cómo se le pasan al arrancar.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { construirArranque, type Ejecutables } from '../src/server/terminales/proveedores';
import { leerRol, listarRoles } from '../src/server/terminales/roles';

const E: Ejecutables = { claude: 'C:\\bin\\claude.exe', node: 'C:\\node\\node.exe', codexJs: 'C:\\npm\\codex.js', opencode: 'C:\\npm\\opencode.exe', powershell: 'C:\\Windows\\powershell.exe' };

let carpeta: string;
const ficha = (nombre: string, cabecera: string, cuerpo: string) => writeFileSync(join(carpeta, '.claude', 'agents', `${nombre}.md`), `---\nname: ${nombre}\n${cabecera}\n---\n\n${cuerpo}\n`);

beforeEach(() => {
  carpeta = mkdtempSync(join(tmpdir(), 'term-roles-'));
  mkdirSync(join(carpeta, '.claude', 'agents'), { recursive: true });
});
afterEach(() => rmSync(carpeta, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

describe('roles de una carpeta', () => {
  it('lista los fijos primero, con su modelo recomendado y si escriben', () => {
    ficha('a-suplente', 'description: Suplente (solo si ningún rol fijo sirve). Marca.', '# Marca\n## Modelo recomendado\nSonnet.');
    ficha('revisor', 'description: Revisa.\ndisallowedTools: Write, Edit, NotebookEdit', '# Revisión\n## Modelo recomendado\nSonnet.');
    ficha('disenador', 'description: Diseña.', '# Diseño\r\n## Modelo recomendado\r\nOpus.');
    expect(listarRoles(carpeta)).toEqual([
      { nombre: 'disenador', descripcion: 'Diseña.', suplente: false, modelo: 'opus', escribe: true },
      { nombre: 'revisor', descripcion: 'Revisa.', suplente: false, modelo: 'sonnet', escribe: false },
      { nombre: 'a-suplente', descripcion: 'Suplente (solo si ningún rol fijo sirve). Marca.', suplente: true, modelo: 'sonnet', escribe: true },
    ]);
  });

  it('una carpeta sin fichas no tiene roles; un nombre raro no se lee', () => {
    expect(listarRoles(join(carpeta, 'no-existe'))).toEqual([]);
    writeFileSync(join(carpeta, 'fuera.md'), 'texto');
    expect(leerRol(carpeta, '..\\..\\fuera')).toBeNull();
    expect(leerRol(carpeta, 'nadie')).toBeNull();
  });

  it('si la cabecera no se entiende, la ficha no sirve como rol (nunca arranca sin sus bloqueos)', () => {
    const casos: Record<string, string> = {
      'lista-yaml': '---\ndescription: x\ndisallowedTools:\n  - Write\n---\nNormas.',
      corchetes: '---\ndescription: x\ndisallowedTools: [Write, Edit]\n---\nNormas.',
      'sin-comas': '---\ndescription: x\ndisallowedTools: Write Edit\n---\nNormas.',
      raro: '---\ndescription: x\ndisallowedTools: Write, --dangerously-skip-permissions\n---\nNormas.',
      permitidas: '---\ndescription: x\ntools: Bash(rm *)\n---\nNormas.',
      'cierre-con-espacio': '---\ndescription: x\ndisallowedTools: Write\n--- \nNormas.',
      vacia: '',
    };
    for (const [nombre, texto] of Object.entries(casos)) {
      writeFileSync(join(carpeta, '.claude', 'agents', `${nombre}.md`), texto);
      expect(leerRol(carpeta, nombre), nombre).toBeNull();
    }
    expect(listarRoles(carpeta)).toEqual([]);
  });

  it('lee fichas con BOM y herramientas con guion', () => {
    writeFileSync(join(carpeta, '.claude', 'agents', 'bom.md'), '﻿---\r\ndescription: x\r\ndisallowedTools: Write, mcp__claude-in-chrome__navigate\r\n---\r\nNormas.');
    expect(leerRol(carpeta, 'bom')).toMatchObject({ prohibidas: ['Write', 'mcp__claude-in-chrome__navigate'], permitidas: null, instrucciones: 'Normas.' });
  });

  it('respeta «tools:» y solo dice que no escribe si no puede ni escribir ni editar', () => {
    ficha('lector', 'description: x\ntools: Read, Grep', 'Lee.');
    ficha('sin-write', 'description: x\ndisallowedTools: Write', 'Edita.');
    expect(leerRol(carpeta, 'lector')).toMatchObject({ permitidas: ['Read', 'Grep'], escribe: false });
    expect(leerRol(carpeta, 'sin-write')).toMatchObject({ escribe: true });
  });

  it('un nombre repetido en fijos y suplentes sale una sola vez, el fijo', () => {
    mkdirSync(join(carpeta, '.claude', 'agentes-suplentes'), { recursive: true });
    ficha('doble', 'description: Fijo.', 'Normas.');
    writeFileSync(join(carpeta, '.claude', 'agentes-suplentes', 'doble.md'), '---\ndescription: Otro.\n---\nNormas.');
    expect(listarRoles(carpeta).map((r) => r.descripcion)).toEqual(['Fijo.']);
  });
});

describe('arranque con rol', () => {
  const rol = { nombre: 'revisor', instrucciones: 'Revisa en móvil y escritorio.', prohibidas: ['Write', 'Edit'], permitidas: null };

  it('añade las instrucciones a las de Claude y bloquea la edición, sin sustituir nada', () => {
    const { args } = construirArranque('claude-sonnet', E, {}, { rol });
    const texto = args[args.indexOf('--append-system-prompt') + 1]!;
    expect(texto).toContain('revisor');
    expect(texto).toContain('Revisa en móvil y escritorio.');
    expect(args).toContain('--disallowedTools=Write,Edit');
    expect(args).not.toContain('--agent');
    expect(args).not.toContain('--system-prompt');
    // El bloqueo de secretos sigue puesto.
    expect(args).toContain('--settings');
  });

  it('con lista de herramientas permitidas deja solo esas', () => {
    expect(construirArranque('claude-sonnet', E, {}, { rol: { ...rol, permitidas: ['Read', 'Grep', 'mcp__x__y'] } }).args).toContain('--tools=Read,Grep');
    expect(construirArranque('claude-sonnet', E, {}, { rol }).args.some((a) => a.startsWith('--tools'))).toBe(false);
  });

  it('un rol que escribe no bloquea herramientas; sin rol no cambia nada; Codex lo ignora', () => {
    expect(construirArranque('claude-sonnet', E, {}, { rol: { ...rol, prohibidas: [] } }).args.some((a) => a.startsWith('--disallowedTools'))).toBe(false);
    expect(construirArranque('claude-sonnet', E, {}).args).not.toContain('--append-system-prompt');
    expect(construirArranque('codex', E, {}, { rol }).args).not.toContain('--append-system-prompt');
  });
});
