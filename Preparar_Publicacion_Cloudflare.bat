@echo off
chcp 65001 >nul
title Levantamiento de predios - Preparar carpeta para Cloudflare Pages
cd /d "%~dp0"
node herramientas\preparar_cloudflare.js
if errorlevel 1 (
  pause
  exit /b 1
)
echo Publique la carpeta "publicar_cloudflare" en Cloudflare Pages
echo (Workers y Pages ^> su proyecto ^> Crear implementacion ^> Subir archivos).
explorer "publicar_cloudflare"
pause
