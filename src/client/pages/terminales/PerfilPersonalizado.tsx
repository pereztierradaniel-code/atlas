// Perfil de carga personalizado (decisión 3): qué plugins, MCP y skills carga la terminal. Solo se mandan
// NOMBRES del inventario de este PC; el servidor vuelve a comprobarlos.

import type { InventarioCarga, ModoSkill, PerfilCarga, ProviderId } from '@shared/terminales';
import { MCP_CLAUDE_AI, PLUGINS_SIEMPRE } from '@shared/terminales';
import { alternar } from './interfaz';

interface Props {
  proveedor: ProviderId;
  inventario: InventarioCarga | null;
  perfil: PerfilCarga;
  onCambio: (p: PerfilCarga) => void;
}

const MODOS: { id: ModoSkill; texto: string }[] = [
  { id: 'completa', texto: 'Completas' },
  { id: 'solo-nombre', texto: 'Solo el nombre (gasta menos)' },
  { id: 'apagada', texto: 'Apagadas' },
];

/** Perfil personalizado de partida: lo que esté activo ahora, sin MCP. */
export function perfilInicial(inv: InventarioCarga | null): PerfilCarga {
  return {
    plantilla: 'personalizado',
    plugins: inv ? inv.plugins.filter((p) => p.activo).map((p) => p.nombre) : [],
    mcp: [],
    skills: {},
    skillsResto: 'solo-nombre',
  };
}

export function PerfilPersonalizado({ proveedor, inventario, perfil, onCambio }: Props) {
  if (!inventario) return <p className="tm-hint">Elige una carpeta válida para ver lo que hay instalado.</p>;
  const esClaude = proveedor === 'claude';
  const mcp = proveedor === 'powershell' ? [] : [...inventario.mcp[proveedor], ...(esClaude ? [MCP_CLAUDE_AI] : [])];
  const plugins = perfil.plugins ?? [];
  const mcps = perfil.mcp ?? [];

  return (
    <div className="tm-custom">
      {esClaude && (
        <fieldset>
          <legend>Plugins</legend>
          {inventario.plugins.length === 0 && <p className="tm-hint">No hay plugins instalados.</p>}
          {inventario.plugins.map((p) => {
            const fijo = (PLUGINS_SIEMPRE as readonly string[]).includes(p.nombre);
            return (
              <label key={p.id} className="tm-check" title={p.id}>
                <input type="checkbox" checked={fijo || plugins.includes(p.nombre)} disabled={fijo} onChange={() => onCambio({ ...perfil, plugins: alternar(plugins, p.nombre) })} />
                {p.nombre}
                {fijo && <small> (siempre: seguridad)</small>}
              </label>
            );
          })}
        </fieldset>
      )}
      <fieldset>
        <legend>Servidores MCP</legend>
        {mcp.length === 0 && <p className="tm-hint">Esta CLI no tiene MCP configurados.</p>}
        {mcp.map((n) => (
          <label key={n} className="tm-check">
            <input type="checkbox" checked={mcps.includes(n)} onChange={() => onCambio({ ...perfil, mcp: alternar(mcps, n) })} />
            {n === MCP_CLAUDE_AI ? 'Conectores de claude.ai (Gmail, Calendar…)' : n}
          </label>
        ))}
      </fieldset>
      {esClaude && (
        <fieldset>
          <legend>Skills personales</legend>
          {inventario.skills.map((n) => (
            <label key={n} className="tm-check">
              <input
                type="checkbox"
                checked={perfil.skills[n] === 'completa'}
                onChange={(e) => {
                  const skills = { ...perfil.skills };
                  if (e.target.checked) skills[n] = 'completa';
                  else delete skills[n];
                  onCambio({ ...perfil, skills });
                }}
              />
              {n}
            </label>
          ))}
          <label className="tm-field-inline">
            Las demás skills
            <select value={perfil.skillsResto} onChange={(e) => onCambio({ ...perfil, skillsResto: e.target.value as ModoSkill })}>
              {MODOS.map((m) => (
                <option key={m.id} value={m.id}>{m.texto}</option>
              ))}
            </select>
          </label>
        </fieldset>
      )}
    </div>
  );
}
