/* Task records live outside the book databases. An interrupted run is never auto-replayed. */
(() => {
 'use strict';
 if (window !== top || window.readerInternalPane) return;
 const prefix='SidecarTasksV1:'+new URL('.',location.href).pathname;
 const worker=crypto.randomUUID(), channel=typeof BroadcastChannel==='function'?new BroadcastChannel(prefix):null;
 const busy=t=>t.state==='running'||t.state==='queued';
 const relay=t=>t.route?.startsWith('github:');
 const interrupted=t=>relay(t)?
   (t.submitted?'页面已关闭或刷新。问题已提交，重新查看时只查询原任务。':'页面已关闭或刷新。提交状态未确认，手动重试时会先检查原任务。'):
   '页面曾关闭或刷新，未确认任务结果。若已发出，可能已计费。手动重试将沿用原请求编号。';
 const routeFor=auth=>auth?.route||auth?.origin||'';
 const timeoutFor=auth=>auth?.timeoutMs||235000;
 const noImages='当前服务只支持文字和公式，未发送画图请求。';
 const safeError=text=>String(text||'请求未完成。').replace(/(?:github_pat_|gh[a-z]_|sk-)[a-z0-9_-]+/gi,'[已隐藏]').slice(0,330);
 let db, error='', running=0, stopped=false, unlock;
 const waiting=[], unstable=new Map(), inflight=new Map();
 let credentials=null;
 function notify(out=true){
   window.dispatchEvent(new Event('reader-tasks-changed'));
   if(out)channel?.postMessage('change');
 }
 if(channel)channel.onmessage=()=>notify(false);
 function errorOut(e){
   error='任务记录保存失败。请检查浏览器存储空间。'+(e?.message||'');
   notify(false);
 }
 function open(){
   return new Promise((resolve,reject)=>{
     const r=indexedDB.open(prefix,1);
     r.onupgradeneeded=()=>{
       const s=r.result.createObjectStore('tasks',{keyPath:'id'});
       s.createIndex('same','sig'); s.createIndex('state','state');
       r.result.createObjectStore('results');
     };
     r.onsuccess=()=>{db=r.result;db.onversionchange=()=>db.close();resolve()};
     r.onerror=()=>reject(r.error);
   });
 }
 // All read-modify-write operations below run in one transaction, including the duplicate check.
 function tx(write,fn){
   return new Promise((resolve,reject)=>{
     const tr=db.transaction(['tasks','results'],write?'readwrite':'readonly');
     let output;
     tr.oncomplete=()=>resolve(output);
     tr.onabort=()=>reject(tr.error||Error('本机记录未保存。'));
     fn(tr.objectStore('tasks'),tr.objectStore('results'),v=>{output=v});
   });
 }
 function get(id,results=false){
   return tx(false,(s,r,ok)=>{const q=(results?r:s).get(id);q.onsuccess=()=>ok(q.result)});
 }
 function update(id,fn){
   return tx(true,(s,r,ok)=>{
     const q=s.get(id);q.onsuccess=()=>{
       const t=q.result;
       if(t&&fn(t,r)!==false){s.put(t);ok(t)}
     };
   });
 }
 function hold(){
   if(!navigator.locks)return;
   return new Promise((ok,no)=>navigator.locks.request(prefix+worker,()=>new Promise(done=>{
     unlock=done;ok();
   })).catch(no));
 }
 async function recover(){
   const candidates=await tx(false,(s,r,ok)=>{
     const rows=[];
     for(const name of ['queued','running']){
       const q=s.index('state').getAll(name);q.onsuccess=()=>{rows.push(...q.result);ok(rows)};
     }
   });
   if(!candidates.length)return;
   const active=new Set((await navigator.locks?.query())?.held.map(l=>l.name));
   for(const row of candidates){
     if(active.has(prefix+row.owner)||(!navigator.locks&&Date.now()-row.at<timeoutFor(row)+10000))continue;
     const changed=await update(row.id,t=>{
       if(!busy(t)||row.at!==t.at||row.owner!==t.owner)return false;
       Object.assign(t,{state:'failed',error:interrupted(t),unread:true});
     });
     if(changed)notify();
   }
 }
 const ready=(async()=>{await open();await hold();await recover()})().catch(errorOut);
 function configure(origin,token){
   if(!origin&&!token){credentials=null;sessionStorage.removeItem(prefix+'-access');notify(false);return}
   const u=new URL(origin);
   if(!/^https:\/\/[a-z0-9.-]+\/?$/i.test(origin)||u.hostname==='api.openai.com'||u.hostname.endsWith('.openai.com'))throw Error('请填写你部署的 HTTPS 后台域名，不含路径或参数。');
   if(!/^(?!sk-|github_pat_|gh[a-z]_)[a-z0-9_-]{32,128}$/i.test(token))throw Error('请使用 32 至 128 位 Reader 专用口令，不能填写 GitHub 令牌或 OpenAI 密钥。');
   credentials={origin:u.origin,token};
   sessionStorage.setItem(prefix+'-access',JSON.stringify(credentials));
   localStorage.setItem(prefix+'-origin',u.origin);
   notify(false);
 }
 // Only a deliberately connected provider can receive new requests. No task replay on login.
 function setProvider(provider){
   if(provider==null){if(credentials?.request)credentials=null;notify(false);return}
   if(typeof provider.request!=='function'||typeof provider.label!=='string'||!provider.label.trim())
     throw Error('请检查 AI 服务配置。');
   const textOnly=provider.textOnly===true;
   // The routing key is never an access token, a repository URL or a user name.
   if(textOnly&&!/^github:[0-9]+#[0-9]+$/.test(provider.id))throw Error('请核对 GitHub 仓库和问题编号。');
   const timeoutMs=Number.isSafeInteger(provider.timeoutMs)&&provider.timeoutMs>0?Math.min(provider.timeoutMs,1200000):235000;
   sessionStorage.removeItem(prefix+'-access');
   credentials={textOnly,timeoutMs,route:textOnly?provider.id:'custom',
     label:provider.label.trim().slice(0,60),billing:String(provider.billing||'').slice(0,100),
     request:provider.request.bind(provider)};
   notify(false);
 }
 try{
   const saved=JSON.parse(sessionStorage.getItem(prefix+'-access'));
   if(saved)configure(saved.origin,saved.token);
 }catch{credentials=null;try{sessionStorage.removeItem(prefix+'-access')}catch{}}
 async function add(anchor,action,instruction='',parent='',local=''){
   // A local prompt must never start sending when credentials become available.
   const auth=credentials, draft=!auth&&!local;
   if(auth?.textOnly&&action==='draw')throw Error(noImages);
   if(!anchor?.selection?.trim())throw Error('请重新选择原文。');
   if(anchor.selection.length>12000||instruction.length>1500)throw Error('选区限 12,000 字符，补充指令限 1,500 字符。请缩短后再试。');
   if(/data:[^\s,]*;base64,/i.test(anchor.selection))throw Error('选区含附件，请只选择正文或公式。');
   if(/github_pat_|gh[pousr]_[A-Za-z0-9]{20}|sk-[A-Za-z0-9_-]{20}/i.test(anchor.selection+'\n'+instruction))throw Error('文字疑似包含密钥，未保存或发送。');
   await ready;
   if(!db||stopped)throw Error(error||'未能保存任务，请刷新后再试。');
   const {bookId,sectionId,start,end,selection}=anchor;
   const raw=JSON.stringify([bookId,sectionId,anchor.subsectionId,anchor.revision,start,end,selection,action,instruction,parent,!!local]);
   const sig=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw)))).join('.');
   const now=Date.now();
   const t={id:crypto.randomUUID(),sig,anchor,action,instruction,parent,at:now,created:now,state:'queued',owner:worker,unread:false,local:!!local};
   if(auth&&!local)Object.assign(t,{route:routeFor(auth),timeoutMs:timeoutFor(auth),submitted:false});
   const prior=await tx(true,(s,r,ok)=>{
     const q=s.index('same').getAll(sig);
     q.onsuccess=()=>{
       const prev=q.result.find(v=>draft?v.state==='draft':
         v.state!=='draft'&&(busy(v)||now-v.created<2200||parent&&action==='expand'||v.state==='failed'&&v.retryable!==false));
       if(prev){ok(prev);return}
       if(draft)t.state='draft';
       if(local){t.state='done';t.unread=true;r.put({text:local},t.id)}
       s.add(t);
     };
   });
   if(!prior&&!local&&!draft)enqueue(t,auth);
   notify();return (prior||t).id;
 }
 function enqueue(t,auth){waiting.push({t,auth});pump()}
 function pump(){
   while(waiting.length&&running<2&&!stopped){
     running++;
     const {t,auth}=waiting.shift();
     run(t,auth).catch(errorOut).finally(()=>{running--;pump()});
   }
 }
 async function run(t,auth){
   const id=t.id;
   const live=await update(id,x=>{
     if(x.state!=='queued'||x.owner!==worker)return false;
     x.state='running';x.at=Date.now();
   });
   if(!live)return;
   notify();
   let result, problem, retryable=true;
   const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),timeoutFor(auth));inflight.set(id,ctl);
   try{
     if(!auth||auth!==credentials||live.route!==routeFor(auth))throw Error('连接设置已变更。请恢复原连接后手动重试。');
     if(auth.textOnly&&t.action==='draw')throw Error(noImages);
     if(!navigator.onLine)throw Error('当前离线，联网后请手动重试。');
     if(stopped)throw Error(interrupted(live));
     // Explicit allowlist. Never serialize a task, anchor, source position, title or history.
     const request={id,action:t.action,selection:t.anchor.selection,instruction:t.instruction};
     let payload,status=200;
     if(auth.request){
       const onSubmitted=async()=>{
         if(live.submitted)return;
         live.submitted=true;
         const saved=await update(id,x=>{
           if(x.state!=='running'||x.owner!==worker||x.route!==live.route)return false;
           x.submitted=true;x.at=Date.now();
         });
         if(!saved)throw Error('任务状态已变更，请在原连接中查看结果。');
         notify();
       };
       payload=await auth.request(request,{signal:ctl.signal,retry:!!live.retry,submitted:!!live.submitted,onSubmitted});
     }else{
       const res=await fetch(auth.origin+'/v1/tasks',{method:'POST',body:JSON.stringify(request),signal:ctl.signal,credentials:'omit',cache:'no-store',
         redirect:'error',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json',Authorization:'Bearer '+auth.token}});
       status=res.status;
       payload=await res.json();
     }
     if(status!==200||!payload||payload.error){
       retryable=payload?.retryable!==false;
       throw Error(String(payload?.error||'请求未完成，请检查服务。').slice(0,330));
     }
     if(t.action==='draw'){
       if(typeof payload.image!=='string'||payload.image.length>6000100||!/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(payload.image))throw Error('未收到有效的 PNG 图片。');
       const img=new Image();img.src=payload.image;await img.decode();
       if(!img.naturalWidth||img.naturalWidth>4096||img.naturalHeight>4096)throw Error('图片尺寸不受支持。');
       result={image:payload.image};
     }else{
       if(typeof payload.text!=='string'||!payload.text.trim()||payload.text.length>80000)throw Error('返回的正文为空或过长。');
       result={text:payload.text};
     }
   }catch(e){
     if(e?.retryable===false)retryable=false;
     const network=['TypeError','SyntaxError','NetworkError','AbortError','TimeoutError'].includes(e?.name)||e instanceof DOMException;
     if(relay(live)&&(network||ctl.signal.aborted)){
       problem=live.submitted?'问题已经提交，等待回答超时或网络中断。可继续查询原任务，避免重复发送。':
         '提交状态未确认。请检查网络，手动重试时会先检查原任务。';
     }else problem=network?'网络中断、跨域受限或响应无效，无法确定是否计费。请检查配置，稍后用原任务手动重试。':safeError(e?.message);
   }finally{clearTimeout(timer);inflight.delete(id)}
   try{
     await update(id,(x,r)=>{
       if(x.state!=='running'||x.owner!==worker)return false;
       Object.assign(x,{state:result?'done':'failed',unread:true,at:Date.now(),error:problem,retryable,submitted:!!(x.submitted||live.submitted)});
       if(result)r.put(result,id);
     });
   }catch(e){
     if(result)unstable.set(id,result);
     errorOut(e);
     await update(id,x=>Object.assign(x,{state:'failed',error:'结果未能保存。检查空间后再试。',unread:true}));
   }
   notify();
 }
 async function retry(id){
   const auth=credentials;
   if(!auth&&!unstable.has(id))throw Error('请先连接 AI 服务，再发送这条任务。');
   let denied='';
   const t=await update(id,(x,r)=>{
     if(!['failed','draft'].includes(x.state)||x.retryable===false)return false;
     if(unstable.has(id)){r.put(unstable.get(id),id);x.state='done';x.unread=true;return}
     if(auth.textOnly&&x.action==='draw'){denied=noImages;return false}
     if((x.route&&x.route!==routeFor(auth))||(!x.route&&x.state==='failed'&&auth.textOnly)){
       denied='任务与当前连接不匹配。请先恢复原服务，再查询或重试。';return false;
     }
     Object.assign(x,{retry:x.state==='failed',route:routeFor(auth),timeoutMs:timeoutFor(auth),
       state:'queued',error:'',unread:false,owner:worker,at:Date.now()});
   });
   if(denied)throw Error(denied);
   if(t?.state==='queued')enqueue(t,auth);
   if(t?.state==='done')unstable.delete(id);
   notify();return !!t;
 }
 async function mark(id,applied=false){
   if(await update(id,x=>{if(!x.unread&&!applied)return false;x.unread=false;if(applied)x.applied=true}))notify();
 }
 async function remove(id){
   await tx(true,(s,r)=>{
     const q=s.get(id);q.onsuccess=()=>{if(q.result&&!busy(q.result)){s.delete(id);r.delete(id)}};
   });unstable.delete(id);notify();
 }
 async function list(){
   await ready;
   if(!db)return [];
   const rows=await tx(false,(s,r,ok)=>{const q=s.getAll();q.onsuccess=()=>ok(q.result)});
   return rows.sort((a,b)=>b.created-a.created);
 }
 window.addEventListener('pagehide',()=>{
   stopped=true;unlock?.();for(const c of inflight.values())c.abort();waiting.length=0;
 });
 window.addEventListener('pageshow',async e=>{if(e.persisted){stopped=false;await hold();await recover();notify()}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&db&&!stopped)recover().catch(errorOut)});
 window.ReaderQueue=Object.freeze({add,retry,mark,remove,list,configure,setProvider,task:id=>get(id),result:id=>unstable.get(id)||get(id,true),
   get error(){return error},get connected(){return !!credentials},
   get providerLabel(){return credentials?.label||''},get billing(){return credentials?.request?credentials.billing:'API 单独计费'},
   get textOnly(){return !!credentials?.textOnly},get route(){return routeFor(credentials)},
   get origin(){try{return credentials?.origin||localStorage.getItem(prefix+'-origin')||''}catch{return ''}}});
})();
