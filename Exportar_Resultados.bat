@echo off
chcp 65001 >nul
title Levantamiento de predios - Exportar resultados
cd /d "%~dp0"
node herramientasxportar_resultados.js %1
if errorlevel 1 (
  pause
  exit /b 1
)
explorer "resultados"
pause
