@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
if errorlevel 1 goto directory_error
if not exist "%~dp0server\stop.mjs" goto incomplete
set "YINGYU_NODE=%~dp0runtime\node.exe"
if exist "%YINGYU_NODE%" goto run
set "YINGYU_NODE=node"
where node >nul 2>nul
if errorlevel 1 goto missing_node
:run
"%YINGYU_NODE%" "%~dp0server\stop.mjs"
if errorlevel 1 goto failed
exit /b 0
:directory_error
echo Cannot open the application directory.
goto failed
:incomplete
echo Application files are missing. Extract the entire ZIP before stopping.
goto failed
:missing_node
echo Node.js is missing. Restore runtime\node.exe or install Node.js 22+.
:failed
echo.
echo Stop failed. See the message above and config\server.log if present.
pause
exit /b 1
