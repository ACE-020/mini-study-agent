"""生成 Windows x64 单文件 exe 与两种分发包；不打包用户数据。

两种分发包共用同一版本号（见下方 VERSION，命令行可用位置参数覆盖）：

    知错-源码体验包-v0.2.0.zip    源码体验包（root 为 mini-study-agent/）
    知错-Windows-x64-v0.2.0.zip   免 Python 体验版（root 为 知错-Windows-x64/）

Windows 包内附的“项目源码.zip”与独立源码体验包使用同一份 ZIP（字节相同）。
构建 EXE 需要带 PyInstaller 的 Python：默认用运行本脚本的解释器，也可用
--python 指定（例如旧目录 windows-build-df489027/builder 的 python.exe）。

用法（在项目根目录）：
    python build_windows.py            # 按 VERSION 同时构建两种包
    python build_windows.py v0.2.0     # 指定版本再同时构建
    python build_windows.py --skip-exe # 只打包源码体验包（不重建 exe）
"""

import argparse
import importlib.metadata
import os
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parent

# 两种分发包的共同版本来源；后续构建可在此修改或用命令行参数覆盖。
VERSION = "v0.2.0"

WINDOWS_FOLDER = "知错-Windows-x64"
SOURCE_FOLDER = "mini-study-agent"
CI_WORKFLOWS = (".github/workflows/main.yml", ".github/workflows/packages.yml")

# 需要递归打包的目录（应用源码、网页资源、测试、示例、文档、部署与 CI）。
ROOT_DIRS = (
    "static", "templates", "skills", "examples", "tests", "tools",
    "build_assets", "deploy", "docs", "experiments", "miniprogram",
    "study_api", ".github",
)

# 根目录下需要打包的固定文件（依赖、接口定义、容器配置、忽略规则）。
ROOT_EXACT = (
    "requirements.txt", "requirements-build.txt", "requirements-server.txt",
    "package.json", "package-lock.json", "openapi.json",
    "Dockerfile", "docker-compose.yml",
    ".dockerignore", ".gitattributes", ".gitignore",
)

# 根目录下按后缀打包的文件类型。
ROOT_SUFFIXES = (".py", ".md", ".cmd")

# 根目录明确不打包的文件（根 AGENTS 协作说明）。
ROOT_EXCLUDE = {"AGENTS.md"}

# 递归打包时跳过的目录名（缓存、构建产物、个人数据、临时目录）。
SKIP_DIRS = {"__pycache__", ".git", ".venv", "node_modules", ".ruff_cache",
             ".pytest_cache", ".test-tmp", ".wx-test", "data", "demo-data",
             "wx-data", ".tools", ".codex", "build", "dist", "work", "tmp",
             "artifacts", "ui设计", "参考资料"}

# 递归打包时跳过的文件后缀（字节码、归档、权重、密钥）。
SKIP_SUFFIXES = (".pyc", ".pyo", ".zip", ".7z", ".rar", ".pem", ".key",
                 ".p12", ".pfx", ".gguf", ".safetensors", ".onnx", ".pth", ".pt")


def _private(name: str, rel: str) -> bool:
    """判断文件是否属于密钥/个人记录/私有配置，不随源码分发。"""
    lower = name.lower()
    if lower.startswith(".env") or ".local-settings" in lower:
        return True
    normalized = rel.replace("\\", "/")
    if normalized == "miniprogram/project.private.config.json":
        return True
    if normalized.startswith("experiments/document-pipeline/work/"):
        return True
    return False


def _collect_files():
    """返回 (归档相对路径, 磁盘绝对路径) 的有序列表。"""
    result = []
    for path in sorted(ROOT.iterdir()):
        if not path.is_file():
            continue
        name = path.name
        if name in ROOT_EXCLUDE:
            continue
        if name in ROOT_EXACT or path.suffix in ROOT_SUFFIXES:
            if not _private(name, name):
                result.append((name, path))
    for folder in ROOT_DIRS:
        base = ROOT / folder
        if not base.is_dir():
            continue
        for path in base.rglob("*"):
            if not path.is_file():
                continue
            rel = path.relative_to(ROOT)
            if any(part in SKIP_DIRS for part in rel.parts[:-1]):
                continue
            if path.suffix in SKIP_SUFFIXES:
                continue
            if _private(path.name, rel.as_posix()):
                continue
            result.append((rel.as_posix(), path))
    return result


