@echo off
rem Makes a Whiteboard icon on the desktop and in the Start menu. To pin it: right-click it in the Start menu.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = New-Object -ComObject WScript.Shell; foreach ($d in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) { $l = $s.CreateShortcut((Join-Path $d 'Whiteboard.lnk')); $l.TargetPath = $env:ComSpec; $l.Arguments = '/c run.bat'; $l.WorkingDirectory = (Get-Location).Path; $l.IconLocation = (Join-Path (Get-Location).Path 'whiteboard.ico'); $l.WindowStyle = 7; $l.Save() }"
if errorlevel 1 ( echo That did not work. & pause & exit /b 1 )
echo Done. Whiteboard is on your desktop and in the Start menu.
timeout /t 4 >nul
