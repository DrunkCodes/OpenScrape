#!/usr/bin/env python3
"""Bridge: Node discovery engine → deedy5/ddgs metasearch (JSON stdout)."""
import json
import sys

from ddgs import DDGS
from ddgs.exceptions import DDGSException


def main() -> None:
    proxy = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] != "-" else None
    query = sys.argv[2]
    backends = [b.strip() for b in sys.argv[3].split(",") if b.strip()]
    max_results = int(sys.argv[4])
    pages = int(sys.argv[5]) if len(sys.argv) > 5 else 1

    hrefs: list[str] = []
    seen: set[str] = set()

    for backend in backends:
        try:
            ddgs = DDGS(proxy=proxy, timeout=25)
            for page in range(1, pages + 1):
                try:
                    results = ddgs.text(query, max_results=max_results, backend=backend, page=page)
                except TypeError:
                    # Older ddgs without page param — single page only
                    if page > 1:
                        break
                    results = ddgs.text(query, max_results=max_results, backend=backend)
                for x in results:
                    href = x.get("href", "")
                    if href and href not in seen:
                        seen.add(href)
                        hrefs.append(href)
                if not results:
                    break
            if hrefs:
                break
        except DDGSException:
            continue
        except Exception:
            continue

    print(json.dumps(hrefs))


if __name__ == "__main__":
    main()
