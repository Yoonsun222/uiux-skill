const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const core = readFileSync(path.join(__dirname, '../ui/workspace/core.js'), 'utf8');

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
    drafts:[{id:'a',taskId:1,what:'old'}], tasks:[], logs:[], saved:[{n:'saved'}]
  }));
  return (id=1) => {
    const context = {localStorage, document:{querySelector:()=>null},
      location:new URL('http://127.0.0.1/test/workspace'), window:{dfSession:{user:{id,area:'R'}}}};
    return vm.runInNewContext(core + '\nsave(); ({db, save, draftSaveLabel})', context);
  };
}

test('a stale tab adding a different draft preserves edits and order', () => {
  const open=browser(), first=open(), second=open();
  first.db.drafts[0].what='updated';
  first.save();
  second.db.drafts.unshift({id:'b',taskId:1,what:'new'});
  second.save();
  const fresh=open();
  assert.deepEqual(Array.from(fresh.db.drafts,r=>r.what),['new','updated']);
  assert.equal(fresh.db.saved[0].n,'saved');
  assert.equal(open(2).db.drafts.length,0);
});

test('stale changes warn instead of overwriting the same draft', () => {
  const open=browser(), first=open(), second=open();
  first.db.drafts[0].what='updated';
  first.save();
  second.db.drafts[0].what='conflicting';
  second.save();
  assert.match(second.draftSaveLabel(),/다른 탭/);
  assert.equal(open().db.drafts[0].what,'updated');
});

test('a stale tab saving settings cannot resurrect a deleted draft', () => {
  const open=browser(), first=open(), second=open();
  first.db.drafts=[];
  first.save();
  second.db.dense=true;
  second.save();
  assert.equal(open().db.drafts.length,0);
});
