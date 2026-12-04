@echo off
setlocal enabledelayedexpansion

rem ---------------------------------------------------------------------
rem  WOSAI Launcher - automatic start/stop toggle
rem
rem  Double-click this file:
rem    * launcher not running -> start it
rem    * launcher running     -> ask it to close, force-close it if it hangs
rem
rem  Lookup order for "WOSAI Launcher.exe":
rem    1. next to this file
rem    2. win-unpacked\ next to this file
rem    3. the newest dist-electron\release-*\win-unpacked\ build
rem  A full path given as the first argument overrides the lookup.
rem
rem  On a double-click the window stays open long enough to read the result;
rem  when the file is called from another script it returns at once.
rem
rem  Exit code 0 = the wanted state was reached, 1 = it was not.
rem ---------------------------------------------------------------------

set "APP_NAME=WOSAI Launcher.exe"
set "APP_EXE="
set "ERRORCODE=0"

rem %cmdcmdline% is the command line that started cmd.exe. It only mentions
rem this file when the file itself was launched, i.e. by a double-click.
set "LINGER=0"
echo %cmdcmdline% | find /i "%~f0" >nul 2>&1
if not errorlevel 1 set "LINGER=1"

if not "%~1"=="" set "APP_EXE=%~1"
if not defined APP_EXE if exist "%~dp0%APP_NAME%" set "APP_EXE=%~dp0%APP_NAME%"
if not defined APP_EXE if exist "%~dp0win-unpacked\%APP_NAME%" set "APP_EXE=%~dp0win-unpacked\%APP_NAME%"
rem Newest build first: dir /o-d sorts by write time, and the first hit wins.
rem (A plain for /d loop would instead take the last name alphabetically, which
rem breaks as soon as 1.2.10 sorts before 1.2.4.)
if not defined APP_EXE for /f "delims=" %%D in ('dir /b /ad /o-d "%~dp0dist-electron\release-*" 2^>nul') do if not defined APP_EXE if exist "%~dp0dist-electron\%%D\win-unpacked\%APP_NAME%" set "APP_EXE=%~dp0dist-electron\%%D\win-unpacked\%APP_NAME%"

call :is_running
if "!RUNNING!"=="1" goto :stop

:start
if not defined APP_EXE goto :missing
echo [START] "!APP_EXE!"
start "" "!APP_EXE!"
call :wait_for 1 20
if "!RUNNING!"=="1" (
    echo [OK] WOSAI Launcher is running.
    goto :done
)
echo [ERROR] The launcher did not appear within 20 seconds.
set "ERRORCODE=1"
goto :done

:stop
echo [STOP] WOSAI Launcher is running, asking it to close...
taskkill /IM "%APP_NAME%" /T >nul 2>&1
call :wait_for 0 10
if "!RUNNING!"=="0" goto :stopped
echo [STOP] Still running, forcing it to close...
taskkill /IM "%APP_NAME%" /T /F >nul 2>&1
call :wait_for 0 10
if "!RUNNING!"=="1" (
    echo [ERROR] Could not stop WOSAI Launcher. Close it manually.
    set "ERRORCODE=1"
    goto :done
)
:stopped
echo [OK] WOSAI Launcher is stopped.
goto :done

:missing
echo [ERROR] WOSAI Launcher.exe was not found.
echo         Put this file next to the launcher, or run:
echo             %~nx0 "D:\path\to\WOSAI Launcher.exe"
set "ERRORCODE=1"
goto :done

:done
if "!LINGER!"=="1" (
    if "!ERRORCODE!"=="0" (
        timeout /t 3 /nobreak >nul 2>&1
    ) else (
        echo.
        echo Press any key to close this window.
        pause >nul
    )
)
exit /b !ERRORCODE!

rem ---------------------------------------------------------------------
rem  :is_running                  -> sets RUNNING to 1 or 0
rem  :wait_for <wanted> <seconds> -> polls :is_running once per second
rem ---------------------------------------------------------------------
:is_running
set "RUNNING=0"
tasklist /NH /FI "IMAGENAME eq %APP_NAME%" 2>nul | find /I "%APP_NAME%" >nul
if not errorlevel 1 set "RUNNING=1"
exit /b 0

:wait_for
set "WANTED=%~1"
set /a "TRIES=%~2"
:wait_loop
call :is_running
if "!RUNNING!"=="!WANTED!" exit /b 0
set /a TRIES-=1
if !TRIES! LEQ 0 exit /b 1
timeout /t 1 /nobreak >nul 2>&1
goto :wait_loop