// Set DF_SCREENSHOTS to an output folder to capture the synthetic desktop views.
const test = require('node:test');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {execFileSync, spawn} = require('node:child_process');
const {mkdtempSync, rmSync} = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {createInterface} = require('node:readline');

test('desktop workflows fit at three PC resolutions', {timeout:90000}, async t=>{
  const python=process.env.DFPY || 'python';
  const root=mkdtempSync(join(tmpdir(),'deepflow-layout-'));
  const path=join(root,'desktop.sqlite3'), password=randomUUID();
  const shots=process.env.DF_SCREENSHOTS;
  let server,browser;
  t.after(async()=>{
    await browser?.close();
    if(server?.pid && server.exitCode===null && !server.signalCode){
      const closed=once(server,'close');
      server.kill();
      await closed;
    }
    rmSync(root,{recursive:true,force:true});
  });
  execFileSync(python,[join(__dirname,'../performance/benchmark_seed.py'),path,'1000'],{input:password,windowsHide:true});
  execFileSync(python,['-c',`
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("UPDATE task SET title=? WHERE id=51", ("RF_"+"X"*160,))
`,path],{windowsHide:true});
  server=spawn(python,['-m','backend.run','--workspace','--no-browser','--db',path],
    {cwd:join(__dirname,'../..'),windowsHide:true,stdio:['ignore','pipe','inherit']});
  let url;
  for await(const line of createInterface({input:server.stdout})){
    url=line.match(/http:\/\/127\.0\.0\.1:\d+\/\S+\/workspace/)?.[0];
    if(url) break;
  }
  assert.ok(url);
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const page=await browser.newPage({deviceScaleFactor:shots ? 0.65 : 1});
  page.setDefaultTimeout(7000);
  const issues=[];
  page.on('pageerror',e=>issues.push(e.message));
  await page.goto(url);
  await page.fill('[name=login]','benchmark');
  await page.fill('[name=password]',password);
  await page.click('form[data-action=login] .formActions button');
  await page.waitForSelector('#homeWork h2');
  const nav=label=>page.locator('aside').getByText(label,{exact:true}).click();
  for(const [width,height] of [[1366,768],[1536,864],[1920,1080]]){
    await page.setViewportSize({width,height});
    async function inspect(view,ready){
      await page.locator(ready).first().waitFor();
      await page.evaluate(()=>document.fonts.ready);
      const overflow=await page.evaluate(()=>{
        const bad=[];
        const elements=document.querySelectorAll('html,header,aside,main,.panel,.strip,.pageTitle,.board,dialog[open],.taskFilters,.activityItems,footer');
        for(const el of elements){
          if(el.clientWidth && el.scrollWidth>el.clientWidth+2)
            bad.push((el.id||el.className||el.tagName)+' +'+(el.scrollWidth-el.clientWidth));
        }
        return bad;
      });
      if(overflow.length) issues.push({width,view,overflow});
      if(shots) await page.screenshot({path:join(shots,width+'-'+view+'.png'),animations:'disabled'});
    }
    await nav('홈');
    await inspect('home','#homeWork h2');
    await nav('Daily');
    if(width===1366){
      await page.getByText('새 Daily 행 추가',{exact:true}).first().click();
      await page.locator('.entry select[data-draft-task]').first().selectOption({label:'설비 점검 1'});
      await page.locator('.entry textarea').first().fill('RF 전압 측정 결과 확인 '+ 'X'.repeat(180));
      await page.evaluate(()=>navigator.locks.request(draftPrefix,()=>{}));
    }
    await inspect('daily','#approvedPanel .recordCard');
    if(await page.locator('#retryDraft').isVisible()) issues.push({width,view:'unexpected retry'});
    await nav('전체 업무');
    await inspect('tasks','#workspaceTasks .name');
    await nav('KPI 관리');
    await inspect('kpi','.taskCard');
    await page.getByText('KPI별로 보기').click();
    await inspect('kpiLanes','.kpiCard');
    await page.locator('.kpiCard .link').first().click();
    await inspect('kpiDetail','#kpiTasks .name');
    await page.locator('#kpiTasks .name').first().click();
    await inspect('taskDetail','.timeline, #taskRecords .muted');
    await nav('KPI 관리');
    await page.getByText('합쳐서 보기').click();
    await nav('기간별 이력');
    await inspect('history','#periodRecords');
    await nav('분석 탐색');
    await inspect('search','.recordChoice');
    if(await page.locator('main').getByLabel('시작일',{exact:true}).count()!==1) issues.push({width,view:'date label'});
    const picks=page.locator('.recordChoice input');
    await picks.nth(0).check();
    await picks.nth(1).check();
    await page.click('#compareRecords');
    await inspect('compare','.liveCompare');
    await page.keyboard.press('Escape');
    await page.getByText('선택 해제',{exact:true}).click();
    await page.locator('main').getByLabel('시작일',{exact:true}).fill('2026-11-30');
    await page.locator('main').getByLabel('종료일',{exact:true}).fill('2026-11-01');
    await page.locator('#approvedPanel').getByText(/종료일을 시작일/).waitFor();
    await page.getByText('초기화',{exact:true}).click();
    await page.locator('.recordChoice').first().waitFor();
    await nav('즐겨찾기');
    await inspect('favorites','#workspaceTasks h2');
    await nav('임시 저장');
    await inspect('drafts','#draftRows');
    await page.locator('#draftRows').getByText('이어서 작성').first().click();
    assert.match(await page.locator('.entry textarea').first().inputValue(),/RF 전압/);
    await nav('설정');
    await inspect('settings','#backupList .note');
    await page.getByRole('button',{name:'활동 및 변경 이력'}).click();
    await inspect('log','#activityLog details');
    await page.keyboard.press('Escape');
    await page.goto(new URL('account',url).href);
    await inspect('accounts','.member summary');
    const directory=page.locator('#directoryQuery');
    if(await directory.count()){
      await directory.fill('user50');
      assert.equal(await page.locator('details[data-member]:visible').count(),1);
      await directory.fill('not-found');
      await page.getByText('일치하는 계정이 없습니다.').waitFor();
    } else issues.push({width,view:'no directory search'});
    await page.goto(new URL('./?from=workspace',url).href);
    if(width===1366){
      const buffer=execFileSync(python,['-c','import sys; from backend.migration import demo; sys.stdout.buffer.write(demo.sample(combined=True)[0])'],
        {cwd:join(__dirname,'../..'),windowsHide:true});
      await page.setInputFiles('input[name=daily]',{name:'sample.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer});
      await page.click('#submit');
    }
    await inspect('review','#f_title');
    const reviewer=page.locator('#user');
    assert.equal(await reviewer.inputValue(),'담당01');
    if(await reviewer.evaluate(el=>getComputedStyle(el).color===getComputedStyle(el).backgroundColor))
      issues.push({width,view:'reviewer is invisible'});
    await page.goto(url);
    await page.waitForSelector('#homeWork h2');
  }
  assert.deepEqual(issues,[]);
});
