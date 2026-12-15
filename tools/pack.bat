@echo off
chcp 65001 >nul
setlocal EnableExtensions
set "ROOT=%~dp0.."
if not exist "%ROOT%\dist" mkdir "%ROOT%\dist"

call :pack chrome
if errorlevel 1 goto :fail
call :pack firefox
if errorlevel 1 goto :fail

echo.
echo Готово. Архивы лежат в каталоге dist.
goto :end

:fail
echo.
echo Упаковка прервана из-за ошибки.

:end
pause
endlocal
exit /b 0

:pack
set "SRC=%ROOT%\%~1"
set "DST=%ROOT%\dist\speak-master-%~1.zip"
if not exist "%SRC%\manifest.json" (
    echo [ОШИБКА] Не найден manifest.json в каталоге %~1
    exit /b 1
)
if exist "%DST%" del /q "%DST%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory([System.IO.Path]::GetFullPath($env:SRC), [System.IO.Path]::GetFullPath($env:DST))"
if errorlevel 1 (
    echo [ОШИБКА] Не удалось создать архив для %~1
    exit /b 1
)
echo Создан: dist\speak-master-%~1.zip
exit /b 0
