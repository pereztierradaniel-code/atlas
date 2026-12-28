@echo off
rem Compila y arranca Personal OS en modo produccion (un solo proceso en el puerto 4310).
rem Es el modo que se usa para acceder desde el movil con Tailscale.
title Personal OS
cd /d "%~dp0"

rem Si ya hay algo escuchando en el puerto 4310 (otra ventana de Personal OS), no se puede arrancar otra.
netstat -ano | findstr /r /c:"127.0.0.1:4310 .*LISTENING" >nul
if not errorlevel 1 (
  echo.
  echo [!] El puerto 4310 ya esta en uso: Personal OS ya esta en marcha
  echo     ^(en segundo plano, en otra ventana o con Iniciar.cmd^). No hace falta abrirlo otra vez:
  echo     entra en http://127.0.0.1:4310 . Para pararlo usa Detener.cmd.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Instalando dependencias por primera vez...
  call npm.cmd install || goto :error
)

echo Compilando...
call npm.cmd run build || goto :error

echo.
echo Arrancando. Deja esta ventana abierta mientras uses la app ^(tambien desde el movil^).
echo Para cerrarla pulsa Ctrl+C.
echo.
start "" http://127.0.0.1:4310
call npm.cmd start
echo.
echo El servidor se ha detenido.
pause
exit /b 0

:error
echo.
echo [!] Algo ha fallado. Copia el mensaje de arriba y pasaselo a Claude.
pause
exit /b 1
