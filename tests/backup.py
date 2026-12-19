"""Run with python3 tests/backup.py and Playwright; only synthetic data and ephemeral storage."""
import functools
import os
import shutil
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            # Restore navigates away from the large HTML as soon as the header loads.
            pass


WEB = Path(__file__).resolve().parent.parent / "docs"
TIMEOUT = 25000
PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
BOOK_ID = "audit_reader_demo_01"
FIG_ID = "fig-audit-image"
NOTE = "测试笔记：此处先归一化。"


def new_profile(browser, url, legacy=False):
    # Block Service Worker for this test. Asset release/update tests run independently.
    context = browser.new_context(service_workers="block")
    page = context.new_page()
    page.set_default_timeout(TIMEOUT)
    page.on("pageerror", lambda error: print("pageerror", str(error)[:200]))
    page.on("dialog", lambda dialog: dialog.accept())
    page.goto(url)
    if legacy:
        page.wait_for_function("window.readerMemoryLoaded && document.getElementById('odShelfButton') && window.readerExternalStorage.getConnection().state === 'ready'")
    else:
        ready(page)
    return page


def ready(page):
    page.wait_for_function("window.readerMemoryLoaded && document.getElementById('readerAuditOpen') && window.readerExternalStorage.getConnection().state === 'ready'")


def seed(page):
    page.evaluate(r"""async ([bookId,figure,coverData,note]) => {
      const t=Date.now()-50000;
      await readerFigureTransaction('readwrite', store => store.put({id:figure,dataUrl:coverData,createdAt:t}));
      const attach=async (name, table, options, write) => new Promise((resolve,reject)=>{
        const req=indexedDB.open(name,1);
        req.onupgradeneeded=()=>req.result.createObjectStore(table,options);
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{
          const db=req.result, tx=db.transaction(table,'readwrite');
          tx.oncomplete=()=>{db.close();resolve()};
          tx.onabort=()=>reject(tx.error);
          write(tx.objectStore(table));
        };
      });
      await attach('ReaderWeeklyFreeAudioV1','audio',{},store=>{
        store.put({id:'sample',at:t,blob:new Blob([new Uint8Array([1,2,3])],{type:'audio/webm'})},'sample');
        store.put('sample','latest');
      });
      await attach('VisualLexiconPaperProgressAssetsV1','files',{keyPath:'id'},store=>{
        store.put({id:'sample',bookId,at:t,file:new File(['sample'],'sample.txt',{type:'text/plain'})});
      });
      const book = {id:bookId,title:'迁移测试',readingKind:'paper',shelf:'测试',coverData,updatedAt:t,
        sections:[{id:'audit_s1',title:'归一化',subsections:[],content:'首先考虑 $x^2$。\n\n使用标准基。\n\n\\readerfigure{'+figure+'}{}[50]',
                   focusStudy:{demo:{note,updatedAt:t}}}]};
      const result=await readerExternalBookRecovery.mergeMissing({books:[book],sourceId:'backup-check',onlyAdd:true});
      if (result.added!==1) throw Error('测试书未写入');
      const k='VisualLexiconRewardsV2', wallet=JSON.parse(localStorage.getItem(k)||'{}');
      wallet.awards ??= {};
      wallet.awards['active-focus:fixture'] = {id:'active-focus:fixture',kind:'activeFocus',at:t,points:35,day:'2026-11-28'};
      localStorage.setItem(k,JSON.stringify(wallet));
      localStorage.setItem('ReaderLocalReadingPositionV1:'+JSON.stringify([bookId,'audit_s1']),JSON.stringify({offset:1,fraction:0.2,at:t}));
      await readerDurableMemory.saveAll();
      await readerExternalStorage.manual(true);
    }""", [BOOK_ID, FIG_ID, PNG, NOTE])


def open_backup(page):
    page.locator("#odShelfButton").click()
    page.locator("#readerBackupDialog").wait_for(state="visible")


def export(page, path):
    with page.expect_download() as info:
        page.get_by_role("button", name="下载数据文件", exact=True).click()
    info.value.save_as(path)
    with path.open("rb") as stream:
        assert stream.read(13) == b"READERDATA-1\n"


def review(page, path, expected=True):
    with page.expect_file_chooser() as event:
        page.locator("#readerAuditOpen").click()
    event.value.set_files(path)
    page.wait_for_function("!document.getElementById('readerAuditOpen').disabled")
    report = page.locator("#readerMigrationReport")
    if not report.count():
        raise AssertionError(page.locator("#readerStoragePanel").inner_text())
    print(report.inner_text())
    assert report.get_attribute("data-match") == str(expected).lower()
    assert NOTE in report.inner_text()
    return report.locator("tbody tr").all_inner_texts()


