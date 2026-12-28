// Atlas ↔ terminales en la pantalla: en el escritorio (Electron) cada una es una ventana; en la web, una página.

interface ShellTerminales {
  openTerminals?: () => Promise<boolean>;
  openOffice?: (piso?: number) => Promise<boolean>;
  backToAtlas?: () => Promise<void>;
}
const shell = (): ShellTerminales | undefined =>
  typeof window === 'undefined' ? undefined : (window as unknown as { atlasShell?: ShellTerminales }).atlasShell;

/** Desde Atlas: abre la ventana de terminales (o la página /terminales en el navegador). */
export function abrirTerminales(): void {
  const s = shell();
  if (s?.openTerminals) void s.openTerminals();
  else window.location.assign('/terminales');
}

/** Desde las terminales: cierra su ventana y enseña Atlas (las terminales siguen en marcha en el servidor). */
export function volverAAtlasDesdeTerminales(): void {
  const s = shell();
  if (s?.backToAtlas) void s.backToAtlas();
  else window.location.assign('/atlas');
}

/** Desde las terminales: abre la oficina (en el escritorio, en su ventana; las terminales siguen abiertas). */
export function irALaOficina(): void {
  const s = shell();
  if (s?.openOffice) void s.openOffice();
  else window.location.assign('/oficina');
}
