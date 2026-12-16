@echo off
setlocal EnableExtensions EnableDelayedExpansion
title VAN-RAKSHA - Install and Start
cd /d "%~dp0"
set "ROOT=%CD%"
set "VENV_PY=%ROOT%\backend\.venv\Scripts\python.exe"
set "API_URL=http://127.0.0.1:8000"
set "WEB_URL=http://127.0.0.1:3000"

echo ============================================================
echo   VAN-RAKSHA - install missing parts and start the system
echo ============================================================
echo.

rem ---------- 1. Node.js ----------
where node >nul 2>&1
if errorlevel 1 (
  echo [setup] Node.js is missing. Trying to install it with winget...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
)
where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is still missing.
  echo         Install Node.js 20 or newer from https://nodejs.org
  echo         Then run this file again.
  goto :fail
)
echo [ok] Node.js found:
node --version

rem ---------- 2. Python ----------
set "PYLAUNCH="
py -3 --version >nul 2>&1 && set "PYLAUNCH=py -3"
if not defined PYLAUNCH (
  python --version >nul 2>&1 && set "PYLAUNCH=python"
)
if not defined PYLAUNCH (
  echo [setup] Python is missing. Trying to install it with winget...
  winget install -e --id Python.Python.3.12 --accept-source-agreements --accept-package-agreements
  py -3 --version >nul 2>&1 && set "PYLAUNCH=py -3"
  if not defined PYLAUNCH python --version >nul 2>&1 && set "PYLAUNCH=python"
)
if not defined PYLAUNCH (
  echo [ERROR] Python is still missing.
  echo         Install Python 3.11 or newer from https://www.python.org
  echo         Then run this file again.
  goto :fail
)
echo [ok] Python found:
%PYLAUNCH% --version

rem ---------- 3. Node.js packages ----------
set "NEED_NPM="
if not exist "node_modules\next\package.json" set "NEED_NPM=1"
if not exist "node_modules\better-sqlite3\package.json" set "NEED_NPM=1"
if defined NEED_NPM goto :install_npm
node -e "require('better-sqlite3');require('next/package.json')" >nul 2>&1
if errorlevel 1 set "NEED_NPM=1"
:install_npm
if not defined NEED_NPM goto :npm_ready
echo [setup] Installing Node.js packages. This can take a few minutes...
call npm install
if errorlevel 1 (
  echo [ERROR] npm install failed. Read the messages above.
  goto :fail
)
node -e "require('better-sqlite3');require('next/package.json')" >nul 2>&1
if errorlevel 1 (
  echo [warn] Some Node.js packages did not load. Starting the app anyway.
)
:npm_ready
echo [ok] Node.js packages are present.

rem ---------- 4. Python environment and packages ----------
if not exist "%VENV_PY%" (
  echo [setup] Creating the Python environment in backend\.venv ...
  %PYLAUNCH% -m venv "backend\.venv"
  if errorlevel 1 (
    echo [ERROR] Could not create the Python environment.
    goto :fail
  )
)
"%VENV_PY%" -c "import fastapi, uvicorn, numpy, rasterio, requests, PIL" >nul 2>&1
if errorlevel 1 (
  echo [setup] Installing Python packages from backend\requirements.txt ...
  "%VENV_PY%" -m pip install --upgrade pip
  "%VENV_PY%" -m pip install -r "backend\requirements.txt"
  if errorlevel 1 (
    echo [ERROR] Python package install failed. Check your internet connection.
    goto :fail
  )
)
"%VENV_PY%" -c "import fastapi, uvicorn, numpy, rasterio, requests, PIL" >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python packages are still missing.
  goto :fail
)
echo [ok] Python packages are present.

rem ---------- 5. Database ----------
set "NEED_DB="
if not exist "data\van-raksha.db" set "NEED_DB=1"
if defined NEED_DB goto :build_db
node -e "const D=require('better-sqlite3');const d=new D('data/van-raksha.db',{readonly:true});const c=d.prepare(\"select count(*) c from sqlite_master where type='table' and name in ('regions','monitoring_zones','observations','cases')\").get().c;process.exit(c===4?0:1)" >nul 2>&1
if errorlevel 1 set "NEED_DB=1"
:build_db
if not defined NEED_DB goto :db_ready
echo [setup] Building the database from geography and reference data...
call npm run db:refresh
if errorlevel 1 (
  echo [ERROR] Database setup failed.
  goto :fail
)
:db_ready
echo [ok] Database is ready.