def restore(page, path):
    page.get_by_text("历史版本与完整导入", exact=True).click()
    with page.expect_file_chooser() as event:
        page.get_by_role("button", name="完整导入（替换本机）", exact=True).click()
    with page.expect_navigation(wait_until="commit"):
        event.value.set_files(path)
    page.wait_for_url(lambda url: "externalDataRecovery" not in url, wait_until="load")
    ready(page)
    open_backup(page)


def folder(page):
    # For headless Chromium only, stand in for the Windows chooser with a real
    # origin-private directory. All file operations after picking are native.
    page.evaluate("""async () => {
      const root = await navigator.storage.getDirectory();
      window.testFolder = await root.getDirectoryHandle('Reader-Web',{create:true});
      const old = await testFolder.getFileHandle('older.readerdata',{create:true});
      const out = await old.createWritable();
      await out.write('untouched');
      await out.close();
      window.showDirectoryPicker = async () => testFolder;
    }""")
    page.locator("#odSelect").click()
    page.wait_for_function("!readerFolderBackup.status().busy")
    page.wait_for_function("readerFolderBackup.status().ready")
    print("Backed up", page.evaluate("readerFolderBackup.status().last.name"))
    page.evaluate("""async () => {
      window.collisionName=readerFolderBackup.status().last.name;
      const collision=await testFolder.getFileHandle(collisionName);
      const out=await collision.createWritable();
      await out.write('preserved');
      await out.close();
    }""")
    page.locator("#odNow").click()
    page.wait_for_function("!readerFolderBackup.status().busy")
    page.wait_for_function("readerFolderBackup.status().ready")
    assert page.evaluate("""async () => {
      const old=await testFolder.getFileHandle('older.readerdata');
      const name=readerFolderBackup.status().last.name;
      const backup=await (await testFolder.getFileHandle(name)).getFile();
      const d=await readerExternalStorage.reviewCopy(backup);
      const collision=await testFolder.getFileHandle(collisionName);
      return name!==collisionName && (await (await collision.getFile()).text())==='preserved'
        && (await (await old.getFile()).text())==='untouched' && d.books.length===1 && d.assets.figures.length===1;
    }""")


def run():
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(WEB))
    ) as server, sync_playwright() as playwright:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = playwright.chromium.launch(
            executable_path=os.getenv("CHROMIUM_PATH") or shutil.which("chromium"),
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        url = f"http://127.0.0.1:{server.server_port}/"
        path = Path(tmp) / "sample.readerdata"
        first = new_profile(browser, url)
        seed(first)
        open_backup(first)
        export(first, path)
        rows = review(first, path)
        for label in ("书目", "笔记、问题与归纳", "封面", "专注记录", "阅读位置", "正文插图", "论文附件", "录音与练习"):
            assert any(row.startswith(label) and "1\t1\t一致" in row for row in rows), (label, rows)
        folder(first)
        first.context.close()
        if os.getenv("LEGACY_READER_DIR"):
            with ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=os.environ["LEGACY_READER_DIR"])) as old:
                threading.Thread(target=old.serve_forever, daemon=True).start()
                legacy = new_profile(browser, f"http://127.0.0.1:{old.server_port}/", legacy=True)
                seed(legacy)
                open_backup(legacy)
                export(legacy, path)
                legacy.context.close()
                old.shutdown()
                print("Re-testing import from legacy export")
        second = new_profile(browser, url)
        open_backup(second)
        review(second, path, False)
        restore(second, path)
        review(second, path)
        check = second.evaluate("""async () => {
          const d=await readerExternalStorage.reviewCopy(await readerExternalStorage.reviewCurrent());
          return [d.books[0].id,d.books[0].coverData,d.books[0].sections[0].focusStudy.demo.note,d.assets.figures[0].k];
        }""")
        assert check == [BOOK_ID, PNG, NOTE, FIG_ID]
        second.evaluate("""async () => {
          await readerFigureTransaction('readwrite', table=>table.put({id:'fig-audit-image',dataUrl:'data:image/png;base64,different'}));
        }""")
        assert any(row.startswith("正文插图") and "不同 1" in row for row in review(second, path, False))
        print("OK: export, before/after audit, fresh-profile import, modified attachment detection, non-overwriting folder copy")
        browser.close()
        server.shutdown()


if __name__ == "__main__":
    run()
