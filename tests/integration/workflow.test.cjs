// Run with node --test tests/integration/workflow.test.cjs (Playwright and Chromium required).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawn, execFileSync} = require('node:child_process');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const {mkdtempSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {createInterface} = require('node:readline');
const {chromium} = require('playwright');

const click = (page, label) => page.getByText(label, {exact:true}).filter({visible:true}).first().click();
const nav = (page, label) => page.locator('aside').getByText(label, {exact:true}).click();
const close = page => page.keyboard.press('Escape');
const dialog = page => page.locator('dialog[open]');
const field = (page, name) => dialog(page).locator('[name='+name+']');
const submit = page => dialog(page).locator('button[type=submit]').click();

async function account(page, action, values) {
  const form = page.locator('form[data-action='+action+']');
  for (const [key,value] of Object.entries(values)) {
    const input = form.locator('[name='+key+']');
    if (key === 'role') await input.selectOption(value);
    else await input.fill(value);
  }
  await form.locator('button').click();
}

async function workspaceFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'deepflow-qa-'));
  const server = spawn(process.env.DFPY || 'python', [
    '-m','backend.run', '--workspace', '--no-browser',
    '--db', join(root,'qa.sqlite3'), '--backup-hour', '9'
  ], {cwd:join(__dirname,'../..'),windowsHide:true, stdio:['ignore','pipe','inherit']});
  const lines = createInterface({input:server.stdout});
  let browser;
  t.after(async () => {
    if (server.exitCode === null && !server.signalCode && server.pid) {
      const closed = once(server,'close');
      server.kill();
      await closed;
    }
    await browser?.close();
    rmSync(root,{recursive:true,force:true});
  });
  let url;
  for await (const line of lines) {
    url = line.match(/http:\/\/127\.0\.0\.1:\d+\/\S+\/workspace/)?.[0];
    if (url) break;
  }
  assert.ok(url,'local server did not start');
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  const errors = [];
  let checkingBadUpload = false;
  async function open(context) {
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => {
      if (m.type()!=='error') return;
      if (checkingBadUpload && m.location().url.endsWith('/upload') && m.text().includes('400')) return;
      if (m.location().url.endsWith('/workspace-draft') && m.text().includes('409 (Conflict)')) return;
      errors.push(m.text());
    });
    await page.goto(url);
    return page;
  }

  return {browser, open, errors, url, setBadUpload(value){ checkingBadUpload=value }}
}

