@echo off
rem Portkey enable-remote-control wrapper: self-elevates and bypasses PowerShell execution policy.
rem Usage: enable-remote-control.cmd
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0enable-remote-control.ps1" %*
echo.
echo (Press any key to close)
pause >nul
