"""Adds company tags to curated_problems.json from the LeetCode company PDFs.

1. Download the repo https://github.com/MysteryVaibhav/leetcode_company_wise_questions
   (green Code button > Download ZIP) and unzip it.
2. From the backend folder run (replace the folder path):
       .venv\\Scripts\\python.exe data\\add_companies.py "C:\\Users\\you\\Downloads\\leetcode_company_wise_questions-master"
"""
import json
import re
import sys
from pathlib import Path

from pypdf import PdfReader

DATA = Path(__file__).resolve().parent
CURATED = DATA / "curated_problems.json"
SOURCE = "LeetCode company tags (github.com/MysteryVaibhav/leetcode_company_wise_questions, 2019 snapshot)"

# Only where our title is worded differently from LeetCode's title for the same question.
LEETCODE_TITLE = {
    "two-sum-sorted": "Two Sum II - Input Array Is Sorted",
    "integer-sqrt": "Sqrt(x)",
    "n-queens-count": "N-Queens II",
    "pow-x-n": "Pow(x, n)",
    "rotate-matrix": "Rotate Image",
    "search-rotated": "Search in Rotated Sorted Array",
    "find-min-rotated": "Find Minimum in Rotated Sorted Array",
    "is-palindrome-list": "Palindrome Linked List",
    "level-order-traversal": "Binary Tree Level Order Traversal",
    "diameter-tree": "Diameter of Binary Tree",
    "validate-bst": "Validate Binary Search Tree",
    "is-bipartite": "Is Graph Bipartite?",
    "longest-substring-no-repeat": "Longest Substring Without Repeating Characters",
    "merge-sorted-lists": "Merge Two Sorted Lists",
}


def company_texts(folder: Path) -> dict[str, str]:
    texts = {}
    for pdf in sorted(folder.glob("*.pdf")):
        name = re.sub(r"\s*-\s*LeetCode$", "", pdf.stem, flags=re.IGNORECASE)
        reader = PdfReader(str(pdf))
        raw = "\n".join((page.extract_text() or "") for page in reader.pages)
        texts[name] = re.sub(r"\s+", " ", raw)
    return texts


def pattern_for(title: str) -> re.Pattern:
    words = [re.escape(w) for w in title.split()]
    # A title counts only when it is a row: followed by its optional link and an acceptance rate.
    body = r"\s+".join(words)
    return re.compile(body + r"(\s*\(/problems/[^)]*\)?)?\s+\d{1,3}[.\s]\d%", re.IGNORECASE)


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit('Usage: python data\\add_companies.py "<folder with the company PDFs>"')
    texts = company_texts(Path(sys.argv[1]))
    print(f"Read {len(texts)} company lists.")

    items = json.loads(CURATED.read_text(encoding="utf-8"))
    matched = 0
    for p in items:
        title = LEETCODE_TITLE.get(p["id"], p["title"])
        pat = pattern_for(title)
        companies = sorted(name for name, text in texts.items() if pat.search(text))
        p["companies"] = companies
        p["companies_source"] = SOURCE if companies else ""
        if companies:
            matched += 1

    CURATED.write_text(json.dumps(items, indent=2), encoding="utf-8")
    print(f"{matched} of {len(items)} problems matched at least one company list.")
    print("Problems with no match keep an empty companies list.")


if __name__ == "__main__":
    main()