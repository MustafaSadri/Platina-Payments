@echo off
rem Opens Alex's dashboard with real MoySklad data.
cd /d "%~dp0"
set NO_ENV_FILE=
node server.js --open
pause
