@echo off
rem Penjalan tugas terjadwal PICIQUW. Dipanggil oleh Windows Task Scheduler.
rem Contoh manual: jadwal.cmd backup
setlocal
cd /d "%~dp0"

set "BUN=bun"
if exist "%LOCALAPPDATA%\Programs\@codebufffreebuff-desktop\resources\bun\bun.exe" set "BUN=%LOCALAPPDATA%\Programs\@codebufffreebuff-desktop\resources\bun\bun.exe"

if not exist "backups" mkdir "backups"

if /i "%~1"=="backup" (
    "%BUN%" run scripts/backup.js >> "backups\jadwal.log" 2>&1
    goto :selesai
)

echo Pakai: jadwal.cmd backup
rem Ringkasan mingguan dan pengingat Telegram sekarang berjalan di cloud
rem lewat Supabase Cron, bukan di laptop.

:selesai
endlocal
