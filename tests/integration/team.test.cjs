const {test}=require('node:test')
const assert=require('node:assert/strict')
const {spawn,execFileSync}=require('node:child_process')
const {once}=require('node:events')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {randomUUID}=require('node:crypto')
const {chromium}=require('playwright')

test('HTTPS shared workspace, independent sessions, permissions and concurrent changes', {timeout:60000}, async t=>{
  const dir=mkdtempSync(join(tmpdir(),'df-team-'))
  const cwd=join(__dirname,'../..'),python=process.env.DFPY||'python'
  const db=join(dir,'team.sqlite3'), cert=join(dir,'test.pem'), key=join(dir,'test.key')
  let server,browser
  t.after(async()=>{
    await browser?.close()
    if(server?.pid && server.exitCode===null && !server.signalCode){
      const closed=once(server,'close')
      server.kill()
      await closed
    }
    rmSync(dir,{recursive:true,force:true})
  })
  const secret=randomUUID()
  const port=execFileSync(python,['-c',`
import sys,socket
from backend.database.store import connect
from backend.admin.accounts import Accounts
db=connect(sys.argv[1])
a=Accounts(db)
a.manage(None,dict(action="setup",login="admin",name="Admin",password=sys.argv[2]))
user=dict(id=1,name="Admin",area="*",role="관리자",temporary=0)
a.manage(user,dict(action="create",login="writer",name="Writer",role="작성자",area="A",password=sys.argv[2]))
a.manage(dict(id=2,name="Writer"),dict(action="password",current=sys.argv[2],password=sys.argv[2]+"1"))
db.close()
with socket.socket() as s:
    s.bind(("127.0.0.1",0))
    print(s.getsockname()[1])
`,db,secret],{cwd,encoding:'utf8'}).trim()
  const config=join(dir,'test.cnf')
  require('node:fs').writeFileSync(config,'[req]\ndistinguished_name=dn\n[dn]\n')
  execFileSync('openssl',['req','-config',config,'-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',key,
    '-out',cert,'-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'pipe'})
  const configPath=join(dir,'team.local.json')
  require('node:fs').writeFileSync(configPath,JSON.stringify({
    db:'team.sqlite3',host:'127.0.0.1',bind:'127.0.0.1',port:Number(port),cert:'test.pem',key:'test.key'
  }))
  server=spawn(python,['-m','backend.run','--team-config',configPath],{cwd,windowsHide:true,stdio:['ignore','ignore','pipe']})
  let log=''
  server.stderr.on('data',chunk=>{log+=chunk})
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const url='https://127.0.0.1:'+port+'/team/workspace'
  async function login(name,password){
    const ctx=await browser.newContext({ignoreHTTPSErrors:true})
    const p=await ctx.newPage()
    p.setDefaultTimeout(7000)
    await assert.doesNotReject(async()=>{
      for(let i=0;i<50;i++){
        try {await p.goto(url);return} catch {await p.waitForTimeout(100)}
      }
      throw Error(log)
    })
    await p.fill('[name=login]',name)
    await p.fill('[name=password]',password)
    await p.click('form button')
    await p.waitForSelector('#homeWork h2')
    const cookie=(await ctx.cookies(url)).find(c=>c.name==='__Secure-deepflow')
    assert.ok(cookie.secure && cookie.httpOnly && cookie.sameSite==='Strict')
    return p
  }
  const [admin,writer,second]=await Promise.all([login('admin',secret),login('writer',secret+'1'),login('writer',secret+'1')])
  const duplicate=require('node:child_process').spawnSync(python,['-m','backend.run','--no-browser','--db',db],
    {cwd,encoding:'utf8',timeout:5000})
  assert.equal(duplicate.status,2)
  assert.match(duplicate.stderr,/동일한 DB/)
  const create=(p,area,no)=>p.evaluate(async({area,no})=>(await workspaceApi.create(false,{area,no,title:'KPI '+no,first_tasks:[{title:'Task '+no}]})).status,{area,no})
  assert.deepEqual(await Promise.all([create(admin,'B','11'),create(writer,'A','12')]),[200,200])
  assert.equal(await create(writer,'B','13'),403)
  const tasks=p=>p.evaluate(async()=> (await workspaceApi.tasks()).map(t=>t.title).sort())
  assert.deepEqual(await tasks(admin),['Task 11','Task 12'])
  assert.deepEqual(await tasks(second),['Task 12'])
  const task=await writer.evaluate(async()=> (await workspaceApi.tasks())[0])
  const change=(p,next_plan)=>p.evaluate(async data=>
    (await workspaceApi.manage('task-management',data)).status,
    {id:task.id,revision:task.revision,status:'진행 중',next_plan})
  assert.deepEqual((await Promise.all([change(writer,'plan 1'),change(second,'plan 2')])).sort(),[200,409])
  const edit=(p,what,version)=>p.evaluate(async({version,what})=>
    (await workspaceApi.saveDraft('team-test',version,{id:'team-test',what,d:today})).status,{version,what})
  assert.equal(await edit(writer,'initial',0),200)
  assert.deepEqual((await Promise.all([edit(writer,'first',1),edit(second,'second',1)])).sort(),[200,409])
  assert.equal((await admin.evaluate(()=>workspaceApi.myDrafts())).length,0)
  assert.equal((await second.evaluate(()=>workspaceApi.myDrafts())).length,1)
  const api=admin.context().request
  assert.equal((await api.get(url.replace('workspace','workspace-tasks'))).status(),403)
  assert.equal((await api.post(url.replace('workspace','account'),{data:{action:'logout'},headers:{Origin:'https://other.invalid'}})).status(),403)
  await writer.evaluate(()=>signOut())
  await writer.waitForSelector('[name=login]')
  assert.deepEqual(await tasks(second),['Task 12'])
  assert.doesNotMatch(log,/Traceback/)
})
