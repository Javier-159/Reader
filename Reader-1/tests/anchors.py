"""Browser regression tests using a temporary shelf. Run with Python and Playwright."""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1] / 'docs'
PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='


def exercise(page, url):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(url)
    page.wait_for_function('window.readerMemoryLoaded && window.readerVisualEditor && window.ReaderAnchors')
    page.evaluate('readerStartup.afterShelf(() => true)')
    page.evaluate(r'''async () => {
      const makeBook = (id, content) => ({
        id, title:id, content, readingKind:'book', readingKindExplicit:true,
        shelf:'书架', sections:[], createdAt:Date.now(), updatedAt:Date.now()
      });
      const root=makeBook('article-a','摘要');
      const content='第一段。相同的正文 $x^2$。\n\n第二段。相同的正文 $x^2$。\n\n' +
        '第三段。'+annotationSourceToken('private-note','不发送此私人批注')+'正文结束。\n\n' +
        '$$P=\\frac{1}{2}$$\n\n最后一段。';
      root.sections.push({id:'chapter-a',title:'章节',content:'概述',
        subsections:[{id:'section-a',title:'小节',content}]});
      state.readingMemory.push(root,makeBook('article-b','另一篇文章。'));
      window.loadTestArticle=async other=>{
        document.getElementById('calmShelfDialog').close();
        state.memorySelection=other ? {bookId:'article-b',sectionId:'',subsectionId:''} :
          {bookId:'article-a',sectionId:'chapter-a',subsectionId:'section-a'};
        state.memoryBookOpen=true;
        renderReadingMemory();
        await loadSelectedMemoryIntoReader({scroll:false,skipRest:true});
        setTocDrawer(false);
      };
      await loadTestArticle(false);
      window.testRange=(first, last=first)=>{
        const rows=document.querySelectorAll('#visualStrip .reader-caret-host');
        const r=document.createRange();
        r.setStart(rows[first],0);
        r.setEnd(rows[last],rows[last].childNodes.length);
        return ReaderAnchors.capture(r);
      };
      window.testFormula=i=>ReaderAnchors.formula(document.querySelectorAll('#visualStrip .math-slot')[i]);
      window.testSource=()=>document.getElementById('sentenceInput').value;
      window.testFailure=async operation=>{try{await operation();return false;}catch{return true;}};
    }''')
    page.wait_for_selector('#visualStrip mjx-math')
    info = page.evaluate("""() => {
        window.originA=testFormula(1);
        return {first:testFormula(0), second:originA, display:testFormula(2), both:testRange(0,1),
          withNote:testRange(0,2), visible:ReaderAnchors.visible(), before:testSource()};
    }""")
    assert info['first']['selection'] == info['second']['selection'] == '$x^2$'
    assert info['first']['start'] < info['second']['start']
    assert info['display']['selection'] == r'$$P=\frac{1}{2}$$'
    assert info['both']['selection'] == '第一段。相同的正文 $x^2$。\n\n第二段。相同的正文 $x^2$。'
    assert '正文结束' in info['withNote']['selection']
    assert '批注' not in info['withNote']['selection'] and 'note' not in info['withNote']['selection']
    assert not info['withNote']['replaceable']
    assert info['visible']['selection'] in info['before']
    assert page.evaluate('() => ReaderAnchors.locate(originA)')
    assert page.evaluate('''() => document.querySelectorAll('#visualStrip .math-slot')[1]
        .classList.contains('reader-task-origin')''')
    # Force a book switch while decoding. The insert must check again after
    # asynchronous work, leave both texts unchanged and clean up the asset.
    assert page.evaluate('''async img => {
      const old=HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode=async function(){
        await old.call(this);
        await loadTestArticle(true);
      };
      try {
        const stopped=await testFailure(()=>ReaderAnchors.insert(originA,img));
        const assets=await readerFigureTransaction('readonly',store=>{
          const req=store.count();return ()=>req.result;
        });
        return stopped && assets===0 && !ReaderAnchors.valid(originA) &&
          await testFailure(()=>ReaderAnchors.replace(originA,'不要写入')) &&
          testSource()==='另一篇文章。';
      } finally { HTMLImageElement.prototype.decode=old; }
    }''', PNG)
    assert page.evaluate('() => ReaderAnchors.locate(originA)')
    assert page.evaluate('testSource()') == info['before']
    assert page.evaluate('state.memorySelection.subsectionId') == 'section-a'
    assert page.evaluate('img=>ReaderAnchors.insert(originA,img)', PNG)
    page.wait_for_selector('#visualStrip .reader-figure img')
    inserted=page.evaluate("""async () => ({
       source:testSource(), figures:await exportReaderFigureAssets(state.readingMemory),
       blocked:await testFailure(()=>ReaderAnchors.locate(originA)) &&
               await testFailure(()=>ReaderAnchors.replace(originA,'禁止覆盖'))
    })""")
    assert inserted['blocked'] and inserted['figures'][0]['dataUrl'] == PNG
    assert inserted['source'].index('\\readerfigure') == info['second']['end']
    assert page.evaluate("""async () => {
      const a=testRange(4), previous=testSource();
      if(!await testFailure(()=>ReaderAnchors.replace(a,'\\\\note{x}'))) return false;
      if(!await ReaderAnchors.replace(a,'结语。')) return false;
      return testSource()===previous.slice(0,a.start)+'结语。'+previous.slice(a.end) &&
        !ReaderAnchors.valid(a);
    }""")
    assert not errors, errors
    print('Passed source offsets, repeated LaTeX, notes, visible text, switch race, stale anchors, native image export and polish.')


if __name__ == '__main__':
    server = ThreadingHTTPServer(('127.0.0.1',0), partial(SimpleHTTPRequestHandler,directory=WEB))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
            try:
                exercise(browser.new_page(service_workers='block'), f'http://127.0.0.1:{server.server_port}/')
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
