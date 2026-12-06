#!/usr/bin/env python3
"""Standing contract: brigade must use Unbrowse-only web search & fetch providers."""

from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MODS = REPO / "src" / "agents" / "extensions" / "modules"

REQUIRED_FILES = [
    MODS / "unbrowse-sign.ts",
    MODS / "unbrowse-client.ts",
    MODS / "unbrowse.ts",
]

FORBIDDEN_PATHS = [
    MODS / "brave.ts",
    MODS / "brave.test.ts",
    MODS / "duckduckgo.ts",
    MODS / "duckduckgo.test.ts",
    MODS / "exa.ts",
    MODS / "exa.test.ts",
    MODS / "firecrawl.ts",
    MODS / "firecrawl.test.ts",
    MODS / "ollama-search.ts",
    MODS / "ollama-search.test.ts",
    MODS / "perplexity.ts",
    MODS / "perplexity.test.ts",
    MODS / "searxng.ts",
    MODS / "searxng.test.ts",
    MODS / "tavily.ts",
    MODS / "tavily.test.ts",
]

FORBIDDEN_RX = re.compile(
    r"api\.search\.brave\.com|api\.tavily\.com|api\.exa\.ai|"
    r"api\.perplexity\.ai|api\.firecrawl\.dev|html\.duckduckgo\.com|"
    r"\b(?:BRAVE|TAVILY|EXA|PERPLEXITY|FIRECRAWL)_API_KEY\b|"
    r"from\s+['\"]\./(brave|duckduckgo|exa|firecrawl|ollama-search|perplexity|searxng|tavily)\.js['\"]",
)


def main() -> int:
    errors: list[str] = []
    for req in REQUIRED_FILES:
        if not req.is_file():
            errors.append(f"MISSING required file: {req.relative_to(REPO)}")
    for path in FORBIDDEN_PATHS:
        if path.exists():
            errors.append(f"FORBIDDEN legacy module still exists: {path.relative_to(REPO)}")

    pkg_txt = (REPO / "package.json").read_text(encoding="utf-8", errors="ignore")
    if '"playwright-core"' in pkg_txt or '"playwright"' in pkg_txt:
        errors.append("FORBIDDEN playwright dependency in package.json")

    ts_files = sorted(
        p for p in (REPO / "src" / "agents").rglob("*.ts")
        if not p.name.endswith(".test.ts")
    )
    for p in ts_files:
        txt = p.read_text(encoding="utf-8", errors="ignore")
        rel = p.relative_to(REPO).as_posix()
        for m in FORBIDDEN_RX.finditer(txt):
            ln = txt.count("\n", 0, m.start()) + 1
            errors.append(f"FORBIDDEN token {m.group(0)!r} in {rel}:{ln}")
            if len(errors) > 40:
                break

    if errors:
        print(f"FAIL: brigade unbrowse-only check found {len(errors)} issue(s):")
        for e in errors[:40]:
            print(f"  - {e}")
        return 1

    print(
        f"PASS: brigade is Unbrowse-only "
        f"(checked {len(FORBIDDEN_PATHS)} removed legacy search/fetch modules, playwright-core removed, {len(ts_files)} TS files clean)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
