@echo off
rem Hace que Personal OS arranque solo (sin ventana) al iniciar sesion en Windows.
rem Crea un pequeno lanzador en tu carpeta de Inicio. Para quitarlo: Desactivar-inicio-automatico.cmd
setlocal
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "VBS=%STARTUP%\Personal OS.vbs"
set "NODE=C:\Program Files\nodejs\node.exe"
for /f "delims=" %%n in ('where node 2^>nul') do if not defined NODEFOUND (set "NODE=%%n" & set NODEFOUND=1)
> "%VBS%" echo ' Arranca Personal OS en segundo plano al iniciar sesion. Creado por Activar-inicio-automatico.cmd
>> "%VBS%" echo Set sh = CreateObject("WScript.Shell")
>> "%VBS%" echo sh.CurrentDirectory = "%~dp0"
>> "%VBS%" echo sh.Run """%NODE%"" ""%~dp0scripts\start-hidden.mjs""", 0, False
set "AVBS=%STARTUP%\Atlas.vbs"
> "%AVBS%" echo ' Abre Atlas al iniciar sesion, esperando a que Personal OS este en marcha. Creado por Activar-inicio-automatico.cmd
>> "%AVBS%" echo Set sh = CreateObject("WScript.Shell")
>> "%AVBS%" echo sh.CurrentDirectory = "%~dp0"
>> "%AVBS%" echo WScript.Sleep 15000
>> "%AVBS%" echo sh.Run """%~dp0node_modules\electron\dist\electron.exe"" electron\main.mjs", 1, False
echo Atlas tambien se abrira solo: "%AVBS%"
echo Inicio automatico activado: "%VBS%"
echo Personal OS arrancara solo la proxima vez que inicies sesion.
timeout /t 5 >nul
