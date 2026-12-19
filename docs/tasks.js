/* Non-modal selection actions. Only the queue talks to the configured API. */
(() => {
 'use strict';
 if(window!==top || window.readerInternalPane || window.ReaderTasks || !window.ReaderQueue)return;
 const q=window.ReaderQueue, A=window.ReaderAnchors, doc=document;
 function el(tag,cls='',text){
   const n=doc.createElement(tag); if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;
 }
 const box=(cls,...children)=>{const n=el('div',cls);n.append(...children);return n};
 const row=(...children)=>box('row',...children),space=()=>box('space'),sub=t=>el('p','muted',t);
 const field=(label,input)=>{const l=el('label','field');l.append(el('h3','',label),input);return l};
 const paths={
   inbox:'M3 6a2 2 0 0 1 2-2h9m6 7v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6M3 13h5l2 3h4l2-3h4M19 2l1.2 3L23 6l-2.8 1L19 10l-1.3-3L15 6l2.7-1Z',
   ask:'M21 11.5a9 9 0 0 1-13.6 7.7L3 21l1.7-4.3A9 9 0 1 1 21 11.5ZM9.5 9a2.5 2.5 0 1 1 3.8 2.1c-1 .6-1.3 1-1.3 2.1M12 16h.01',
   draw:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 13 5-5 4 4 3-4 6 6M14 8h.1',
   more:'M5 12h.5M12 12h.5M19 12h.5',
   close:'M6 6l12 12M6 18 18 6',back:'M19 12H5m6-6-6 6 6 6',
   settings:'M4 6h10m4 0h2M4 18h2m4 0h10M4 12h5m4 0h7 M18 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M13 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
   wide:'M4 10V4h6M4 4l6 6m10 4v6h-6m6 0-6-6',
   pin:'M12 21Q5 14 5 9a7 7 0 1 1 14 0q0 5-7 12M15 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
   book:'M12 6v14M3 4c4 0 6 .5 9 2 3-1.5 5-2 9-2v14c-4 0-6 .5-9 2-3-1.5-5-2-9-2Z'
 };
 function icon(name){
   const wrap=el('span');
   wrap.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="'+(name==='more'?3:1.7)+'" fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[name]+'"/></svg>';
   return wrap.firstChild;
 }
 function btn(label,fn,cls='',symbol='',only=false){
   const n=el('button',cls);n.type='button';n.setAttribute('aria-label',label);
   if(symbol)n.append(icon(symbol));if(!only)n.append(label);else n.title=label;
   n.onclick=async e=>{
     e.preventDefault();e.stopPropagation();if(n.disabled)return;n.disabled=true;
     try{await fn(n)}catch(err){report(err.message||String(err),bar.contains(n))}finally{n.disabled=false}
   };
   return n;
 }
 const host=el('div');host.id='readerTasksHost';
 const shadow=host.attachShadow({mode:'open'}),style=el('link');
 style.rel='stylesheet';style.href='./inbox.css';
 const dock=btn('打开阅读任务',()=>openList(),'','inbox',true);dock.id='dock';
 const panel=el('aside'),page=box(''),head=row(),footer=box(''),notice=box('warn');
 panel.id='panel';panel.hidden=true;panel.setAttribute('aria-label','阅读任务副窗口');
 page.id='page';head.id='head';footer.id='footer';notice.id='notice';notice.hidden=true;notice.setAttribute('role','status');
 panel.append(head,page,notice,footer);
 const bar=box(''),input=el('input'),extra=box(''),preview=el('pre'),barAlert=box('warn');
 bar.id='bar';bar.hidden=true;bar.role='toolbar';bar.setAttribute('aria-label','选区操作');
 input.placeholder='补充指令（可选）';input.maxLength=1500;input.setAttribute('aria-label','补充指令');input.autocomplete='off';
 extra.id='extra';extra.hidden=true;barAlert.hidden=true;
 const more=btn('核对选区与润色',()=>{extra.hidden=!extra.hidden;position()},'','more',true);
 extra.append(preview,row(btn('润色对比',()=>submit('polish'),'outline'),space(),btn('取消',hideBar)));
 const latex=el('code','formula');latex.hidden=true;
 bar.append(latex,row(input,btn('提问',()=>submit('ask'),'primary','ask'),btn('画图',()=>submit('draw'),'','draw'),more),extra,barAlert);
 shadow.append(style,dock,panel,bar);
 let tasks=[],selection=null,rect=null,view='list',detailId='',updateSequence=0;
 let lastPointer=null,selectionDelay,autoEnabled=false,autoTimer,submitting=false;
 const labels={ask:'提问',draw:'画图',expand:'展开推导',polish:'润色',quiz:'理解题',hint:'答题提示'};
 const states={draft:'本机草稿',queued:'排队中',running:'处理中',failed:'失败',done:'已完成'};
 const active=t=>t.state==='queued'||t.state==='running';
 const date=v=>new Date(v).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
 function mount(){
   const modal=Array.from(doc.querySelectorAll('dialog[open]:modal')).at(-1);
   const root=modal?.id==='calmShelfDialog'?modal:doc.fullscreenElement||doc.body;
   if(host.parentNode!==root)root.append(host);
   host.hidden=!!(modal&&modal.id!=='calmShelfDialog')||!!doc.querySelector('#lyxMathDialog[open]')||doc.documentElement.hasAttribute('data-gpt-sidebar-288');
   if(host.hidden)hideBar();
 }
 mount();
 new MutationObserver(mount).observe(doc.body,{subtree:true,attributes:true,attributeFilter:['open']});
 new MutationObserver(mount).observe(doc.documentElement,{attributes:true,attributeFilter:['data-gpt-sidebar-288']});
 doc.addEventListener('fullscreenchange',mount);
 function report(message,inBar=false){
   const n=inBar?barAlert:notice;n.textContent=message;n.hidden=!message;
   if(inBar)position();
 }
 function hideBar(){
   clearTimeout(selectionDelay);CSS.highlights?.delete('reader-task-choice');selection=null;bar.hidden=extra.hidden=barAlert.hidden=true;input.value='';
 }
 function position(){
   if(!rect||bar.hidden)return;
   const h=bar.offsetHeight,w=bar.offsetWidth;
   let y=rect.top-h-10;
   if(y<8)y=Math.min(innerHeight-h-8,rect.bottom+10);
   const x=Math.min(innerWidth-w-8,Math.max(8,rect.left+(rect.width-w)/2));
   bar.style.left=x+'px';bar.style.top=Math.max(6,y)+'px';
 }
 function showBar(a,bounds){
   if(!a||host.hidden||!bounds||bounds.bottom<0||bounds.top>innerHeight)return;
   if(selection?.bookId!==a.bookId||selection.sectionId!==a.sectionId||selection.start!==a.start||selection.end!==a.end)hideBar();
   selection=a;rect=bounds;preview.textContent=a.selection;
   latex.hidden=!/^(?:\$\$?[\s\S]+?\$\$?|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\))$/.test(a.selection);
   latex.textContent=latex.hidden?'':a.selection;
   const sel=getSelection();
   if(window.Highlight&&CSS.highlights&&sel.rangeCount&&!sel.isCollapsed&&doc.getElementById('visualStrip').contains(sel.anchorNode)){
     CSS.highlights.set('reader-task-choice',new Highlight(sel.getRangeAt(0).cloneRange()));
   }
   bar.hidden=false;bar.title='本次选区 · '+a.selection.length+' 字符。点「···」核对原文。';
   position();
 }
 function selected(){
   if(host.hidden||shadow.activeElement||!A||doc.getElementById('lyxMathDialog')?.open)return;
   const s=getSelection();if(!s?.rangeCount||s.isCollapsed)return;
   const r=s.getRangeAt(0);if(!doc.getElementById('visualStrip')?.contains(r.commonAncestorContainer))return;
   try{
     const a=A.capture(r), rs=r.getClientRects(),rect=r.getBoundingClientRect();
     showBar(a,rect.height>innerHeight*.45?(rs[rs.length-1]||rect):rect);
   }catch{hideBar()}
 }
 function defer(ms){clearTimeout(selectionDelay);selectionDelay=setTimeout(selected,ms)}
 doc.addEventListener('selectionchange',()=>{
   if(shadow.activeElement||lastPointer)return;
   if(getSelection()?.isCollapsed){if(!bar.hidden&&latex.hidden)hideBar();return}
   defer(130);
 });
 window.addEventListener('pointerdown',e=>{
   if(e.composedPath().includes(host))return;
   hideBar();lastPointer={x:e.clientX,y:e.clientY};
 },true);
 window.addEventListener('pointerup',()=>{lastPointer=null;if(!shadow.activeElement)defer(65)},true);
 window.addEventListener('pointercancel',()=>{lastPointer=null},true);
 window.addEventListener('click',e=>{
   if(e.detail>1||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||e.target.closest?.('button,input,math-field,.ri-start'))return;
   const slot=e.target.closest?.('#visualStrip .math-slot:not(.lyx-live)');if(!slot)return;
   const s=getSelection();
   if(s?.rangeCount&&!s.isCollapsed&&slot.contains(s.anchorNode)&&slot.contains(s.focusNode))return;
   setTimeout(()=>{
     if(!slot.isConnected||host.hidden||doc.getElementById('lyxMathDialog')?.open)return;
     try{const a=A.formula(slot);if(a)showBar(a,slot.getBoundingClientRect())}catch{}
   },80);
 },true);
 for(const evt of ['reader:shelf-opened','reader:book-opened','reader:kind-changed'])doc.addEventListener(evt,()=>{hideBar();mount();scheduleQuiz()});
 window.addEventListener('resize',hideBar);
 window.addEventListener('scroll',e=>{if(e.composedPath().includes(host))return;if(shadow.activeElement!==input)hideBar()},{passive:true,capture:true});
 window.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&!bar.hidden&&!e.isComposing){hideBar();e.stopImmediatePropagation();return}
   if(!e.composedPath().includes(host))return;
   if(e.key==='Escape'&&!e.isComposing){close();e.stopImmediatePropagation()}
 },true);
 shadow.addEventListener('keydown',e=>e.stopPropagation());
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit('ask').catch(e=>report(e.message,true))}};
 async function submit(action){
   if(submitting||!selection)return;
   const a=selection;if(!A.current(a))throw Error('选区已变化，请重新选择。');
   submitting=true;
   try{
     const manual=!q.connected&&(action==='ask'||action==='draw');
     const id=await q.add(a,action,input.value.trim());
     if(selection===a){
       hideBar();getSelection()?.removeAllRanges();const tools=doc.getElementById('lyxFormulaSelection');if(tools)tools.hidden=true;
       if(manual)await detail(id,await q.task(id));
     }
   }finally{submitting=false}
 }
 function close(){
   panel.hidden=true;dock.hidden=false;page.replaceChildren();view='list';detailId='';report('');
 }
 function frame(mode,title,back=openList){
   view=mode;detailId='';panel.hidden=false;dock.hidden=true;hideBar();report('');
   const h=el('strong','space',title);
   if(mode==='list')h.prepend(icon('inbox'));
   head.replaceChildren(...(mode==='list'?[]:[btn('返回任务列表',back,'','back',true)]),h,
      btn('调整宽度',()=>panel.classList.toggle('wide'),'','wide',true),
      btn('设置',settings,'','settings',true),btn('收起副窗口',close,'','close',true));
   page.replaceChildren();page.scrollTop=0;
   footer.replaceChildren(...(q.connected?['仅发送选区与本次指令 · API 单独计费']:[btn('配置 AI 服务',settings),' · 当前只保留本地任务']),el('br'),
     '关闭或刷新页面会中断等待。未确认的任务需手动重试。');
   if(q.error)report(q.error);
 }
 function meta(t){
   return box('row meta '+t.state,el('b',t.unread?'unread':'',t.local?'本地理解题':labels[t.action]),el('span','',states[t.state]),space(),el('span','',date(t.created)));
 }
 function excerpt(a){return [a.title,a.section].filter(Boolean).join(' / ')}
 function openList(){frame('list','阅读任务');renderList()}
 function renderList(){
   const top=page.scrollTop,rows=tasks.map(t=>{
     const n=btn(labels[t.action]+' · '+excerpt(t.anchor),()=>detail(t.id),'item');n.dataset.task=t.id;n.dataset.state=t.state;n.dataset.action=t.action;
     n.replaceChildren(meta(t),el('span','excerpt',t.instruction||t.anchor.selection),el('span','sub ellipsis',excerpt(t.anchor)));return n;
   });
   if(!rows.length)rows.push(box('empty',icon('book'),el('h2','','读到哪里，问到哪里'),el('p','','选中正文或单击公式，点「提问」或「画图」。跨段落时可先开启「跨句／跨段选择」。')));
   const counts=tasks.filter(t=>t.unread).length;
   page.replaceChildren(box('nav',el('span','sub',counts?counts+' 条未读 · 共 '+tasks.length+' 条':tasks.length+' 条任务'),
     ...autoEnabled?[btn('暂停伴读',pauseAuto)]:[],btn('问我一题',quiz,'','book')),...rows);
   page.scrollTop=top;
 }
 async function refresh(){
   const n=++updateSequence,rows=await q.list();if(n!==updateSequence)return;
   tasks=rows;
   dock.classList.toggle('active',rows.some(active));
   dock.classList.toggle('dot',!!q.error||rows.some(x=>x.unread));
   if(panel.hidden)return;
   if(view==='list')renderList();
   if(view==='detail'){
     const t=rows.find(x=>x.id===detailId);
     if(!t){openList();return}
     const status=page.querySelector('.meta');if(status)status.replaceWith(meta(t));
     const waiting=page.querySelector('.pending');
     if(waiting&&!active(t))waiting.replaceWith(btn('查看'+(t.state==='failed'?'失败原因':'结果'),()=>detail(t.id),'primary'));
   }
 }
 window.addEventListener('reader-tasks-changed',()=>refresh().catch(e=>report(e.message)));
 refresh().catch(e=>report(e.message));
 function settings(){
   frame('settings','阅读助手设置');
   const address=el('input'),token=el('input');
   address.type='url';address.placeholder='https://你的服务域名';address.value=q.origin;address.autocomplete='off';
   token.type='password';token.autocomplete='new-password';token.spellcheck=false;
   token.placeholder=q.connected?'当前标签页已设置，修改时请重新填写':'只填专用口令，勿填 OpenAI 密钥';
   page.append(box('main',el('h2','','连接个人后台'),
     sub('只使用你控制的 HTTPS 服务。口令仅在这个标签页的会话内保存。OpenAI 密钥只在云端设置。'),
     field('后台域名',address),field('Reader 访问口令',token),
     box('actions',btn('保存设置',()=>{if(!address.value.trim()||!token.value.trim())throw Error('请同时填写后台域名和 Reader 访问口令。');q.configure(address.value.trim(),token.value.trim());openList()},'primary'),
       btn('断开连接',()=>{q.configure('','');pauseAuto();openList()},'outline')),
     box('rule'),el('h3','','伴读'),sub('开启后，本机按当前可见内容为每小节准备一道理解题，只显示未读点。题目留在副窗口，点击提示或提交作答才发送所示内容。关闭页面后自动暂停。'),
     row(btn(autoEnabled?'暂停伴读':'开启本次伴读',()=>{if(autoEnabled)pauseAuto();else{autoEnabled=true;scheduleQuiz()}settings()},'outline')),
     box('rule'),el('h3','','隐私与存储'),
     sub('仅向后台发送所选文字、指令、动作和随机请求编号。书名、位置、其他任务和原书保留在本机。后台为防重试重复收费，临时加密保存结果 1 小时。'),
     sub('任务历史单独保存在当前浏览器。书架完整备份包括已插入的图片，未插入的结果与任务列表不在其中。'),
     row(btn('本地资料与旧记录',()=>{close();window.Reader288?.sidebar('')},'outline'))));
 }
 function block(title,child){return box('field',el('h3','',title),child)}
 function promptDraft(t){
   const draw=t.action==='draw',prompt=el('textarea');
   const request=draw?'请根据下面的选区绘制一张清晰、准确的示意图，尽量少用文字。':
     '请用中文解释下面的选区。优先给出思路和必要的前置知识，除非另有要求，省略冗长推导。';
   prompt.value=[request,t.instruction&&'补充要求\n'+t.instruction,'原文选区\n'+t.anchor.selection].filter(Boolean).join('\n\n');
   prompt.readOnly=true;prompt.rows=8;prompt.setAttribute('aria-label','待复制内容');
   const copy=btn(draw?'复制画图指令':'复制问题',async n=>{
     try{await navigator.clipboard.writeText(prompt.value);n.textContent='已复制'}
     catch{prompt.focus();prompt.select();report('已选中内容，请按 Ctrl+C 或使用系统复制功能。')}
   },'primary');
   const open=btn('打开 ChatGPT',()=>window.open('https://chatgpt.com/','_blank','noopener,noreferrer'),'outline');
   const draft=box('field',el('h3','','在 ChatGPT 中使用'),
     sub('草稿只保存在本机。复制后请到 ChatGPT 粘贴并发送，回答留在 ChatGPT。'),
     prompt,box('actions',copy,open));
   if(q.connected)draft.append(btn('通过已连接的 API 发送（单独计费）',async()=>{
     await q.retry(t.id);openList();
   },'outline'));
   return draft;
 }
 async function detail(id,saved){
   const t=saved||tasks.find(x=>x.id===id);if(!t){openList();return}
   const a=t.anchor;
   frame('detail',t.local?'本地理解题':labels[t.action]);detailId=id;
   const body=box('main',meta(t),el('h2','',a.title),row(el('span','sub space',a.section),btn('定位原文',async()=>{
      await A.locate(a);report('');panel.classList.remove('wide');if(innerWidth<760)close();
   },'chip','pin')));
   if(t.state==='draft')body.append(promptDraft(t));
   else body.append(block(t.action==='polish'?'原文':'原选区',el('div','source',a.selection)),
     block('本次指令',el('p','',t.instruction||'未补充指令')));
   page.append(body);
   if(active(t)){
     body.append(sub('你可以收起副窗口，继续阅读。'),box('pending'));return;
   }
   if(t.unread)await q.mark(t.id);
   if(detailId!==id)return;
   const response=t.state==='draft'?null:await q.result(t.id);if(detailId!==id)return;
   if(t.state==='failed'){
     body.append(box('warn',t.error||'任务未完成。'));
     if(t.retryable!==false)body.append(box('actions',btn('手动重试',async()=>{await q.retry(id);openList()},'primary'),btn('设置服务',settings,'outline')));
   }
   if(response){
     const answer=box('answer');
     if(response.image){
       const img=el('img');img.alt='根据原选区绘制的图片';img.src=response.image;answer.append(img);
     }else if(t.action==='polish')answer.append(el('div','edit',response.text));
     else markdown(answer,response.text);
     body.append(block(t.action==='polish'?'修改稿':t.action==='draw'?'图片预览':t.action==='quiz'?'理解题':'回答',answer));
     const actions=box('actions');body.append(actions);
     if(t.action==='ask'){
       const child=tasks.find(x=>x.parent===id&&x.action==='expand');
       actions.append(btn(child?'查看展开任务':'展开推导',async()=>{
         if(child)return detail(child.id);
         await q.add(a,'expand',t.instruction,id);openList();
       },'primary'));
     }
     if(t.action==='draw'||t.action==='polish'){
       const image=t.action==='draw';
       if(t.applied)body.append(sub('已写入原文。'));
       else if(!image&&!a.replaceable)body.append(sub('选区包含批注、附件或部分公式，仅可预览修改。'));
       else actions.append(btn(image?'插到选区后':'应用',()=>{
         if(!A.valid(a))throw Error('请先定位原文。若小节已修改或处于只读状态，不能写入。');
         report('');
         const check=box('field',sub('确认'+(image?'在选区末尾插入这张图片':'用上面的修改稿替换选区')+'？'),
           box('actions',btn(image?'确认插入':'确认替换',async()=>{
             if(!A.valid(a))throw Error('当前文章或原文已改变，未写入。');
             if(!image&&(forbidden.test(response.text)||/<\/?[a-z][^>]*>/i.test(response.text)))throw Error('修改稿包含不支持的标记，仅可预览。');
             if(image)await A.insert(a,response.image);else await A.replace(a,response.text);
             check.replaceChildren(sub('已写入原文。'));await q.mark(id,true);
           },'primary'),btn('取消',()=>{check.remove();actions.hidden=false},'outline')));
         actions.hidden=true;actions.after(check);check.scrollIntoView({block:'nearest'});
       },'primary'));
     }
     if(t.action==='quiz'){
       const reply=el('textarea');reply.rows=3;reply.maxLength=900;reply.placeholder='写下你的理解，或先要一条提示';
       const follow=async send=>{
         if(send&&!reply.value.trim())throw Error('请先写下你的回答。');
         const prompt='本题：'+response.text+(send?'\n我的作答：'+reply.value.trim():'\n只给一条提示。');
         await q.add(a,'hint',prompt,id);openList();
       };
       body.append(field('我的作答',reply),sub('提交时只附上方选区、本题和本次作答。点「提示」不会发送作答草稿。'),
         box('actions',btn('提交作答',()=>follow(true),'primary'),btn('提示',()=>follow(false),'outline')));
     }
     if(response.text)actions.append(btn('复制',async n=>{await navigator.clipboard.writeText(response.text);n.textContent='已复制'},'outline'));
   }
   body.append(box('rule'),row(sub('仅删除本机任务，已插入的内容会保留。'),space(),btn('删除记录',n=>{
     n.replaceWith(btn('确认删除',async()=>{await q.remove(id);openList()},'outline'));
   })));
 }
 function quiz(){
   const a=A.visible();if(!a)throw Error('请先打开文章，让要读的正文或公式出现在画面中。');
   frame('quiz','问我一题');
   page.append(box('main',el('h2','',a.title),sub(a.section),block('当前可见片段',el('div','source',a.selection)),
     sub('只发送上面这段内容。题目会放入任务列表，作答或点击提示后才会得到反馈。'),
     row(btn('发送这段并出题',async()=>{if(!A.current(a))throw Error('原文已变化，请重新选择。');await q.add(a,'quiz');openList()},'primary'),btn('取消',openList,'outline'))));
 }
 function pauseAuto(){autoEnabled=false;clearTimeout(autoTimer);if(view==='list')renderList()}
 function scheduleQuiz(){
   if(!autoEnabled||doc.hidden)return;
   clearTimeout(autoTimer);
   autoTimer=setTimeout(async()=>{
     if(!autoEnabled||doc.hidden||host.hidden)return;
     try{
       const a=A.visible();if(!a)return;
       const key='SidecarAutoV1:'+location.pathname+JSON.stringify([a.bookId,a.sectionId]);
       if(localStorage.getItem(key))return;
       const m=a.selection.match(/\$\$?[\s\S]+?\$\$?|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/)?.[0];
       const question=m?'在 '+m.slice(0,200)+' 中，哪个条件决定了这一步能否成立？':'如果把这段话讲给同学，你会怎样用一句话说明它的结论和依据？';
       const prepare=async()=>{
         if(!autoEnabled||doc.hidden||localStorage.getItem(key)||!A.current(a))return;
         await q.add(a,'quiz','','',question);localStorage.setItem(key,'1');
       };
       if(navigator.locks)await navigator.locks.request(key,prepare);else await prepare();
     }catch{/* No speculative upload or interruption. */}
   },2200);
 }
 doc.addEventListener('visibilitychange',scheduleQuiz);
 doc.addEventListener('reader:updated',scheduleQuiz);
 window.addEventListener('scroll',scheduleQuiz,{passive:true});
 window.ReaderTasks=Object.freeze({open:openList,close,settings});
