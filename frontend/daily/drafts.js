function draftRows(query = '') {
  const term = query.trim().toLocaleLowerCase();
  const matches = db.drafts.filter(item =>
    [draftTaskName(item), item.what, item.result, item.d].some(value =>
      String(value || '').toLocaleLowerCase().includes(term))
  );
  const projects = kpiDrafts.filter(({row})=>Object.values(row.fields).join(' ').toLowerCase().includes(term));
  const items = [...(tab===2 ? [] : matches), ...(tab===1 ? [] : projects)];
  items.sort((a,b)=>String(b.updated || '').localeCompare(a.updated || ''));
  return items.map(item=>item.row ? projectCard(item) : draftCard(item)).join('') || empty(term ? '일치하는 초안이 없어요.' : '현재 초안이 없어요.');
}

function draftCard(item) {
  const text = [item.what, item.result].filter(value => value?.trim()).join('\n');
  return '<article class="panel stack tightStack draftPreview"><div class="between"><div class="row">' + chip('임시초안 · 본인만 보임','amber') +
    chip(types[item.type]) + (item.updated ? '<time>자동저장 '+esc(new Date(item.updated).toLocaleString())+'</time>' : '') + '<small>업무일 <time>' + esc(item.d) + '</time></small></div><div class="row">' +
    B('초안 삭제',"discard('" + item.id + "')",'btn compact danger') + B(ic('edit') + '이어서 작성',"resume('" + item.id + "')",'pri compact') +
    '</div></div><h2>' + esc(draftTaskName(item)) + '</h2><div class="box stack slim"><small>작성 중인 내용 미리보기</small><p class="note clamp">' +
    esc(text || '아직 입력한 내용이 없어요.') + '</p>' + (item.c ? '<div><span class="chip line mono wrapText">' + esc(conditionText(item.c)) + '</span></div>' : '') + '</div></article>';
}

function projectCard({id,row,updated}) {
  const {no,title,area,description} = row.fields;
  return '<article class="panel stack tightStack"><div class="between"><div class="row">'+
    chip('KPI 등록 초안','blue')+chip(no)+chip(area)+'<time>'+esc(new Date(updated).toLocaleString())+'</time></div><div class="row">'+
    B('초안 삭제','discardKpiDraft('+JSON.stringify(id)+')','btn compact danger')+
    B('이어서 작성','openKpiForm('+JSON.stringify(id)+')','pri compact')+'</div></div><h2>'+esc(title || '제목 미입력')+
    '</h2><p class="note clamp">'+esc(description)+'</p><small>초기 업무 '+row.tasks.filter(t=>t.title).length+'건</small></article>';
}

function drafts() {
  return title('임시 저장함 ' + chip('본인만 보임','amber'), '아직 확정(발행)하지 않은 Daily 활동과 KPI 등록 초안입니다. 확정하기 전까지 팀 이력에 공개되지 않습니다.',
    B(ic('daily') + 'Daily로 이동','go(1)','btn'),'rule') +
    '<div class="between">' + seg(['전체 ('+(db.drafts.length+kpiDrafts.length)+')','Daily 활동 초안 ('+db.drafts.length+')','KPI 등록 초안 ('+kpiDrafts.length+')'],tab,'tab=@;render()') + '<label class="search draftSearch">' + ic('search') +
    '<input type="search" aria-label="초안 검색" placeholder="업무명, 내용 또는 날짜" oninput="document.getElementById(&quot;draftRows&quot;).innerHTML=draftRows(this.value)"></label></div>' +
    '<div class="stack" id="draftRows">' + draftRows() + '</div>';
}

async function compareDrafts() {
  const id = [...conflictingIds][0];
  if (!id) return;
  let latest;
  try { latest = (await workspaceApi.myDrafts()).find(d=>d.row.id===id); }
  catch { return msg('서버 초안을 불러오지 못했어요.'); }
  const mine = draft(id);
  const saved = latest?.row;
  const fields = [['what','수행 내용'],['result','관찰 결과'],['method','방법'],['memo','메모'],['members','참여자'],
    ['url','근거 경로'],['hypothesis0','가설'],['hypothesis1','검증 방법'],['hypothesis2','판단']];
  const preview = row => row ? '<section class="box"><b>'+esc(draftTaskName(row))+'</b><p>'+
    esc([row.d,types[row.type],row.c && conditionText(row.c),plan[row.rule],row.next].filter(Boolean).join(' · '))+'</p>'+
    fields.map(([key,label])=>row[key]?'<small>'+label+'</small><p class="note">'+esc(row[key])+'</p>':'').join('')+
    '<small>'+esc((row.files||[]).map(file=>file.name).join(', '))+'</small></section>' : empty('삭제 또는 확정된 초안입니다.');
  const mergeable = mine && saved && mine.taskId===saved.taskId && mine.d===saved.d;
  modal('초안 충돌 확인','<h3>서버 최신본</h3>'+preview(saved)+'<h3>이 탭의 내용</h3>'+preview(mine)+
    (mergeable ? '<p>아래 문장을 편집해 합칠 수 있습니다. 조건, 첨부, 활동 유형과 계획은 서버 값을 유지합니다.</p>'+
      fields.filter(([key])=>mine[key]!==saved[key]).map(([key,label])=>'<label>'+label+
        '<textarea data-merge="'+key+'">'+esc(mine[key]||'')+'</textarea></label>').join('') : ''),
    '<button class="btn" id="useRemote">서버 상태 사용</button>'+
    (mine ? '<button class="btn" id="copyLocal">내 초안 별도 보관</button>' : '')+
    (mergeable ? '<button class="pri" id="mergeLocal">병합 저장</button>' : ''));
  const resolve = async mode=>{
    if(publishing) return;
    publishing=true;
    try {
      if (mode==='merge') {
        const merged = clone(saved);
        for(const field of dlg.querySelectorAll('[data-merge]')) merged[field.dataset.merge]=field.value;
        const response = await workspaceApi.saveDraft(id,latest.version,merged);
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        latest.row=merged;
        latest.version=result.version;
      }
      const copy = mode==='copy' ? {...mine,id:uid()} : null;
      db.drafts=db.drafts.filter(row=>row.id!==id);
      draftBase.delete(id);
      uncertainIds.delete(id);
      conflictingIds.delete(id);
      chosen.delete(id);
      if (latest) {
        db.drafts.unshift(latest.row);
        draftBase.set(id,{version:latest.version,json:JSON.stringify(latest.row)});
      }
      if (copy) db.drafts.unshift(copy);
      await save();
      dlg.close();
      if (copy || latest) resume(copy?.id || id);
      else go(1);
    } catch(err) { $('#err').textContent=err.message; }
    finally {publishing=false;}
  };
  $('#useRemote').onclick=()=>resolve('remote');
  if(mine) $('#copyLocal').onclick=()=>resolve('copy');
  if(mergeable) $('#mergeLocal').onclick=()=>resolve('merge');
}