test('admin and analyst workflow, concurrent drafts and recovery', {timeout:90000}, async t => {
  const {browser, open, errors, url, setBadUpload} = await workspaceFixture(t)
  const admin = await open(await browser.newContext());
  const password = randomUUID(), changed = randomUUID();
  await account(admin,'setup',{login:'admin',name:'관리',password,confirm:password});
  await nav(admin,'KPI 관리');
  await click(admin,'KPI 추가');
  for (const [key,value] of Object.entries({no:'14',area:'R1',title:'RF 전압 안정성',assignee:'관리'}))
    await field(admin,key).fill(value);
  await submit(admin);
  await click(admin,'업무 추가');
  await field(admin,'title').fill('전압 편차 분석');
  await submit(admin);
  await nav(admin,'전체 업무');
  await click(admin,'전압 편차 분석');
  await click(admin,'업무 정보 수정');
  await field(admin,'status').selectOption('진행 중');
  await field(admin,'assignee').fill('이');
  await submit(admin);
  await dialog(admin).getByText('담당자 · 이').waitFor();
  await close(admin);
  await click(admin,'계정');
  await click(admin,'+ 계정 발급');
  await account(admin,'create',{login:'lee',name:'이',role:'작성자',area:'R1',password});
  await admin.getByText('이 (lee)').click();
  const membership = admin.locator('form[data-action=update]:visible');
  await membership.locator('[name=tasks]').check();
  await Promise.all([admin.waitForEvent('load'),membership.locator('button').click()]);
  await click(admin,'업무로 돌아가기');
  await admin.locator('#homeWork').waitFor();

  // Import through the review page and check the approval boundary in search.
  const review = await open(admin.context());
  await review.goto(new URL('.',url).href);
  setBadUpload(true);
  await review.locator('input[name=daily]').setInputFiles({name:'incomplete.xlsx',
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('incomplete')});
  await review.click('#submit');
  await review.locator('#err').filter({hasText:'Excel 파일을 열 수 없습니다'}).waitFor();
  setBadUpload(false);
  await review.click('#err');
  const workbook = execFileSync(process.env.DFPY || 'python',
    ['-c','import sys; from backend.migration import demo; sys.stdout.buffer.write(demo.sample(combined=True)[0])'],
    {cwd:join(__dirname,'../..'),windowsHide:true});
  await review.locator('input[name=daily]').setInputFiles({name:'qa.xlsx',
    mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:workbook});
  await review.click('#submit');
  await review.locator('#counts').filter({hasText:'대기 11'}).waitFor();
  const pendingTitle = await review.inputValue('#f_title');
  assert.ok(pendingTitle);
  await review.fill('#f_no','041');
  await review.fill('#reason','원장 확인');
  await review.fill('#f_body','QA 원본 대조 완료');
  await nav(admin,'분석 탐색');
  await admin.fill('#query',pendingTitle);
  await admin.locator('#approvedPanel').getByText('해당하는 저장 기록이 없어요.').waitFor();
  const imported = admin.locator('#approvedPanel').getByText('QA 원본 대조 완료',{exact:true});
  assert.equal(await imported.count(),0);
  await click(review,'신규 승인 →');
  await review.locator('#counts').filter({hasText:'신규 1'}).waitFor();
  await review.close();
  await admin.reload();
  await nav(admin,'분석 탐색');
  await admin.fill('#query','QA 원본 대조 완료');
  await imported.waitFor();

  const context = await browser.newContext();
  const analyst = await open(context);
  await account(analyst,'login',{login:'lee',password});
  await account(analyst,'password',{current:password,password:changed,confirm:changed});
  await account(analyst,'login',{login:'lee',password:changed});
  await click(analyst,'Daily 작성');
  const flushDrafts = page => page.evaluate(() => navigator.locks.request(draftPrefix, () => {}));
  await flushDrafts(analyst);
  assert.match(await analyst.locator('#draftSaveStatus').innerText(),/DB 자동 저장/);
  // Drop only the response, after SQLite has accepted the edit.
  await analyst.route('**/workspace-draft',async route=>{
    const result=await route.fetch();
    assert.equal(result.status(),200);
    await route.fulfill({status:200,contentType:'application/json',body:'{'});
  },{times:1});
  await analyst.locator('.entry textarea').first().fill('응답 유실 후 복구');
  await flushDrafts(analyst);
  assert.match(await analyst.locator('#draftSaveStatus').innerText(),/실패/);
  await click(analyst,'초안 저장 재시도');
  await flushDrafts(analyst);
  assert.match(await analyst.locator('#draftSaveStatus').innerText(),/DB 자동 저장 완료/);
  await analyst.evaluate(() => localStorage.clear());
  const other = await open(context);
  await click(other,'이어서 작성');
  const text = page => page.locator('.entry textarea').first();
  assert.equal(await text(other).inputValue(),'응답 유실 후 복구');
  // Queue both writes before either tab can read the shared storage.
  await analyst.evaluate(() => new Promise(ready => {
    navigator.locks.request(draftPrefix, () => new Promise(release => {
      window.releaseDraftLock = release;
      ready();
    }));
  }));
  await text(analyst).fill('전압 검증 1차');
  const conflict = other.waitForResponse(r=>r.url().endsWith('/workspace-draft') && r.status()===409);
  await text(other).fill('이전 버전 수정');
  await analyst.evaluate(() => window.releaseDraftLock());
  await flushDrafts(other);
  await conflict;
  assert.match(await other.locator('#draftSaveStatus').innerText(),/다른 탭/);
  await click(other,'행 저장');
  await click(other,'저장 확정');
  await other.locator('#err').getByText(/다른 탭/).waitFor();
  await close(other);
  await click(other,'기록 추가');
  await text(other).fill('두 번째 탭 메모');
  await flushDrafts(other);
  await other.evaluate(() => localStorage.setItem(draftPrefix+'broken','{'));
  await analyst.reload();
  await nav(analyst,'Daily');
  const rows = analyst.locator('.entry tbody tr');
  await rows.nth(1).waitFor();
  assert.match(await analyst.locator('#draftSaveStatus').innerText(),/손상된 초안 1건/);
  assert.equal(await text(analyst).inputValue(),'두 번째 탭 메모');
  assert.equal(await rows.nth(1).locator('textarea').first().inputValue(),'전압 검증 1차');
  await rows.nth(1).locator('select[data-draft-task] option:checked').filter({hasText:'전압 편차 분석'}).waitFor({state:'attached'});
  await rows.nth(1).getByText('행 저장').click();
  let release;
  const gate = new Promise(resolve=>{release=resolve});
  await analyst.route('**/workspace-records',async route=>{
    await gate;
    await route.continue();
  },{times:1});
  const submitting = analyst.waitForRequest(r=>r.url().endsWith('/workspace-records'));
  await click(analyst,'저장 확정');
  await submitting;
  const blocked = await dialog(analyst).getByText('돌아가기',{exact:true}).isDisabled();
  release();
  assert.ok(blocked,'cannot reopen an editable row during publication');
  await analyst.locator('#approvedPanel').getByText('전압 편차 분석',{exact:true}).click();
  await click(analyst,'수정');
  await analyst.fill('#revisionBody','전압 검증 2차');
  await analyst.fill('#revisionReason','회차 정정');
  await submit(analyst);
  await dialog(analyst).getByText('전압 검증 2차').waitFor();
  await close(analyst);
  await click(analyst,'기록 추가');
  await rows.first().locator('select[data-draft-task]').selectOption({label:'전압 편차 분석'});
  await rows.first().getByText('이전 기록',{exact:true}).click();
  await analyst.locator('#previousFields input').first().check();
  await analyst.click('#applyPrevious');
  assert.equal(await text(analyst).inputValue(),'전압 검증 2차');
  await text(analyst).fill('재측정');
  await rows.first().locator('textarea').nth(1).fill('안정');
  await rows.first().getByText('상세 설정').click();
  await click(analyst,'조건 추가');
  await click(analyst,'Recipe 비교');
  for (const [name,value] of Object.entries({
    '호기 a':'E1','Recipe a':'A/B','Recipe b':'R,2','PM a':'PM1','Step a':'10, 15','Sensor a':'RF/Power'
  })) await dialog(analyst).getByLabel(name,{exact:true}).fill(value);
  await click(analyst,'초안에 적용');
  await rows.first().getByText('행 저장').click();
  await click(analyst,'저장 확정');
  await analyst.locator('#approvedPanel').getByText('재측정',{exact:true}).waitFor();
  await analyst.reload();
  await nav(analyst,'분석 탐색');
  const recipeFilter = analyst.locator('.searchPanel input[placeholder="예: A"]');
  await recipeFilter.fill('a/');
  await analyst.locator('#approvedPanel').getByText('재측정',{exact:true}).waitFor();
  await analyst.locator('#approvedPanel').getByText('전압 편차 분석',{exact:true}).first().click();
  await dialog(analyst).getByText('A · A/B / B · R,2',{exact:false}).waitFor();
  await close(analyst);
  await recipeFilter.fill('');
  await analyst.fill('#query','전압 검증 2차');
  await analyst.locator('#approvedPanel').getByText('전압 검증 2차').waitFor();
  const choice = analyst.locator('.recordChoice input');
  await choice.check();
  assert(await analyst.locator('#compareRecords').isDisabled());
  await analyst.fill('#query','재측정');
  await choice.check();
  await analyst.locator('#compareRecords').click();
  await dialog(analyst).locator('#onlyChanges').check();
  const body = dialog(analyst).locator('.liveCompare tbody');
  await body.getByText('전압 검증 2차').waitFor();
  await body.getByText('재측정').waitFor();
  assert.equal(await body.getByText('작성자').count(),0);
  await close(analyst);
  const tray = analyst.locator('#comparisonTray button');
  assert.equal(await tray.count(),2);
  await tray.first().click();
  assert.equal(await analyst.locator('#compareCount').innerText(),'1건');
  await click(analyst,'선택 해제');
  assert.equal(await analyst.locator('#compareCount').innerText(),'0건');
  await nav(analyst,'전체 업무');
  await analyst.getByRole('button',{name:'전압 편차 분석 즐겨찾기 추가'}).click();
  await analyst.locator('.favoriteToggle[aria-pressed=true]').waitFor();
  await analyst.reload();
  await nav(analyst,'즐겨찾기');
  await analyst.locator('#workspaceTasks .name').waitFor();
  await nav(admin,'즐겨찾기');
  await admin.getByText('즐겨찾는 업무 · 0건').waitFor();
  await analyst.getByRole('button',{name:'전압 편차 분석 즐겨찾기 해제'}).click();
  await analyst.getByText('즐겨찾는 업무 · 0건').waitFor();
  await nav(analyst,'전체 업무');
  await analyst.locator('#workspaceTasks .name').click();
  await click(analyst,'업무 정보 수정');
  await field(analyst,'status').selectOption('완료');
  await field(analyst,'completion').fill('전압 검증 완료');
  await submit(analyst);
  await dialog(analyst).getByText('업무 재개').waitFor();
  await close(analyst);

  await nav(admin,'KPI 관리');
  await click(admin,'KPI 상세');
  await click(admin,'KPI 종료');
  await field(admin,'closure_summary').fill('검증 완료');
  await submit(admin);
  await dialog(admin).getByText('KPI 재개').waitFor();
  await close(admin);
  await nav(admin,'설정');
  await admin.locator('#backupList').getByText(/매일 09:00/).waitFor();
  await admin.locator('#backupList').getByText('정기 백업',{exact:true}).waitFor();
  await nav(analyst,'설정');
  assert.equal(await analyst.getByText('활동 및 변경 이력',{exact:true}).count(),0);
  await click(admin,'활동 및 변경 이력');
  const log = admin.locator('#activityLog');
  await log.getByText('KPI 종료',{exact:true}).waitFor();
  await log.locator('[name=kind]').selectOption('Daily');
  await log.locator('[name=actor]').fill('이');
  await log.getByText('조회',{exact:true}).click();
  await log.getByText('총 3건',{exact:true}).waitFor();
  await log.getByText('Daily 정정',{exact:true}).click();
  await log.getByText('전압 검증 1차',{exact:true}).waitFor();
  await log.getByText('전압 검증 2차',{exact:true}).waitFor();
  assert.equal(await log.getByText('두 번째 탭 메모').count(),0);
  await close(admin);
  await click(admin,'지금 백업');
  await admin.locator('#backupList tr').filter({hasText:'수동 백업'}).getByRole('button').click();
  await nav(analyst,'Daily');
  assert.equal(await text(analyst).inputValue(),'두 번째 탭 메모');
  await text(analyst).fill('백업 이후 변경한 내용');
  await flushDrafts(analyst);
  await dialog(admin).getByText(/개인 초안 1건/).waitFor();
  await dialog(admin).getByText(/이관 활동 1건/).waitFor();
  await admin.fill('#restoreWord','복구');
  await click(admin,'이 시점으로 복구');
  await account(admin,'login',{login:'admin',password});
  await analyst.reload();
  await account(analyst,'login',{login:'lee',password:changed});
  await nav(analyst,'Daily');
  assert.equal(await text(analyst).inputValue(),'두 번째 탭 메모');
  await nav(analyst,'분석 탐색');
  await analyst.fill('#query','QA 원본 대조 완료');
  await analyst.locator('#approvedPanel').getByText('해당하는 저장 기록이 없어요.').waitFor().catch(async error=>{
    console.error(await analyst.locator('#approvedPanel').innerText(),errors);
    throw error;
  });
  assert.equal(await analyst.locator('#approvedPanel').getByText('QA 원본 대조 완료').count(),0);
  await nav(admin,'분석 탐색');
  await admin.fill('#query','QA 원본 대조 완료');
  await imported.waitFor();
  await nav(admin,'KPI 관리');
  await click(admin,'KPI 상세');
  await dialog(admin).getByText('KPI 재개').waitFor();
  await dialog(admin).getByText('전압 편차 분석').click();
  await admin.locator('#taskRecords').getByText('전압 검증 2차').waitFor();
  await close(admin);
  await nav(admin,'설정');
  const safety = admin.locator('#backupList tr').filter({hasText:'복구 전 자동 백업'});
  await click(admin,'활동 및 변경 이력');
  await log.getByText('DB 복구',{exact:true}).waitFor();
  await close(admin);
  await safety.getByRole('button').click();
  await dialog(admin).getByText(/개인 초안 1건/).waitFor();
  await admin.fill('#restoreWord','복구');
  await click(admin,'이 시점으로 복구');
  await admin.locator('form[data-action=login]').waitFor();
  await analyst.reload();
  await account(analyst,'login',{login:'lee',password:changed});
  await nav(analyst,'Daily');
  assert.equal(await text(analyst).inputValue(),'백업 이후 변경한 내용');
  assert.deepEqual(errors,[]);
});