// Untrusted responses never become HTML. Typeset individual bounded TeX fragments only.
const forbidden=/\\(?:href|url|html[a-z]*|class|style|cssId|unicode|require|includegraphics|image|newcommand|renewcommand|providecommand|newenvironment|renewenvironment|let|gdef|edef|xdef|def|csname|expandafter|catcode|global|bbox|definecolor|colorbox|fcolorbox|input|include|openout|write|special|verb|label|tag|setOptions|reader[a-z]*|note)\b|(?:javascript|vbscript|data)\s*:|\^\^/i;
let mq=Promise.resolve(),styleTick=0;
function refreshMathFonts(){
 if(styleTick)return;
 styleTick=requestAnimationFrame(()=>{
   styleTick=0;
   try{
     const sheet=window.MathJax?.chtmlStylesheet?.();
     if(!sheet)return;
     // MathJax appends new glyph rules through CSSOM. Cloning its text alone loses symbols.
     const css=el('style');css.id='inbox-math';
     const rules=sheet.sheet?.cssRules;
     css.textContent=rules?.length?Array.from(rules,r=>r.cssText).join('\n'):sheet.textContent;
     const old=shadow.getElementById(css.id);if(old)old.replaceWith(css);else shadow.append(css);
   }catch{}
 });
}
function math(n,raw,display){
 const source=raw.slice(display||raw[0]==='\\'?2:1,display||raw[0]==='\\'?-2:-1);
 n.textContent=raw;
 if(source.length>4800||forbidden.test(source)||/[<>]\s*\/?\w+\s*(?:on\w+|src|href)\s*=/.test(source))return;
 mq=mq.then(async()=>{
  if(!n.isConnected)return;
  if(!window.MathJax?.tex2chtmlPromise)await window.readerRuntime?.mathJax?.();
  await window.MathJax?.startup?.promise;
  if(!n.isConnected||!window.MathJax?.tex2chtmlPromise)return;
  const output=await window.MathJax.tex2chtmlPromise(source,{display});
  if(!n.isConnected||output.querySelector('a,script,link,style,iframe,img,svg,object,embed,[href],[src],[onclick],[onerror]'))return;
  for(const child of output.querySelectorAll('[style]'))if(/url\(|expression|@import|position\s*:\s*fixed/i.test(child.getAttribute('style')))return;
  n.title=raw;n.replaceChildren(output);refreshMathFonts();
  requestAnimationFrame(()=>{
    if(!n.isConnected)return;
    if(Array.from(output.querySelectorAll('mjx-c')).some(c=>getComputedStyle(c,'::before').content==='none'&&!c.offsetWidth))n.textContent=raw;
  });
 }).catch(()=>{})
}
function markdown(host,raw,depth=0){
 if(depth>5){host.textContent=raw;return}
 const frag=doc.createDocumentFragment(),s=String(raw||'');
 const tokens=/\x60\x60\x60[^\n]*\n[\s\S]*?\x60\x60\x60|\x60[^\n\x60]+\x60|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)[^$\n]+?\$|\*\*[^*\n]+\*\*|^#{1,6} [^\n]+|^> [^\n]+|^[-*] /gm;
 let last=0,count=0;
 for(const m of s.matchAll(tokens)){
  const raw=m[0];frag.append(s.slice(last,m.index));last=m.index+raw.length;
  if(raw.startsWith('\x60\x60\x60'))frag.append(el('pre','',raw.slice(raw.indexOf('\n')+1,-3).trimEnd()));
  else if(raw[0]==='\x60')frag.append(el('code','',raw.slice(1,-1)));
  else if(raw.startsWith('**')){const t=el('strong');markdown(t,raw.slice(2,-2),depth+1);frag.append(t)}
  else if(raw[0]==='#'||raw[0]==='>'){const h=el('span',raw[0]==='#'?'ar-mdtitle':'ar-quote');markdown(h,raw.slice(raw.indexOf(' ')+1),depth+1);frag.append(h)}
  else if(raw==='- '||raw==='* ')frag.append('• ');
  else if(++count<140){const display=raw.startsWith('$$')||raw.startsWith('\\[');const t=el('span',display?'ar-math-display':'ar-math');frag.append(t);math(t,raw,display)}
  else frag.append(raw);
 }
 frag.append(s.slice(last));host.replaceChildren(frag)
}
})();
