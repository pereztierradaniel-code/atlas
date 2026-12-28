// Atlas es para la tele y el portátil: en un teléfono hay demasiada información y se va a Personal OS.
export function esMovil(w: Window): boolean {
  if ('atlasShell' in w) return false;
  return w.matchMedia('(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (max-height: 500px)').matches;
}
