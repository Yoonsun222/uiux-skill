// Files stay private in a draft until its parent is successfully registered.
function fileField() {
  return '<div class="stack slim fileField"><label>파일 첨부 (합계 10MB 이내)<input type="file" multiple onchange="selectEvidence(this)"></label><div class="stack slim" data-files></div></div>';
}

function fileSize(size) {
  return size < 1024 ? size+' B' : Math.ceil(size/1024).toLocaleString()+' KB';
}

function drawFiles(field, files) {
  field.uploads = files;
  field.querySelector('[data-files]').innerHTML = files.map((file,index)=>
    '<div class="row"><span class="grow wrapText">'+esc(file.name)+'</span><small>'+fileSize(file.size)+'</small>'+
    (page===12 && /\.xls[xm]$/i.test(file.name) ? B('조건 미리보기','previewSheet(this,'+index+')','btn compact') : '')+
    B('제거','removeEvidence(this,'+index+')','btn compact danger')+'</div>').join('');
}

function updateFiles(field, files) {
  drawFiles(field, files);
  const id = field.closest('[data-draft]')?.dataset.draft;
  if (id) update(id,'files',files);
}

function removeEvidence(button,index) {
  const field = button.closest('.fileField');
  updateFiles(field,field.uploads.filter((_,i)=>i!==index));
}

async function selectEvidence(input) {
  const field = input.closest('.fileField');
  const files = [...input.files];
  input.value = '';
  const current = field.uploads || [];
  if (!files.length) return;
  if (files.some(f=>!f.size) || [...current,...files].reduce((sum,f)=>sum+f.size,0)>10485760)
    return msg('빈 파일은 제외하고 합계 10MB까지 첨부하세요.');
  input.disabled = true;
  try {
    const items = await Promise.all(files.map(file=>new Promise((resolve,reject)=>{
      const reader = new FileReader();
      reader.onload = ()=>resolve({name:file.name,size:file.size,data:reader.result.split(',')[1]});
      reader.onerror = reject;
      reader.readAsDataURL(file);
    })));
    if (!input.isConnected) return msg('화면이 변경되어 파일을 다시 선택해야 합니다.');
    if (field.closest('[data-evidence]')) {
      const panel = field.closest('[data-evidence]');
      for (const item of items) {
        item.category = panel.querySelector('[data-category]').value;
        const matches = (panel.entries || []).filter(row=>row.name===item.name);
        if (matches.length) {
          const choice = await chooseSeries(matches);
          if (choice===null || !panel.isConnected) return;
          if (choice) item.parent = Number(choice);
        }
      }
      await loadEvidence(panel,items);
    } else updateFiles(field,[...(field.uploads || []),...items]);
  } catch { msg('파일을 읽지 못했어요. 다시 선택하세요.'); }
  finally { input.disabled = false; }
}

function evidencePanel(kind, ref, editable, label='첨부 파일') {
  return '<section class="panel stack tightStack" data-evidence="'+kind+'" data-ref="'+esc(ref)+'"><h2>'+label+
    '</h2><div data-list aria-live="polite">불러오는 중…</div>'+(editable ? '<label>자료 구분<select data-category><option>근거 자료</option><option>중간보고서</option>'+
      (kind==='kpi'?'<option>최종보고서</option><option>Input Sheet</option>':'')+'</select></label>'+fileField() : '')+'</section>';
}

async function evidenceRequest(data) {
  const response = await workspaceApi.manage('evidence',data);
  const result = await response.json();
  if (!response.ok) throw Error(result.error || '첨부 자료를 확인하세요.');
  return result;
}

async function loadEvidence(panel, files) {
  const list = panel.querySelector('[data-list]');
  const request = panel.request = (panel.request || 0)+1;
  try {
    const rows = await evidenceRequest({kind:panel.dataset.evidence,ref:panel.dataset.ref,files});
    if (request!==panel.request) return;
    panel.entries = rows;
    list.innerHTML = rows.map(row=>'<div class="stack slim">'+
      B(ic('file')+esc(row.name),'downloadEvidence('+row.id+')','link wrapText')+
      '<small>'+esc(row.category)+' #'+row.series+' · v'+row.version+' · '+fileSize(row.size)+' · '+esc(row.author)+' · '+esc(row.created.slice(0,10))+'</small></div>').join('') ||
      '<small>첨부된 파일이 없어요.</small>';
  } catch (err) { list.textContent = err.message; }
}

async function downloadEvidence(id) {
  try {
    const file = await evidenceRequest({id});
    const link = document.createElement('a');
    const bytes = Uint8Array.from(atob(file.data),ch=>ch.charCodeAt(0));
    link.href = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
    link.download = file.name;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  } catch (err) { msg(err.message); }
}

function chooseSeries(rows) {
  return new Promise(resolve=>{
    const seen = new Set();
    const options = rows.filter(row=>!seen.has(row.series) && seen.add(row.series));
    modal('같은 이름의 파일이 있습니다','<p>'+esc(rows[0].name)+'</p><label>저장 방식<select id="fileSeries"><option value="">별도 자료로 등록</option>'+
      options.map(row=>'<option value="'+row.id+'">'+esc(row.category)+' #'+row.series+' · v'+row.version+'의 새 버전</option>').join('')+
      '</select></label>','<button class="btn" onclick="closeModal()">취소</button><button class="pri" id="applySeries">저장</button>');
    let answer=null;
    dlg.addEventListener('close',()=>resolve(answer),{once:true});
    $('#applySeries').onclick=()=>{answer=$('#fileSeries').value;closeModal()};
  });
}

async function previewSheet(button,index) {
  const form = button.closest('form');
  const file = button.closest('.fileField').uploads[index];
  button.disabled=true;
  try {
    const response=await workspaceApi.manage('input-sheet',file);
    if (!response.ok) return msg('Excel 양식을 확인하세요. 파일은 그대로 첨부할 수 있어요.');
    const choices=await response.json();
    if (!button.isConnected) return;
    if (!choices.length) return msg('항목명 오른쪽 셀에 값이 있는지 확인하세요.');
    modal('Input Sheet 조건 확인','<p>선택한 값만 기존 입력값에 덮어씁니다.</p>'+
      choices.map((c,i)=>'<label class="box"><span><input type="checkbox" data-sheet="'+i+'"> '+esc(c.label)+' · '+esc(c.source)+'</span>'+
        '<small>현재 값 · '+esc(form.elements.namedItem(c.key).value || '빈칸')+'</small><b>'+esc(c.value)+'</b></label>').join(''),
      '<button class="pri" id="acceptSheet">선택한 값 적용</button>');
    $('#acceptSheet').onclick=()=>{
      const changes=new Map();
      for(const box of dlg.querySelectorAll('[data-sheet]:checked')){
        const c=choices[box.dataset.sheet], input=form.elements.namedItem(c.key);
        if(changes.has(input))return $('#err').textContent='같은 항목은 하나씩 선택하세요.';
        if(c.value.length>input.maxLength)return $('#err').textContent=c.label+' 값이 너무 깁니다.';
        changes.set(input,c.value);
      }
      for(const [input,value] of changes) input.value=value;
      file.category='Input Sheet';
      closeModal();
    };
  } catch {msg('파일 내용을 읽지 못했어요.');}
  finally {button.disabled=false;}
}
