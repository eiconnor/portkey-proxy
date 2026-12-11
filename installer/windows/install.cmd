@echo off
rem Portkey installer wrapper: self-elevates and bypasses PowerShell execution policy.
rem Usage: install.cmd -SubscriptionUrl "https://..."   (or just double-click)
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
echo (Press any key to close)
pause >nul