test('condition inheritance, Daily snapshots, search scope and trash', {timeout:60000}, async t=>{
  const {browser,open,errors}=await workspaceFixture(t)
  const p=await open(await browser.newContext({viewport:{width:1366,height:768}}))
  const password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await nav(p,'KPI 관리')
  await click(p,'KPI 추가')
  for(const [key,v] of Object.entries({no:'14',area:'R1',title:'RF 분석',default_호기:'E1',default_설비명:'ETCH',default_PM:'PM1'}))
    await field(p,key).fill(v)
  await submit(p)
  await click(p,'업무 추가')
  assert.equal(await field(p,'default_호기').getAttribute('placeholder'),'KPI · E1')
  await field(p,'title').fill('RF 실험')
  await field(p,'default_호기').fill('E2')
  await field(p,'default_Step').fill('10, 15')
  await submit(p)
  await nav(p,'Daily')
  await click(p,'기록 추가')
  const row=p.locator('.entry tbody tr').first()
  await row.locator('[data-draft-task]').selectOption({label:'RF 실험'})
  await row.locator('textarea').first().fill('분리 저장 검증')
  await click(p,'조건 적용')
  const cond=name=>dialog(p).getByLabel(name+' a',{exact:true})
  assert.equal(await cond('호기').inputValue(),'E2')
  assert.equal(await cond('설비명').inputValue(),'ETCH')
  assert.equal(await cond('PM').inputValue(),'PM1')
  await cond('호기').fill('E3')
  await click(p,'초안에 적용')
  await click(p,'행 저장')
  await click(p,'저장 확정')
  await p.locator('#approvedPanel').getByText('분리 저장 검증').waitFor()
  await p.reload()
  await nav(p,'전체 업무')
  await click(p,'RF 실험')
  await click(p,'업무 정보 수정')
  await field(p,'default_호기').fill('E4')
  await field(p,'default_설비명').fill('ETCH-42')
  await submit(p)
  await dialog(p).getByText('E4',{exact:true}).waitFor()
  await close(p)
  await nav(p,'분석 탐색')
  const unit=p.locator('.searchPanel').getByLabel('호기',{exact:true})
  const basis=p.getByLabel('검색 기준')
  const panel=p.locator('#approvedPanel')
  assert.equal(await p.locator('header .search').count(),0)
  const equipment=p.locator('.searchPanel').getByLabel('설비명',{exact:true})
  await equipment.fill('tch-4')
  await p.locator('#relatedDefaults').getByText('ETCH-42',{exact:true}).waitFor()
  await panel.getByText('해당하는 저장 기록이 없어요.').waitFor()
  await equipment.fill('tCh')
  await p.locator('#relatedDefaults').getByText('ETCH',{exact:true}).waitFor()
  await panel.getByText('분리 저장 검증').waitFor()
  await equipment.fill('')
  await unit.fill('E3')
  await panel.getByText('분리 저장 검증').waitFor()
  for(const [mode,v] of [['task','E4'],['kpi','E1']]){
    await basis.selectOption(mode)
    await unit.fill(v)
    await panel.locator('.conditionSummary').getByText(v,{exact:true}).waitFor()
  }
  await nav(p,'KPI 관리')
  await click(p,'업무 추가')
  await field(p,'title').fill('홈 설비 확인')
  await field(p,'default_설비명').fill('ETCH-55')
  await submit(p)
  await nav(p,'전체 업무')
  await click(p,'홈 설비 확인')
  await click(p,'업무 정보 수정')
  await field(p,'status').selectOption('진행 중')
  await field(p,'assignee').fill('관리')
  await submit(p)
  await dialog(p).getByText('담당자 · 관리').waitFor()
  await close(p)
  await p.reload()
  await nav(p,'분석 탐색')
  await p.fill('#query','ETCH-55')
  await p.locator('#relatedDefaults').getByText('ETCH-55',{exact:true}).waitFor()
  await panel.getByText('해당하는 저장 기록이 없어요.').waitFor()
  await p.reload()
  await click(p,'Daily 작성')
  await row.locator('.dailyConditions').filter({hasText:'ETCH-55'}).waitFor()
  await row.locator('textarea').first().fill('홈에서 설비 자동 적용')
  await click(p,'행 저장')
  await click(p,'저장 확정')
  await panel.getByText('홈에서 설비 자동 적용').waitFor()
  await p.reload()
  await nav(p,'분석 탐색')
  await equipment.fill('ch-5')
  await panel.getByText('홈에서 설비 자동 적용').waitFor()
  assert.equal(await panel.getByText('분리 저장 검증').count(),0)
  await equipment.fill('')
  await nav(p,'KPI 관리')
  await click(p,'KPI 상세')
  await click(p,'KPI 삭제')
  await click(p,'휴지통으로 이동')
  await p.locator('#kpiRegistry').getByText('등록된 KPI가 없어요.').waitFor()
  await click(p,'휴지통')
  await click(p,'복원')
  await click(p,'KPI 상세')
  await dialog(p).getByText('RF 실험',{exact:true}).first().click()
  await click(p,'업무 삭제')
  await click(p,'휴지통으로 이동')
  await p.locator('#kpiRegistry li').filter({hasText:'RF 실험'}).waitFor({state:'detached'})
  await p.locator('#kpiRegistry li').filter({hasText:'홈 설비 확인'}).waitFor()
  await nav(p,'분석 탐색')
  await basis.selectOption('activity')
  await unit.fill('E3')
  await panel.getByText('분리 저장 검증').waitFor()
  await nav(p,'KPI 관리')
  await click(p,'휴지통')
  await click(p,'복원')
  await p.locator('#kpiRegistry').getByText('RF 실험',{exact:false}).first().waitFor()
  assert.deepEqual(errors,[])
})

