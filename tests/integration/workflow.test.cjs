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
// Forms live on a page or in a dialog. An open dialog comes last in the document.
const surface = page => page.locator('main, dialog[open]').last();
const field = (page, name) => surface(page).locator('[name='+name+']');
const submit = page => surface(page).locator('button[type=submit]').click();

async function account(page, action, values) {
  const form = page.locator('form[data-action='+action+']');
  for (const [key,value] of Object.entries(values)) {
    const input = form.locator('[name='+key+']');
    if (key === 'role') await input.selectOption(value);
    else await input.fill(value);
  }
  const saved = page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/account'));
  await form.locator('.formActions button').click();
  assert.equal((await saved).status(),200,action);
  if (action === 'login') await form.waitFor({state:'detached'});
}

async function newKpi(page, values) {
  await nav(page,'KPI 관리');
  await click(page,'새 KPI / 업무');
  await click(page,'새 KPI 과제 등록');
  for (const [key,value] of Object.entries(values)) await field(page,key).fill(value);
  await submit(page);
  await page.locator('#kpiTasks').waitFor();
}

// Tasks start on their KPI page.
async function newTask(page, no, values, check) {
  await nav(page,'KPI 관리');
  await click(page,'KPI별로 보기');
  await openKpi(page,no);
  await click(page,'하위 업무 추가');
  await page.locator('[name=kpi_no] option').nth(1).waitFor({state:'attached'});
  await check?.();
  for (const [key,value] of Object.entries(values)) await field(page,key).fill(value);
  await submit(page);
  await page.locator('.pageTitle').getByText(values.title,{exact:true}).waitFor();
}

const openKpi = (page, no) => page.locator('.kpiCard').filter({hasText:'#'+no}).getByText('KPI 상세').click();
const fact = (page, label) => page.locator('.factRow').filter({hasText:label}).locator('dd');

