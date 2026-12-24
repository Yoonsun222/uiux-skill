// Confirmed records by week, month or a chosen range. Grouping applies to the loaded page.
let period = {kind:'week', start:'', end:'', group:'date', who:'', page:1};
const canExport = Boolean(window.dfSession?.export);

// Server filters shared by the list and the Excel file.
function periodParams() {
  return {filterArea,start:period.start,end:period.end,...(period.who ? {[period.who]:workspaceActor()} : {})};
}

async function exportRecords(button, range, name) {
  button.disabled = true;
  try {
    const response = await workspaceApi.exportFile(range);
    if (!response.ok) return msg((await response.json()).error || '내보내지 못했어요.');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await response.blob());
    link.download = 'DeepFlow_' + name.replace(/[\\/:*?"<>|]/g,'_') + '.xlsx';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),60000);
    msg('Excel 파일을 만들었어요. 내보낸 내역은 활동 이력에 남습니다.');
  } catch {
    msg('내보내지 못했어요. 연결을 확인하세요.');
  } finally {
    button.disabled = false;
  }
}

function exportPeriod(button) {
  return exportRecords(button,{kind:'period',...periodParams()},period.start + '_' + period.end);
}

function periodRange(kind) {
  if (kind === 'month') {
    const first = today.slice(0,8) + '01';
    return [first, day(day(first,32).slice(0,8) + '01', -1)];
  }
  const monday = day(today, -((new Date(today).getUTCDay() + 6) % 7));
  return [monday, day(monday,6)];
}

function historyPeriod() {
  if (!period.start) [period.start, period.end] = periodRange('week');
  const custom = period.kind === 'custom';
  const pick = (kind,label) => '<button class="' + (period.kind === kind ? 'on' : '') + '" aria-pressed="' + (period.kind === kind) +
    '" onclick="setPeriod(\'' + kind + '\')">' + label + '</button>';
  const group = (key,label) => '<button class="' + (period.group === key ? 'on' : '') + '" aria-pressed="' + (period.group === key) +
    '" onclick="period.group=\'' + key + '\';render()">' + label + '</button>';
  const range = custom ? ['start','end'].map((key,i) => '<input type="date" aria-label="' + ['시작일','종료일'][i] + '" value="' + period[key] +
    '" onchange="period.' + key + '=this.value;period.page=1;loadPeriod()">').join('<span class="muted">~</span>') :
    '<span class="chip line mono">' + period.start + ' ~ ' + period.end + '</span>';
  return title('기간별 활동 이력','주간 · 월간 단위로 확정된 분석 기록을 날짜별 또는 KPI별로 묶어 확인합니다.',
    (connectedWorkspace ? B(ic('file')+'주간보고서','weeklyReport(this)','pri') : '')+
    (canExport ? B(ic('file') + 'Excel 내보내기','exportPeriod(this)','btn') : '')) +
    '<section class="panel between"><div class="row"><div class="seg">' + pick('week','이번 주') + pick('month','이번 달') + pick('custom','직접 지정') +
    '</div><div class="row dateRange">' + range + '</div>' + (connectedWorkspace ? '<select aria-label="기록 범위" onchange="period.who=this.value;loadPeriod(1)">' +
    [['','작성자 · 참여자 전체'],['author','내가 작성한 기록만'],['member','내가 참여한 기록만']].map(([key,label]) =>
      '<option value="' + key + '"' + (period.who === key ? ' selected' : '') + '>' + label + '</option>').join('') + '</select>' : '') + '</div><div class="seg soft">' + group('date','날짜별 보기') + group('kpi','KPI별 보기') + '</div></section>' +
    (connectedWorkspace ? '<div class="row">'+B(ic('left')+'이전 주','shiftWeek(-7)','btn compact')+
      B('다음 주'+ic('right'),'shiftWeek(7)','btn compact')+'<small>주간보고서는 선택한 시작일부터 7일간의 확정 기록으로 만듭니다.</small></div>' : '') +
    '<section id="periodRecords" class="stack" aria-live="polite">' + (connectedWorkspace ? '' : periodGroups(demoPeriodRows())) + '</section>';
}

function setPeriod(kind) {
  period.kind = kind;
  period.page = 1;
  if (kind !== 'custom') [period.start, period.end] = periodRange(kind);
  render();
  if (connectedWorkspace) loadPeriod();
}

function demoPeriodRows() {
  return L.filter(row => row.d >= period.start && row.d <= period.end).map(row => ({work_date:row.d,task:name(row.t),
    body:row.what,author:row.who,owners:row.members,kind:types[row.type],conditions:{},demo:row.id}));
}

async function loadPeriod(number = period.page) {
  const request = ++approvedRequest;
  period.page = number;
  approvedStatus = period.start && period.end && period.start > period.end ? '종료일을 시작일과 같거나 이후로 선택하세요.' : '확정 기록을 불러오는 중…';
  showPeriod();
  if (approvedStatus.startsWith('종료일')) return;
  try {
    const info = await workspaceApi.historyPage({...periodParams(),page:number});
    if (request !== approvedRequest || page !== 9) return;
    historyInfo = info;
    approvedRows = info.rows;
    approvedStatus = '';
  } catch {
    if (request !== approvedRequest || page !== 9) return;
    approvedRows = [];
    approvedStatus = '확정 기록을 불러오지 못했어요.';
  }
  showPeriod();
}

function showPeriod() {
  const panel = $('#periodRecords');
  if (!panel || !connectedWorkspace) return;
  panel.innerHTML = approvedStatus ? empty(approvedStatus) : approvedRows.length ? '' : empty('이 기간에 확정된 기록이 없어요.');
  if (!approvedStatus && approvedRows.length) appendPages(panel,approvedRows,periodGroups,historyInfo.size || 100,
    {total:historyInfo.total,page:historyInfo.page,load:loadPeriod});
}

function periodGroups(rows) {
  const groups = Map.groupBy ? Map.groupBy(rows,periodKey) : rows.reduce((map,row) => {
    const key = periodKey(row);
    return map.set(key,[...(map.get(key) || []),row]);
  },new Map());
  return '<div class="stack">' + ([...groups].map(([key,items]) => '<section class="panel flush"><div class="panelHead"><h2 class="mono">' + esc(key) +
    '</h2><small>확정 ' + items.length + '건</small></div><div class="lines">' + items.map(periodLine).join('') + '</div></section>').join('') ||
    empty('이 기간에 확정된 기록이 없어요.')) + '</div>';
}

function periodKey(row) {
  return period.group === 'date' ? dateLabel(row.work_date) : row.kpi_no ? '#' + row.kpi_no : 'KPI 미연결';
}

function periodLine(row) {
  const open = row.demo ? "showLog('" + row.demo + "')" : 'openApproved(' + Number(row.activity_id) + ')';
  return '<article class="line"><div class="grow stack slim"><div class="row">' + (period.group === 'date' ? kpiChip(row) : '<time>' + row.work_date + '</time>') +
    (row.demo ? '' : itemStar('activity',row)) + chip(row.kind,'blue') + '<b>' + esc(row.task) + '</b>' + (row.demo || row.origin === 'Daily' ? '' : chip('Excel 이관','line')) + '</div><p class="note clamp">' + esc(row.body) +
    '</p><small>작성: ' + esc(row.author || '미기록') + (row.owners ? ' · 참여: ' + esc(row.owners) : '') + '</small>' + (row.files || []).map(file=>'<small>'+ic('file')+esc(file.name)+' · '+fileSize(file.size)+'</small>').join('') + conditionFold(row) +
    '</div>' + B('상세 보기 ' + ic('arrow'),open,'link') + '</article>';
}

function shiftWeek(offset) {
  period.start = day(period.start || today,offset);
  period.end = day(period.start,6);
  setPeriod('custom');
}

async function weeklyReport(button, range) {
  const params = range || periodParams();
  if (!params.start) return msg('시작일을 선택하세요.');
  params.end = day(params.start,6);
  button.disabled = true;
  try {
    const response = await workspaceApi.manage('weekly-report',params);
    const rows = await response.json();
    if (!button.isConnected) return;
    if (!response.ok) return msg(rows.error);
    const groups = new Map();
    for (const row of rows) {
      const label = [row.area,row.kpi_no ? '#'+row.kpi_no : '일반 업무'].filter(Boolean).join(' · ');
      if (!groups.has(label)) groups.set(label,new Map());
      const tasks = groups.get(label);
      const key = row.task_id ?? 'record'+row.activity_id;
      if (!tasks.has(key)) tasks.set(key,[]);
      tasks.get(key).push(row);
    }
    const summary = [...groups].map(([label,tasks])=>'<section class="panel stack"><h3>'+esc(label)+'</h3>'+
      [...tasks.values()].map(items=>{
        const latest = items[0];
        return '<div class="stack slim"><b>'+esc(latest.task)+'</b>'+
          [...items].reverse().map(r=>'<div class="box"><small>'+esc(r.work_date+' · '+(r.author||'작성자 미기록'))+
            '</small><p class="note">'+esc(r.body)+'</p>'+([r.observation,r.result].filter(Boolean).map(v=>
              '<p class="note">결과 · '+esc(v)+'</p>').join(''))+'</div>').join('')+
          '<p class="note blue">다음 계획 · '+esc(latest.next_action||'미등록')+'</p></div>';
      }).join('')+'</section>').join('');
    modal('주간보고서', '<div class="stack"><b>'+esc(params.start+' ~ '+params.end)+' · 확정 '+rows.length+'건</b>'+
      '<small>'+esc([params.filterArea || (account.area==='*'?'전체 영역':account.area),params.author?'내가 작성한 기록':params.member?'내가 참여한 기록':'전체 작성자'].join(' · '))+
      '</small>'+(summary || empty('이번 주 확정된 활동이 없어요.'))+'</div>',
      canExport && rows.length ? B('주간 Excel 내보내기','exportRecords(this,'+JSON.stringify({kind:'period',...params})+',"주간보고서_'+params.start+'")','btn') : '');
  } catch { msg('보고서를 만들지 못했어요.'); }
  finally { button.disabled=false; }
}