rem ---------- 6. Quick checks ----------
echo.
echo [check] TypeScript check:
call npm run typecheck
if errorlevel 1 (
  echo [warn] TypeScript reported errors. The web app may still start.
) else (
  echo [ok] TypeScript check passed.
)
echo [check] Database contents:
node -e "const D=require('better-sqlite3');const d=new D('data/van-raksha.db',{readonly:true});for(const t of ['monitoring_zones','observations','cases','change_rasters']){try{console.log('   '+t+': '+d.prepare('select count(*) c from '+t).get().c)}catch(e){console.log('   '+t+': missing')}}"

rem ---------- 7. Build the optimized web app when needed ----------
echo.
curl -s -f -o nul --max-time 2 "%WEB_URL%/" >nul 2>&1
if not errorlevel 1 goto :build_ready
set "NEED_BUILD="
if not exist ".next\BUILD_ID" set "NEED_BUILD=1"
if defined NEED_BUILD goto :do_build
powershell -NoProfile -Command "$b = (Get-Item '.next\BUILD_ID').LastWriteTimeUtc; $n = (Get-ChildItem 'src','package.json','package-lock.json','next.config.ts','tailwind.config.ts','postcss.config.js' -Recurse -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1).LastWriteTimeUtc; if ($n -gt $b) { exit 1 } else { exit 0 }" >nul 2>&1
if errorlevel 1 set "NEED_BUILD=1"
:do_build
if not defined NEED_BUILD goto :build_ready
echo [setup] Building the optimized web app. This can take 1-2 minutes...
call npm run build
if errorlevel 1 (
  echo [ERROR] The web build failed. Read the messages above.
  goto :fail
)
:build_ready
echo [ok] Web build is ready.

rem ---------- 8. Start the analysis service and the web app ----------
echo.
curl -s -f -o nul --max-time 2 "%API_URL%/api/health" >nul 2>&1
if errorlevel 1 (
  echo [start] Opening the analysis service in a new window...
  start "VAN-RAKSHA API" /D "%ROOT%" cmd /k "backend\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000"
) else (
  echo [ok] Analysis service is already running.
)
curl -s -f -o nul --max-time 2 "%WEB_URL%/" >nul 2>&1
if errorlevel 1 (
  echo [start] Opening the web app in a new window...
  start "VAN-RAKSHA Web" /D "%ROOT%" cmd /k "npm run start"
) else (
  echo [ok] Web app is already running.
)

echo.
echo [wait] Waiting for the analysis service...
set "READY=0"
for /l %%i in (1,1,60) do (
  if "!READY!"=="0" (
    curl -s -f -o nul --max-time 2 "%API_URL%/api/health" >nul 2>&1 && set "READY=1"
    if "!READY!"=="0" ping -n 2 127.0.0.1 >nul
  )
)
if "!READY!"=="0" (
  echo [ERROR] The analysis service did not answer at %API_URL%
  echo         Read the VAN-RAKSHA API window for the error.
  goto :fail
)
echo [ok] Analysis service is up: %API_URL%/docs

echo [wait] Waiting for the web app. The first start can take up to 1 minute...
set "READY=0"
for /l %%i in (1,1,120) do (
  if "!READY!"=="0" (
    curl -s -f -o nul --max-time 2 "%WEB_URL%/" >nul 2>&1 && set "READY=1"
    if "!READY!"=="0" ping -n 2 127.0.0.1 >nul
  )
)
if "!READY!"=="0" (
  echo [ERROR] The web app did not answer at %WEB_URL%
  echo         Read the VAN-RAKSHA Web window for the error.
  goto :fail
)
echo [ok] Web app is up: %WEB_URL%

echo.
echo ============================================================
echo   VAN-RAKSHA is running.
echo   Web app:          %WEB_URL%
echo   Monitoring map:   %WEB_URL%/monitoring
echo   Analysis service: %API_URL%/docs
echo   To stop: close the VAN-RAKSHA API and VAN-RAKSHA Web windows.
echo ============================================================
start "" "%WEB_URL%"
echo.
pause
exit /b 0

:fail
echo.
echo [FAILED] VAN-RAKSHA did not start. Read the messages above.
echo.
pause
exit /b 1
