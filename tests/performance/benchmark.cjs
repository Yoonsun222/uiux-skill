// Opt-in desktop benchmark. Run with the same environment as workflow.test.cjs.
const {chromium} = require('playwright');
const {execFileSync,spawn} = require('node:child_process');
const {mkdtempSync,rmSync,statSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const {createInterface} = require('node:readline');
const assert = require('node:assert/strict');
const python = process.env.DFPY || 'python';
const full = !process.argv.includes('--filtered');

async function measure(n) {
  const root = mkdtempSync(join(tmpdir(),'deepflow-perf-'));
  const db = join(root,'seed.sqlite3'), password = randomUUID();
  let server, browser;
  try {
    execFileSync(python,[join(__dirname,'benchmark_seed.py'),db,String(n)],{input:password,windowsHide:true});
    server = spawn(python,['-m','backend.run','--workspace','--no-browser','--db',db],
      {cwd:join(__dirname,'../..'),windowsHide:true,stdio:['ignore','pipe','inherit']});
    let url;
    for await(const line of createInterface({input:server.stdout})){
      url=line.match(/http:\/\/127\.0\.0\.1:\d+\/\S+\/workspace/)?.[0];
      if(url) break;
    }
    assert.ok(url);
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
    const page=await browser.newPage({viewport:{width:1536,height:864}});
    page.setDefaultTimeout(60000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    await page.fill('[name=login]','benchmark');
    await page.fill('[name=password]',password);
    await page.click('form[data-action=login] button');
    await page.waitForSelector('#homeWork h2');
    const cdp=await page.context().newCDPSession(page);
    const samples=[];
    for(let i=0;i<3;i++){
      const result=await page.evaluate(async ({n,full})=>{
        const out={};
        async function timed(key,action,ready){
          const start=performance.now();
          const data=await action();
          if(ready){
            while(!ready()){
              if(performance.now()-start>45000) throw Error(key+' timed out');
              await new Promise(requestAnimationFrame);
            }
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          }
          out[key]=Math.round(performance.now()-start);
          return data;
        }
        await timed('home',()=>go(0),()=>document.querySelector('#homeWork h2'));
        await timed('kpis',()=>go(2),()=>document.querySelector('.kpiCard'));
        const cards=document.querySelectorAll('.kpiCard');
        if(cards.length!==Math.min(30,n/100) ||
            cards[0].getBoundingClientRect().top!==cards[1].getBoundingClientRect().top)
          throw Error('KPI desktop grid mismatch');
        await timed('tasks',()=>go(3),()=>document.querySelector('#workspaceTasks .name'));
        if(document.querySelectorAll('#workspaceTasks .name').length>100) throw Error('unbounded task list');
        if(n>1000){
          document.querySelector('#workspaceTasks [data-last]').click();
          if(!document.querySelector('#workspaceTasks').textContent.includes('설비 점검 10000'))
            throw Error('last task missing');
        }
        search.q=full?'':'샘플-000001';
        approvedRows=[];
        await timed('history',()=>go(4),()=>historyInfo.total===(full?n:1) && document.querySelector('.recordChoice'));
        const resource=performance.getEntriesByType('resource').filter(r=>r.name.endsWith('/history-page')).at(-1);
        out.historyBytes=resource.decodedBodySize;
        out.fetchMs=Math.round(resource.duration);
        if(!out.historyBytes || out.historyBytes>100000) throw Error('unexpected history response size');
        out.rendered=document.querySelectorAll('.recordChoice').length;
        if(full){
          if(out.rendered!==100) throw Error('unbounded history list: '+out.rendered);
          document.querySelector('.recordChoice input').click();
          await timed('lastPage',()=>document.querySelector('#approvedPanel [data-last]').click(),
            ()=>document.querySelector('#approvedPanel [data-last]')?.disabled);
          if(!document.querySelector('#approvedPanel [data-last]').disabled) throw Error('last page not reached');
          await timed('firstPage',()=>document.querySelector('#approvedPanel [data-first]').click(),
            ()=>document.querySelector('#approvedPanel [data-first]')?.disabled);
          const first=document.querySelector('.recordChoice input');
          if(!first.checked) throw Error('selection lost');
          first.click();
        }
        await timed('search',()=>{
          const input=document.querySelector('#query');
          input.value='샘플-000002';
          input.dispatchEvent(new Event('input',{bubbles:true}));
        },()=>document.querySelector('#approvedPanel').textContent.includes('샘플-000002'));
        if(document.querySelectorAll('.recordChoice').length!==1) throw Error('search mismatch');
        await timed('broadSearch',()=>{
          const input=document.querySelector('#query');
          input.value='RF';
          input.dispatchEvent(new Event('input',{bubbles:true}));
        },()=>historyInfo.total===n && document.querySelectorAll('.recordChoice').length===100);
        await timed('daily',()=>go(1),()=>historyInfo.counts && document.querySelector('#approvedPanel .box'));
        if(historyInfo.total!==Math.ceil(n/1461)) throw Error('Daily count mismatch');
        return out;
      },{n,full});
      result.heapMiB=Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize/1048576);
      samples.push(result);
      console.error(n,i+1,JSON.stringify(result));
    }
    const writes=await page.evaluate(async ()=>{
      const times={};
      async function post(key,url,data){
        const start=performance.now();
        const r=await fetch(url,{method:'POST',body:JSON.stringify(data)});
        const value=await r.json();
        if(!r.ok) throw Error(value.error);
        (times[key]??=[]).push(Math.round(performance.now()-start));
        return value;
      }
      for(let i=0;i<3;i++){
        const id='measure-'+i;
        const row={id,taskId:1,t:-1,what:'벤치마크',d:today};
        const draft=await post('draft','workspace-draft',{id,version:0,row});
        const saved=await post('publish','workspace-records',[{draft_id:id,draft_version:draft.version,
          task_id:1,work_date:today,task:'설비 점검 1',body:row.what}]);
        if(saved.saved!==1) throw Error('save mismatch');
      }
      const backup=await post('backup','backups',{});
      await post('preview','backup-preview',{name:backup.name});
      const restored=await post('restore','backup-restore',{name:backup.name,confirmation:'복구'});
      return {times,count:restored.counts.workspace_record};
    });
    assert.equal(writes.count,n+3);
    assert.deepEqual(errors,[]);
    const metrics={...writes.times};
    for(const key of Object.keys(samples[0])) metrics[key]=samples.map(r=>r[key]);
    return {n,full,chromium:browser.version(),dbBytes:statSync(db).size,metrics};
  } finally {
    await browser?.close();
    if(server?.pid && server.exitCode===null && !server.signalCode){
      const closed=once(server,'close');
      server.kill();
      await closed;
    }
    rmSync(root,{recursive:true,force:true});
  }
}
(async()=>{
  for(const n of process.argv.includes('--small')?[1000]:[1000,100000]) console.log(JSON.stringify(await measure(n)));
})().catch(e=>{console.error(e);process.exitCode=1});
