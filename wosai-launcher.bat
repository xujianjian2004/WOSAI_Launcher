@echo off
setlocal enabledelayedexpansion

rem ---------------------------------------------------------------------
rem  WOSAI Launcher - dev start/stop toggle
rem
rem  Double-click this file:
rem    * not running -> make sure the Vite dev server answers on
rem      http://127.0.0.1:5174, then start Electron from source, so the
rem      window always runs the current source with hot reload
rem    * running     -> close it, force-close it if it hangs
rem
rem  Run this from the repository root; node_modules must be installed.
rem  This always runs the source, never a packaged build, so what you see is
rem  the code on disk. Closing the window leaves the Vite server up: it is
rem  cheap while idle and the next start then shows the window immediately.
rem
rem  On a double-click the window stays open long enough to read the result;
rem  when the file is called from another script it returns at once.
rem
rem  Exit code 0 = the wanted state was reached, 1 = it was not.
rem ---------------------------------------------------------------------

rem %~dp0 already ends with a backslash.
rem Some parents (IDEs, agent runtimes) export this; it turns Electron into
rem plain node, so no window can ever appear.
set "ELECTRON_RUN_AS_NODE="
set "ROOT=%~dp0"
set "ELECTRON=%ROOT%node_modules\electron\dist\electron.exe"
set "VITE=%ROOT%node_modules\vite\bin\vite.js"
set "DEV_URL=http://127.0.0.1:5174/index.html"
set "ERRORCODE=0"
set "RUNNING=0"
set "VITEUP=0"

rem %cmdcmdline% is the command line that started cmd.exe. It only mentions
rem this file when the file itself was launched, i.e. by a double-click.
set "LINGER=0"
echo %cmdcmdline% | find /i "%~f0" >nul 2>&1
if not errorlevel 1 set "LINGER=1"

if not exist "%ELECTRON%" goto :nomodules
if not exist "%VITE%" goto :nomodules

call :is_running
if "!RUNNING!"=="1" goto :stop

:start
call :vite_up
if "!VITEUP!"=="0" (
    echo [START] Vite dev server on 5174
    start "WOSAI vite" /min /d "%ROOT%" cmd /c node "%VITE%" --port 5174 --strictPort
    call :wait_http 40
    if "!VITEUP!"=="0" (
        echo [ERROR] Vite did not answer on http://127.0.0.1:5174.
        set "ERRORCODE=1"
        goto :done
    )
)

echo [START] Electron from source
start "" /d "%ROOT%" "%ELECTRON%" "%ROOT%."
call :wait_for 1 20
if "!RUNNING!"=="1" (
    echo [OK] WOSAI Launcher is running from source on %DEV_URL%
    goto :done
)
echo [ERROR] The launcher did not appear within 20 seconds.
set "ERRORCODE=1"
goto :done

:stop
echo [STOP] WOSAI Launcher is running, asking it to close...
call :kill_electron
taskkill /IM "WOSAI Launcher.exe" /T >nul 2>&1
call :wait_for 0 10
if "!RUNNING!"=="0" goto :stopped
echo [STOP] Still running, forcing it to close...
call :kill_electron
taskkill /IM "WOSAI Launcher.exe" /T /F >nul 2>&1
call :wait_for 0 10
if "!RUNNING!"=="1" (
    echo [ERROR] Could not stop WOSAI Launcher. Close it manually.
    set "ERRORCODE=1"
    goto :done
)
:stopped
rem The dev server is left running on purpose: it costs nothing while idle
rem and the next start then shows the window immediately.
echo [OK] WOSAI Launcher is stopped. Vite keeps serving %DEV_URL%
goto :done

:nomodules
echo [ERROR] node_modules is missing Electron or Vite.
echo         Run "npm install" in %ROOT% first.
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
rem  :is_running       -> RUNNING=1 when the dev window or the packaged app
rem                      is up
rem  :vite_up          -> VITEUP=1 when 5174 answers with 200
rem  :wait_for <wanted> <seconds>
rem  :wait_http <seconds>
rem  :kill_electron
rem ---------------------------------------------------------------------
:is_running
set "RUNNING=0"
rem Dev instances are launched with the repository path on their command
rem line, which keeps other Electron apps out of the match.
powershell -NoProfile -Command "if (Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'electron.exe' -and $_.CommandLine -like '*%ROOT%*' -and $_.CommandLine -notlike '*--type=*' }) { exit 0 } else { exit 1 }"
if not errorlevel 1 set "RUNNING=1"
if "!RUNNING!"=="1" exit /b 0
tasklist /NH /FI "IMAGENAME eq WOSAI Launcher.exe" 2>nul | find /I "WOSAI Launcher.exe" >nul
if not errorlevel 1 set "RUNNING=1"
exit /b 0

:vite_up
set "VITEUP=0"
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%DEV_URL%'; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1"
if not errorlevel 1 set "VITEUP=1"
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

:wait_http
set /a "TRIES=%~1"
:http_loop
call :vite_up
if "!VITEUP!"=="1" exit /b 0
set /a TRIES-=1
if !TRIES! LEQ 0 exit /b 1
timeout /t 1 /nobreak >nul 2>&1
goto :http_loop

:kill_electron
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'electron.exe' -and $_.CommandLine -like '*%ROOT%*' -and $_.CommandLine -notlike '*--type=*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
exit /b 0