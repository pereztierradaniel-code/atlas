@echo off
rem Doble clic: pide la clave de OpenRouter, la comprueba y la guarda en .env (ninguna IA la ve).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\poner-clave-openrouter.ps1"
pause
