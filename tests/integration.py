"""Browser -> Reader -> real Worker code with volatile SQLite and a fake upstream.
The two .invalid origins below are served entirely in-process. No Internet access or keys needed.
"""
import asyncio, os, sys, secrets, tempfile, time, json, mimetypes
from pathlib import Path
from playwright.async_api import async_playwright
from backup import WEB
URL = 'https://reader.example.invalid/Reader/'
MOCK = 'https://mock.reader.invalid'
TEX = r'$$\frac{(x+h)^2-x^2}{h}$$'
CONTENT = '考虑函数 $f(x)=x^2$。\n\n第一步，将增量写成差商。\n\n'+TEX+'\n\n最后再取极限。\n\n此段不允许上传。'
APP=WEB.parent
async def run():
    token=secrets.token_hex(24)
    worker=await asyncio.create_subprocess_exec('node',str(APP/'tests'/'mock.mjs'),stdout=asyncio.subprocess.PIPE,env={**os.environ,'READER_TEST_TOKEN':token})
    server=(await worker.stdout.readline()).decode().strip()
    assert server.startswith('http://127.0.0.1:')
    async with async_playwright() as drv:
        browser=await drv.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        pg=await browser.new_page(service_workers='block',viewport={'width':1370,'height':865})
        pg.set_default_timeout(8500)
        posts=[]; errors=[]; surprise=[]
        async def routing(route):
            req=route.request
            if req.url.startswith(URL):
                asset=req.url[len(URL):].split('?')[0] or 'index.html'
                if '/' in asset or not (WEB/asset).is_file():return await route.fulfill(status=404)
                return await route.fulfill(path=WEB/asset)
            if req.url == MOCK+'/v1/tasks':
                headers={k:v for k,v in req.headers.items() if k in ('origin','authorization','content-type')}
                if req.method=='POST':posts.append(req.post_data_json)
                response=await route.fetch(url=server+'/v1/tasks',headers=headers)
                try:await route.fulfill(response=response)
                except Exception:
                    if len(posts)<8:raise
                return
            if not req.url.endswith('/favicon.ico'):surprise.append(req.url[:65])
            await route.abort()
        async def dialogs(dialog):await dialog.accept()
        pg.on('dialog',dialogs)
        pg.on('pageerror',lambda e:errors.append(str(e)[:300]))
        await pg.route('**/*',routing)
        h=pg.locator('#readerTasksHost')
        async def button(label):
            await h.get_by_role('button',name=label,exact=True).click()
        async def task(action,state='done'):
            await h.locator(f'.item[data-action="{action}"][data-state="{state}"]').first.click()
        async def capture(name):
            if os.getenv('READER_SCREENSHOTS'):
                await pg.screenshot(path=os.path.join(os.environ['READER_SCREENSHOTS'],name+'.png'))
        async def select(i=0,j=1):
            await pg.evaluate("""([a,b])=>{
              const rows=document.querySelectorAll('#visualStrip .reader-caret-host');
              const r=document.createRange();r.setStart(rows[a],0);r.setEnd(rows[b],rows[b].childNodes.length);
              getSelection().removeAllRanges();getSelection().addRange(r);
            }""",[i,j])
            await h.locator('#bar').wait_for()
        async def record():
            return await pg.evaluate('()=>ReaderQueue.list()')
        async def wait_count(n):
            for i in range(90):
                if len(posts)>=n:return
                await pg.wait_for_timeout(70)
            raise AssertionError('Expected request count '+str(n))
        try:
            await pg.goto(URL)
            await pg.wait_for_function('window.readerMemoryLoaded && window.readerVisualEditor && window.ReaderTasks')
            await pg.evaluate('readerStartup.afterShelf(()=>true)')
            await button('打开阅读任务')
            await button('设置')
            if not await h.locator('details.personalApi > summary').is_visible():
                await h.locator('details.moreSettings > summary').click()
            if not await h.get_by_label('后台域名').is_visible():
                await h.locator('details.personalApi > summary').click()
            await h.get_by_label('后台域名').fill(MOCK)
            await h.get_by_label('Reader 访问口令').fill(token)
            await button('保存设置')
            await button('收起副窗口')
            await pg.evaluate("""async source=>{
              const b=(id,text)=>({id,title:id,content:text,readingKind:'book',readingKindExplicit:true,shelf:'测试',sections:[],createdAt:Date.now(),updatedAt:Date.now()});
              const a=b('导数笔记','摘要');a.sections.push({id:'sec1',title:'极限与差商',content:source,subsections:[]});
              state.readingMemory.push(a,b('另一篇文章','我仍然可以继续阅读。'));
              window.changeBook=async other=>{
                document.getElementById('calmShelfDialog').close();
                state.memorySelection=other?{bookId:'另一篇文章',sectionId:'',subsectionId:''}:{bookId:'导数笔记',sectionId:'sec1',subsectionId:''};
                state.memoryBookOpen=true;renderReadingMemory();
                await loadSelectedMemoryIntoReader({scroll:false,skipRest:true});setTocDrawer(false);
              };
              await changeBook(false);
            }""",CONTENT)
            await pg.locator('#visualStrip .math-slot.display mjx-math').first.wait_for()
            await select()
            await h.get_by_label('补充指令').fill('这一步怎么做？')
            await capture('bar')
            await button('提问')
            await h.locator('#bar').wait_for(state='hidden')
            await pg.locator('#visualStrip .math-slot.display mjx-math').first.click()
            await h.locator('#bar .formula').wait_for()
            assert (await h.locator('#bar .formula').inner_text())==TEX
            await h.get_by_label('补充指令').fill('画函数及切线')
            await button('画图')
            await h.locator('#bar').wait_for(state='hidden')
            await wait_count(2)
            assert [t['state'] for t in await record()]==['running','running']
            assert [item['action'] for item in posts]==['ask','draw']
            assert posts[0]['selection']==CONTENT.split('\n\n'+TEX)[0],posts[0]
            assert posts[1]['selection']==TEX,posts[1]
            assert not await h.locator('#panel').is_visible()
            await pg.evaluate('changeBook(true)')
            assert await pg.evaluate('selectedMemoryNodes().book.id')=='另一篇文章'
            assert all(t['state']=='running' for t in await record())
            await capture('reading')
            await h.locator('#dock.dot:not(.active)').wait_for()
            assert not await h.locator('#panel').is_visible()
            assert all(t['state']=='done' for t in await record())
            print('PASS parallel submission, exact selection + LaTeX, continued reading, quiet completion')
            await button('打开阅读任务')
            await capture('list')
            await task('ask')
            await h.locator('.answer').wait_for()
            hint=await h.locator('.answer').inner_text()
            assert '前置知识' in hint and '下一步' in hint and '完整推导' not in hint
            await capture('hint')
            await button('定位原文')
            await pg.wait_for_function("selectedMemoryNodes().section?.id==='sec1' && CSS.highlights.has('reader-task-origin')")
            await button('展开推导')
            await task('expand')
            await h.locator('.answer mjx-math').first.wait_for()
            assert '完整推导' in await h.locator('.answer').inner_text()
            assert posts[2]['action']=='expand' and posts[2]['selection']==posts[0]['selection']
            await pg.wait_for_function("""()=>{const root=document.getElementById('readerTasksHost').shadowRoot;
              const glyphs=[...root.querySelectorAll('.answer mjx-c')];
              return glyphs.length>20&&glyphs.every(n=>getComputedStyle(n,':before').content!=='none'&&n.offsetWidth>0)}""")
            await capture('expand')
            await button('返回任务列表')
            await task('draw')
            img=h.locator('.answer img')
            await img.wait_for()
            assert await img.evaluate('e=>e.naturalWidth')==512
            data=await img.get_attribute('src')
            await capture('draw')
            await button('插到选区后')
            assert await pg.evaluate('selectedMemoryNodes().section.content')==CONTENT
            await button('确认插入')
            await pg.locator('#visualStrip .reader-figure').first.wait_for()
            after=await pg.evaluate('selectedMemoryNodes().section.content')
            assert after.startswith(CONTENT.split(TEX)[0]+TEX+'\\readerfigure')
            print('PASS exact return, hint -> expansion, PNG preview, confirmed insertion')
            await button('返回任务列表')
            await task('ask')
            await button('定位原文')
            await h.locator('#notice').wait_for()
            assert '已变化' in await h.locator('#notice').inner_text()
            await button('收起副窗口')
            await select(0,0)
            await h.get_by_label('补充指令').fill('模拟失败')
            await button('提问')
            await button('打开阅读任务')
            await task('ask','failed')
            assert await pg.evaluate('selectedMemoryNodes().section.content')==after
            await pg.wait_for_timeout(3150)
            await button('手动重试')
            await wait_count(5)
            assert posts[3]==posts[4]
            await h.locator('.item[data-action=ask][data-state=done]').nth(1).wait_for()
            print('PASS changed section rejected, failed request did not write, retry with same ID')
            await button('问我一题')
            await button('发送这段并出题')
            await task('quiz')
            assert '为什么' in await h.locator('.answer').inner_text()
            assert len(posts)==6
            await button('提示')
            await task('hint')
            assert '取极限' in await h.locator('.answer').inner_text()
            await button('收起副窗口')
            await select(0,0)
            await button('核对选区与润色')
            await button('润色对比')
            await button('打开阅读任务')
            await task('polish')
            await h.locator('.edit').wait_for()
            await button('应用')
            assert await pg.evaluate('selectedMemoryNodes().section.content')==after
            await button('确认替换')
            await h.get_by_text('已写入原文。',exact=True).wait_for()
            after=await pg.evaluate('selectedMemoryNodes().section.content')
            assert after.startswith('令 $f(x)=x^2$')
            print('PASS deliberate quiz / hint, polish requires explicit confirmation')
            await button('收起副窗口')
            await button('打开阅读任务')
            await button('设置')
            if not await h.locator('details.personalApi > summary').is_visible():
                await h.locator('details.moreSettings > summary').click()
            await button('开启本次伴读')
            await button('收起副窗口')
            await h.locator('#dock.dot:not(.active)').wait_for()
            await pg.wait_for_timeout(2800)
            assert len([t for t in await record() if t['local']])==1
            await pg.evaluate("document.dispatchEvent(new Event('reader:updated'))")
            await pg.wait_for_timeout(2600)
            assert len([t for t in await record() if t['local']])==1 and len(posts)==8
            await button('打开阅读任务')
            await button('暂停伴读')
            await button('收起副窗口')
            print('PASS companion off by default, local once per section, no unsolicited uploads, one-click pause')
            await pg.evaluate('async()=>{await readerDurableMemory.saveAll();await readerExternalStorage.manual(true)}')
            await pg.evaluate('readerFolderBackup.panel()')
            with tempfile.TemporaryDirectory() as td:
                path=Path(td)/'test.readerdata'
                async with pg.expect_download() as save:
                    await pg.get_by_role('button',name='下载数据文件',exact=True).click()
                await (await save.value).save_as(path)
                assert token.encode() not in path.read_bytes()
                clean=await browser.new_page(service_workers='block')
                clean.on('dialog',dialogs)
                await clean.route('**/*',routing)
                await clean.goto(URL)
                async def ready(page):
                    await page.wait_for_function("window.readerMemoryLoaded && document.getElementById('readerAuditOpen') && window.readerExternalStorage.getConnection().state === 'ready'")
                await ready(clean)
                await clean.locator('#odShelfButton').click()
                await clean.get_by_text('历史版本与完整导入',exact=True).click()
                async with clean.expect_file_chooser() as fc:
                    await clean.get_by_role('button',name='完整导入（替换本机）',exact=True).click()
                async with clean.expect_navigation(wait_until='commit'):
                    await (await fc.value).set_files(path)
                await clean.wait_for_url(lambda url:'externalDataRecovery' not in url, wait_until='load')
                await ready(clean)
                restored=await clean.evaluate("""async ()=>{
                 const contents=state.readingMemory.find(b=>b.id==='导数笔记').sections[0].content;
                 const pic=await readerFigureTransaction('readonly',store=>{const req=store.getAll();return ()=>req.result});
                 return [contents,pic[0].dataUrl,ReaderQueue.connected,(await ReaderQueue.list()).length];
                }""")
                assert restored==[after,data,False,0]
                await clean.close()
                print('PASS .readerdata import in clean profile with exact PNG, no credentials or unrelated tasks')
            await pg.reload()
            await ready(pg)
            await button('打开阅读任务')
            await h.locator('.item').nth(6).wait_for()
            assert len(await record())==8
            await task('draw')
            await h.locator('.answer img').wait_for()
            assert await h.locator('.answer img').get_attribute('src')==data
            await button('收起副窗口')
            await pg.evaluate("""async()=>{const {anchor}=(await ReaderQueue.list())[0];const a=()=>ReaderQueue.add(anchor,'ask','刷新打断测试');const ids=await Promise.all([a(),a()]);if(ids[0]!==ids[1])throw Error('duplicate request')}""")
            await wait_count(9)
            await pg.reload()
            await ready(pg)
            await button('打开阅读任务')
            await h.locator('.item[data-state=failed]').wait_for()
            await pg.wait_for_timeout(2200)
            assert len(posts)==9
            assert all(set(r)=={'id','action','selection','instruction'} and '此段不允许上传' not in str(r) for r in posts)
            assert not errors and not surprise,(errors,surprise)
            print('PASS reload persistence, interruption labelled, no silent resubmission, exact request schema')
        except Exception:
            print('Debug',errors,surprise,[(x['action'],x['state'],x.get('error')) for x in await record()])
            print((await h.evaluate('e=>e.shadowRoot.textContent'))[:850])
            await capture('failed')
            raise
        finally:
            await browser.close()
            worker.terminate()
            await worker.wait()
if __name__=='__main__':asyncio.run(run())
