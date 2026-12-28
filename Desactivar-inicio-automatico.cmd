@echo off
rem Quita el arranque automatico de Personal OS (no detiene el servidor si ya esta en marcha).
set "VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Personal OS.vbs"
if exist "%VBS%" (del "%VBS%" & echo Inicio automatico desactivado.) else (echo El inicio automatico no estaba activado.)
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Atlas.vbs" 2>nul
timeout /t 5 >nul
