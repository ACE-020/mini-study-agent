@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "VENV_PY=.venv\Scripts\python.exe"

rem 1) 优先使用项目里已有的可用 .venv，直接启动。
if exist "%VENV_PY%" (
    "%VENV_PY%" -c "import sys" >nul 2>nul
    if not errorlevel 1 goto :run
)

rem 2) 没有可用 .venv 时，查找 Windows Python 启动器 / 常用 python 命令（需 >= 3.10）。
set "PY_CMD="
py -3.12 -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul && set "PY_CMD=py -3.12"
if not defined PY_CMD py -3 -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul && set "PY_CMD=py -3"
if not defined PY_CMD py -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul && set "PY_CMD=py"
if not defined PY_CMD python -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul && set "PY_CMD=python"
if not defined PY_CMD python3 -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul && set "PY_CMD=python3"

if not defined PY_CMD (
    echo.
    echo [错误] 未找到可用的 Python。请先安装 Python 3.10 或更高版本的 Windows 版，
    echo        安装时勾选 "Add python.exe to PATH"，然后重新双击本脚本。
    echo        也可以按 README.md / WEB_GUIDE.md 手动创建 .venv。
    echo.
    pause
    exit /b 1
)

echo 正在使用 %PY_CMD% 创建项目虚拟环境 .venv（首次需要联网下载依赖）...
%PY_CMD% -m venv .venv
if errorlevel 1 (
    echo.
    echo [错误] 创建 .venv 失败（退出码 !ERRORLEVEL!）。请查看上面的错误信息。
    echo.
    pause
    exit /b !ERRORLEVEL!
)

echo 正在安装依赖 requirements.txt（首次需要联网，可能需要几分钟）...
"%VENV_PY%" -m pip install -r requirements.txt
if errorlevel 1 (
    echo.
    echo [错误] 首次安装依赖失败（退出码 !ERRORLEVEL!）。请检查网络后重试，
    echo        或手动执行： .\.venv\Scripts\python.exe -m pip install -r requirements.txt
    echo.
    pause
    exit /b !ERRORLEVEL!
)

:run
echo 正在启动本机网页，浏览器将自动打开 http://127.0.0.1:8765/
"%VENV_PY%" web.py --open
set "EC=!ERRORLEVEL!"
echo.
echo 服务已停止（退出码 !EC!）。
pause
exit /b !EC!
