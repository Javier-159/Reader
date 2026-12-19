/* Private PR transport. The access token stays in a closure in this page.
   Never read the library, follow user-provided URLs, or run response markup. */
(() => {
 'use strict';
 const q=window.ReaderQueue;
 if(window!==top||window.readerInternalPane||!q)return;
 const label='GitHub 私人问答', api='https://api.github.com';
 const savedAddress='SidecarRelayAddressV1:'+window.location?.pathname;
 const format=/^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_-][a-z0-9_.-]{0,99})\/pull\/([1-9]\d{0,8})\/?$/i;
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
 const actions=new Set(['ask','expand','quiz','hint','polish']);
 const net='未能联系 GitHub。联网后请从原任务重试，Reader 会先检查是否已提交。';
 const access='请检查专用私有仓库、PR 网址和令牌权限。需要 Pull requests 读写、Contents 只读。';
 const timeout='还没收到回答。请核对自动任务是否已开启、是否在等确认，再从原任务继续接收。';
 const privateOnly='连接已停止。仅支持本人拥有的独立私有问答仓库和指定的开放 PR。';
 const sleep=(ms,signal)=>new Promise((resolve,reject)=>{
   if(signal.aborted){reject(Error(timeout));return}
   function abort(){clearTimeout(timer);reject(Error(timeout))}
   const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms);
   signal.addEventListener('abort',abort,{once:true});
 });
 function envelope({id,action,selection,instruction}){
   if(!uuid.test(id)||!actions.has(action))throw Error('私人问答目前仅支持文字任务。');
   if(typeof selection!=='string'||!selection.trim()||selection.length>12000||
      typeof instruction!=='string'||instruction.length>1500)throw Error('请检查选区和问题长度。');
   if(/github_pat_|gh[pousr]_[A-Za-z0-9]{20}|sk-[A-Za-z0-9_-]{20}|data:[^,\s]*;base64,/i.test(selection+'\n'+instruction))
     throw Error('文字疑似包含密钥或内嵌附件，已阻止发送。');
   const json=JSON.stringify({action,selection,instruction}).replace(/[<>@\x60]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
   const body='<!-- reader:ask:v1:'+id+' -->\n\n\x60\x60\x60json\n'+json+'\n\x60\x60\x60';
   if(body.length>64000)throw Error('编码后选段过长，请缩短后再试。');
   return body;
 }
 async function connect(url,token,setupSignal){
   let match=url&&format.exec(url);
   if(url&&(!match||match[2].toLowerCase()==='reader'))throw Error('请输入独立私有仓库的 PR 网址，不能使用 Reader 发布仓库。');
   if(!/^github_pat_[a-z0-9_]{30,240}$/i.test(token))throw Error('请使用仅授权问答仓库的细粒度令牌。');
   const lifecycle=new AbortController();
   const cancel=()=>{lifecycle.abort();token=''};
   const active=()=>{if(lifecycle.signal.aborted)throw Error('已断开连接，请重新连接原来的问答仓库。')};
   async function call(path,signal,body,optional=false){
     active();
     if(signal.aborted)throw Error(timeout);
     let response;
     try{
       response=await fetch(api+path,{
         signal:AbortSignal.any([signal,lifecycle.signal,AbortSignal.timeout(25000)]),
         method:body?'POST':'GET',cache:'no-store',referrerPolicy:'no-referrer',credentials:'omit',redirect:'error',
         headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json',...(body?{'Content-Type':'application/json'}:{})},
         ...(body?{body:JSON.stringify({body})}:{})
       });
     }catch{active();throw Error(signal.aborted?timeout:net)}
     if(response.status===404&&optional)return null;
     if(response.status===401)throw Error('GitHub 令牌无效或已过期，请重新连接。');
     if(response.status===429||response.status===403&&response.headers?.get('x-ratelimit-remaining')==='0')
       throw Error('GitHub 暂时限制了请求频率，请稍后从原任务重试。');
     if(!response.ok)throw Error(response.status>=500?net:access);
     try{return await response.json()}catch{throw Error(net)}
   }
   const me=await call('/user',setupSignal);
   if(!Number.isSafeInteger(me.id)||!/^[a-z0-9][a-z0-9-]{0,38}$/i.test(me.login||''))throw Error(privateOnly);
   if(!match){
     // Limit discovery to this Pages project's companion. Never enumerate repositories.
     const project=window.location?.pathname?.split('/')[1];
     const manual='未找到唯一的私人问答。请展开「连接选项」核对地址。';
     if(!/^[a-z0-9_-][a-z0-9_.-]{0,92}$/i.test(project||''))throw Error(manual);
     const candidate=me.login+'/'+project+'-Inbox';
     const pulls=await call('/repos/'+candidate+'/pulls?state=open&head='+encodeURIComponent(me.login+':reader-questions')+'&base=main&per_page=2',setupSignal,undefined,true);
     if(!Array.isArray(pulls)||pulls.length!==1||!Number.isSafeInteger(pulls[0]?.number))throw Error(manual);
     url='https://github.com/'+candidate+'/pull/'+pulls[0].number;
     match=format.exec(url);
     if(!match)throw Error(manual);
   }
   const [,owner,name,num]=match,slug=owner+'/'+name,base='/repos/'+slug,issue=base+'/issues/'+num+'/comments';
   if(me.login.toLowerCase()!==owner.toLowerCase())throw Error(privateOnly);
   let repoId,prId;
   async function validate(signal){
     const repo=await call(base,signal);
     if(!Number.isSafeInteger(repo.id)||repo.private!==true||repo.visibility!=='private'||repo.fork!==false||
        repo.archived||repo.disabled||repo.default_branch!=='main'||repo.owner?.id!==me.id||
        repo.full_name?.toLowerCase()!==slug.toLowerCase()||repoId&&repoId!==repo.id)throw Error(privateOnly);
     const pr=await call(base+'/pulls/'+num,signal);
     if(!Number.isSafeInteger(pr.id)||prId&&prId!==pr.id||pr.state!=='open'||pr.number!==Number(num)||
        pr.user?.id!==me.id||pr.base?.repo?.id!==repo.id||pr.base.repo.private!==true||pr.head?.repo?.id!==repo.id||
        pr.base.ref!=='main'||pr.head.ref!=='reader-questions'||!pr.body?.includes('<!-- reader:inbox:v1 -->'))
       throw Error(privateOnly);
     repoId=repo.id;prId=pr.id;
   }
   await validate(setupSignal);
   async function alreadySent(body,signal){
     // No replay after an ambiguous POST without first checking the original thread.
     for(let page=1;page<=25;page++){
       const comments=await call(issue+'?per_page=100&page='+page,signal);
       if(!Array.isArray(comments))throw Error(access);
       for(const c of comments){
         if(c.user?.id!==me.id||!c.body?.startsWith(body.split('\n',1)[0]))continue;
         if(c.body.replace(/\r\n/g,'\n').trimEnd()!==body)throw Error('原任务编号对应的内容有变动，已停止重发。');
         return true;
       }
       if(comments.length<100)return false;
     }
     throw Error('评论过多，暂时无法排除重复提交，已暂停重发。');
   }
   async function request(data,{signal,retry,submitted,onSubmitted}){
     const body=envelope(data);
     if(!submitted){
       const exists=retry&&await alreadySent(body,signal);
       await validate(signal);
       if(!exists){
         const sent=await call(issue,signal,body);
         if(!sent.id||sent.user?.id!==me.id)throw Error('尚未确认提交结果，请在原任务中重试。');
       }
       await onSubmitted();
     }else await validate(signal);
     const path='replies/'+data.id+'.md';
     for(let i=0; ;i++){
       if(i||!submitted)await sleep(i<8?7000:i<30?12000:22000,signal);
       // Query history first so waiting does not generate repeated 404s.
       const hits=await call(base+'/commits?sha=main&per_page=1&path='+encodeURIComponent(path),signal);
       if(!Array.isArray(hits))throw Error(access);
       if(!hits.length)continue;
       const file=await call(base+'/contents/'+path+'?ref=main',signal,undefined,true);
       if(!file)continue;
       if(file.type!=='file'||file.path!==path||file.encoding!=='base64'||file.size>330000||
          typeof file.content!=='string'||file.content.length>480000)throw Error('回答文件格式或大小不正确。');
       let text;
       try{text=new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(file.content),c=>c.charCodeAt(0))).trim()}
       catch{throw Error('无法读取回答，请检查私有仓库中的回答文件。')}
       if(!text||text.length>80000)throw Error('回答为空或过长。');
       return {text};
     }
   }
   return {url,cancel,provider:{id:'github:'+repoId+'#'+num,label,billing:'仅文字 · 私有仓库',textOnly:true,timeoutMs:1200000,request}};
 }
 const elem=(tag,text,cls)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text)node.textContent=text;return node};
 const note=text=>elem('p',text,'muted');
 let current=null;
 function mount({slot,complete,report,suggestedPull,pending}){
   if(!slot||slot.firstChild)return;
   const group=elem('div','','relay');
   slot.append(group);
   if(q.providerLabel===label&&current){
     const disconnect=elem('button','断开连接','outline');
     disconnect.type='button';disconnect.onclick=()=>{current.cancel();current=null;q.setProvider(null);complete()};
     const info=elem('details','','relayOptions');
     info.append(elem('summary','连接信息'),note(current.url),note('重新打开页面时，需再次输入令牌。'));
     group.append(elem('span','私人问答已连接','online'),info,disconnect);
     return;
   }
   const url=elem('input'),key=elem('input');
   let previous='';
   try{previous=localStorage.getItem(savedAddress)||''}catch{}
   if(suggestedPull&&format.test(suggestedPull))url.value=suggestedPull;
   else if(format.test(previous))url.value=previous;
   url.placeholder='留空自动查找';url.type='url';url.autocomplete='off';url.spellcheck=false;
   url.setAttribute('aria-label','私有问答 PR 网址');
   key.placeholder='粘贴 GitHub 专用令牌';key.type='password';key.autocomplete='off';key.spellcheck=false;
   key.setAttribute('aria-label','GitHub 令牌');
   const link=elem('a','获取令牌 ↗');
   link.href='https://github.com/settings/personal-access-tokens/new?name=Reader-QA&expires_in=30&pull_requests=write&contents=read';
   link.target='_blank';link.rel='noreferrer noopener';
   const help=elem('details','','relayOptions');
   const addressField=elem('label','','field');
   addressField.append(elem('span','私有问答 PR 网址'),url);
   help.append(elem('summary','连接选项'),addressField,
     note('在 GitHub 选择 Only select repositories，只授权私人问答仓库。Pull requests 选 Read and write，Contents 选 Read-only。'),
     note('需要启用监听该 PR 的 ChatGPT 自动任务。仅在这里填写令牌，请勿发到聊天中。'));
   const caption=pending?'连接并发送':'连接';
   const button=elem('button',caption,'primary');button.type='button';
   const line=elem('div','','keyRow');
   line.append(key,button);
   const controls=elem('div','','relayTools');
   controls.append(link,help);
   group.append(line,controls,note('令牌仅本页有效。发送的选段、问题和回答会保存在你的 GitHub 私有仓库。'));
   key.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();button.click()}};
   button.onclick=async()=>{
     if(button.disabled)return;
     if(!key.value.trim()){key.focus();report('请先粘贴专用令牌。');return}
     button.disabled=true;button.textContent='连接中…';report('');
     const address=url.value.trim(),secret=key.value.trim();key.value='';key.disabled=url.disabled=true;
     try{
       const next=await connect(address,secret,AbortSignal.timeout(35000));
       if(!slot.isConnected){next.cancel();return}
       current?.cancel();current={cancel:next.cancel,url:next.url};
       try{localStorage.setItem(savedAddress,next.url)}catch{}
       q.setProvider(next.provider);await complete(pending===true);
     }catch(e){report(e?.message||access)}
     finally{button.disabled=key.disabled=url.disabled=false;button.textContent=caption}
   };
 }
 window.addEventListener('reader-provider-mount',e=>mount(e.detail));
 window.addEventListener('reader-personal-api-configured',()=>{current?.cancel();current=null});
 window.addEventListener('reader-tasks-changed',()=>{if(current&&q.providerLabel!==label){current.cancel();current=null}});
 const slot=window.ReaderTasks?.providerSlot();
 if(slot&&!slot.firstChild)window.ReaderTasks.settings();
})();
