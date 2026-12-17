@echo off
chcp 65001 >nul
title Levantamiento de predios - Prueba en esta PC (simulador de Google)
cd /d "%~dp0"
start "" http://localhost:8795/
node herramientas\simulador_google.js
pause
