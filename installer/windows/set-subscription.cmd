@echo off
rem Portkey set-subscription wrapper: self-elevates and bypasses PowerShell execution policy.
rem Usage: set-subscription.cmd -Urls "https://..." ["https://..."]
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-subscription.ps1" %*
echo.
echo (Press any key to close)
pause >nul
