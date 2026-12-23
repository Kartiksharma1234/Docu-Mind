"""Guard against invisible control characters in source (a backspace once broke regexes)."""

from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_no_control_characters_in_source() -> None:
    bad = []
    for f in [*ROOT.glob("app/**/*.py"), *ROOT.glob("scripts/*.py"), *ROOT.glob("tests/*.py")]:
        text = f.read_text(encoding="utf-8")
        if any(ord(c) < 32 and c not in "\n\r\t" for c in text):
            bad.append(str(f.relative_to(ROOT)))
    assert bad == []
