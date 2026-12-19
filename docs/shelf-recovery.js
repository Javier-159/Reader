/* Look for absent book IDs locally. A scan must never write a backup,
   request a grant or replace any live content. */
(() => {
 'use strict';
 if(window!==top||window.readerInternalPane||new URLSearchParams(location.search).has('externalDataRecovery'))return;
 const store=window.readerExternalStorage,books=window.readerExternalBookRecovery,memory=window.readerDurableMemory;
 if(!store?.shelfVersions||!books?.localCandidates||store.getConnection().mode!=='browser')return;
 const root='VisualLexiconReadingMemoryV1';
 const ordinary=b=>b&&b.id&&!b.aDirectionId&&!b.aOutputItemId&&!b.aCombinationId;
 const byId=row=>String(row.id);
 const onlyUnique=items=>new Set(items.map(byId)).size===items.length;
 const stamp=ms=>Number.isFinite(ms)&&ms>0?new Date(ms).toLocaleString('zh-CN',{hour12:false}):'日期未知';
 const mismatch='书目或版本在检查后发生变化，请重新检查。';
 function available(){
   if(window.readerShelfReadIssue)throw Error('本机书目读取异常，已停止写入。请保留原始文件。');
   return books.missingFilter();
 }
 function selection(items,allowed){
   const missing=items.filter(b=>ordinary(b)&&allowed(b));
   if(!onlyUnique(missing))throw Error('书目编号重复，已跳过该来源。');
   return missing.map(b=>({id:byId(b),title:String(b.title||'未命名书籍').slice(0,200)}));
 }
 function rank(a,b){
   return b.items.length-a.items.length || b.savedAt-a.savedAt || a.order-b.order;
 }
 async function find(options={}){
   await memory.ready;
   if(!window.readerMemoryLoaded)await new Promise(resolve=>document.addEventListener('reader:memory-loaded',resolve,{once:true}));
   // Wait for reconciliation of the current snapshot before considering older copies.
   await store.ready();
   if(!window.readerShelfReadIssue)books.showLive();
   const shown=books.displayed();
   const all=[],warnings=[];
   if(options.passive&&shown>1)return {shown,all,warnings};
   const allowed=available();
   let order=0,folderStatus='',prior=null;
   function add(name,savedAt,rows,read,file=null){
     const items=selection(rows,allowed);
     if(items.length)all.push({name,savedAt:savedAt||0,order:order++,items,read,file});
   }
   async function archive(name,file){
     if(!file?.size)return;
     try{
       const parts=await store.shelfVersions(file);
       for(const part of parts){
         if(part.failed){warnings.push(name+' 有一个版本未通过检查。');continue}
         add(name+' · '+part.name,part.savedAt,part.items,ids=>store.readShelfVersion(file,part,ids),file);
       }
     }catch{warnings.push(name+' 暂时无法读取。')}
   }
   if(options.files){
     for(const file of options.files)await archive(file.name,file);
   }else{
     try{
       const sources=await books.localCandidates({includeHistory:true});
       if(sources.length){
         const rows=sources.flatMap(v=>v.books);
         add('浏览器保留的书目',Math.max(...sources.map(v=>v.savedAt||0)),rows,
           ids=>{const keep=new Set(ids);return rows.filter(b=>keep.has(byId(b)))});
       }
     }catch{warnings.push('部分浏览器历史暂时无法读取。')}
     try{await archive('本机快照',await store.profileArchive())}catch{warnings.push('本机快照暂时无法读取。')}
     try{
       for(const {name,file} of await store.priorShelfCopies()){
         if(name==='补书前')prior=file;
         await archive(name,file);
       }
     }catch{warnings.push('部分历史副本暂时无法读取。')}
     try{
       const folder=await window.readerFolderBackup?.recoveryCandidates();
       folderStatus=folder?.status||'';
       for(const file of folder?.files||[])await archive('Reader-Web · '+file.name,file);
     }catch{warnings.push('请检查 Reader-Web 读取授权。')}
   }
   // The live shelf may have changed while the worker parsed the files.
   if(!window.readerShelfReadIssue)books.showLive();
   const stillMissing=available();
   for(const v of all)v.items=v.items.filter(stillMissing);
   return {shown:books.displayed(),all:all.filter(v=>v.items.length).sort(rank),folderStatus,warnings,prior};
 }
 async function restore(choice,progress){
   if(!choice?.items.length||!store.getConnection().writable||!window.readerMemoryLoaded)
     throw Error('请等待浏览器完成载入，并检查本机快照。');
   const ids=choice.items.map(byId);
   const allowed=available();
   if(!choice.items.every(allowed)||!onlyUnique(choice.items))throw Error(mismatch);
   const rows=await choice.read(ids);
   const expected=new Set(ids);
   if(!Array.isArray(rows)||rows.length!==ids.length||!onlyUnique(rows)||rows.some(b=>!ordinary(b)||!expected.has(byId(b))))throw Error(mismatch);
   // Reject a malformed chapter before committing an edit to the book journal.
   for(const row of rows){
     if(!row||typeof row!=='object'||Array.isArray(row))throw Error('书目无法读取。');
     if(typeof normalizeReadingMemory==='function')normalizeReadingMemory([row]);
   }
   progress('正在保存并核对补书前副本…');
   const saved=await memory.saveAll();
   if(saved?.draftWarnings?.length||memory.health?.().pending)throw Error('还有尚未保存的修改，请先保留当前页面。');
   const live=await store.reviewCurrent(),copy=await store.retainBeforeShelf(live);
   if(!copy?.size||copy.size!==live.size)throw Error('未能保存补书前副本，未补书。');
   const before=(await store.shelfVersions(copy)).find(v=>v.key==='latest'&&!v.failed);
   if(!before||before.count+before.linked!==saved.books)throw Error('补书前副本未通过核对，未补书。');
   const check=available();
   if(!choice.items.every(check)||!store.getConnection().writable)throw Error(mismatch);
   progress('正在补回 '+ids.length+' 本书及其章节…');
   const out=await books.mergeMissing({books:rows,onlyAdd:true,sourceId:'reader-shelf-rescue',
     confirmAccess:()=>!window.readerShelfReadIssue&&store.getConnection().writable});
   store.noteKey(root);
   progress('正在回读本机快照，请保持页面打开…');
   if(!await memory.backup()||!await store.manual(true))throw Error('本机快照尚未保存完毕。');
   const after=(await store.shelfVersions(await store.profileArchive())).find(v=>v.key==='latest'&&!v.failed);
   const current=new Set(after?.items?.map(byId));
   if(!after||out.added!==ids.length||!ids.every(id=>current.has(id))||!before.items.every(row=>current.has(byId(row))))
     throw Error('书目复查未通过。');
   return out.added;
 }
 const el=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n};
 const get=id=>document.getElementById(id);
 const button=(text,primary=false)=>{
   const n=el('button',text);n.type='button';
   n.style.cssText='font:500 14px/1.5 system-ui;border:0;border-radius:8px;padding:8px 12px;cursor:pointer;background:'+(primary?'#255c90;color:white':'#edf3f8;color:#284d6c');
   return n;
 };
 const openButton=button('找回书架');openButton.id='readerShelfFind';openButton.style.cssText+=';width:100%;font-size:13px;padding:7px';
 const dialog=el('dialog');dialog.id='readerShelfRecovery';dialog.setAttribute('aria-labelledby','shelfRecoveryHeading');
 dialog.style.cssText='background:white;color:#203c54;width:min(590px,93vw);max-height:88dvh;font:14px/1.65 system-ui;border:1px solid #d5e1eb;border-radius:16px;box-shadow:0 16px 48px #16304c26;padding:22px;overflow:auto';
 const title=el('h2','找回书架');title.id='shelfRecoveryHeading';title.style.cssText='font:600 20px/1.45 system-ui;margin:0 0 10px';
 const summary=el('div'),status=el('div'),choices=el('div'),actions=el('div');
 summary.style.cssText='margin:14px 0;padding:10px 14px;background:#f0f6fb;color:#224b71;font-weight:600;border-radius:9px';
 status.setAttribute('role','status');status.style.cssText='white-space:pre-line;font-size:13px;color:#526575;overflow-wrap:anywhere';
 actions.style.cssText='display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;justify-content:flex-end';
 const picker=el('input');picker.type='file';picker.multiple=true;picker.accept='.readerdata';picker.hidden=true;
 const choose=button('检查其他备份'),again=button('重新检查'),allow=button('允许读取已有目录'),save=button('下载补书前副本'),apply=button('补回缺书',true),close=button('关闭');
 const checkProfile=button('检查封面与专注',true);
 actions.append(allow,choose,again,save,close,apply,checkProfile);checkProfile.hidden=apply.hidden=save.hidden=allow.hidden=true;
 dialog.append(title,el('div','先核对本机书目、网页快照和已授权的 Reader-Web。只添加缺失的书和章节，保留现有书籍、笔记和积分。'),summary,choices,status,actions,picker);
 document.body.append(dialog);
 let result=null,busy=false,writing=false,selected=0,generation=0;
 function mount(){
   const host=get('readerShelfDeviceActions');
   if(host&&!host.contains(openButton))host.append(openButton);
   if(window.readerShelfReadIssue){
     openButton.textContent='书目异常 · 请检查';
     const heading=get('memoryBooksHeading');
     if(heading&&!get('readerShelfReadAlert')){
       const alert=el('div','书架未完全读出，已暂停写入。请保留原件。');
       alert.id='readerShelfReadAlert';alert.setAttribute('role','alert');alert.style.cssText='font:13px system-ui;color:#93461b';heading.after(alert);
     }
   }
 }
 function empty(message,count=0,offerImport=false){
   const tip=get('readerEmptyShelfStatus'),find=get('readerEmptyFind'),start=get('readerFirstImport');
   if(tip)tip.textContent=message;
   if(find){find.textContent=count?'查看可补回的 '+count+' 本':'找回书架';find.disabled=busy}
   if(start){start.hidden=!offerImport;start.style.display=offerImport?'':'none'}
 }
 function disabled(value){
   busy=value;
   for(const item of [choose,again,allow,save,apply])item.disabled=value;
   choices.inert=value;
   close.disabled=writing;
 }
 function describe(){
   const choice=result?.all[selected];
   summary.textContent='当前书架 '+result.shown+' 本'+(choice?'　可补回 '+choice.items.length+' 本':'　暂未找到缺书');
   choices.replaceChildren();
   if(choice){
     const select=el('select');select.setAttribute('aria-label','选择书架版本');
     select.style.cssText='font:14px system-ui;width:100%;padding:10px;border-radius:8px;color:inherit;border:1px solid #becedc;background:white';
     for(const source of result.all){
       const option=el('option',source.items.length+' 本 · '+stamp(source.savedAt)+' · '+source.name);
       select.append(option);
     }
     select.selectedIndex=selected;select.onchange=()=>{selected=select.selectedIndex;describe()};
     const details=el('details'),list=el('ol');list.style.cssText='max-height:22vh;overflow:auto;margin:4px 0;overflow-wrap:anywhere';
     details.style.cssText='margin:10px 0;color:#265884;cursor:pointer';
     details.append(el('summary','查看书名 · '+choice.items.length+' 本'),list);
     for(const row of choice.items)list.append(el('li',row.title));
     choices.append(select,details);
     apply.textContent='补回 '+choice.items.length+' 本';
   }
   apply.hidden=!choice;save.hidden=!result.prior;
   allow.hidden=!result.folderStatus?.includes('授权');
   status.textContent=[choice?'仅补回上面选中的版本。独立附件和录音保留在原存档。':'已检查当前可读的来源。可选择旧 .readerdata 再核对，原文件保持不变。',
     result.folderStatus,...result.warnings.slice(0,2)].filter(Boolean).join('\n');
 }
 async function scan(options={}){
   if(writing)return;
   const epoch=++generation;
   result=null;selected=0;disabled(true);
   checkProfile.hidden=apply.hidden=save.hidden=allow.hidden=true;checkProfile.onclick=null;
   choices.replaceChildren();summary.textContent='正在检查可用的书架…';status.textContent='只读检查中，不会修改存档。';
   empty('正在核对浏览器书架、历史快照和已授权的备份…');
   try{
     const next=await find(options);
     if(epoch!==generation)return;
     result=next;disabled(false);
     const n=next.all[0]?.items.length||0;
     openButton.textContent=n?'找回书架 · 可补 '+n+' 本':'找回书架';
     empty(n?'找到可补回的书籍。核对书名后即可补回。':'当前书架为空。可检查旧备份或从完整存档首次导入。',n,!n);
     if(dialog.open)describe();
     else if(options.passive&&!n)result=null;
   }catch(e){
     if(epoch!==generation)return;
     disabled(false);
     summary.textContent='检查未完成';status.textContent=e.message;
     empty('本机书目尚未核对完成。'+e.message);
   }
 }
 function open(){
   if(!dialog.open)dialog.showModal();
   if(!busy&&result?.all.length&&result.shown===books.displayed())describe();
   else if(!busy)void scan();
 }
 openButton.onclick=open;
 again.onclick=()=>scan();
 choose.onclick=()=>picker.click();
 picker.onchange=()=>{const files=[...picker.files];picker.value='';if(files.length)void scan({files})};
 allow.onclick=async()=>{
   if(await window.readerFolderBackup.allowRecoveryRead())await scan();
   else status.textContent='尚无读取授权，已保留原来的备份目录。';
 };
 save.onclick=()=>{
   if(!result?.prior)return;
   const link=el('a');link.download='Reader-Before-Books.readerdata';link.href=URL.createObjectURL(result.prior);link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
 };
 dialog.oncancel=e=>{if(writing)e.preventDefault()};
 close.onclick=()=>dialog.close();
 dialog.onclose=()=>{if(!writing&&!busy)result=null;checkProfile.onclick=null;checkProfile.hidden=true};
 apply.onclick=async()=>{
   const choice=result?.all[selected];
   if(!choice||busy||writing||!confirm('只补回这 '+choice.items.length+' 本缺书？现有书和原备份会保留。请先关闭其他 Reader 标签页。'))return;
   writing=true;disabled(true);
   const work=()=>restore(choice,t=>{status.textContent=t});
   try{
     const n=await(navigator.locks?.request?navigator.locks.request('reader:shelf-rescue',work):work());
     openButton.textContent='找回书架';
     if(typeof window.readerCheckRecoveredProfile==='function'){
       const file=choice.file;
       checkProfile.hidden=false;
       checkProfile.onclick=()=>{if(!writing){dialog.close();window.readerCheckRecoveredProfile(file)}};
     }
     summary.textContent='已补回并核对 '+n+' 本书';
     status.textContent='请抽查章节和笔记。'+(checkProfile.hidden?'还可在书架点「补回封面与专注」。':'可继续检查封面和专注记录，核对后再补回。');
   }catch(e){summary.textContent='尚未完成全部核对';status.textContent=e.message+' 部分书目可能已补回，请先核对书架，保留原件。'}
   finally{
     result.all=[];choices.replaceChildren();apply.hidden=true;
     try{result.prior=(await store.priorShelfCopies()).find(c=>c.name==='补书前')?.file;save.hidden=!result.prior}catch{}
     writing=false;disabled(false);
   }
 };
 function route(){
   if(location.hash!=='#recover')return false;
   history.replaceState(history.state,'',location.pathname+location.search);open();return true;
 }
 window.readerShelfRescue=Object.freeze({open});
 window.addEventListener('hashchange',route);
 document.addEventListener('reader:shelf-opened',mount);
 function start(){
   mount();
   if(!openButton.isConnected){
     const watch=new MutationObserver(()=>{mount();if(openButton.isConnected)watch.disconnect()});
     watch.observe(document.body,{childList:true,subtree:true});setTimeout(()=>watch.disconnect(),10000);
   }
   if(!route()&&!dialog.open&&(get('readerEmptyShelfStatus')||books.displayed()<=1))void scan({passive:true});
 }
 Promise.resolve(window.readerStartup?.painted).then(()=>{
   if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>setTimeout(start,0),{once:true});
   else setTimeout(start,0);
 });
})();
