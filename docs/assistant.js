/* Reader 288. All assistant state stays in the local assistant store. */
(()=>{
'use strict';
if(window.ReaderAssistant)return;
const api=window.Reader288, doc=document;
function el(tag,cls,text){const n=doc.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n}
function div(cls,...children){const n=el('div',cls);n.append(...children);return n}
const row=(...a)=>div('ar-row',...a), gap=(...a)=>div('ar-gap',...a), small=t=>el('div','ar-muted',t);
const root=el('aside');root.id='readerAssistant288';root.setAttribute('aria-label','GPT 阅读助手');root.hidden=true;
const $=id=>root.querySelector('#ar'+id);
root.innerHTML='<div class="ar-resize" tabindex="0" role="separator" aria-orientation="vertical" aria-label="调整助手宽度，使用左右方向键"></div>'+
'<div class="ar-header"><div class="ar-heading"><div class="ar-logo"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4H7a4 4 0 0 0-4 4v6a4 4 0 0 0 4 4h1v3l5-3h4a4 4 0 0 0 4-4v-3M7 9h5M7 13h9M18 1q0 4 4 4-4 0-4 4 0-4-4-4 4 0 4-4Z"/></svg></div>'+
'<div class="ar-grow"><div class="ar-title">GPT 阅读助手</div><div class="ar-muted ar-elide" id="arOwner"></div></div>'+
'<button type="button" id="arSettings" class="ar-link">设置</button><button type="button" id="arWide" class="ar-icon" aria-label="展开或恢复宽度" title="展开或恢复宽度">⤢</button><button type="button" id="arClose" class="ar-icon" aria-label="收起助手" title="收起助手">−</button></div>'+
'<div class="ar-row ar-split" style="margin-top:6px"><div class="ar-muted ar-grow" id="arStatus"></div><button type="button" class="ar-link" id="arLegacy">旧版 GPT ↗</button></div></div>'+
'<nav class="ar-tabs" aria-label="助手功能" id="arTabs"></nav>'+
'<div class="ar-page" id="arChat"><div class="ar-scroll ar-inset ar-log" id="arLog"></div>'+
'<div class="ar-compose"><div id="arShort" class="ar-actions"></div>'+
'<div class="ar-row"><select class="ar-grow" id="arScope" aria-label="本次附带的材料范围"><option value="none">仅提问</option><option value="selection">所选文字或公式</option><option value="paragraph">当前段落</option><option value="unit">当前小节</option><option value="chapter">当前章节</option><option value="all">整篇文章 / 全书</option><option value="manual">自选多份材料</option></select><button type="button" class="ar-link" id="arGrab">取选区</button><button type="button" class="ar-link" id="arAttach">补充材料</button></div>'+
'<textarea rows="2" id="arQuestion" aria-label="你的问题" placeholder="写下问题，或选中原文后点「取选区」…" spellcheck="false"></textarea>'+
'<div class="ar-row ar-split"><label><input id="arHistory" type="checkbox" checked>带上文</label><button type="button" id="arRules" class="ar-link">技能</button><a href="https://chatgpt.com/settings/usage" class="ar-usage" target="_blank" rel="noopener noreferrer">管理用量</a><div class="ar-grow"></div><button id="arNew" type="button" class="ar-link">新对话</button><button type="button" id="arPreview" class="ar-primary">预览问题</button><button type="button" id="arStop" class="ar-danger" hidden>停止生成</button></div></div></div>'+
'<div class="ar-scroll ar-inset" id="arPage" hidden></div><div id="arNotice" class="ar-foot" role="status" aria-live="polite"></div>';
doc.body.append(root);
function info(t='',error=false){$('Notice').textContent=t;$('Notice').classList.toggle('ar-danger',error)}
function safe(f){return async e=>{try{await f(e)}catch(x){info(x.message||String(x),true)}}}
function btn(label,fn,cls=''){const n=el('button',cls,label);n.type='button';n.onclick=safe(fn);return n}
const link=(t,f)=>btn(t,f,'ar-link'),primary=(t,f)=>btn(t,f,'ar-primary');
function field(value,title,lines=3){const n=el('textarea');n.rows=lines;n.value=value||'';n.spellcheck=false;n.placeholder=title;n.setAttribute('aria-label',title);return n}
function input(value,title){const n=el('input','ar-grow');n.value=value||'';n.placeholder=title;n.setAttribute('aria-label',title);return n}
function details(title,...body){const n=el('details');n.append(el('summary','',title),...body);return n}
function id(){return crypto.randomUUID?.()||Math.random().toString(36).slice(2)+Date.now()}
function key(text){let a=2166136261,b=19;for(const c of text){a=Math.imul(a^c.codePointAt(0),16777619);b=Math.imul(b,31)+c.codePointAt(0)}return 'assistant-book-'+(a>>>0).toString(16)+'-'+(b>>>0).toString(16)}
const choices=[
 ['解释原文','请用中文解释核心观点、关键假设和物理直觉，保留原有符号。'],
 ['推导公式','请逐步推导材料中的公式。解释每一步使用的定义、定理和成立条件，并检查等号与归一化。'],
 ['翻译成中文','将材料准确译为学术中文，保留 LaTeX、公式编号、段落结构和引用。'],
 ['翻译成英文','将材料准确译为学术英文，统一术语，保留 LaTeX、公式编号和引用。'],
 ['润色文字','请用原语言润色材料，保留原意、物理含义、结论强度和公式，给出修改稿并简述改动。'],
 ['解释公式','请说明公式中各符号的定义、物理意义、适用条件及其与前后文的关系。'],
 ['归纳总结','按研究问题、假设、方法、主要结果和局限总结这份材料。'],
 ['梳理逻辑','逐段梳理论证结构，列出结论依赖的前提与推理链，区分已证明的结论和猜想。'],
 ['查错补漏','核对推导与表述。指出具体错误或逻辑跳步的位置，给出理由和最小修正，不确定处请标明。'],
 ['出题与解答','根据材料由浅入深出三道练习题，先集中列出题目，再逐题给出答案、推导和常见错误。']
].map(([name,text],n)=>({id:'preset'+n,name,text,builtin:true}));
let owner='',storeKey='',db,thread,lib,active=new Set(),mats=[],selected='',tab='chat',status={},job=null,epoch=0,loading=false,ready=false,saveSeq=Promise.resolve(),width=435,readError=false;
function current(){
 try{
   const {book,section,subsection}=selectedMemoryNodes();
   if(doc.getElementById('calmShelfDialog')?.open||!book)return {id:'home',title:'书架 · 通用对话'};
   const node=subsection||section||book;
   return {book,section,subsection,node,id:'book-'+book.id,title:book.title||'当前读物',subtitle:node===book?'':node.title};
 }catch{return{id:'home',title:'书架 · 通用对话'}}
}
function label(){const c=current();$('Owner').title=$('Owner').textContent=[c.title,c.subtitle].filter(Boolean).join(' / ')}
function contextOf(node){
 let text=String(node?.content||'');
 if(!text)return '';
 try{for(const note of findAnnotationRanges(text).reverse())text=text.slice(0,note.start)+text.slice(note.end)}catch{}
 return text.replace(/data:[\w+-]+\/[a-zA-Z0-9.+-]+;base64,[\w+/=]+/g,'[附件已略]').trim();
}
function source(n){return [n,...(n?.sections||[]).flatMap(x=>[x,...(x.subsections||[])]),...(n?.subsections||[])].filter(Boolean).map(x=>{const s=contextOf(x);return s&&[(x.title||'').trim(),s].filter(Boolean).join('\n')}).filter(Boolean).join('\n\n')}
function selectedText(){
 const s=window.getSelection();
 if(s&&!s.isCollapsed&&!root.contains(s.anchorNode)){
  try{return window.readerFormulaSelection?.selectionSource?.(s.getRangeAt(0))||s.toString()}catch{return s.toString()}
 }
 return '';
}
function paragraph(c){
 const raw=String(c.node?.content||'');
 if(!raw)return '';
 let pos=selected?raw.indexOf(selected):-1;
 if(pos<0){try{const r=state.sentenceGroups[nearestSentenceToViewportCenter()];pos=r?.sourceMap?.[0]??-1}catch{}}
 if(pos<0)throw Error('未定位段落，请在段落中选几个字后点击「取选区」。');
 const a=raw.lastIndexOf('\n\n',pos), b=raw.indexOf('\n\n',pos+1);
 return contextOf({content:raw.slice(a<0?0:a+2,b<0?raw.length:b)});
}
function attached(scope){
 const c=current();
 if(scope==='none')return '';
 if(scope==='manual')return mats.filter(x=>x.text.trim()).map((x,i)=>'【'+(x.name||'材料 '+(i+1))+'】\n'+x.text).join('\n\n');
 if(scope==='selection')return selected;
 if(!c.node)throw Error('请先打开一篇文章，或在「材料」中手动添加。');
 if(scope==='paragraph')return paragraph(c);
 if(scope==='unit')return contextOf(c.node);
 if(scope==='chapter')return source(c.section||c.book);
 return source(c.book)
}
async function check(){try{status=await api.status()}catch(e){status={configured:false,error:e.message}}
 const txt=[status.configured?(status.model||'GPT 已连接'):'未配置 GPT',status.billing?'计费 '+status.billing:'',status.error||''].filter(Boolean).join(' · ');
 $('Status').textContent=txt;
}
function persist(k=storeKey,v=db){
 if(!ready||readError||!v)return;
 const copy=JSON.stringify(v);
 if(new Blob([copy]).size>11.85*1024*1024){info('对话文件太大，尚未保存。请导出后清理较早的记录。',true);return;}
 saveSeq=saveSeq.catch(()=>{}).then(()=>api.write(k,JSON.parse(copy)));
 saveSeq.catch(e=>info('本地保存失败，请先导出记录。'+e.message,true));
 return saveSeq;
}
function saveLib(){return persist('assistant-library',lib)}
function blank(){return {id:id(),name:'新对话',rows:[],at:Date.now()}}
function makeThread(){
 const cur=blank();db.threads.unshift(cur);db.active=cur.id;return cur
}
function switchThread(t){thread=t;db.active=t.id;selected='';mats=[];active.clear();$('Scope').value='none';$('Question').value='';$('History').checked=true;tabTo('chat');persist()}
async function load(){
 const c=current(), token=++epoch;
 owner=c.id;storeKey=key(owner);loading=true;ready=false;readError=false;
 selected='';active.clear();mats=[];db=null;thread=null;
 $('Question').value='';$('Scope').value='none';$('History').checked=true;label();info('正在打开本地对话…');
 $('Log').replaceChildren();$('Chat').hidden=false;$('Page').hidden=true;
 try{
  await saveSeq.catch(()=>{});
  const [a,b]=await Promise.all([api.read(storeKey),api.read('assistant-library')]);
  if(token!==epoch)return;
  if(a&&(a.owner!==owner||!Array.isArray(a.threads)))throw Error('对话记录与当前书籍不匹配，已停止写入。');
  db=a||{owner,threads:[],notes:[]};db.notes||=[];
  lib=b||{presets:[],skills:[],fav:['preset0','preset1','preset4'],width:435};
  if(![lib.presets,lib.skills,lib.fav].every(Array.isArray))throw Error('提示词文件格式无效。');
  width=lib.width||435;resize(width);thread=db.threads.find(t=>t.id===db.active)||db.threads[0]||makeThread();
  ready=true;loading=false;info();tabTo('chat');
 }catch(e){if(token!==epoch)return;loading=false;readError=true;info('未能读取本地记录，已暂停写入。请收起后重试。'+e.message,true)}
}
function mount(){
 if(root.hidden)return;
 const open=[...doc.querySelectorAll('dialog[open]')], top=doc.activeElement?.closest('dialog[open]')||open.filter(d=>d.matches(':modal')).at(-1);
 const host=top&&['calmShelfDialog','readerBookReviewDialog','readerACombinationDialog','readerAWorkflowDialog','readerVideoDialog'].includes(top.id)?top:doc.body;
 if(root.parentElement!==host)host.append(root);
}
function resize(v){width=Math.max(335,Math.min(v,1100));root.style.setProperty('--ar-width',width+'px')}
const drag=root.querySelector('.ar-resize');
drag.onpointerdown=e=>{if(e.button!==0)return;root.removeAttribute('data-wide');drag.setPointerCapture(e.pointerId);drag.onpointermove=ev=>resize(innerWidth-ev.clientX-8)};
drag.onlostpointercapture=()=>{drag.onpointermove=null;if(lib){lib.width=width;saveLib()}};
drag.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();resize(width+(e.key==='ArrowLeft'?30:-30));if(lib){lib.width=width;saveLib()}}};
function close(){root.hidden=true;doc.documentElement.removeAttribute('data-gpt-sidebar-288')}
async function open(){
 const dock=doc.getElementById('readerGPTDock');
 if(dock?.dataset.answer){delete dock.dataset.answer;dock.title='GPT 阅读助手'}
 const s=String(api.selection?.()||'').trim();
 root.hidden=false;doc.documentElement.setAttribute('data-gpt-sidebar-288','');mount();check();
 if(!job&&(!ready||current().id!==owner))await load();
 if(!ready)return;
 if(!job&&s){selected=s;$('Scope').value='selection';tabTo('chat');info('已选 '+s.length+' 字符，可在发送前核对。')}
 if(tab==='chat'&&!matchMedia('(pointer:coarse)').matches)$('Question').focus({preventScroll:true});
}
function syncBook(){if(root.hidden)return;mount();if(!job&&!loading&&owner!==current().id)load();else if(!job)label()}
for(const evt of ['reader:book-opened','reader:shelf-opened','reader:updated','reader:kind-changed'])doc.addEventListener(evt,()=>setTimeout(syncBook,60));
doc.addEventListener('reader:gpt-config',check);
new MutationObserver(mount).observe(doc.body,{subtree:true,attributes:true,attributeFilter:['open']});
$('Settings').onclick=safe(async()=>{await api.settings();check()});
$('Wide').onclick=()=>root.toggleAttribute('data-wide');
$('Close').onclick=close;
$('Legacy').onclick=safe(()=>{close();api.legacy()});
root.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();close()}e.stopPropagation()});
root.addEventListener('click',e=>e.stopPropagation());
function switchGuard(){if(job)throw Error('请等当前回复结束或先停止生成。');if(!ready)throw Error('尚未读入本地记录。')}
function page(...body){$('Chat').hidden=true;$('Page').hidden=false;$('Page').replaceChildren(gap(...body));$('Page').scrollTop=0}
for(const [name,t] of [['chat','对话'],['context','材料'],['prompts','提示词与技能'],['records','记录']]){
 const b=btn(t,()=>tabTo(name));b.dataset.tab=name;$('Tabs').append(b)
}
function tabTo(name){
 if(!ready)return;
 if(job&&name!=='chat')throw Error('请先停止生成。');
 tab=name;info();
 for(const b of $('Tabs').children)b.setAttribute('aria-pressed',String(b.dataset.tab===name));
 if(name==='chat'){$('Chat').hidden=false;$('Page').hidden=true;if(!job)renderLog();shortcuts()}
 else if(name==='context')materials();
 else if(name==='prompts')library();
 else records();
}
function usePrompt(p){switchGuard();$('Question').value=p.text;tabTo('chat');$('Question').focus()}
function shortcuts(){
 $('Rules').textContent=active.size?'技能 '+active.size:'技能';
 const list=[...choices,...lib.presets];$('Short').replaceChildren(...lib.fav.map(k=>list.find(p=>p.id===k)).filter(Boolean).slice(0,4).map(p=>btn(p.name,()=>usePrompt(p),'ar-chip')),link('更多',()=>tabTo('prompts')));
}
$('Grab').onpointerdown=e=>{const text=selectedText().trim();if(text)selected=text;e.preventDefault()};
$('Grab').onclick=safe(()=>{switchGuard();if(!selected)selected=selectedText().trim();if(!selected)throw Error('请先在左侧正文选中文字。');$('Scope').value='selection';info('已取选区 · '+selected.length+' 字符。点击「预览问题」核对原文。')});
$('Scope').onchange=safe(()=>{if($('Scope').value==='manual'&&!mats.length)tabTo('context');else if($('Scope').value==='selection'&&!selected)selected=selectedText().trim()});
$('Attach').onclick=safe(()=>tabTo('context'));$('Rules').onclick=safe(()=>tabTo('prompts'));
$('New').onclick=safe(()=>{switchGuard();if(thread.rows.length)switchThread(makeThread());else switchThread(thread)});
function fileAction(label,accept,fn,multi=true){
 const inp=el('input');inp.type='file';inp.hidden=true;inp.accept=accept;inp.multiple=multi;
 inp.onchange=safe(async()=>{for(const f of inp.files){if(f.size>2000000)throw Error('单份文本请控制在 2 MB 内。');await fn(f.name,await f.text())}inp.value=''});
 return row(btn(label,()=>inp.click()),inp)
}
function addMat(name,text){
 if(!text.trim())throw Error('没有可添加的文字。');
 mats.push({name,text});$('Scope').value='manual';materials()
}
function materials(){
 const add=el('select','ar-grow');add.setAttribute('aria-label','添加材料范围');
 for(const opt of [...$('Scope').options].slice(1,-1))add.add(new Option(opt.text,opt.value));
 if(!selected)add.value='unit';
 const list=gap();
 mats.forEach((m,i)=>{
  const name=input(m.name,'材料标题'),body=field(m.text,'粘贴另一份材料…',5);
  name.oninput=()=>m.name=name.value;body.oninput=()=>m.text=body.value;
  list.append(div('ar-card ar-gap',row(name,link('移除',()=>{mats.splice(i,1);materials()})),body))
 });
 page(row(el('strong','','本次材料'),el('span','ar-tag',mats.length+' 份')),small('材料只用于本次提问。章节与全文读取 Reader 的文字和公式，不附带笔记、图片或文件夹。'),
 row(add,btn('添加',()=>addMat(add.selectedOptions[0].text,attached(add.value)))),
 row(btn('粘贴材料',()=>{mats.push({name:'材料 '+(mats.length+1),text:''});materials();$('Page').querySelectorAll('textarea')?.item(mats.length-1)?.focus()}),fileAction('导入文本','.txt,.md,.tex,.srt,.vtt',addMat)),
 list,row(primary('用于本次提问',()=>{$('Scope').value=mats.length?'manual':'none';tabTo('chat')}),link('返回',()=>tabTo('chat'))))
}
function library(){
 const presets=gap(),skills=gap();
 function editor(isSkill,p){
  const n=input(p?.name,isSkill?'技能名称':'提示词名称'),v=field(p?.text,isSkill?'粘贴 SKILL.md 内容':'写下要重复使用的要求',12);
  const arr=isSkill?lib.skills:lib.presets;
  page(el('strong','',isSkill?'编辑技能':'编辑提示词'),n,v,row(primary('保存',async()=>{
   if(!n.value.trim()||!v.value.trim())throw Error('请填写名称和内容。');
   if(p)Object.assign(p,{name:n.value.trim(),text:v.value});else arr.push({id:id(),name:n.value.trim(),text:v.value});
   await saveLib();library()
  }),link('取消',library),...(p?[link('删除',async()=>{if(!confirm('删除「'+p.name+'」？'))return;arr.splice(arr.indexOf(p),1);active.delete(p.id);lib.fav=lib.fav.filter(k=>k!==p.id);await saveLib();library()})]:[])))
 }
 for(const p of [...choices,...lib.presets]){
  const star=btn(lib.fav.includes(p.id)?'★':'☆',()=>{lib.fav=lib.fav.includes(p.id)?lib.fav.filter(k=>k!==p.id):[p.id,...lib.fav];saveLib();library()},'ar-icon');star.setAttribute('aria-label','收藏或取消收藏 '+p.name);
  presets.append(row(star,btn(p.name,()=>usePrompt(p),'ar-grow'),link(p.builtin?'另存':'编辑',()=>{if(!p.builtin)editor(false,p);else{editor(false);$('Page').querySelector('input').value=p.name;$('Page').querySelector('textarea').value=p.text}})));
 }
 for(const p of lib.skills){
  const use=btn(active.has(p.id)?'已附加':'本次附加',()=>{if(active.has(p.id))active.delete(p.id);else active.add(p.id);library()},'ar-chip');
  use.setAttribute('aria-pressed',String(active.has(p.id)));
  skills.append(row(el('strong','ar-grow ar-elide',p.name),use,link('编辑',()=>editor(true,p))))
 }
 page(row(el('strong','','个人技能'),el('span','ar-tag','本次 '+active.size),link('返回对话',()=>tabTo('chat'))),
 small('只附加勾选的 Markdown 文本。不会运行脚本或读取技能引用的其他文件。'),
 row(fileAction('导入 SKILL.md','.md,.markdown',async(name,text)=>{
  if(!text.trim())throw Error('技能文件为空。');lib.skills.push({id:id(),name:(/^name:\s*([^\r\n]+)/m.exec(text)?.[1]||name.replace(/\.md$/i,'')).slice(0,96),text});await saveLib();library()
 }),btn('新建技能',()=>editor(true))),
 skills,row(el('strong','','常用指令'),link('＋ 新建提示词',()=>editor(false))),small('点名称填入提问框，星标的前四项显示在对话下方。'),presets)
}

