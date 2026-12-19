"""Run the editor, book migration and anchor tests, then update the offline app at its original URL."""
import shutil, subprocess, os, sys, tempfile, functools, threading, time
from pathlib import Path
from http.server import ThreadingHTTPServer
from playwright.sync_api import sync_playwright
from backup import QuietHandler, WEB, ready
from formula import add_article, ARTICLE
def test_update(url, copy):
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        c=browser.new_context()
        a=c.new_page()
        a.set_default_timeout(22000)
        a.goto(url)
        ready(a)
        bid=add_article(a)
        a.wait_for_function('readerOfflineApp.inspect().controlled')
        a.evaluate('async()=>{await readerDurableMemory.saveAll();await readerExternalStorage.manual(true)}')
        # Supply a second static release at the same origin, path and scope.
        asset=copy/'docs'/'tasks.js'
        with asset.open('a',encoding='utf-8') as f:f.write('\nwindow.testRelease=2;\n')
        subprocess.run([sys.executable,str(copy/'release.py')],check=True)
        a.evaluate('async()=>{const reg=await navigator.serviceWorker.ready;await reg.update()}')
        a.wait_for_function('readerOfflineApp.inspect().readyUpdate')
        assert not a.evaluate('window.testRelease===2')
        # Allow the browser to finish activation before reopening the updated site.
        a.close()
        time.sleep(.65)
        a=c.new_page()
        a.goto(url)
        ready(a)
        assert a.evaluate("window.testRelease") == 2
        assert a.evaluate("id=>state.readingMemory.find(b=>b.id===id)?.content",bid)==ARTICLE
        c.set_offline(True)
        a.reload()
        ready(a)
        assert a.evaluate("id=>state.readingMemory.find(b=>b.id===id)?.content",bid)==ARTICLE
        assert a.evaluate("window.testRelease===2 && !!window.ReaderTasks")
        print("PASS same URL, service worker update after closing tabs, offline reload, saved article")
        browser.close()

if __name__=='__main__':
    base=WEB.parent
    for script in ['anchors.py','backup.py']:
        subprocess.run([sys.executable,str(base/'tests'/script)],check=True)
    with tempfile.TemporaryDirectory() as d:
        tmp=Path(d)
        copy=tmp/'Reader'
        shutil.copytree(WEB,copy/'docs')
        shutil.copy(base/'release.py',copy)
        server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(QuietHandler,directory=copy))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        url=f'http://127.0.0.1:{server.server_port}/docs/'
        subprocess.run([sys.executable,str(base/'tests'/'formula.py'),url],check=True)
        test_update(url,copy)
        server.shutdown()
