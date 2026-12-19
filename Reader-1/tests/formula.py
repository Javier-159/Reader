"""Regression test for Reader's embedded formula editor.

Run with Python + Playwright. Pass the Reader page URL or set READER_URL.
Set CHROMIUM_PATH to choose a system Chromium. Each run gets a new context.
"""
from __future__ import annotations

import os
from pathlib import Path
import sys

from playwright.sync_api import sync_playwright


ARTICLE = (
    "第一段，先记录初始条件。\n\n"
    "第二段，令 $x^2+1$ 为目标函数。\n\n"
    r"$$\frac{a}{b}$$"
    "\n\n最后一段，同样的表达式 $x^2+1$ 应当保持不变。"
)


def add_article(page, source=ARTICLE, title="公式编辑回归"):
    page.locator("#calmShelfDialog[open]").wait_for()
    page.wait_for_function("window.readerMemoryLoaded && window.readerVisualEditor")
    # Shelf actions are installed after the first frame, on an idle callback.
    page.evaluate("readerStartup.afterShelf(() => true)")
    return page.evaluate(
        """async ([name, initialSource]) => {
          document.getElementById('newMemoryBookTitle').value = name;
          const book = await quickAddMemoryBook({initialSource});
          if (!book) throw new Error('Failed to create test article');
          showAddedMemoryBook(book, true);
          document.getElementById('calmShelfDialog').close();
          await loadSelectedMemoryIntoReader({skipRest:true});
          return book.id;
        }""",
        [title, source],
    )


def change(page, book_id, source, layout, old, new):
    prefix = "$$" if layout == "display" else "$"
    original = prefix + old + prefix
    replacement = prefix + new + prefix
    expected = source.replace(original, replacement, 1)
    selector = "#visualStrip .math-slot." + layout
    slot = page.locator(selector).first
    slot.locator("mjx-math").first.dblclick()
    page.locator("#lyxMathDialog[open]").wait_for()
    if not page.locator("#lyxMathSourceDetails").evaluate("e => e.open"):
        page.locator("#lyxMathSourceDetails summary").click()
    input_field = page.locator("#lyxMathSource")
    input_field.wait_for()
    assert input_field.input_value() == old
    input_field.fill(new)
    # In reading mode MathLive previews in the actual paragraph, not a dialog.
    page.wait_for_function(
        """([selector, latex]) => {
          const live = document.querySelector(selector)?.querySelector('math-field');
          return live?.value === latex && live.getBoundingClientRect().width > 0
            && live.shadowRoot?.textContent.includes(latex.slice(-1));
        }""",
        arg=[selector, new],
    )
    assert page.evaluate("selectedMemoryTarget().node.content") == source
    assert page.evaluate("document.getElementById('sentenceInput').value") == source
    page.locator("#lyxMathSave").click()
    page.locator("#lyxMathDialog[open]").wait_for(state="detached")
    page.wait_for_function(
        """([selector, token, end]) => {
          const formula = document.querySelector(selector);
          const caret = getSelection();
          if (!formula?.querySelector('mjx-container') || !caret?.isCollapsed ||
              !caret.focusNode || mathOriginalTokenFromSlot(formula) !== token)
            return false;
          const host = caret.focusNode.nodeType===1 ? caret.focusNode : caret.focusNode.parentElement;
          return host?.closest('.reader-caret-host')===formula.closest('.reader-caret-host')
            && readerBoundarySource(caret.focusNode,caret.focusOffset,'start')===end;
        }""",
        arg=[selector, replacement, expected.index(replacement) + len(replacement)],
    )
    assert page.evaluate("selectedMemoryTarget().node.id") == book_id
    assert page.evaluate("selectedMemoryTarget().node.content") == expected
    assert page.evaluate("document.getElementById('sentenceInput').value") == expected
    print(f"PASS {layout} / original LaTeX, live preview, explicit save, original caret")
    return expected


def main():
    url = sys.argv[1] if len(sys.argv) > 1 else os.environ.get(
        "READER_URL", "http://127.0.0.1:8000/"
    )
    chromium = os.environ.get("CHROMIUM_PATH") or (
        "/usr/bin/chromium" if Path("/usr/bin/chromium").exists() else None
    )
    with sync_playwright() as driver:
        browser = driver.chromium.launch(executable_path=chromium, headless=True)
        try:
            page = browser.new_page(viewport={"width": 1400, "height": 900})
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.set_default_timeout(15000)
            page.goto(url)
            book_id = add_article(page)
            source = change(page, book_id, ARTICLE, "inline", "x^2+1", r"\frac{x}{3}+7")
            source = change(page, book_id, source, "display", r"\frac{a}{b}", r"\frac{a}{c}+4")
            page.reload()
            page.locator("#readerGoalsOpen").wait_for(state="attached")
            page.wait_for_function(
                "([id, expected]) => state.readingMemory.find(x=>x.id===id)?.content === expected",
                arg=[book_id, source],
            )
            assert not errors, errors
            print("PASS reload / saved article including unchanged duplicate formula")
        finally:
            browser.close()


if __name__ == "__main__":
    main()
