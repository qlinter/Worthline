"""The project bootstrap must never publish a failed or stale local build."""

import os

import pytest

from tools import project_launcher as launcher


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "项目 test"
    cache = root / ".local/launcher"
    cache.mkdir(parents=True)
    for name in (*launcher.FILES, "ui/view.tsx", "worthline/model.py"):
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("v1")
    return root, cache


def fake_build(src, cache, progress):
    exe = src / "new.exe"
    exe.write_bytes((src / "ui/view.tsx").read_bytes())
    return exe


def prepare(workspace, builder=fake_build):
    return launcher.prepare(*workspace, lambda _: None, builder=builder)


def test_fingerprint_and_reuse(workspace):
    root, cache = workspace
    first = prepare(workspace)
    (root / "user.wlv").touch()
    (root / "public").mkdir()
    (root / "public/ignore.wlb").touch()
    (root / ".env").touch()
    (root / "report.xlsx").touch()
    (root / "ui/view.tsx").touch()
    assert prepare(workspace, lambda *_: pytest.fail("should reuse")) == first
    (root / "ui/view.tsx").write_text("v2")
    second = prepare(workspace)
    assert second != first and first.read_bytes() == b"v1" and second.read_bytes() == b"v2"
    assert launcher.active(cache)[1] == second
    second.write_bytes(b"corrupt")
    assert not launcher.active(cache)
    assert prepare(workspace).read_bytes() == b"v2"
    (root / "worthline/model.py").write_text("v2")
    third = prepare(workspace)
    assert third != second and second.is_file() and not first.exists()
    (root / "uv.lock").write_text("v2")
    assert prepare(workspace) != third


def test_only_application_inputs_trigger_local_rebuilds(workspace):
    root, _ = workspace
    first = prepare(workspace)
    (root / "browser-tests").mkdir()
    (root / "tests").mkdir()
    for path in ("playwright.config.ts", "browser-tests/navigation.ts", "tests/test_launcher.py"):
        (root / path).write_text("test only")
    assert prepare(workspace, lambda *_: pytest.fail("tests do not ship")) == first
    (root / "docs/使用说明.md").write_text("new in-app help")
    second = prepare(workspace)
    assert second != first
    (root / "tools/DesktopWindow.cs").write_text("updated window")
    third = prepare(workspace)
    assert third != second
    (root / "tools/build_webview.py").write_text("updated SDK pin")
    assert prepare(workspace) != third


def test_interrupted_or_stale_build_cannot_replace_last_good(workspace):
    root, cache = workspace
    first = prepare(workspace)
    view = root / "ui/view.tsx"
    view.write_text("v2")

    def broken(*args):
        raise OSError("build failed")

    with pytest.raises(OSError):
        prepare(workspace, broken)
    assert launcher.active(cache)[1] == first

    def concurrent_edit(*args):
        view.write_text("v3")
        return fake_build(*args)

    with pytest.raises(RuntimeError):
        prepare(workspace, concurrent_edit)
    assert launcher.active(cache)[1] == first
    assert prepare(workspace).read_bytes() == b"v3"


@pytest.mark.skipif(os.name != "nt", reason="Windows project launcher")
def test_build_lock(workspace):
    _, cache = workspace
    with launcher.single_build(cache) as one, launcher.single_build(cache) as two:
        assert one and not two
    with launcher.single_build(cache) as three:
        assert three
