# Logos reales de apps para el lanzador de Atlas (lo llama electron/launcher.mjs).
# Entrada: -Lista <archivo .json con un array de rutas (.lnk, .exe, .ico, carpetas...)>.
# Salida (stdout): JSON { "<ruta>": "<png 64 px en base64>" | null }.
# Orden por ruta:
#   1. El icono que pinta el Explorador (IShellItemImageFactory, solo icono, sin flecha de acceso directo):
#      resuelve todo tipo de accesos directos (también los de instaladores, como AMD).
#   2. Si no: icono del acceso directo (ruta e índice), el programa de destino o el destino según Windows Installer,
#      extraídos con PrivateExtractIcons.
# Se descarta el icono genérico de «archivo» (acceso directo cuyo programa ya no existe): null => icono de línea.
param([Parameter(Mandatory = $true)][string]$Lista)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class AtlasIconos {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm); }
  [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx; public int cy; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern uint PrivateExtractIcons(string file, int index, int cx, int cy, IntPtr[] icons, uint[] ids, uint n, uint flags);
  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);
  [DllImport("msi.dll", CharSet = CharSet.Unicode)]
  static extern uint MsiGetShortcutTarget(string lnk, StringBuilder product, StringBuilder feature, StringBuilder component);
  [DllImport("msi.dll", CharSet = CharSet.Unicode)]
  static extern int MsiGetComponentPath(string product, string component, StringBuilder path, ref uint len);

  static string Png(Bitmap b) {
    using (var ms = new System.IO.MemoryStream()) { b.Save(ms, ImageFormat.Png); return Convert.ToBase64String(ms.ToArray()); }
  }

  /// Icono del Explorador (con transparencia) a `size` px, o null.
  public static string DelExplorador(string path, int size) {
    try {
      IShellItemImageFactory f;
      SHCreateItemFromParsingName(path, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
      IntPtr hbm;
      if (f.GetImage(new SIZE { cx = size, cy = size }, 0x4 /* SIIGBF_ICONONLY */, out hbm) != 0) return null;
      try {
        using (Bitmap src = Image.FromHbitmap(hbm)) {
          var r = new Rectangle(0, 0, src.Width, src.Height);
          BitmapData d = src.LockBits(r, ImageLockMode.ReadOnly, src.PixelFormat);
          try {
            // FromHbitmap pierde el canal alfa: se reinterpreta la memoria como ARGB y se copia.
            using (var argb = new Bitmap(d.Width, d.Height, d.Stride, PixelFormat.Format32bppArgb, d.Scan0))
            using (var copia = new Bitmap(argb)) return Png(copia);
          } finally { src.UnlockBits(d); }
        }
      } finally { DeleteObject(hbm); }
    } catch { return null; }
  }

  /// Icono `index` de un .exe/.dll/.ico a 64 px, o null.
  public static string DelArchivo(string file, int index) {
    if (String.IsNullOrEmpty(file) || !System.IO.File.Exists(file)) return null;
    var h = new IntPtr[1];
    var ids = new uint[1];
    if (PrivateExtractIcons(file, index, 64, 64, h, ids, 1, 0) < 1 || h[0] == IntPtr.Zero) return null;
    try { using (var ic = Icon.FromHandle(h[0])) using (var b = ic.ToBitmap()) return Png(b); }
    finally { DestroyIcon(h[0]); }
  }

  /// Destino de un acceso directo «anunciado» de Windows Installer, o null.
  public static string DestinoMsi(string lnk) {
    try {
      var product = new StringBuilder(39);
      var feature = new StringBuilder(39);
      var component = new StringBuilder(39);
      if (MsiGetShortcutTarget(lnk, product, feature, component) != 0) return null;
      uint len = 1024;
      var path = new StringBuilder((int)len);
      int st = MsiGetComponentPath(product.ToString(), component.ToString(), path, ref len);
      return (st == 3 || st == 4) ? path.ToString() : null;
    } catch { return null; }
  }
}
'@

$shell = New-Object -ComObject WScript.Shell
function Expandir([string]$p) { if (-not $p) { return '' } return [Environment]::ExpandEnvironmentVariables($p.Trim().Trim('"')) }

# Icono genérico de «archivo desconocido» para descartarlo.
$tmp = Join-Path $env:TEMP 'atlas-icono-generico.atlasdesconocido'
if (-not (Test-Path -LiteralPath $tmp)) { Set-Content -LiteralPath $tmp -Value '' }
$generico = [AtlasIconos]::DelExplorador($tmp, 64)

# [string]: ConvertFrom-Json de PowerShell 5.1 devuelve cadenas envueltas y ConvertTo-Json no las admite como claves.
# Los paréntesis desenrollan el array (5.1 lo pasa entero como un único objeto).
$datos = Get-Content -LiteralPath $Lista -Raw -Encoding UTF8 | ConvertFrom-Json
$rutas = @(($datos) | ForEach-Object { [string]$_ })
$out = @{}
foreach ($r in $rutas) {
  $png = [AtlasIconos]::DelExplorador($r, 64)
  if ($png -eq $generico) { $png = $null }
  if (-not $png -and $r -match '\.lnk$') {
    $fuentes = New-Object System.Collections.ArrayList
    try {
      $l = $shell.CreateShortcut($r)
      if ($l.IconLocation) {
        $i = $l.IconLocation.LastIndexOf(',')
        $path = if ($i -ge 0) { $l.IconLocation.Substring(0, $i) } else { $l.IconLocation }
        $idx = 0
        if ($i -ge 0) { [void][int]::TryParse($l.IconLocation.Substring($i + 1), [ref]$idx) }
        [void]$fuentes.Add(@((Expandir $path), $idx))
      }
      if ($l.TargetPath) { [void]$fuentes.Add(@((Expandir $l.TargetPath), 0)) }
    } catch { }
    $msi = [AtlasIconos]::DestinoMsi($r)
    if ($msi) { [void]$fuentes.Add(@($msi, 0)) }
    foreach ($f in $fuentes) {
      if ($png) { break }
      $png = [AtlasIconos]::DelArchivo($f[0], $f[1])
    }
  }
  $out[$r] = $png
}
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$out | ConvertTo-Json -Compress