def create_icon():
    from PIL import Image, ImageDraw
    assets = ROOT / "build_assets"
    icon = assets / "app.ico"
    if icon.is_file():
        return  # 保留已生成的图标，避免不同 PIL 版本反复覆盖。
    assets.mkdir(exist_ok=True)
    image = Image.new("RGBA", (256, 256))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, 255, 255), radius=58, fill="#ece8fc")
    purple = "#6755cf"
    draw.line([(45, 59), (97, 59), (126, 76), (126, 199), (96, 180), (45, 180), (45, 59)],
              fill=purple, width=12, joint="curve")
    draw.line([(126, 76), (156, 59), (209, 59), (209, 180), (158, 180), (126, 199)],
              fill=purple, width=12, joint="curve")
    image.save(icon, sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])


def source_guide(version: str) -> str:
    return f"""知错 · 源码体验包
版本 {version}
应用源码与本 Windows 体验版一致。

在 Windows 使用：
1. 解压到新建的 mini-study-agent 文件夹。
2. 安装 Python 3.12，在文件夹里打开 PowerShell（首次需要联网下载依赖安装包）：
   python -m venv .venv
   .\\.venv\\Scripts\\python.exe -m pip install -r requirements.txt
3. 双击 start_web.cmd（或运行 .\\.venv\\Scripts\\python.exe web.py --open）。
   页面地址为 http://127.0.0.1:8765/，关闭服务窗口会停止服务。
4. 页面加载后，请先点右上角「模型设置」配置自己的模型。详细页面功能请看网页。

start_web.cmd 会优先使用项目里已有的 .venv；没有时会查找 Windows 的 Python
启动器（py）或 python 命令，找到兼容版本后自动创建 .venv 并安装依赖再启动。
没装 Python 或首次安装依赖失败时，脚本会给出明确提示并保留错误退出码。

示例资料在 examples，用法见 README.md 与 WEB_GUIDE.md。
源码保存在解压后的项目文件夹，在本机使用，请勿把个人数据或密钥外传。
"""


def windows_guide(version: str) -> str:
    return f"""知错 · 学习整理助手 — Windows 64 位体验版
版本 {version}

1. 解压整个压缩包，双击“知错.exe”。不需要安装 Python，也不需要执行命令。
2. 程序会打开本机网页；第一次在“模型设置”填写服务地址、API Key 和模型。
3. Key 不随软件提供；完整 AI 功能需要联网，费用由所填 Key 的账户承担。
4. 可使用“示例资料”体验笔记、错题与资料题库；也可以上传自己的图片或 PDF。
5. 关闭启动小窗口即可退出程序。重复双击会打开已有页面，不会重复启动服务。

运行要求：Windows 10/11，x64。网页使用默认浏览器；PDF 导出需已安装 Edge 或 Chrome。
模型要求：整理需工具调用；带图整理及 OCR 需相应模型支持图片输入。

你的数据保存在：%LOCALAPPDATA%\\ZhicuoStudy
启动窗口的“打开数据文件夹”可以查看；data 是学习记录，.local-settings.json 是本机加密配置。
升级时替换程序即可；学习记录不会保存在 exe 的临时解压目录中。
不要把自己的数据目录、API Key 或配置文件发给别人。

Windows 可能因程序尚未代码签名而显示未知发布者提示；请确认软件来自可信渠道。
历史对话暂不持久保存；“清空本次上传”按当前上传页清空临时内容，已收录内容保留。
练习资料可后台整理；右上角圆钮查看任务，核对后入库。关闭程序会清空后台任务。
出现问题时，请反馈操作步骤、预期结果、实际结果和模型名称；不要附上 API Key。
启动问题可查看数据目录里的 desktop.log。
"""


def build_source_zip(dest: Path, version: str):
    """写出规范源码 ZIP（root 为 mini-study-agent/），两种包共用这份 ZIP。"""
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for rel, path in _collect_files():
            archive.write(path, SOURCE_FOLDER + "/" + rel)
        archive.writestr(SOURCE_FOLDER + "/源码体验包说明.txt",
                         source_guide(version).encode("utf-8-sig"))
    return dest


def build_exe(python: str, work: Path) -> Path:
    exe_dir = work / "exe"
    exe_dir.mkdir(parents=True, exist_ok=True)
    command = [python, "-m", "PyInstaller", "--noconfirm", "--onefile", "--noconsole", "--noupx",
               "--name", "知错", "--distpath", str(exe_dir),
               "--workpath", str(work / "pyinstaller"),
               "--specpath", str(work), "--icon", str(ROOT / "build_assets/app.ico"),
               "--log-level", "WARN", "--hidden-import", "note_pdf", "--collect-all", "playwright",
               "--collect-all", "pymupdf", "--copy-metadata", "Flask", "--copy-metadata", "Pillow",
               "--python-option", "X utf8"]
    for folder in ("static", "templates", "skills", "build_assets"):
        command += ["--add-data", str(ROOT / folder) + ":" + folder]
    command.append(str(ROOT / "desktop.py"))
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}
    subprocess.run(command, cwd=ROOT, check=True, env=env)
    exe = exe_dir / "知错.exe"
    if not exe.is_file():
        raise ValueError("PyInstaller 未产出知错.exe")
    return exe


