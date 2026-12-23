@echo off
rem 知远中枢本机版：双击启动，关掉这个窗口或按 Ctrl+C 退出
cd /d "%~dp0"
where node >nul 2>nul || (echo 没找到 Node.js，请先安装 https://nodejs.org （22.13 以上） & pause & exit /b 1)
node start.js %*
pause
