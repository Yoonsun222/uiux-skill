function backupSection(){
  if(account?.role !== '관리자') return '';
  return '<section class="panel flush" id="backups"><div class="panelHead"><h2>DB 백업 및 복구</h2><div class="row">' +
    B('목록 새로고침','loadBackups()','btn') + B('지금 백업','createBackup()','pri') +
    '</div></div><div class="pad stack tightStack"><p class="muted">계정, KPI, 업무, DB에 저장한 개인 초안, 확정 기록과 이관 원본을 함께 보관합니다. 브라우저에만 남은 내용과 외부 파일은 제외됩니다.</p>' +
    '<p id="backupStatus" role="status"></p><div id="backupList" class="stack tightStack"></div></div></section>';
}

async function backupRequest(path, data){
  const response = await workspaceApi.backup(path, data);
  const result = await response.json();
  if(!response.ok) throw Error(result.error || '백업 작업에 실패했습니다.');
  return result;
}

function backupTime(stamp){
  return stamp.replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-.*$/, '$1.$2.$3 $4:$5:$6');
}

let backupBusy = false;
async function backupWork(label, work){
  const panel = $('#backups');
  if(!panel || backupBusy) return;
  const status = panel.querySelector('#backupStatus');
  backupBusy = true;
  panel.inert = true;
  status.textContent = label;
  try {
    await work(panel,status);
  } catch(error){
    status.textContent = error.message;
  } finally {
    panel.inert = false;
    backupBusy = false;
    if($('#backups') && $('#backups') !== panel) loadBackups();
  }
}

async function showBackups(panel){
  const {items,folder,hour,error,running} = await backupRequest('backups');
  const list = panel.querySelector('#backupList');
  const latest = items.find(item => item.kind === 'scheduled');
  list.innerHTML = '<p>매일 ' + String(hour).padStart(2,'0') + ':00 · PC 현지 시각 · 서버가 꺼져 있으면 다음 실행 때 한 번 백업합니다.</p>' +
    (running ? '<p role="status">정기 백업을 확인하고 있습니다. 완료 후 목록을 새로고침하면 복구할 수 있습니다.</p>' : '') +
    (!running && error ? '<p role="alert">정기 백업 실패 · 1분 후 재시도 · ' + esc(error) + '</p>' : '') +
    '<p class="muted">최근 정기 백업 · ' + (latest ? esc(backupTime(latest.stamp)) : '대기 중') + '</p>' +
    '<small class="note">저장 위치 · ' + esc(folder) + '</small>' +
    '<p class="muted">같은 디스크에 저장됩니다. 장애에 대비해 백업 파일을 별도 저장 장치에도 보관하세요.</p>' +
    (items.length ? '<div class="scroll"><table><thead><tr><th>백업 시각</th><th>종류</th><th>용량</th><th>복구</th></tr></thead><tbody>' +
    items.map(item => '<tr><td title="' + esc(item.name) + '">' + esc(backupTime(item.stamp)) + '</td><td>' +
      ({manual:'수동 백업',scheduled:'정기 백업',safety:'복구 전 자동 백업'})[item.kind] + '</td><td>' + (item.size/1048576).toFixed(2) +
      ' MB</td><td><button class="btn compact">검증 및 미리보기</button></td></tr>').join('') + '</tbody></table></div>' :
      empty('아직 백업이 없어요. 지금 백업을 눌러 첫 백업을 만드세요.'));
  list.querySelectorAll('button').forEach((button,i)=>button.onclick=()=>previewBackup(items[i]));
}

function loadBackups(){
  return backupWork('백업 목록을 불러오는 중…',async (panel,status)=>{
    await showBackups(panel);
    status.textContent='';
  });
}

function createBackup(){
  return backupWork('DB를 복사하고 무결성을 확인하는 중…',async (panel,status)=>{
    await backupRequest('backups',{});
    await showBackups(panel);
    status.textContent='백업과 무결성 검사를 완료했습니다.';
  });
}

function previewBackup(item){
  return backupWork('백업 파일과 데이터 연결을 검사하는 중…',async (panel,status)=>{
    const {counts,admins} = await backupRequest('backup-preview',{name:item.name});
    if(panel !== $('#backups')) return;
    status.textContent='검증 완료 · ' + backupTime(item.stamp);
    const summary = [['KPI',counts.kpi],['업무',counts.task],['Daily',counts.workspace_record],
      ['개인 초안',counts.workspace_draft],['이관 활동',counts.activity],
      ['이관 원본 묶음',counts.batch],['계정',counts.account]];
    modal('백업 검증 완료',
      '<h3>' + esc(backupTime(item.stamp)) + '</h3><p class="box">' +
      summary.map(([label,n])=>label+' '+n+'건').join(' · ') + '</p>' +
      '<p class="note">복구 후 로그인 가능한 관리자 ID · ' + esc(admins.join(', ')) + '</p>' +
      '<p>현재 DB를 자동 백업한 뒤 모든 기록과 계정·비밀번호를 선택한 시점으로 되돌립니다. 모든 사용자가 로그아웃됩니다.</p>' +
      '<p>다른 서버 창을 종료하고, 위 관리자 계정의 당시 비밀번호를 알고 있는지 확인하세요.</p>' +
      '<label>계속하려면 ‘복구’를 입력하세요<input id="restoreWord" autocomplete="off"></label>',
      B('취소','closeModal()','btn') + '<button class="pri" id="restoreNow" disabled>이 시점으로 복구</button>');
    const button = $('#restoreNow'), word = $('#restoreWord');
    word.oninput = ()=>button.disabled=word.value!=='복구';
    button.onclick = async ()=>{
      if(publishing || word.value!=='복구') return;
      publishing = button.disabled = word.disabled = true;
      button.textContent='복구 중…';
      try {
        await backupRequest('backup-restore',{name:item.name,confirmation:word.value});
        notifyAccountChange();
        location.replace('workspace?restored=1');
      } catch(error){
        $('#err').textContent=error.message;
        button.textContent='이 시점으로 복구';
        button.disabled = word.disabled = false;
      } finally { publishing=false; }
    };
  });
}
