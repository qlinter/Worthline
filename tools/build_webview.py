"""Build the small WinForms host against a pinned Microsoft SDK, without bundling Edge."""

import hashlib
import os
import subprocess
import tempfile
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "1.0.4443.33"
PACKAGE = f"microsoft.web.webview2.{VERSION}.nupkg"
URL = f"https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{VERSION}/{PACKAGE}"
SHA256 = "a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b"
MANAGED = ("Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll")
FILES = (
    *(f"lib/net462/{name}" for name in MANAGED),
    "runtimes/win-x64/native/WebView2Loader.dll",
    "LICENSE.txt",
    "NOTICE.txt",
)


def sdk(cache=None):
    """Verify both new and cached downloads before using any files from them."""
    if cache is None:
        cache = Path(os.environ.get("WORTHLINE_SDK_CACHE", ROOT / ".local/launcher/sdk"))
    target = cache / PACKAGE
    if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == SHA256:
        return target
    cache.mkdir(parents=True, exist_ok=True)
    with urlopen(URL, timeout=60) as response:
        data = response.read(16 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("WebView2 SDK 校验失败")
    with tempfile.NamedTemporaryFile(dir=cache, delete=False) as temp:
        pending = Path(temp.name)
        temp.write(data)
    try:
        pending.replace(target)
    finally:
        pending.unlink(missing_ok=True)
    return target


def build():
    compiler = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    folder = ROOT / "build/desktop"
    folder.mkdir(exist_ok=True, parents=True)
    with ZipFile(sdk()) as package:
        for member in FILES:
            (folder / Path(member).name).write_bytes(package.read(member))
    exe = folder / "Worthline.Desktop.exe"
    subprocess.run(
        [
            compiler,
            "/nologo",
            "/target:winexe",
            "/platform:x64",
            "/optimize+",
            "/codepage:65001",
            f"/win32icon:{ROOT / 'build/worthline.ico'}",
            f"/out:{exe}",
            *(f"/reference:{folder / name}" for name in MANAGED),
            ROOT / "tools/DesktopWindow.cs",
        ],
        cwd=ROOT,
        check=True,
    )
    subprocess.run([exe, "--check-build"], check=True, timeout=20)
    return [exe, *(folder / Path(member).name for member in FILES)]


if __name__ == "__main__":
    build()