def collect_licenses(destination: Path):
    """把冻结进 exe 的第三方组件版本与许可证文本收集到分发包。"""
    destination.mkdir(exist_ok=True)
    names = ("Flask", "Werkzeug", "Jinja2", "MarkupSafe", "itsdangerous", "click", "blinker", "Pillow",
             "playwright", "pyee", "greenlet", "typing_extensions", "PyMuPDF", "PyInstaller")
    notice = ["第三方组件版本与项目地址（保留原许可证；不改变各组件许可条件）\n"]
    for name in names:
        try:
            dist = importlib.metadata.distribution(name)
        except importlib.metadata.PackageNotFoundError:
            continue
        try:
            notice.append(f"{name} {dist.version}\n"
                          + "\n".join(dist.metadata.get_all("Project-URL")
                                      or [dist.metadata.get("Home-page", "")]) + "\n")
            for item in dist.files or []:
                if item.name.lower().startswith(("license", "copying", "notice")) \
                        and dist.locate_file(item).is_file():
                    dest = destination / name / item.name
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(dist.locate_file(item), dest)
        except Exception:
            continue
    python_license = Path(sys.base_prefix) / "LICENSE.txt"
    if python_license.exists():
        shutil.copy2(python_license, destination / "Python-LICENSE.txt")
    (destination / "组件版本.txt").write_text("\n".join(notice), encoding="utf-8-sig")


def build_windows_package(exe: Path, source_zip: Path, output: Path, work: Path, version: str) -> Path:
    package = work / WINDOWS_FOLDER
    if package.exists():
        shutil.rmtree(package)
    package.mkdir(parents=True)
    shutil.copy2(exe, package / "知错.exe")
    shutil.copytree(ROOT / "examples", package / "示例资料", dirs_exist_ok=True)
    (package / "使用说明.txt").write_text(windows_guide(version), encoding="utf-8-sig")
    collect_licenses(package / "第三方组件")

    embedded_source = source_zip.read_bytes()  # 与独立源码体验包字节相同
    archive_path = output / f"{WINDOWS_FOLDER}-{version}.zip"
    with zipfile.ZipFile(archive_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for file in sorted(package.rglob("*")):
            if file.is_file():
                archive.write(file, WINDOWS_FOLDER + "/" + file.relative_to(package).as_posix())
        archive.writestr(WINDOWS_FOLDER + "/项目源码.zip", embedded_source)
    return archive_path


def verify_source_workflows(source_zip: Path):
    with zipfile.ZipFile(source_zip) as archive:
        for workflow in CI_WORKFLOWS:
            if archive.read(f"{SOURCE_FOLDER}/{workflow}") != (ROOT / workflow).read_bytes():
                raise ValueError(f"Source package workflow differs from checkout: {workflow}")


def verify_windows_package(source_zip: Path, windows_zip: Path):
    with zipfile.ZipFile(windows_zip) as archive:
        if archive.getinfo(f"{WINDOWS_FOLDER}/知错.exe").file_size == 0:
            raise ValueError("Windows package contains an empty executable")
        if archive.read(f"{WINDOWS_FOLDER}/项目源码.zip") != source_zip.read_bytes():
            raise ValueError("The embedded source ZIP differs from the source package")


def main():
    parser = argparse.ArgumentParser(description="生成 Windows exe 与两种分发包（统一版本）。")
    parser.add_argument("version", nargs="?", default=VERSION, help=f"版本号，默认 {VERSION}")
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    parser.add_argument("--work", type=Path, default=ROOT / "build" / "windows")
    parser.add_argument("--python", default=sys.executable, help="用于 PyInstaller 的解释器")
    parser.add_argument("--skip-exe", action="store_true", help="只打包源码体验包，不重建 exe")
    args = parser.parse_args()

    version = args.version
    if not version.startswith("v"):
        version = "v" + version
    output = args.output.resolve()
    work = args.work.resolve()
    output.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)

    create_icon()
    source_zip = output / f"知错-源码体验包-{version}.zip"
    build_source_zip(source_zip, version)
    verify_source_workflows(source_zip)
    print("Source package: " + str(source_zip), flush=True)
    if args.skip_exe:
        return
    exe = build_exe(args.python, work)
    print("Executable: " + str(exe), flush=True)
    win_zip = build_windows_package(exe, source_zip, output, work, version)
    verify_windows_package(source_zip, win_zip)
    print("Windows package: " + str(win_zip), flush=True)


if __name__ == "__main__":
    main()
