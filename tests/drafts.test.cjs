const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const core = ['core/core.js', 'daily/draft-storage.js']
  .map(file => readFileSync(path.join(__dirname, '../ui/workspace', file), 'utf8'))
  .join('\n');

function browser() {
  const data = new Map();
  const localStorage = {
    get length(){ return data.size; },
    key: i => [...data.keys()][i],
    getItem: k => data.get(k) ?? null,
    setItem: (k,v) => data.set(k,v),
    removeItem: k => data.delete(k)
  };
  // One draft from before per-row storage was introduced.
  data.set('deepflow-user-1-R',JSON.stringify({
    drafts:[{id:'a',taskId:1,what:'old',d:'2026-12-21'}], tasks:[], logs:[], saved:[{n:'saved'}]
  }));
  const stores = new Map();
  return (id=1, locks) => {
    if(!stores.has(id)) stores.set(id,new Map());
    const store=stores.get(id);
    const drafts=structuredClone([...store.values()].reverse().filter(v=>v.row));
    const workspaceApi={async saveDraft(key,version,row){
      if((store.get(key)?.version ?? 0)!==version) return {status:409};
      store.set(key,{version:version+1,row:structuredClone(row)});
      return {ok:true,json:async()=>({version:version+1})};
    }};
    const context = {navigator:{locks},localStorage, workspaceApi, document:{querySelector:()=>null},
      location:new URL('http://127.0.0.1/test/workspace'),
      window:{addEventListener(){},dfSession:{drafts,user:{id,area:'R'}}}};
    return vm.runInNewContext(core + '\n({db, save, draftSaveLabel, hasUnsavedDrafts, storage:localStorage,workspaceApi})', context);
  };
}

test('migration retains both legacy formats until the database acknowledges the rows', async () => {
  const open=browser(), storage=open().storage;
  const key='deepflow-user-1-R', item='df-draft:'+key+':b';
  storage.setItem(item,JSON.stringify({row:{id:'b',d:'2026-12-21',t:-1,what:'second'},order:1}));
  const tab=open(), saveDraft=tab.workspaceApi.saveDraft;
  tab.workspaceApi.saveDraft=async()=>{throw new Error('offline')};
  await tab.save();
  assert.match(tab.draftSaveLabel(),/실패/);
  assert.ok(storage.getItem(item));
  assert.equal(JSON.parse(storage.getItem(key)).drafts.length,1);
  tab.workspaceApi.saveDraft=saveDraft;
  await tab.save();
  assert.equal(storage.getItem(item),null);
  assert.equal(JSON.parse(storage.getItem(key)).drafts.length,0);
  assert.deepEqual(Array.from(open().db.drafts,r=>r.what),['old','second']);
});

test('only uncommitted draft changes require a leave warning', async () => {
  const tab=browser()();
  assert.ok(tab.hasUnsavedDrafts());
  await tab.save();
  tab.db.dense=true;
  const saving=tab.save();
  assert.equal(tab.hasUnsavedDrafts(),false);
  await saving;
  tab.db.drafts[0].what='edited';
  assert.ok(tab.hasUnsavedDrafts());
  await tab.save();
  tab.db.drafts=[];
  assert.ok(tab.hasUnsavedDrafts());
});

test('lost response followed by undo cannot report a false save', async () => {
  const open=browser(), tab=open();
  await tab.save();
  const send=tab.workspaceApi.saveDraft;
  tab.workspaceApi.saveDraft=async (...args)=>{
    await send(...args);
    throw new Error('response lost');
  };
  tab.db.drafts[0].what='committed';
  await tab.save();
  assert.match(tab.draftSaveLabel(),/실패/);
  tab.workspaceApi.saveDraft=send;
  tab.db.drafts[0].what='old';
  assert.ok(tab.hasUnsavedDrafts());
  await tab.save();
  assert.equal(open().db.drafts[0].what,'committed');
  assert.match(tab.draftSaveLabel(),/다른 탭/);
});

test('failed legacy cleanup does not create another copy on each reload', async () => {
  const open=browser(), tab=open();
  await tab.save();
  const key='df-draft:deepflow-user-1-R:a';
  tab.storage.setItem(key,JSON.stringify({row:{...tab.db.drafts[0],what:'local'},order:1}));
  tab.storage.removeItem=()=>{throw new Error('cleanup failed')};
  await open().save();
  await open().save();
  assert.deepEqual(Array.from(open().db.drafts,r=>r.what).sort(),['local','old']);
});

test('a stale tab adding a different draft preserves edits and order', async () => {
  const open=browser(); await open().save(); const first=open(), second=open();
  first.db.drafts[0].what='updated';
  await first.save();
  second.db.drafts.unshift({id:'b',taskId:1,what:'new'});
  await second.save();
  const fresh=open();
  assert.deepEqual(Array.from(fresh.db.drafts,r=>r.what),['new','updated']);
  assert.equal(fresh.db.saved[0].n,'saved');
  assert.equal(open(2).db.drafts.length,0);
});

test('stale changes warn instead of overwriting the same draft', async () => {
  const open=browser(); await open().save(); const first=open(), second=open();
  first.db.drafts[0].what='updated';
  await first.save();
  second.db.drafts[0].what='conflicting';
  await second.save();
  assert.match(second.draftSaveLabel(),/다른 탭/);
  assert.equal(open().db.drafts[0].what,'updated');
});

test('a stale tab saving settings cannot resurrect a deleted draft', async () => {
  const open=browser(); await open().save(); const first=open(), second=open();
  first.db.drafts=[];
  await first.save();
  second.db.dense=true;
  await second.save();
  assert.equal(open().db.drafts.length,0);
});

test('damaged rows stay isolated and do not disable saving valid rows', async () => {
  const open = browser();
  const tab = open();
  const prefix = 'df-draft:deepflow-user-1-R:';
  tab.storage.setItem(prefix+'bad','{');
  tab.storage.setItem(prefix+'wrong',JSON.stringify({row:{id:'a'},order:1}));
  const fresh = open();
  assert.equal(fresh.db.drafts.length,1);
  assert.match(fresh.draftSaveLabel(),/손상/);
  fresh.db.drafts[0].what='still writable';
  await fresh.save();
  assert.equal(open().db.drafts[0].what,'still writable');
  assert.equal(tab.storage.getItem(prefix+'bad'),'{');
});

test('two tabs use the same exclusive lock before checking and writing drafts', async () => {
  const requests=[];
  const locks={request:(key,fn)=>{ requests.push({key,fn}); return Promise.resolve(); }};
  const open=browser();
  await open().save();
  const a=open(1,locks), b=open(1,locks);
  requests.splice(0).forEach(request=>request.fn());
  a.db.drafts[0].what='first';
  b.db.drafts[0].what='second';
  a.save();
  b.save();
  assert.equal(requests.length,2);
  assert.equal(requests[0].key,requests[1].key);
  assert.equal(open().db.drafts[0].what,'old');
  for(const request of requests) await request.fn();
  assert.equal(open().db.drafts[0].what,'first');
  assert.match(b.draftSaveLabel(),/다른 탭/);
});
