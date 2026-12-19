@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "IDEA_CLI_CHANNEL=chrome"

if not "%~2"=="" goto usage
if "%~1"=="" goto cli
if "%~1"=="--headed" goto cli
if "%~1"=="--headless" goto cli_args
if "%~1"=="--login" goto auth
if "%~1"=="--register" goto auth
if /i "%~1"=="test" goto test_args
goto usage

:cli
node cli.js --headed
exit /b %ERRORLEVEL%

:auth
node cli.js --headed "%~1"
exit /b %ERRORLEVEL%

:cli_args
node cli.js --headless
exit /b %ERRORLEVEL%

:test_args
node --test --test-concurrency=1 "test/*.integration.mjs"
exit /b %ERRORLEVEL%

:usage
>&2 echo Penggunaan: idea.cmd [--headed ^| --headless ^| --login ^| --register ^| test]
exit /b 2
