# Guarda la clave de OpenRouter en el .env de PersonalOS sin que ninguna terminal de IA la vea.
# Uso (en una ventana normal de PowerShell):  powershell -ExecutionPolicy Bypass -File scripts\poner-clave-openrouter.ps1
# Para cambiar la clave mas adelante, vuelve a ejecutarlo: sustituye la anterior.

$ErrorActionPreference = 'Stop'
$raiz = Split-Path $PSScriptRoot -Parent
$rutaEnv = Join-Path $raiz '.env'

$segura = Read-Host 'Pega tu clave de OpenRouter (no se vera al escribir) y pulsa Intro' -AsSecureString
$clave = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($segura))
$clave = $clave.Trim().Trim('"', "'", '<', '>')

if (-not $clave.StartsWith('sk-or-')) {
  Write-Host 'La clave no empieza por sk-or-. Copiala otra vez desde openrouter.ai > Keys.' -ForegroundColor Red
  exit 1
}

Write-Host 'Comprobando la clave con OpenRouter...'
try {
  $r = Invoke-RestMethod 'https://openrouter.ai/api/v1/key' -Headers @{ Authorization = "Bearer $clave" }
  $d = $r.data
  Write-Host ('Clave valida. Cuenta gratuita sin credito: {0}. Uso: {1}. Limite: {2}' -f $d.is_free_tier, $d.usage, $d.limit) -ForegroundColor Green
} catch {
  Write-Host ('OpenRouter rechaza la clave: {0}' -f $_.Exception.Message) -ForegroundColor Red
  $seguir = Read-Host 'Guardarla de todas formas? (s/n)'
  if ($seguir -ne 's') { exit 1 }
}

$lineas = @()
if (Test-Path $rutaEnv) { $lineas = @(Get-Content $rutaEnv -Encoding UTF8) }
$lineas = @($lineas | Where-Object { $_ -notmatch '^\s*OPENROUTER_API_KEY\s*=' })

$porDefecto = [ordered]@{
  'ATLAS_MOTOR' = 'openrouter'
  'ATLAS_RESERVA_CLAUDE' = '0'
  'OPENROUTER_SONDEO' = '0'
  'OPENROUTER_FAVORITOS' = ''
  'OPENROUTER_EXCLUIDOS' = ''
  'OFICINA_INVESTIGACION_MODELO' = 'claude-opus-5-5'
  'OFICINA_MAX_PARALELO' = '6'
  'OFICINA_MAX_AGENTES_TAREA' = '8'
  'OFICINA_TOPE_TOKENS_TAREA' = '300000'
  'RUTINAS_ACTIVAS' = '0'
}
$nuevas = @('', '# --- OpenRouter (motor de Atlas) y Oficina ---', "OPENROUTER_API_KEY=$clave")
foreach ($k in $porDefecto.Keys) {
  if (-not ($lineas | Where-Object { $_ -match "^\s*$k\s*=" })) { $nuevas += "$k=$($porDefecto[$k])" }
}

[IO.File]::WriteAllLines($rutaEnv, [string[]]($lineas + $nuevas), (New-Object Text.UTF8Encoding $false))
Write-Host "Guardado en $rutaEnv" -ForegroundColor Green
