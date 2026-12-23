const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');

test('Daily and imported records compare by signed ID and original condition keys', () => {
  const code = readFileSync(join(__dirname,'../ui/workspace/history/records.js'),'utf8');
  const {comparisonRows} = vm.runInNewContext(code+'\n({comparisonRows})',{modes:['단일 분석']});
  const common = {task:'측정',work_date:'2026-12-22',author:'Kim'};
  const daily = {...common,activity_id:-1, origin:'Daily',mode:0,conditions:{Step:'15',Recipe:'X'},result:'A'};
  const imported = {...common,activity_id:1,origin:'이관',sheet:'RF',cell:'A1',
    conditions:{Step:'19',Recipe:'X',Pressure:'0'},result:'B',observation:'메모'};
  const diffs = comparisonRows([daily,imported]).filter(row=>row.changed);
  const values = label=>Array.from(diffs.find(row=>row.label===label).values);
  assert.deepEqual(values('Step'),['15','19']);
  assert.deepEqual(values('Pressure'),['','0']);
  assert.deepEqual(values('결과'),['A','B']);
  assert.deepEqual(values('관찰'),['','메모']);
  assert(!diffs.some(row=>row.label==='Recipe'));
  assert(!comparisonRows([daily,{...daily,activity_id:-2}]).some(row=>row.changed));
});
