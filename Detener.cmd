@echo off
rem Detiene el servidor de Personal OS (tanto el de segundo plano como el de una ventana) y God's Eye View.
setlocal
set FOUND=
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:"127.0.0.1:4310 .*LISTENING"') do (
  set FOUND=1
  taskkill /PID %%p /F >nul 2>&1 && echo Personal OS detenido ^(PID %%p^).
)
if not defined FOUND echo Personal OS no estaba en marcha.
rem God's Eye View (arrancado junto con Personal OS) escucha en el puerto 4173.
set GEV=
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":4173 .*LISTENING"') do (
  set GEV=1
  rem Solo se detiene si el proceso es God's Eye View (node ejecutando vite desde gods-eye-view).
  powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=%%p').CommandLine" 2>nul | findstr /i "gods-eye-view" >nul
  if errorlevel 1 (
    echo El puerto 4173 lo usa otro programa; no se detiene.
  ) else (
    taskkill /PID %%p /T /F >nul 2>&1 && echo God's Eye View detenido ^(PID %%p^).
  )
)
if not defined GEV echo God's Eye View no estaba en marcha.
timeout /t 3 >nul