// Untrusted responses never become HTML. Typeset individual bounded TeX fragments only.
const forbidden=/\\(?:href|url|html[a-z]*|class|style|cssId|unicode|require|includegraphics|image|newcommand|renewcommand|providecommand|newenvironment|renewenvironment|let|gdef|edef|xdef|def|csname|expandafter|catcode|global|bbox|definecolor|colorbox|fcolorbox|input|include|openout|write|special|verb|label|tag|setOptions|reader[a-z]*|note)\b|(?:javascript|vbscript|data)\s*:|\^\^/i;
let mq=Promise.resolve(),styleTick=0;
function refreshMathFonts(){
 if(styleTick)return;
 styleTick=requestAnimationFrame(()=>{
   styleTick=0;
   try{
    // The existing CHTML renderer builds character rules only for glyphs it has seen.
    const css=window.MathJax?.chtmlStylesheet?.();
    if(css&&!css.isConnected){
      const old=doc.getElementById('arDynamicMathStyles');
      css.id='arDynamicMathStyles';
      if(old)old.replaceWith(css);else doc.head.append(css);
    }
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
  n.replaceChildren(output);refreshMathFonts()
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
function download(value,name){
 const url=URL.createObjectURL(new Blob([value],{type:'text/plain;charset=utf-8'})),a=el('a');a.href=url;a.download=name;root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000)
}
async function copyText(text){
 try{await navigator.clipboard.writeText(text)}catch{
  const n=field(text,'请手动复制');root.append(n);n.focus();n.select();
  if(!doc.execCommand('copy')){n.onblur=()=>n.remove();throw Error('请手动复制选中的文字。')}n.remove()
 }
 info('已复制。')
}
function tstamp(when){return new Date(when).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}
function records(){
 const list=gap(),notes=gap(),favorites=gap();
 for(const t of db.threads){
  list.append(div('ar-card ar-gap',el('strong','ar-elide',t.name),row(small(tstamp(t.at)+' · '+t.rows.length+' 轮'),link(t===thread?'回到对话':'打开',()=>switchThread(t)),link('改名',()=>{
    const name=promptName(t.name);if(name){t.name=name;persist();records()}
  }),link('删除',async()=>{
    if(!confirm('删除这段本地对话与其中的材料？'))return;
    db.threads=db.threads.filter(v=>v!==t);if(t===thread)switchThread(db.threads[0]||makeThread());await persist();tabTo('records')
  }))));
  for(const r of t.rows.filter(i=>i.star))favorites.append(div('ar-card ar-gap',el('strong','ar-elide',r.question),small(r.answer.slice(0,130)),row(link('打开对话',()=>switchThread(t)),link('复制',()=>copyText(r.answer)),link('取消收藏',()=>{r.star=false;persist();records()}))))
 }
 for(const n of db.notes){
  const body=el('div','ar-md');markdown(body,n.text);
  notes.append(div('ar-card ar-gap',details(tstamp(n.when)+' · '+n.title,body),row(link('复制',()=>copyText(n.text)),link('删除',()=>{if(confirm('删除这条助手笔记？')){db.notes=db.notes.filter(x=>x!==n);persist();records()}}))))
 }
 const dump=()=>download(JSON.stringify(db,null,2),'Reader-GPT-'+Date.now()+'.json');
 page(row(el('strong','','本地对话'),link('导出本书记录',dump),link('新对话',()=>switchThread(makeThread()))),
 small('按每本书或文章单独保存。助手记录与 Reader 书架备份分开，删除之前可导出。'),
 details('收藏的回答 · '+favorites.children.length,favorites),details('助手笔记 · '+notes.children.length,notes),list)
}
function promptName(initial){return window.prompt('对话名称',initial)?.trim().slice(0,100)}
function insert(r,kind){
 switchGuard();
 const c=current();
 if(c.id!==owner)throw Error('已切换读物，请重新选择。');
 if(kind!=='local'&&!c.node)throw Error('请在文章中打开对话，再插入正文或注释。');
 const target=c.node?.id,title=kind==='local'?'保存助手笔记':kind==='note'?'在当前小节末尾添加注释':'追加到当前小节正文';
 const text=field(r.answer,'编辑即将插入的内容',12);
 const place=c.subtitle||c.title;
 page(el('strong','',title),small(kind==='local'?'保存到本书「记录」中的助手笔记。':'写入「'+place+'」末尾，不替换原文。请核对内容和公式。'),text,
 row(primary('确认'+(kind==='local'?'保存':'插入'),async e=>{
   const val=text.value.trim();if(!val)throw Error('内容不能为空。');
   if(current().id!==owner||current().node?.id!==target)throw Error('目标位置已改变，未写入。');
   if(kind==='local'){db.notes.unshift({text:val,title:r.question.slice(0,48),when:Date.now()});await persist();tabTo('chat');info('已保存助手笔记。');return}
   if(window.readerReadMode?.isReadOnly||doc.documentElement.dataset.readerReadOnly==='on')throw Error('请先退出只读模式。');
   if(doc.documentElement.dataset.paperWriting==='active')throw Error('请结束本轮计时写作后再插入。');
   if(forbidden.test(val)||/<\/?(?:script|iframe|style|object|img|svg|a|embed|link|video|audio)\b/i.test(val))throw Error('内容含链接、宏定义或特殊指令。请先移除，或保存到助手笔记。');
   if(kind==='note'&&window.readerFunctionCards&&!readerFunctionCards.require('annotation'))throw Error('当前注释功能不可用。');
   const editor=window.readerVisualEditor;if(!editor?.capture||!editor?.commitSource)throw Error('请先进入可编辑的正文。');
   const cap=editor.capture();if(cap.owner!==String(target))throw Error('位置已变化，没有写入。');
   const addition=kind==='note'?annotationSourceToken(annotationId(),val):val;
   const next=cap.snapshot+(cap.snapshot?'\n\n':'')+addition;
   e.currentTarget.disabled=true;
   try{editor.commitSource(cap,next,{kind:kind==='note'?'annotation':'reader-boundary'})}
   catch(err){e.currentTarget.disabled=false;throw err}
   tabTo('chat');info('已追加到「'+place+'」末尾。');
   try{await refreshReaderAtPlace()}catch{info('已保存，重新打开本小节即可查看。')}
 }),link('取消',()=>tabTo('chat'))))
}
function renderLog(){
 const log=$('Log');log.replaceChildren();
 if(!thread.rows.length){
  const h=el('h3','','从哪里开始？');
  log.append(div('ar-intro',h,small('直接提问，或选中正文、公式后点「取选区」。发送前可以编辑每一条消息。')),
    div('ar-actions',...choices.slice(2).filter(p=>!lib.fav.includes(p.id)).map(p=>btn(p.name,()=>usePrompt(p)))),
    div('ar-hint','对话按读物保存在本机。仅发送预览里列出的内容，可随时关闭「带上文」。'));
 }
 for(const r of thread.rows){
  const body=el('div','ar-md'),meta=small(tstamp(r.when)+(r.state?' · '+r.state:''));markdown(body,r.answer);
  const h=div('ar-row ar-split',el('span','ar-avatar','GPT'),meta);
  const actions=div('ar-actions');
  if(r.answer){
   const star=link(r.star?'已收藏':'收藏',()=>{r.star=!r.star;star.textContent=r.star?'已收藏':'收藏';persist()});
   actions.append(link('复制',()=>copyText(r.answer)),star,link('存笔记',()=>insert(r,'local')),link('插注释',()=>insert(r,'note')),link('追加正文',()=>insert(r,'article')));
  }
  actions.append(link('重新生成',()=>preview(r)));
  if(r.parts>1&&r.answer)actions.append(link('汇总各段',()=>{mats=[{name:'已生成的分段回复',text:r.answer}];$('Scope').value='manual';$('History').checked=false;$('Question').value='请合并下列分段回复，去重并保留关键公式与结论。原问题为“'+r.question+'”。';info('请核对汇总要求后再预览问题。');$('Question').focus()}));
  const q=div('ar-question',r.question);
  const context=r.edited?.join('\n\n')||[r.rules,r.extra].filter(Boolean).join('\n\n');
  if(context)q.append(details('材料与指令 · '+context.length+' 字符',small(context)));
  log.append(q,div('ar-answer',h,body,actions));
 }
 log.scrollTop=log.scrollHeight;
}
function cutText(text,max){
 if(!text)return [''];
 const out=[];while(text.length>max){
  let edge=text.lastIndexOf('\n\n',max-2)+2;
  if(edge<max*.6)edge=text.lastIndexOf('\n',max-1)+1;
  if(edge<max*.6)edge=max;
  if(/[\uD800-\uDBFF]/.test(text[edge-1]))edge--;
  out.push(text.slice(0,edge));text=text.slice(edge)
 }
 if(text)out.push(text);return out
}
const limit=24000;
function prior(before){
 const hist=[];let cost=0;
 if($('History').checked){
  for(const r of before.slice().reverse()){
    if(!r.answer||r.state)continue;
    if(hist.length>=16||cost+r.question.length+r.answer.length>9600)break;
    hist.unshift({role:'user',content:r.question},{role:'assistant',content:r.answer});cost+=r.question.length+r.answer.length
  }
 }
 return hist
}
function preview(regen){
 switchGuard();
 if(current().id!==owner)throw Error('已切换读物，请重新打开助手。');
 const q=regen?regen.question:$('Question').value.trim();
 if(!q)throw Error('请填写本次问题。');
 const scope=$('Scope').value;
 let extra=regen?regen.extra||'':attached(scope);
 if(!regen&&scope!=='none'&&!extra.trim())throw Error('所选范围没有内容，请添加材料或改用「仅提问」。');
 const rules=regen?regen.rules||'':lib.skills.filter(s=>active.has(s.id)).map(s=>'【个人写作要求 · '+s.name+'】\n'+s.text).join('\n\n');
 const before=regen?thread.rows.slice(0,thread.rows.indexOf(regen)):thread.rows;
 const hist=prior(before);
 const head=[q,rules].filter(Boolean).join('\n\n'),budget=limit-head.length-hist.reduce((v,m)=>v+m.content.length,0)-220;
 if(budget<1000)throw Error('问题或附加技能过长。请缩短内容或取消「带上文」。');
 const chunks=regen?.edited||cutText(extra,budget),parts=chunks.length;
 if(parts>90)throw Error('材料过长，请按章分批提问。');
 const inherited=hist.map(m=>{
   const f=field(m.content,m.role==='user'?'曾经的提问':'曾经的回复',3),label=el('label'),cb=el('input');cb.type='checkbox';cb.checked=true;label.append(cb,m.role==='user'?'你':'GPT');
   return {f,cb,role:m.role,ui:gap(label,f)}
 });
 const rows=chunks.map((x,i)=>{
   const prefix=parts===1?head:head+'\n\n材料分为 '+parts+' 段，本次处理第 '+(i+1)+' 段。仅根据本段作答。';
   const whole=regen?.edited?x:prefix+(x?'\n\n【参考材料】\n'+x:'');
   const f=field(whole,'本次发送的消息',parts===1?8:5);
   return {f,whole,ui:parts===1?f:details('第 '+(i+1)+' 段 · '+whole.length+' 字符',f)}
 });
 const count=small('');
 const back=link('返回编辑',()=>tabTo('chat'));
 const send=primary(parts===1?'确认发送':'确认依次发送 '+parts+' 次',async e=>{
  switchGuard();if(send.disabled)return;send.disabled=true;try{await check()}finally{send.disabled=false};switchGuard();
  if(!status.configured)throw Error(status.error||'会员尚未授权，未发送。');
  if(current().id!==owner||!root.contains(send)||root.hidden||$('Page').hidden)throw Error('对话已变化，请重新预览。');
  const payload=payloads();
  for(const msgs of payload){
   if(msgs.some(m=>!m.content.trim()))throw Error('消息不能为空，请补充或取消勾选。');
   if(msgs.reduce((n,m)=>n+m.content.length,0)>limit)throw Error('某次请求超过 24,000 字符。请缩短或减少历史消息。');
  }
  const edited=!!regen?.edited||rows.some(r=>r.whole!==r.f.value);
  const record={question:edited?(rows[0].f.value.split('\n\n【参考材料】')[0].split('\n\n【个人写作要求')[0].slice(0,3000)||'已修改提问'):q,extra:edited?'':extra,rules:edited?'':rules,when:Date.now(),answer:'',state:'生成中',parts};
  if(edited)record.edited=rows.map(r=>r.f.value);
  await execute(payload,record)
 });
 if(!status.configured){send.textContent='未连接 · 暂不能发送';send.disabled=true;}
 function payloads(){
  const messages=inherited.filter(x=>x.cb.checked).map(x=>({role:x.role,content:x.f.value}));
  return rows.map(r=>[...messages,{role:'user',content:r.f.value}])
 }
 function tally(){
  const size=payloads().map(p=>p.reduce((a,b)=>a+b.content.length,0));
  count.textContent=parts+' 次请求 · 合计 '+size.reduce((a,b)=>a+b,0).toLocaleString('zh-CN')+' 字符。'+(parts>1?'每段分别消耗用量，可停止后续请求。':'')
 }
 const all=gap(...rows.map(r=>r.ui));
 if(inherited.length){
  const history=details('共同上文 · '+hist.length+' 条，可编辑或取消勾选',gap(...inherited.map(x=>x.ui)));all.prepend(history)
 }
 all.addEventListener('input',tally);tally();
 page(row(el('strong','','核对发送内容'),back),count,small('下面是发给模型的消息。历史最多取最近 8 轮，略去旧附件和过长的对话。'+(parts>1?'共同上文将随每一段重复发送。':'')),
 all,row(send,link('取消',()=>tabTo('chat'))))
}
$('Preview').onclick=safe(()=>preview());
$('Question').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&(e.ctrlKey||e.metaKey)){e.preventDefault();$('Preview').click()}});
$('Stop').onclick=()=>job?.abort();
async function execute(batches,r){
 if(job)return;
 thread.rows.push(r);if(thread.rows.length===1)thread.name=r.question.slice(0,38);
 thread.at=Date.now();db.active=thread.id;
 const aborter=new AbortController();job=aborter;
 active.clear();mats=[];selected='';$('Question').value='';$('Scope').value='none';
 $('Preview').hidden=true;$('Stop').hidden=false;$('Chat').hidden=false;$('Page').hidden=true;tab='chat';
 for(const x of ['New','Grab','Attach','Rules','Scope','Legacy'])$(x).disabled=true;
 $('Short').hidden=true;renderLog();
 const log=$('Log'),last=log.lastElementChild,body=last.querySelector('.ar-md'),meta=last.querySelector('.ar-muted');
 last.querySelector('.ar-actions').hidden=true;
 let paint=0,done='',pending='';
 function flush(){
   clearTimeout(paint);paint=0;
   const near=log.scrollHeight-log.clientHeight-log.scrollTop<95;
   r.answer=done+pending;markdown(body,r.answer);
   if(near)log.scrollTop=log.scrollHeight
 }
 let failure='';
 try{
  for(const [i,batch] of batches.entries()){
   if(aborter.signal.aborted)break;
   pending='';if(batches.length>1)done+='\n\n### 第 '+(i+1)+' 段\n';
   meta.textContent='生成中'+(batches.length>1?' · '+(i+1)+' / '+batches.length:'');
   const result=await api.stream(batch,delta=>{if(job!==aborter||aborter.signal.aborted)return;pending+=delta;if(!paint)paint=setTimeout(flush,170)},aborter.signal);
   if(aborter.signal.aborted)break;
   const reply=typeof result==='string'&&result?result:pending;
   if(!reply.trim())throw Error('没有收到文字回复。');
   done+=reply;pending='';flush();
  }
 }catch(e){if(!aborter.signal.aborted)failure=e.message||'请求失败。'}
 finally{
  clearTimeout(paint);r.answer=(done+pending).trim();r.state=aborter.signal.aborted?'已停止':failure?'未完成':'';
  job=null;$('Preview').hidden=false;$('Stop').hidden=true;$('Short').hidden=false;
  for(const x of ['New','Grab','Attach','Rules','Scope','Legacy'])$(x).disabled=false;
  persist();tabTo('chat');if(failure)info(failure,true);else if(r.state)info('已停止，已收到的内容保留在本机。');
  if(!failure&&!r.state&&root.hidden){
   const dock=document.getElementById('readerGPTDock');
   if(dock){dock.setAttribute('title','回答已完成 · 点此查看');dock.dataset.answer='ready'}
  }
  syncBook();
 }
}
window.ReaderAssistant=Object.freeze({open,close,refresh:check});
})();
