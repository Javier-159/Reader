// Simulated GitHub only. No credentials or HTTP requests leave this process.
import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
const code=readFileSync(new URL('../docs/provider.js',import.meta.url),'utf8');
const address='https://github.com/owner/sample/pull/5',token='github_pat_'+'x'.repeat(48);
const ask={id:crypto.randomUUID(),action:'ask',selection:'@nobody <a>\n$α$ \x60\x60\x60',instruction:'解释一下',title:'NOBOOK',notes:'NONOTES'};
const answer='由 $α$ 可知。\n测试换行。';
function transport(name='sample'){
 const user={login:'owner',id:9},repo={id:14,owner:user,full_name:'owner/'+name,private:true,visibility:'private',fork:false,default_branch:'main'};
 const pr={number:5,id:95,user,body:'<!-- reader:inbox:v1 -->',state:'open',base:{repo,ref:'main'},head:{repo,ref:'reader-questions'}};
 const comments=[],requests=[],signal=new AbortController().signal;
 const pulls=[structuredClone(pr)],base='/repos/'+repo.full_name,path='replies/'+ask.id+'.md';
 const fetch=async(url,opts)=>{
   requests.push([url,opts]);const u=new URL(url);
   const response=(body,status=200)=>({ok:status<400,status,json:async()=>body});
   if(u.pathname==='/user')return response(user);
   if(u.pathname===base+'/pulls')return response(pulls);
   if(u.pathname===base)return response(repo);
   if(u.pathname===base+'/pulls/5')return response(pr);
   if(u.pathname===base+'/issues/5/comments'){
     if(opts.method==='GET')return response(comments);
     comments.push({user,id:15,...JSON.parse(opts.body)});
     return response(comments.at(-1),201);
   }
   if(u.pathname===base+'/commits'&&u.searchParams.get('path')===path)return response([{sha:'ok'}]);
   if(u.pathname===base+'/contents/'+path&&opts.method==='GET')return response({
     path,type:'file',encoding:'base64',content:Buffer.from(answer).toString('base64'),size:Buffer.byteLength(answer)});
   return response({},422);
 };
 const window=new EventTarget();window.ReaderQueue={};window.location={pathname:'/sample/'};
 const context={window,top:window,AbortSignal,AbortController,TextDecoder,atob,fetch,clearTimeout,setTimeout:fn=>setTimeout(fn,0)};
 runInNewContext(code.replace(' const elem=', ' window.openConnection=connect;const elem='),context);
 return {repo,pr,pulls,comments,requests,signal,open:(u=address,t=token)=>window.openConnection(u,t,signal)};
}
test('token alone discovers and verifies only the signed-in owner’s project inbox',async()=>{
 const {open,requests}=transport('sample-Inbox');
 const {url,provider,cancel}=await open('');
 assert.equal(url,'https://github.com/owner/sample-Inbox/pull/5');
 assert.equal(provider.id,'github:14#5');
 const api='https://api.github.com',base=api+'/repos/owner/sample-Inbox';
 assert.deepEqual(requests.map(([u])=>u),[api+'/user',
   base+'/pulls?state=open&head=owner%3Areader-questions&base=main&per_page=2',base,base+'/pulls/5']);
 for(const [,opts] of requests){
   assert.equal(opts.method,'GET');assert.equal(opts.headers.Authorization,'Bearer '+token);
 }
 cancel();
});
test('discovery rejects missing or ambiguous PRs without probing other repositories',async()=>{
 for(const count of [0,2]){
   const t=transport('sample-Inbox');
   if(count===0)t.pulls.length=0;
   else t.pulls.push({...t.pr,number:6,id:96});
   await assert.rejects(t.open(''));
   assert.deepEqual(t.requests.map(([u])=>new URL(u).pathname),['/user','/repos/owner/sample-Inbox/pulls']);
   assert.ok(t.requests.every(([,opts])=>opts.method==='GET'));
 }
});
test('a discovered PR still requires private repository and designated thread checks',async()=>{
 for(const change of [t=>t.repo.private=false,t=>t.pr.body='',t=>t.pr.head={...t.pr.head,ref:'other'}]){
   const t=transport('sample-Inbox');change(t);
   await assert.rejects(t.open(''));
   assert.equal(new URL(t.requests.at(-1)[0]).pathname,
     '/repos/owner/sample-Inbox'+(t.repo.private?'/pulls/5':''));
   assert.ok(t.requests.every(([,opts])=>opts.method==='GET'));
 }
});
test('private relay submits one fenced JSON comment, only allowed fields, polls answer file via GET',async()=>{
 const {open,comments,requests,signal}=transport();
 const {provider,cancel}=await open();assert.equal(provider.id,'github:14#5');
 let saved=0;
 const options={signal,onSubmitted:async()=>saved++};
 assert.equal((await provider.request(ask,options)).text,answer);assert.equal(saved,1);
 assert.equal((await provider.request(ask,{...options,submitted:true,retry:true})).text,answer);assert.equal(saved,1);
 assert.equal((await provider.request(ask,{...options,retry:true})).text,answer);assert.equal(saved,2);
 assert.equal(comments.length,1);assert.equal(requests.filter(([,o])=>o.method!=='GET').length,1);
 const body=comments[0].body;
 assert.equal(body.split('\n')[0],'<!-- reader:ask:v1:'+ask.id+' -->');
 assert.doesNotMatch(body,/NOBOOK|NONOTES|github_pat_|@nobody|<a>/);
 assert.deepEqual(JSON.parse(body.split('\n')[3]),{action:ask.action,selection:ask.selection,instruction:ask.instruction});
 for(const [url,o] of requests){
   assert.equal(new URL(url).origin,'https://api.github.com');assert.ok(!url.includes(token));
   assert.equal(o.redirect,'error');assert.equal(o.referrerPolicy,'no-referrer');assert.equal(o.credentials,'omit');
   assert.equal(o.cache,'no-store');assert.equal(o.headers.Authorization,'Bearer '+token);
 }
 cancel();await assert.rejects(provider.request(ask,options),/断开/);
});
test('fails closed on unsafe URLs, public repos, forks, mismatched owners and non-designated PRs',async()=>{
 for(const url of [address+'?other',address.replace('/sample/','/Reader/'),address.replace('github.com','github.com.fake')]){
   const t=transport();await assert.rejects(t.open(url));assert.equal(t.requests.length,0);
 }
 for(const change of [t=>t.repo.private=false,t=>t.repo.visibility='public',t=>t.repo.owner={id:3},t=>t.repo.fork=true,
   t=>t.pr.head.repo={id:24},t=>t.pr.body='',t=>t.pr.state='closed']){
   const t=transport();change(t);await assert.rejects(t.open());assert.equal(t.comments.length,0);
 }
});
test('visibility and identity rechecked for each send, no attachments, secrets or invalid identifiers',async()=>{
 const t=transport(),{provider}=await t.open(),opts={signal:t.signal,onSubmitted:async()=>{}};
 for(const replacement of [{action:'draw'},{instruction:token},{id:'../../other'},{selection:'data:text/plain;base64,abc'}])
   await assert.rejects(provider.request({...ask,...replacement},opts));
 t.repo.private=false;await assert.rejects(provider.request(ask,opts));
 t.repo.private=true;t.repo.id=300;await assert.rejects(provider.request(ask,opts));
 assert.equal(t.comments.length,0);
});
test('unconfirmed post with changed original cannot be duplicated',async()=>{
 const t=transport(),{provider}=await t.open(),opts={signal:t.signal,onSubmitted:async()=>{}};
 await provider.request(ask,opts);
 await assert.rejects(provider.request({...ask,selection:'changed'},{...opts,retry:true}),/变动/);
 assert.equal(t.comments.length,1);
});
