@echo off
set "APP_DIR=%~dp0"

where pythonw >nul 2>nul
if %errorlevel%==0 (
  start "" pythonw "%APP_DIR%x_video_download_to_gif_gui.pyw"
  exit /b 0
)

where python >nul 2>nul
if %errorlevel%==0 (
  start "" python "%APP_DIR%x_video_download_to_gif_gui.pyw"
  exit /b 0
)

where pyw >nul 2>nul
if %errorlevel%==0 (
  start "" pyw "%APP_DIR%x_video_download_to_gif_gui.pyw"
  exit /b 0
)

where py >nul 2>nul
if %errorlevel%==0 (
  start "" py "%APP_DIR%x_video_download_to_gif_gui.pyw"
  exit /b 0
)

echo Python was not found. Please install Python 3.10 or newer, or use the packaged EXE from the release zip.
pause
