// Run with node --test tests/workflow.test.cjs (Playwright and Chromium required).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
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

test('admin and analyst workflow, concurrent drafts and recovery', {timeout:90000}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'deepflow-qa-'));
  const server = spawn(process.env.DFPY || 'python', [
    join(__dirname,'../src/dailyImporter/run.py'), '--workspace', '--no-browser',
    '--db', join(root,'qa.sqlite3')
  ], {windowsHide:true, stdio:['ignore','pipe','inherit']});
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
  async function open(context) {
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type()==='error') errors.push(m.text()); });
    await page.goto(url);
    return page;
  }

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

  const context = await browser.newContext();
  const analyst = await open(context);
  await account(analyst,'login',{login:'lee',password});
  await account(analyst,'password',{current:password,password:changed,confirm:changed});
  await account(analyst,'login',{login:'lee',password:changed});
  await click(analyst,'Daily 작성');
  const other = await open(context);
  await click(other,'이어서 작성');
  const text = page => page.locator('.entry textarea').first();
  await text(analyst).fill('전압 검증 1차');
  await text(other).fill('이전 버전 수정');
  assert.match(await other.locator('#draftSaveStatus').innerText(),/다른 탭/);
  await click(other,'행 저장');
  await click(other,'저장 확정');
  await other.locator('#err').getByText(/다른 탭/).waitFor();
  await close(other);
  await click(other,'기록 추가');
  await text(other).fill('두 번째 탭 메모');
  await analyst.reload();
  await nav(analyst,'Daily');
  const rows = analyst.locator('.entry tbody tr');
  await rows.nth(1).waitFor();
  assert.equal(await text(analyst).inputValue(),'두 번째 탭 메모');
  assert.equal(await rows.nth(1).locator('textarea').first().inputValue(),'전압 검증 1차');
  await rows.nth(1).locator('select[data-draft-task] option:checked').filter({hasText:'전압 편차 분석'}).waitFor({state:'attached'});
  await rows.nth(1).getByText('행 저장').click();
  await click(analyst,'저장 확정');
  await analyst.locator('#approvedPanel').getByText('전압 편차 분석',{exact:true}).click();
  await click(analyst,'수정');
  await analyst.fill('#revisionBody','전압 검증 2차');
  await analyst.fill('#revisionReason','회차 정정');
  await submit(analyst);
  await dialog(analyst).getByText('전압 검증 2차').waitFor();
  await close(analyst);
  await nav(analyst,'분석 탐색');
  await analyst.fill('#query','전압 검증 2차');
  await analyst.locator('#approvedPanel').getByText('전압 검증 2차').waitFor();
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
  await click(admin,'지금 백업');
  await click(admin,'검증 및 미리보기');
  await admin.fill('#restoreWord','복구');
  await click(admin,'이 시점으로 복구');
  await account(admin,'login',{login:'admin',password});
  await nav(admin,'KPI 관리');
  await click(admin,'KPI 상세');
  await dialog(admin).getByText('KPI 재개').waitFor();
  await dialog(admin).getByText('전압 편차 분석').click();
  await admin.locator('#taskRecords').getByText('전압 검증 2차').waitFor();
  assert.deepEqual(errors,[]);
});
