@echo off
rem Abre Atlas a pantalla completa (necesita que Personal OS este en marcha en el puerto 4310).
rem Si no esta en marcha, Atlas lo muestra y reintenta solo. Se cierra desde la bandeja o con Ctrl+Alt+Shift+Q.
cd /d "%~dp0"
start "" /b node_modules\electron\dist\electron.exe electron\main.mjs
