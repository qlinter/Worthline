"""The app, source tree and portable packages share the same documentation."""

import re

from tools.release_files import ROOT, check_versions, guide, release_notes
from worthline import VERSION
from worthline.accounts import RULES


def test_portable_release_uses_current_user_sections():
    check_versions()
    notes = release_notes().decode()
    assert notes.startswith(f"# Worthline v{VERSION} · Windows x64")
    assert "启动与升级" in notes and "备份与恢复" in notes
    assert "本地开发" not in notes and "docs/" not in notes
    assert guide().decode("utf-8-sig").startswith(f"# Worthline 使用说明\n\nv{VERSION} ")


def test_every_rule_has_a_hint_and_an_explanation():
    manual = guide().decode("utf-8-sig")
    rules = manual.split("\n## 计算规则详解\n")[1].split("\n## ", 1)[0]
    topics = dict(re.findall(r"^### (.+)\n\n([^\n]+)", rules, re.MULTILINE))
    for group in RULES.values():
        for name in group.values():
            hint, _, detail = topics[name].partition("。")
            assert hint and detail.strip(), name


def test_readme_links_and_archived_mapping_resolve():
    readme = ROOT / "README.md"
    for target in re.findall(r"\]\(([^)]+)\)", readme.read_text(encoding="utf-8")):
        if "://" in target:
            continue
        path, _, anchor = target.partition("#")
        file = ROOT / path if path else readme
        assert file.exists(), path
        if anchor:
            headings = re.findall(r"^#+ (.+)$", file.read_text(encoding="utf-8"), re.MULTILINE)
            assert anchor in {h.lower().replace(" ", "-") for h in headings}, target
    archive = ROOT / "docs" / "Worthline-v1.0.html"
    for link in re.findall(r'href="([^"#]+)', archive.read_text(encoding="utf-8")):
        if "://" not in link:
            assert (archive.parent / link).is_file(), link
