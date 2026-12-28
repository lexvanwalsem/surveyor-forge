@echo off
setlocal
cd /d "%~dp0"
if not exist "packages\cli\dist\src\bin.js" (
  echo Building Surveyor Forge...
  call npm run build
  if errorlevel 1 exit /b 1
)
node packages\cli\dist\src\bin.js studio %*
