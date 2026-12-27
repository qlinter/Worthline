"""The app, source tree and portable packages share the same documentation."""

import re
from datetime import date

from tools.release_files import (
    CLI,
    GUI,
    ROOT,
    check_versions,
    portable_documents,
    release_line,
    source_revision,
)
from worthline import VERSION
from worthline.accounts import RULES


def test_portable_release_uses_current_user_sections():
    check_versions()
    line = release_line("012345abcdef+local", date(2026, 1, 3), "a" * 64)
    documents = portable_documents(line)
    assert set(documents) == {"使用说明.txt", "UserGuide.txt", "RELEASE.md"}
    notes = documents["RELEASE.md"].decode()
    assert notes.startswith(f"# Worthline v{VERSION} · Windows x64")
    assert "发布日期 2026-01-03 · 源码提交 012345abcdef（含本地修改） · 构建号 aaaaaaaa" in notes
    assert CLI.archive != GUI.archive
    for edition in (CLI, GUI):
        assert edition.archive.isascii() and edition.archive.endswith(f"-v{VERSION}-Windows-x64.zip")
        assert f"{edition.name}.exe" in notes
    assert "启动与升级" in notes and "备份与恢复" in notes
    assert "本地开发" not in notes and "docs/" not in notes
    manual = documents["使用说明.txt"].decode("utf-8-sig")
    zh, en = notes.split("\n\n", 1)[1].split("\n\n## Starting and upgrading\n\n")
    assert zh.strip() in manual and en.strip() in documents["UserGuide.txt"].decode("utf-8-sig")
    assert "WebView2" in en and "Settings" in en
    assert "设置 → 数据与行情" in notes
    assert "设置与工具" not in manual and "日常功能" not in manual
    assert manual.startswith(f"# Worthline 使用说明\n\nv{VERSION} ")
    assert manual == (ROOT / "docs" / "使用说明.md").read_text(encoding="utf-8")


def test_both_manuals_cover_the_same_app_topics():
    docs = portable_documents()
    guide = docs["UserGuide.txt"].decode("utf-8-sig")
    assert guide == (ROOT / "docs" / "UserGuide.md").read_text(encoding="utf-8")
    assert guide.startswith(f"# Worthline User Guide\n\nv{VERSION} ")

    def topic_counts(doc):
        sections = re.split(r"^## ", doc, flags=re.MULTILINE)
        return [s.count("\n### ") for s in sections if "\n### " in s]

    assert topic_counts(guide) == topic_counts(docs["使用说明.txt"].decode("utf-8-sig"))
    rules = guide.split("\n## Calculation rules\n")[1].split("\n## ", 1)[0]
    for line in re.findall(r"^### .+\n\n([^\n]+)", rules, re.MULTILINE):
        assert ". " in line


def test_build_source_avoids_parent_repository_and_only_discloses_revision(tmp_path, monkeypatch):
    assert source_revision(tmp_path) == "unknown"
    (tmp_path / ".git").mkdir()
    for status, result in [(b"", "abcdef123456"), (b" M private-filename", "abcdef123456+local")]:

        def git(args, *, status=status, **_):
            return b"abcdef123456" if "rev-parse" in args else status

        monkeypatch.setattr("tools.release_files.subprocess.check_output", git)
        assert source_revision(tmp_path) == result


def test_every_rule_has_a_hint_and_an_explanation():
    manual = portable_documents()["使用说明.txt"].decode("utf-8-sig")
    rules = manual.split("\n## 计算规则详解\n")[1].split("\n## ", 1)[0]
    topics = dict(re.findall(r"^### (.+)\n\n([^\n]+)", rules, re.MULTILINE))
    for group in RULES.values():
        for name in group.values():
            hint, _, detail = topics[name].partition("。")
            assert hint and detail.strip(), name


def test_document_links_and_anchors_resolve():
    readme = ROOT / "README.md"
    assert f"v{VERSION} " in readme.read_text(encoding="utf-8")
    for doc in (readme, *(ROOT / "docs").rglob("*.md")):
        content = doc.read_text(encoding="utf-8")
        for target in re.findall(r"\]\(([^)]+)\)", content):
            if "://" in target:
                continue
            path, _, anchor = target.partition("#")
            file = doc.parent / path if path else doc
            assert file.exists(), target
            if not anchor:
                continue
            headings = re.findall(r"^#+ (.+)$", file.read_text(encoding="utf-8"), re.MULTILINE)
            assert [h.lower().replace(" ", "-") for h in headings].count(anchor) == 1, target
