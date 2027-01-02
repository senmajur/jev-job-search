@echo off
rem Double-click to open the dashboard on Windows. The first time, it installs what the tool needs.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is missing. Install the LTS version from https://nodejs.org and open this again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Getting ready. This happens once and takes about a minute.
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node bin\jev.js app --install
echo From now on, open "Job Search" from your Desktop or Start menu. It needs no black window.
echo Your dashboard opens in the browser now. Keep this window open while you use it.
node bin\jev.js report --open
if errorlevel 1 pause
