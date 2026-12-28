@echo off
rem Arranca Personal OS sin depender de la politica de ejecucion de PowerShell.
rem Doble clic en este archivo o ejecuta "Iniciar.cmd" desde cualquier terminal.
cd /d "%~dp0"
if not exist node_modules (
  echo Instalando dependencias por primera vez...
  call npm.cmd install || goto :error
)
echo Abriendo http://127.0.0.1:5173 ...
start "" http://127.0.0.1:5173
call npm.cmd run dev
goto :eof

:error
echo.
echo No se pudieron instalar las dependencias. Revisa el mensaje anterior.
pause
