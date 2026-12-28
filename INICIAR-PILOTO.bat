@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Instala Node.js 20 o superior y vuelve a abrir. & pause & exit /b 1)
where npm >nul 2>nul || (echo npm no esta disponible. & pause & exit /b 1)
call npm ci
if errorlevel 1 (echo Fallo la instalacion de dependencias. & pause & exit /b 1)
echo Abre http://127.0.0.1:3100 despues de configurar la clave fija local (solo la primera vez).
call npm run pilot
pause