async function workspaceFixture(t, options = []) {
  const root = mkdtempSync(join(tmpdir(), 'deepflow-qa-'));
  const server = spawn(process.env.DFPY || 'python', [
    '-m','backend.run', '--workspace', '--no-browser',
    '--db', join(root,'qa.sqlite3'), '--backup-hour', '9', ...options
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
      errors.push(m.text()+' '+m.location().url);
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
  await newKpi(admin,{no:'14',area:'R1',title:'RF 전압 안정성',description:'전압 편차 원인 규명',assignee:'관리'});
  await admin.locator('main').getByText('전압 편차 원인 규명').waitFor();
  await newTask(admin,'14',{title:'전압 편차 분석'});
  await nav(admin,'전체 업무');
  await click(admin,'전압 편차 분석');
  await click(admin,'업무 정보 수정');
  await field(admin,'status').selectOption('진행 중');
  await field(admin,'assignee').fill('이');
  await submit(admin);
  await fact(admin,'주 담당자').filter({hasText:/^이$/}).waitFor();
  await click(admin,'계정');
  await click(admin,'새 사용자 등록');
  await account(admin,'create',{login:'lee',name:'이',role:'작성자',area:'R1',password});
  await admin.locator('[data-member]').filter({hasText:'lee'}).locator('summary').click();
  const membership = admin.locator('form[data-action=update]:visible');
  await membership.locator('[name=tasks]').check();
  await Promise.all([admin.waitForEvent('load'),membership.locator('.formActions button').click()]);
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
  await admin.locator('#approvedPanel').getByText('해당하는 확정 기록이 없어요.').waitFor();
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
  await click(analyst,'기록 작성');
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
  await click(analyst,'다시 시도');
  await flushDrafts(analyst);
  assert.match(await analyst.locator('#draftSaveStatus').innerText(),/DB 자동 저장 완료/);
  await analyst.evaluate(() => localStorage.clear());
  const other = await open(context);
  await click(other,'오늘 활동 이어쓰기');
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
  await click(other,'이 행 확정하기');
  await click(other,'확정하고 공개');
  await other.locator('#err').getByText(/다른 탭/).waitFor();
  await close(other);
  await click(other,'새 Daily 행 추가');
  await text(other).fill('두 번째 탭 메모');
  await flushDrafts(other);
  await other.evaluate(() => localStorage.setItem(draftPrefix+'broken','{'));
  await analyst.reload();
  await nav(analyst,'Daily');
  const rows = analyst.locator('.draftCard');
  await rows.nth(1).waitFor();
  assert.match(await analyst.locator('#draftSaveStatus').innerText(),/손상된 초안 1건/);
  assert.equal(await text(analyst).inputValue(),'두 번째 탭 메모');
  assert.equal(await rows.nth(1).locator('textarea').first().inputValue(),'전압 검증 1차');
  await rows.nth(1).locator('select[data-draft-task] option:checked').filter({hasText:'전압 편차 분석'}).waitFor({state:'attached'});
  await rows.nth(1).getByText('이 행 확정하기').click();
  let release;
  const gate = new Promise(resolve=>{release=resolve});
  await analyst.route('**/workspace-records',async route=>{
    await gate;
    await route.continue();
  },{times:1});
  const submitting = analyst.waitForRequest(r=>r.url().endsWith('/workspace-records'));
  await click(analyst,'확정하고 공개');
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
  await click(analyst,'새 Daily 행 추가');
  await rows.first().locator('select[data-draft-task]').selectOption({label:'전압 편차 분석'});
  await rows.first().getByText('이전 기록 재사용',{exact:true}).click();
  await analyst.locator('#previousFields input').first().check();
  await analyst.click('#applyPrevious');
  assert.equal(await text(analyst).inputValue(),'전압 검증 2차');
  await text(analyst).fill('재측정');
  await rows.first().locator('textarea').nth(1).fill('안정');
  await rows.first().getByRole('switch',{name:'분석 조건 입력'}).click();
  await click(analyst,'Recipe 비교');
  // An incomplete comparison stays a draft.
  await rows.first().getByText('이 행 확정하기').click();
  await rows.first().locator('[aria-invalid=true]').waitFor();
  for (const [name,value] of Object.entries({
    '호기 a':'E1','Recipe a':'A/B','Recipe b':'R,2','PM a':'PM1','Step a':'10, 15','Sensor a':'RF/Power'
  })) await rows.first().getByLabel(name,{exact:true}).fill(value);
  await rows.first().getByText('이 행 확정하기').click();
  await click(analyst,'확정하고 공개');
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
  await analyst.locator('main').getByText('업무 재개').waitFor();

  await nav(admin,'KPI 관리');
  await openKpi(admin,'14');
  await click(admin,'KPI 종료');
  await field(admin,'closure_summary').fill('검증 완료');
  await submit(admin);
  await admin.locator('main').getByText('KPI 재개').waitFor();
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
  await analyst.locator('#approvedPanel').getByText('해당하는 확정 기록이 없어요.').waitFor().catch(async error=>{
    console.error(await analyst.locator('#approvedPanel').innerText(),errors);
    throw error;
  });
  assert.equal(await analyst.locator('#approvedPanel').getByText('QA 원본 대조 완료').count(),0);
  await nav(admin,'분석 탐색');
  await admin.fill('#query','QA 원본 대조 완료');
  await imported.waitFor();
  await nav(admin,'KPI 관리');
  await openKpi(admin,'14');
  await admin.locator('main').getByText('KPI 재개').waitFor();
  await admin.locator('#kpiTasks').getByText('전압 편차 분석').click();
  await admin.locator('#taskRecords').getByText('전압 검증 2차').waitFor();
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

test('Daily copies my drafts and published work into one Excel cell', {timeout:45000}, async t=>{
  const {browser,open,errors}=await workspaceFixture(t)
  const p=await open(await browser.newContext())
  const password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await newKpi(p,{no:'14',area:'R1',title:'RF 분석'})
  await newTask(p,'14',{title:'RF 실험'})
  await nav(p,'Daily')
  await click(p,'새 Daily 행 추가')
  const row=p.locator('.draftCard').first()
  await row.locator('[data-draft-task]').selectOption({label:'RF 실험'})
  await row.locator('textarea').first().fill('첫 실험')
  await click(p,'이 행 확정하기')
  await click(p,'확정하고 공개')
  await p.locator('#approvedPanel').getByText('첫 실험').waitFor()
  await click(p,'새 Daily 행 추가')
  await row.locator('[data-draft-task]').selectOption({label:'RF 실험'})
  await row.locator('textarea').first().fill('둘째 "실험"\n<확인>\tA')
  await row.locator('textarea').nth(1).fill('정상')
  await p.evaluate(()=>{
    const saved=approvedRows.find(r=>r.body==='첫 실험')
    approvedRows.push({...saved,author:'다른 사람'}, {...saved,work_date:'2000-01-01'}, {...saved,origin:'Excel'})
    Object.defineProperty(navigator,'clipboard',{value:{async write([item]){
      const html=await (await item.getType('text/html')).text()
      const doc=new DOMParser().parseFromString(html,'text/html')
      window.copied={html,cells:doc.querySelectorAll('td').length,plain:await (await item.getType('text/plain')).text()}
    }}})
  })
  await click(p,'Excel 한 셀로 복사')
  await p.waitForFunction(()=>window.copied)
  const {html,cells,plain}=await p.evaluate(()=>window.copied)
  assert.equal(cells,1)
  assert.match(html,/&lt;확인&gt;/)
  assert.equal(plain,'"■ [KPI] RF 분석\n  ▶ [Task] RF 실험\n    - 둘째 ""실험""\n      <확인>  A\n      ↳ 결과: 정상\n    - 첫 실험"')
  await row.getByText('전체 화면 편집').click()
  await p.waitForFunction(()=>!dailyTaskStatus)
  await p.evaluate(()=>{window.copied=null})
  await click(p,'이 행만 Excel로 복사')
  await p.waitForFunction(()=>window.copied)
  assert.equal(await p.evaluate(()=>window.copied.plain),plain.replace('\n    - 첫 실험',''))
  await p.evaluate(()=>{navigator.clipboard.write=async()=>{throw new Error('denied')}})
  await click(p,'이 행만 Excel로 복사')
  assert.match(await p.locator('#dailyCopyText').inputValue(),/둘째 "실험"\n +<확인>/)
  assert.deepEqual(errors,[])
})

test('condition inheritance, Daily snapshots, search scope and trash', {timeout:60000}, async t=>{
  const {browser,open,errors}=await workspaceFixture(t)
  const p=await open(await browser.newContext({viewport:{width:1366,height:768}}))
  const password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await newKpi(p,{no:'14',area:'R1',title:'RF 분석',default_호기:'E1',default_설비명:'ETCH',default_PM:'PM1'})
  await newTask(p,'14',{title:'RF 실험',default_호기:'E2','default_Step':'10, 15'},
    ()=>p.locator('[name="default_호기"][placeholder="KPI · E1"]').waitFor())
  await nav(p,'Daily')
  await click(p,'새 Daily 행 추가')
  const row=p.locator('.draftCard').first()
  await row.locator('[data-draft-task]').selectOption({label:'RF 실험'})
  await row.locator('textarea').first().fill('분리 저장 검증')
  const cond=name=>row.getByLabel(name+' a',{exact:true})
  assert.equal(await cond('호기').inputValue(),'E2')
  assert.equal(await cond('설비명').inputValue(),'ETCH')
  assert.equal(await cond('PM').inputValue(),'PM1')
  await cond('호기').fill('E3')
  await click(p,'이 행 확정하기')
  await click(p,'확정하고 공개')
  await p.locator('#approvedPanel').getByText('분리 저장 검증').waitFor()
  await p.reload()
  await nav(p,'전체 업무')
  await click(p,'RF 실험')
  await click(p,'업무 정보 수정')
  await field(p,'default_호기').fill('E4')
  await field(p,'default_설비명').fill('ETCH-42')
  await submit(p)
  await p.locator('.conditionSummary').getByText('E4',{exact:true}).waitFor()
  await nav(p,'분석 탐색')
  const unit=p.locator('.searchPanel').getByLabel('호기',{exact:true})
  const basis=p.getByLabel('검색 기준')
  const panel=p.locator('#approvedPanel')
  const equipment=p.locator('.searchPanel').getByLabel('설비명',{exact:true})
  await equipment.fill('tch-4')
  await p.locator('#relatedDefaults').getByText('ETCH-42',{exact:true}).waitFor()
  await panel.getByText('해당하는 확정 기록이 없어요.').waitFor()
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
  await newTask(p,'14',{title:'홈 설비 확인',default_설비명:'ETCH-55',assignee:''})
  await nav(p,'전체 업무')
  await click(p,'홈 설비 확인')
  await click(p,'업무 정보 수정')
  await field(p,'status').selectOption('진행 중')
  await field(p,'assignee').fill('관리')
  await submit(p)
  await fact(p,'주 담당자').filter({hasText:/^관리$/}).waitFor()
  await p.reload()
  await p.fill('#query','ETCH-55')
  await p.press('#query','Enter')
  await p.locator('.searchPanel').waitFor()
  await p.locator('#relatedDefaults').getByText('ETCH-55',{exact:true}).waitFor()
  await panel.getByText('해당하는 확정 기록이 없어요.').waitFor()
  await p.reload()
  await p.locator('#homeWork .line').filter({hasText:'홈 설비 확인'}).getByText('기록 작성').click()
  await row.locator('.dailyConditions').filter({hasText:'ETCH-55'}).waitFor()
  await row.locator('textarea').first().fill('홈에서 설비 자동 적용')
  await click(p,'이 행 확정하기')
  await click(p,'확정하고 공개')
  await panel.getByText('홈에서 설비 자동 적용').waitFor()
  await p.reload()
  await nav(p,'분석 탐색')
  await equipment.fill('ch-5')
  await panel.getByText('홈에서 설비 자동 적용').waitFor()
  assert.equal(await panel.getByText('분리 저장 검증').count(),0)
  await equipment.fill('')
  await nav(p,'KPI 관리')
  await openKpi(p,'14')
  await click(p,'KPI 삭제')
  await click(p,'휴지통으로 이동')
  await p.locator('#kpiRegistry').getByText('등록된 KPI가 없어요.').waitFor()
  await click(p,'새 KPI / 업무')
  await click(p,'휴지통')
  await click(p,'복원')
  await openKpi(p,'14')
  await p.locator('#kpiTasks').getByText('RF 실험',{exact:true}).click()
  await click(p,'업무 삭제')
  await click(p,'휴지통으로 이동')
  await nav(p,'KPI 관리')
  await p.locator('.taskCard').filter({hasText:'홈 설비 확인'}).waitFor()
  assert.equal(await p.locator('.taskCard').filter({hasText:'RF 실험'}).count(),0)
  await nav(p,'분석 탐색')
  await basis.selectOption('activity')
  await unit.fill('E3')
  await panel.getByText('분리 저장 검증').waitFor()
  await nav(p,'KPI 관리')
  await click(p,'새 KPI / 업무')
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
  await newKpi(p,{no:'30',area:'R1',title:'일정 관리'})
  for(const [title,start_on,expected_end_on] of [['A','',''],['B','2026-11-15','2026-11-23'],['C','2026-11-12','2026-11-27']])
    await newTask(p,'30',{title,start_on,expected_end_on})
  await nav(p,'KPI 관리')
  await click(p,'합쳐서 보기')
  await p.locator('.taskCard').nth(2).waitFor()
  const orders={start_on:'CBA','-start_on':'BCA',expected_end_on:'BCA','-expected_end_on':'CBA'}
  for(const [sort,expect] of Object.entries(orders)){
    await p.selectOption('#kpiTaskSort',sort)
    assert.equal((await p.locator('.taskTitle').allTextContents()).join(''),expect)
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
  await fact(p,'예상 종료일').filter({hasText:'2026-12-10'}).waitFor()
  await nav(p,'전체 업무')
  await p.locator('#workspaceTasks .name').nth(2).waitFor()
  // The list keeps its sorting after a visit to the detail page.
  assert.equal((await p.locator('#workspaceTasks .name').allTextContents()).join(''),'ACB')
  assert.deepEqual(errors,[])
})

test('KPI registered with first tasks, shared filters, period history and the full editor', {timeout:60000}, async t=>{
  const {browser,open,errors,url}=await workspaceFixture(t)
  const p=await open(await browser.newContext())
  const password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await nav(p,'KPI 관리')
  await click(p,'새 KPI / 업무')
  await click(p,'새 KPI 과제 등록')
  for(const [key,v] of Object.entries({no:'41',area:'R1',title:'초기 업무 등록',default_호기:'E1'})) await field(p,key).fill(v)
  const first=p.locator('[data-first=title]')
  await first.fill('같은 이름')
  await click(p,'업무 행 추가')
  await first.nth(1).fill('같은 이름')
  // Adding a row must not submit the form.
  assert.equal(await p.evaluate(()=>workspaceApi.kpis().then(rows=>rows.length)),0)
  await submit(p)
  // The entire registration rolls back. Both rows remain available for correction.
  await p.locator('#createError').filter({hasText:'이미 같은 이름'}).waitFor()
  assert.equal(await first.count(),2)
  assert.equal(await p.evaluate(()=>workspaceApi.kpis().then(rows=>rows.length)),0)
  await first.nth(1).fill('두 번째 업무')
  await submit(p)
  await p.locator('#kpiTasks').getByText('두 번째 업무').waitFor()
  assert.equal(await p.locator('#kpiTasks .taskLine').count(),2)

  await nav(p,'KPI 관리')
  await p.locator('.taskCard').nth(1).waitFor()
  await p.fill('#boardQuery','두 번째')
  assert.equal(await p.locator('.taskCard').count(),1)
  await click(p,'KPI 계층 표')
  assert.equal(await p.locator('.treeTable tbody tr').count(),2)
  await p.fill('#boardQuery','')
  await p.locator('.treeTable').getByText('같은 이름').click()
  await click(p,'이 업무에 활동 추가')
  await click(p,'전체 화면 편집')
  const editor=p.locator('.editor')
  await editor.getByLabel('호기 a',{exact:true}).waitFor()
  assert.equal(await editor.getByLabel('호기 a',{exact:true}).inputValue(),'E1')
  await editor.locator('textarea').first().fill('첫 줄')
  await editor.locator('textarea').first().press('End')
  await editor.locator('textarea').first().press('Enter')
  await p.keyboard.type('둘째 줄 <b>')
  // Turning conditions off keeps the typed values until the row is published.
  await editor.getByLabel('호기 a',{exact:true}).fill('E7')
  const conditions=editor.getByRole('switch',{name:'분석 조건 입력'})
  await conditions.click()
  await conditions.click()
  assert.equal(await editor.getByLabel('호기 a',{exact:true}).inputValue(),'E7')
  await editor.locator('textarea').first().press('Control+Enter')
  await click(p,'확정하고 공개')
  const card=p.locator('.recordCard').filter({hasText:'둘째 줄 <b>'})
  await card.waitFor()
  await p.goto(url+'#history')
  await p.reload()
  await nav(p,'기간별 이력')
  await p.locator('#periodRecords').getByText('둘째 줄 <b>').waitFor()
  await click(p,'KPI별 보기')
  await p.locator('#periodRecords h2').getByText('#41').waitFor()
  await click(p,'직접 지정')
  await p.getByLabel('시작일').fill('2020-01-01')
  await p.getByLabel('종료일').fill('2020-01-31')
  await p.locator('#periodRecords').getByText('이 기간에 확정된 기록이 없어요.').waitFor()
  await p.goto(url.replace('workspace','account'))
  await p.locator('aside').getByText('전체 업무').click()
  await p.locator('#workspaceTasks .name').nth(1).waitFor()
  // Excel export stays off unless the server was started with the option.
  await nav(p,'기간별 이력')
  assert.equal(await p.getByText('Excel 내보내기').count(),0)
  assert.equal(await p.evaluate(()=>workspaceApi.exportFile({kind:'kpi',no:'41'}).then(r=>r.status)),403)
  // Only the deliberate duplicate and the blocked export were refused.
  assert.equal(errors.length,2)
  assert.match(errors[0],/400.*kpis$/)
  assert.match(errors[1],/403.*export$/)
})

test('several comparison targets, co-participants, text blocks and Excel export', {timeout:60000}, async t=>{
  const {browser,open,errors,url}=await workspaceFixture(t,['--allow-export'])
  const p=await open(await browser.newContext({acceptDownloads:true}))
  const password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await p.locator('#homeMetrics').getByText('Excel 이관 검토 대기').waitFor()
  await p.goto(url.replace('workspace','account'))
  for(const [login,name,area] of [['lee','이','R1'],['kim','김','R2']]){
    await click(p,'새 사용자 등록')
    await account(p,'create',{login,name,role:'작성자',area,password})
    await p.locator('[data-member]').filter({hasText:login}).waitFor()
  }
  await p.goto(url)
  await newKpi(p,{no:'41',area:'R1',title:'다중 비교',default_호기:'E1'})
  await click(p,'하위 업무 추가')
  await field(p,'title').fill('세 호기 비교')
  await p.locator('#memberOptions').getByText('이',{exact:true}).click()
  assert.equal(await p.locator('#memberOptions label').count(),1)
  await submit(p)
  await fact(p,'업무 참여자').filter({hasText:'관리, 이'}).waitFor()

  await click(p,'이 업무에 활동 추가')
  await click(p,'전체 화면 편집')
  const editor=p.locator('.editor'), body=editor.locator('textarea').first()
  // A late task list must not take the focus from someone who is already typing.
  await click(p,'Daily로 돌아가기')
  await p.route('**/kpis',async route=>{
    await new Promise(done=>setTimeout(done,400))
    await route.continue()
  },{times:1})
  const late=p.waitForResponse('**/kpis')
  await click(p,'전체 화면 편집')
  await body.focus()
  await late
  await p.locator('.crumbs').getByText('#41').waitFor()
  assert.ok(await body.evaluate(field=>field===document.activeElement))
  const cell=name=>editor.getByLabel(name,{exact:true})
  await body.fill('=합계 확인')
  await body.press('Enter')
  await p.keyboard.type('/fab')
  assert.equal(await p.locator('#blockMenu').count(),0)
  await body.press('Enter')
  await p.keyboard.type('/')
  await p.locator('#blockMenu').waitFor()
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  await p.keyboard.type('전극 점검')
  assert.equal(await body.inputValue(),'=합계 확인\n/fab\n- 전극 점검')
  await editor.locator('.blockBar').getByText('체크리스트').click()
  await p.keyboard.type('재측정')
  assert.match(await body.inputValue(),/점검\n□ 재측정$/)

  await click(p,'호기 비교')
  await cell('호기 b').fill('E2')
  await click(p,'비교 대상 추가')
  // A copied target is not a comparison until a value differs.
  await editor.locator('[data-condition-state="2"]').getByText('대상 B와 같습니다.').waitFor()
  await click(p,'확정(발행) · 영역 공개')
  await editor.locator('#dailyError').waitFor()
  await cell('호기 c').fill('E3')
  await click(p,'비교 대상 추가')
  await cell('호기 d').fill('E4')
  await p.getByRole('button',{name:'대상 C 삭제'}).or(p.locator('[title="대상 C 삭제"]')).first().click()
  assert.equal(await cell('호기 c').inputValue(),'E4')
  await p.evaluate(()=>navigator.locks.request(draftPrefix,()=>{}))
  await p.reload()
  await nav(p,'임시 저장')
  await p.locator('main').getByText('E1 / E2 / E4',{exact:false}).first().waitFor()
  await nav(p,'Daily')
  await click(p,'이 행 확정하기')
  await click(p,'확정하고 공개')
  await p.locator('.recordCard').getByText('A · E1 / B · E2 / C · E4',{exact:false}).waitFor()

  await nav(p,'기간별 이력')
  await p.getByLabel('기록 범위').selectOption('author')
  await p.locator('#periodRecords').getByText('분석 조건 비교 (대상 3개)').waitFor()
  const [file]=await Promise.all([p.waitForEvent('download'),click(p,'Excel 내보내기')])
  assert.match(file.suggestedFilename(),/^DeepFlow_.*\.xlsx$/)
  const row=execFileSync(process.env.DFPY || 'python',['-c',
    'import sys,json,openpyxl; r=list(openpyxl.load_workbook(open(sys.argv[1],"rb")).active.values); print(json.dumps([len(r),dict(zip(r[0],map(str,r[1])))]))',
    await file.path()],{cwd:join(__dirname,'../..'),windowsHide:true,encoding:'utf8'})
  const [count,values]=JSON.parse(row)
  assert.equal(count,2)
  assert.equal(values['호기'],'E1 / E2 / E4')
  assert.match(values['수행 내용'],/^=합계 확인\n/)

  await nav(p,'KPI 관리')
  await p.locator('.taskCard').getByText('활동 1',{exact:false}).waitFor()
  const other=await open(await browser.newContext())
  await account(other,'login',{login:'lee',password})
  await account(other,'password',{current:password,password:password+'x',confirm:password+'x'})
  await account(other,'login',{login:'lee',password:password+'x'})
  await nav(other,'전체 업무')
  await click(other,'세 호기 비교')
  // The co-participant can edit the task but has no export button.
  await click(other,'업무 정보 수정')
  await close(other)
  await nav(other,'기간별 이력')
  await other.getByLabel('기록 범위').selectOption('author')
  await other.locator('#periodRecords').getByText('이 기간에 확정된 기록이 없어요.').waitFor()
  assert.equal(await other.getByText('Excel 내보내기').count(),0)
  assert.deepEqual(errors,[])
})

test('personal KPI drafts, evidence, comparison controls and saved records', {timeout:60000}, async t=>{
  const {browser,open,errors}=await workspaceFixture(t)
  const p=await open(await browser.newContext())
  const password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await nav(p,'KPI 관리')
  await click(p,'새 KPI / 업무')
  await click(p,'새 KPI 과제 등록')
  for(const [key,value] of Object.entries({no:'71',title:'검증 프로젝트',area:'R1',default_호기:'E1'})) await field(p,key).fill(value)
  await click(p,'중복 확인')
  await p.getByText('열람 범위에 같은 번호가 없습니다.').waitFor()
  await p.locator('[data-first=title]').fill('초기 작업')
  await p.locator('[data-first=assignee]').fill('관리')
  await p.locator('[data-first=status]').selectOption('진행 중')
  const attach=async name=>{
    await p.locator('main input[type=file]').first().setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from('sample')})
    await p.getByText(name,{exact:true}).first().waitFor()
  }
  await attach('input.txt')
  await p.locator('.editorBar').getByText('임시 저장').click()
  await p.getByText('KPI 초안을 임시 저장했어요.').waitFor()
  await p.reload()
  await nav(p,'임시 저장')
  await click(p,'KPI 등록 초안 (1)')
  await click(p,'이어서 작성')
  assert.equal(await field(p,'default_호기').inputValue(),'E1')
  assert.equal(await p.locator('[data-first=status]').inputValue(),'진행 중')
  await submit(p)
  const downloadButton=p.locator('[data-evidence] button').filter({hasText:'input.txt'})
  await downloadButton.waitFor()
  const [download]=await Promise.all([p.waitForEvent('download'),downloadButton.click()])
  assert.equal(require('fs').readFileSync(await download.path(),'utf8'),'sample')
  await p.getByRole('button',{name:'KPI 즐겨찾기 추가'}).click()
  await p.getByRole('button',{name:'KPI 즐겨찾기 해제'}).waitFor()
  await click(p,'초기 작업')
  await attach('task.txt')
  await click(p,'이 업무에 활동 추가')
  await click(p,'전체 화면 편집')
  await click(p,'호기 비교')
  await p.getByLabel('호기 b',{exact:true}).fill('E2')
  await click(p,'+5개 일괄 추가')
  assert.equal(await p.locator('.conditionTable tbody tr').count(),7)
  await p.locator('[title="대상 A 복제"]').click()
  assert.equal(await p.getByLabel('호기 h',{exact:true}).inputValue(),'E1')
  await click(p,'단일 분석')
  await p.locator('.entry textarea').first().fill('대상 검증')
  await attach('activity.txt')
  await click(p,'확정(발행) · 영역 공개')
  await click(p,'확정하고 공개')
  await nav(p,'분석 탐색')
  await click(p,'최근 7일')
  await click(p,'동일 업무별 묶기')
  await p.locator('details .recordChoice').waitFor()
  await p.getByRole('button',{name:'활동 즐겨찾기 추가'}).click()
  await p.getByRole('button',{name:'활동 즐겨찾기 해제'}).waitFor()
  await p.reload()
  await nav(p,'즐겨찾기')
  await click(p,'분석 활동 (1)')
  await click(p,'초기 작업')
  await dialog(p).getByText('activity.txt').waitFor()
  await close(p)
  await click(p,'KPI 과제 (1)')
  await click(p,'검증 프로젝트')
  await p.locator('#kpiTasks').waitFor()
  await nav(p,'임시 저장')
  await p.getByText('KPI 등록 초안 (0)').waitFor()
  await newKpi(p,{no:'71',quarter:'2026Q4',title:'새 분기',area:'R2'})
  await p.getByText('동일 번호 이력 1건').waitFor()
  await nav(p,'전체 업무')
  await p.getByLabel('업무 영역 선택').selectOption({label:'R2'})
  await p.getByText('업무 목록 · 0건').waitFor()
  await p.getByLabel('업무 영역 선택').selectOption({label:'R1'})
  await p.locator('#workspaceTasks').getByText('초기 작업').waitFor()
  await click(p,'시스템 관리')
  await p.locator('#references').waitFor({state:'attached'})
  await p.getByRole('button',{name:'임시 기준정보'}).click()
  await p.locator('#references td').getByText('E1',{exact:true}).first().waitFor()
  assert.deepEqual(errors,[])
})

test('review queue applies only explicitly verified rows', {timeout:40000}, async t=>{
  const {browser,open,errors,url}=await workspaceFixture(t)
  const review=await open(await browser.newContext())
  const password=randomUUID()
  await account(review,'setup',{login:'admin',name:'관리',password,confirm:password})
  await review.locator('#homeWork').waitFor()
  await review.goto(new URL('.',url).href)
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

  await click(review,'검토 완료 목록에 추가')
  await review.getByText('검토 완료 1건').waitFor()
  review.once('dialog',d=>d.accept())
  await click(review,'검토 완료 일괄 반영')
  await review.locator('#counts').filter({hasText:'신규 1'}).waitFor()
  await review.fill('#reason','조건 확인')
  await click(review,'보류')
  await review.locator('#counts').filter({hasText:'보류 1'}).waitFor()
  await review.locator('#filter').selectOption({label:'보류'})
  await review.locator('#holdFilter').selectOption('조건 확인')
  assert.equal(await review.locator('#list button').count(),1)
  assert.deepEqual(errors,[])
})

test('general work, conflict resolution and weekly summary', {timeout:60000}, async t=>{
  const {browser,open,errors}=await workspaceFixture(t)
  const ctx=await browser.newContext(), p=await open(ctx), password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await nav(p,'전체 업무')
  await click(p,'일반 업무 등록')
  await field(p,'area').fill('R1')
  await field(p,'title').fill('정기 점검')
  await submit(p)
  await click(p,'이 업무에 활동 추가')
  await click(p,'전체 화면 편집')
  const text=page=>page.locator('.activityFields textarea').first()
  await click(p,'추세 분석')
  await click(p,'상관 분석')
  await text(p).fill('첫 번째 기록')
  const flush=page=>page.evaluate(()=>navigator.locks.request(draftPrefix,()=>{}))
  await flush(p)
  const other=await open(ctx)
  await nav(other,'Daily')
  await text(other).fill('서버 수정본')
  await flush(other)
  await text(p).fill('두 번째 기록')
  await click(p,'충돌 확인')
  await dialog(p).getByText('서버 수정본').waitFor()
  await dialog(p).locator('[data-merge=what]').fill('합친 점검 결과')
  await click(p,'병합 저장')
  await text(p).waitFor()
  await click(p,'이 행 확정하기')
  await click(p,'확정하고 공개')
  await p.locator('.recordCard').getByText('합친 점검 결과').waitFor()
  await nav(p,'기간별 이력')
  await click(p,'주간보고서')
  await dialog(p).getByText('합친 점검 결과').waitFor()
  await close(p)
  assert.equal(await p.evaluate(()=>workspaceApi.kpis().then(rows=>rows.length)),0)
  await nav(p,'Daily')
  await p.locator('.recordCard .name').click()
  await dialog(p).getByText('추세 분석, 상관 분석').waitFor()
  await click(p,'수정')
  const id=await p.evaluate(()=>-approvedRows[0].activity_id)
  await other.evaluate(id=>workspaceApi.revise(id,1,'수정됨','','검증').then(r=>r.json()),id)
  await p.fill('#revisionBody','로컬 수정')
  await p.fill('#revisionReason','통합 검토')
  await click(p,'수정본 확정하기')
  await p.locator('.revisionDiff').getByText('수정됨').waitFor()
  assert.equal(await p.inputValue('#revisionBody'),'로컬 수정')
  await p.fill('#revisionBody','최종 병합')
  await p.locator('.revisionDiff input').check()
  await click(p,'병합한 수정본 저장')
  await dialog(p).getByText('최종 병합').waitFor()
  assert.equal(errors.length,1)
  assert.match(errors[0],/409.*workspace-revise/)
})

test('input sheet, evidence series and official name matching', {timeout:60000}, async t=>{
  const {browser,open,errors,url}=await workspaceFixture(t)
  const p=await open(await browser.newContext()),password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await nav(p,'KPI 관리')
  await click(p,'새 KPI / 업무')
  await click(p,'새 KPI 과제 등록')
  for(const [key,v] of Object.entries({no:'77',title:'유지',area:'R1'})) await field(p,key).fill(v)
  const buffer=execFileSync(process.env.DFPY || 'python',['-c',
    'from openpyxl import Workbook;import io,sys;w=Workbook();w.active.append(["호기","E1"]);w.active.append(["KPI 제목","다른 제목"]);s=io.BytesIO();w.save(s);sys.stdout.buffer.write(s.getvalue())'])
  const file={name:'sample.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer}
  await p.locator('#createForm input[type=file]').setInputFiles(file)
  await click(p,'조건 미리보기')
  await dialog(p).getByText(/호기 · Sheet!B1/).click()
  await click(p,'선택한 값 적용')
  assert.equal(await field(p,'default_호기').inputValue(),'E1')
  assert.equal(await field(p,'title').inputValue(),'유지')
  await p.locator('[data-first=title]').fill('호기 비교')
  await submit(p)
  const panel=p.locator('[data-evidence]')
  await panel.getByText(/Input Sheet.*v1/).waitFor()
  await panel.locator('input[type=file]').setInputFiles(file)
  await p.locator('#fileSeries').selectOption({index:1})
  await p.click('#applySeries')
  await panel.getByText(/Input Sheet.*v2/).waitFor()
  await panel.locator('select').selectOption({label:'최종보고서'})
  await panel.locator('input[type=file]').setInputFiles(file)
  await p.click('#applySeries')
  await panel.getByText(/최종보고서.*v1/).waitFor()
  await click(p,'호기 비교')
  await click(p,'이 업무에 활동 추가')
  await p.locator('.activityFields textarea').first().fill('진단')
  await click(p,'이 행 확정하기')
  await click(p,'확정하고 공개')
  await p.locator('.recordCard').waitFor()
  await p.goto(url.replace('workspace','account'))
  await p.locator('#references').waitFor({state:'attached'})
  await p.getByRole('button',{name:'임시 기준정보'}).click()
  const tr=p.locator('#references tr').filter({hasText:'E1'}).first()
  await tr.locator('input').fill('설비01')
  await tr.locator('button').click()
  await tr.getByText('연결됨').waitFor()
  await p.goto(url)
  const hits=await p.evaluate(()=>workspaceApi.historyPage({unit:'설비01'}))
  assert.equal(hits.total,1)
  assert.equal(hits.rows[0].conditions['호기'],'E1')
  assert.deepEqual(errors,[])
})

test('deadline, discussion, scheduled inbox and KPI chart', {timeout:60000}, async t=>{
  const {browser,open,errors}=await workspaceFixture(t)
  const p=await open(await browser.newContext()), password=randomUUID()
  await account(p,'setup',{login:'admin',name:'관리',password,confirm:password})
  await newKpi(p,{no:'84',area:'R1',title:'검사'})
  await newTask(p,'84',{title:'시험',assignee:'관리',expected_end_on:'2020-01-01'})
  await p.getByLabel('댓글 내용').fill('검토 부탁드립니다')
  await click(p,'댓글 등록')
  await p.locator('[data-discussion] article').getByText('검토 부탁드립니다').waitFor()
  await p.reload()
  const inbox=p.locator('#teamInbox')
  await inbox.getByText(/일 지연/).waitFor()
  await click(p,'주간보고서 예약')
  await p.selectOption('#deliveryHour','0')
  await click(p,'예약 저장')
  await inbox.getByText(/새 도착/).click()
  await dialog(p).getByText('주간보고서',{exact:true}).waitFor()
  await close(p)
  await click(p,'매주 월요일 0시 수신')
  await p.selectOption('#deliveryHour','')
  await click(p,'예약 저장')
  await inbox.getByText('주간보고서 예약').waitFor()
  await inbox.getByText(/일 지연/).click()
  await p.locator('[data-discussion] article').getByText('검토 부탁드립니다').waitFor()
  await nav(p,'KPI 관리')
  await click(p,'KPI별로 보기')
  await openKpi(p,'84')
  await p.locator('[data-trend]').getByText('0% (0/1)').waitFor()
  assert.deepEqual(errors,[])
})

test('shared knowledge, monthly calendar and leader workload', {timeout:60000}, async t=>{
  const {browser,open,errors}=await workspaceFixture(t)
  const p=await open(await browser.newContext({viewport:{width:1440,height:960}})),password=randomUUID()
  await account(p,'setup',{login:'admin',name:'이유진',password,confirm:password})
  await p.waitForSelector('#homeWork h2')
  const shot=async name=>{
    await p.evaluate(()=>document.fonts.ready)
    await p.locator('#toast').waitFor({state:'hidden'})
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    if(process.env.DF_SCREENSHOTS) await p.screenshot({path:join(process.env.DF_SCREENSHOTS,name+'.png'),fullPage:true})
  }
  const month=await p.evaluate(async()=>{
    const plans=[
      ['식각 균일도 개선','챔버별 산포 비교','RF 출력 추세 분석','공정 조건 재현성 확인'],
      ['박막 두께 편차 감소','웨이퍼 두께 맵 비교','온도별 증착률 분석','측정 데이터 정합성 점검'],
      ['설비 가동률 향상','비가동 원인 분류','알람 이력 분석','정기 점검 계획 수립']
    ]
    for(const [i,[title,...items]] of plans.entries()){
      const resp=await workspaceApi.create(false,{no:String(101+i),area:['ETCH','CVD','설비'][i],title,assignee:'이유진',
        due_on:day(today,i*5-1),defaults:{'호기':'EQ-0'+(i+1)},first_tasks:items.map((task,j)=>({
          title:task,assignee:['이유진','박지민','김도윤','최민서'][(i+j)%4],
          status:['진행 중','진행 중','미착수'][j],expected_end_on:day(today,i*4+j-3),start_on:day(today,i*4+j-12)
        }))})
      if(!resp.ok) throw Error(await resp.text())
    }
    const tasks=await workspaceApi.tasks()
    for(const [i,title] of ['챔버별 산포 비교','온도별 증착률 분석','알람 이력 분석'].entries()){
      const task=tasks.find(t=>t.title===title)
      const resp=await workspaceApi.manage('workspace-records',[{draft_id:'case-'+i,task_id:task.id,task:title,body:title+' 분석 완료',
        work_date:day(today,-i),conditions:{'호기':'EQ-0'+(i+1)}}])
      if(!resp.ok) throw Error(await resp.text())
      if(i){
        const record=(await workspaceApi.history(day(today,-i))).find(r=>r.task_id===task.id)
        await teamRequest('knowledge-save',{source:record.activity_id,source_version:1,version:0,
          title:i===1?'증착 온도 안정화 시간 조정':'정비 직후 반복 알람 해소',tags:i===1?'온도, 균일도':'설비, 알람',
          cause:i===1?'초기 온도 변동':'센서 초기화 시점 차이',solution:i===1?'안정화 구간을 분리해 증착률을 다시 비교합니다.':'센서 초기화 이후의 알람만 따로 분류해 점검합니다.'})
        await teamRequest('task-management',{id:task.id,revision:task.revision,status:'완료',assignee:task.assignee,completion:'검토 완료'})
      }
    }
    return today.slice(0,7)
  })
  await nav(p,'업무 캘린더')
  await p.locator('#dayAgenda').getByText('챔버별 산포 비교',{exact:true}).waitFor()
  await shot('calendar')
  await p.getByTitle('이전 달',{exact:true}).click()
  await p.waitForFunction(m=>document.querySelector('.monthBar input').value!==m,month)
  await click(p,'오늘')
  await p.locator('#dayAgenda').getByText('챔버별 산포 비교',{exact:true}).click()
  await click(p,'지식 등록·수정')
  await field(p,'title').fill('챔버 간 식각 편차 개선')
  await field(p,'cause').fill('세정 이후 챔버별 안정화 시간 차이')
  await field(p,'solution').fill('세정 이력을 대조하고 같은 안정화 구간의 산포를 비교합니다.')
  await field(p,'tags').fill('식각, 균일도')
  await click(p,'사례 저장')
  await p.locator('#caseResults').getByText('챔버 간 식각 편차 개선').waitFor()
  await nav(p,'분석 지식 라이브러리')
  await p.locator('.knowledgeGrid article').nth(2).waitFor()
  await shot('library')
  await p.getByLabel('지식 검색').fill('세정 이후')
  assert.equal(await p.locator('.knowledgeGrid article').count(),1)
  await click(p,'사례 보기')
  await click(p,'사례 수정')
  await field(p,'cause').fill('세정 이후 안정화 시간 차이')
  await click(p,'사례 저장')
  await p.locator('#caseResults').getByText('챔버 간 식각 편차 개선').waitFor()
  await nav(p,'팀장 대시보드')
  await p.locator('.workRow').first().waitFor()
  await shot('leader')
  await p.locator('.workRow').filter({hasText:'이유진'}).click()
  await dialog(p).locator('.agendaItem').first().click()
  await p.waitForSelector('[data-discussion]')
  if(process.env.DF_ARCHIVE && process.env.DF_SCREENSHOTS){
    const capture=async(name,ready)=>{
      await p.locator(ready).first().waitFor()
      // Keep sticky action bars below the form in full-page archive captures.
      await p.setViewportSize({width:1440,height:960})
      const height=await p.evaluate(()=>document.documentElement.scrollHeight)
      if(height>960) await p.setViewportSize({width:1440,height})
      await p.evaluate(()=>{window.scrollTo(0,0);document.activeElement.blur()})
      await p.mouse.move(0,0)
      await shot(name)
    }
    await capture('task','[data-discussion]')
    await nav(p,'홈')
    await capture('home','#homeWork h2')
    await nav(p,'KPI 관리')
    await p.locator('.taskCard').first().waitFor()
    await click(p,'KPI별로 보기')
    await capture('kpi','.kpiCard')
    await p.locator('.kpiCard .link').first().click()
    await capture('project','#kpiTasks .name')
    await nav(p,'전체 업무')
    await capture('tasks','#workspaceTasks .name')
    await nav(p,'분석 탐색')
    await capture('search','.recordChoice')
    const picks=p.locator('.recordChoice input')
    await picks.nth(0).check()
    await picks.nth(1).check()
    await p.click('#compareRecords')
    await capture('compare','.liveCompare')
    await close(p)
    await nav(p,'기간별 이력')
    await capture('history','#periodRecords')
    await nav(p,'Daily')
    await click(p,'새 Daily 행 추가')
    const row=p.locator('.draftCard').first()
    await row.locator('[data-draft-task]').selectOption({label:'챔버별 산포 비교'})
    await row.locator('textarea').first().fill('챔버 세정 전후의 RF 출력과 식각 균일도를 비교했습니다.')
    await row.locator('textarea').nth(1).fill('세정 직후 산포가 커졌고 안정화 구간에서는 편차가 줄었습니다.')
    await row.getByLabel('계획 처리').selectOption('1')
    await row.getByLabel('새 계획').fill('동일 Recipe에서 안정화 시간별 산포 재확인')
    await capture('daily','#approvedPanel .recordCard')
    await row.getByText('전체 화면 편집').click()
    await p.waitForFunction(()=>!dailyTaskStatus)
    await capture('editor','.editorBar')
    await nav(p,'임시 저장')
    await capture('drafts','#draftRows')
    await nav(p,'설정')
    // The settings view displays the local test machine's absolute backup path.
    const location=p.getByText(/^저장 위치/).last()
    await location.waitFor()
    await location.evaluate(el=>{el.textContent='저장 위치 · D:\\DeepFlow\\sample.sqlite3.backups'})
    await capture('settings','#backupList .note')
    const sample=execFileSync(process.env.DFPY || 'python',['-c',
      'import sys; from backend.migration import demo; sys.stdout.buffer.write(demo.sample(combined=True)[0])'],
      {cwd:join(__dirname,'../..'),windowsHide:true})
    await p.goto(new URL('./?from=workspace',p.url()).href)
    await p.setInputFiles('input[name=daily]',{name:'sample.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:sample})
    await p.click('#submit')
    await p.locator('#f_title').waitFor()
    await p.evaluate(()=>document.fonts.ready)
    await p.screenshot({path:join(process.env.DF_SCREENSHOTS,'import.png'),fullPage:true})
  }
  assert.deepEqual(errors,[])
})
