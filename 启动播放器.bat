@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
if errorlevel 1 goto directory_error
if not exist "%~dp0server\launch.mjs" goto incomplete
set "YINGYU_NODE=%~dp0runtime\node.exe"
if exist "%YINGYU_NODE%" goto run
set "YINGYU_NODE=node"
where node >nul 2>nul
if errorlevel 1 goto missing_node
:run
del /q "%~dp0config\browser.url" 2>nul
"%YINGYU_NODE%" "%~dp0server\launch.mjs"
if errorlevel 1 goto failed
if not exist "%~dp0config\browser.url" goto browser_error
set /p "YINGYU_URL="<"%~dp0config\browser.url"
if not "%YINGYU_URL:~0,17%"=="http://localhost:" goto browser_error
start "" "%YINGYU_URL%"
exit /b 0
:directory_error
echo Cannot open the application directory.
goto failed
:incomplete
echo Application files are missing. Extract the entire ZIP before starting.
goto failed
:missing_node
echo Node.js is missing. Extract the entire portable ZIP or install Node.js 22+.
goto failed
:browser_error
echo The service started, but its browser address could not be read.
:failed
echo.
echo Startup failed. See the message above and config\server.log if present.
pause
exit /b 1