test('task schedule sorting, missing dates and edits', {timeout:60000}, async t=>{
  const {browser,open,errors}=await workspaceFixture(t)
  const p=await open(await browser.newContext())
  const password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await nav(p,'KPI 관리')
  await click(p,'KPI 추가')
  for(const [key,v] of Object.entries({no:'30',area:'R1',title:'일정 관리'})) await field(p,key).fill(v)
  await submit(p)
  for(const [name,start,end] of [['A','',''],['B','2026-11-15','2026-11-23'],['C','2026-11-12','2026-11-27']]){
    await click(p,'업무 추가')
    await field(p,'title').fill(name)
    await field(p,'start_on').fill(start)
    await field(p,'expected_end_on').fill(end)
    await submit(p)
    await p.locator('#kpiRegistry li').nth('ABC'.indexOf(name)).waitFor()
  }
  const orders={start_on:'CBA','-start_on':'BCA',expected_end_on:'BCA','-expected_end_on':'CBA'}
  for(const [sort,expect] of Object.entries(orders)){
    await p.selectOption('#kpiTaskSort',sort)
    assert.equal((await p.locator('#kpiRegistry li').allTextContents()).map(t=>t[0]).join(''),expect)
  }
  await p.reload()
  await nav(p,'전체 업무')
  await p.locator('#workspaceTasks tbody tr').nth(2).waitFor()
  for(const [sort,expect] of Object.entries(orders)){
    await p.selectOption('#taskSort',sort)
    assert.equal((await p.locator('#workspaceTasks .name').allTextContents()).join(''),expect)
  }
  await p.locator('#workspaceTasks .name').filter({hasText:/^A$/}).click()
  await click(p,'업무 정보 수정')
  await field(p,'expected_end_on').fill('2026-12-10')
  await submit(p)
  await dialog(p).getByText(/예상 종료 2026-12-10/).waitFor()
  await close(p)
  assert.equal((await p.locator('#workspaceTasks .name').allTextContents()).join(''),'ACB')
  assert.deepEqual(errors,[])
})
