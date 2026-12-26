const $=s=>document.querySelector(s),main=$('main'),dlg=$('dialog'),esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
const B=(s,a,c='',title='')=>`<button type="button" class="${c}" onclick="${esc(a)}" title="${esc(title)}">${s}</button>`,I=(n,a,l,c='small')=>B(ic(n),a,c,l),tag=(s,c='',dot=false)=>`<span class="tag ${c}">${dot?'<i></i>':''}${esc(s)}</span>`,opts=(a,v)=>a.map((n,i)=>`<option value="${i}" ${v==i?'selected':''}>${esc(n)}</option>`).join(''),seg=(a,v,act,c='seg')=>`<div class="${c}">${a.map((n,i)=>`<button type="button" class="${i==v?'on':''}" aria-pressed="${i==v}" onclick="${esc(act.replace('@',i))}">${n}</button>`).join('')}</div>`,empty=s=>`<p class="box muted">${s}</p>`
const chip=(s,c='')=>s||s===0?`<span class="chip ${c}">${esc(s)}</span>`:''
const names=['홈','Daily','KPI 관리','전체 업무','분석 탐색','즐겨찾기','임시 저장','자료 가져오기','설정','기간별 이력','KPI 상세','업무 상세','새 KPI 과제 등록','하위 Task 신규 생성','활동 작성'],states=['진행 중','대기','완료','미착수'],types=['분석','검증','데이터 확보','회의','공유','조치','기타'],symbols=['wave','cube','temp','chart','layers','settings','file','clock'],modes=['단일 분석','호기 비교','Recipe 비교','기타 비교'],fields=['호기','Recipe','PM','Step','Sensor'],kpis=['일반 업무','#41 전압 이상 원인 확인','#52 Chamber 상태 모니터링','#58 공정 편차 분석','#63 설비 데이터 관리'],plan=['기존 계획 유지','새 계획으로 변경','기존 계획 완료']
const connectedWorkspace = location.pathname.endsWith('/workspace') && ((location.protocol === 'http:' && location.hostname === '127.0.0.1') || (location.protocol === 'https:' && window.dfSession?.team === true));
if(connectedWorkspace) fields.push('설비 분류','설비명','Layer','분석 대상 기간','설비 상태')
function localWorkDate() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return now.getFullYear() + '-' + month + '-' + day;
}
let today = connectedWorkspace ? localWorkDate() : '2026-12-21';
const day=(d,n=0)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10),md=d=>d==today?'오늘':d.slice(5).replace('-','.'),weekday=d=>'일월화수목금토'[new Date(d).getUTCDay()],uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6),clone=x=>JSON.parse(JSON.stringify(x))
const account = window.dfSession?.user;
const readOnly = account?.role === '조회자';
const key = account ? 'deepflow-user-' + account.id + '-' + account.area : 'deepflow-demo-v5.1'
let db,local=true
try{db=JSON.parse(localStorage.getItem(key))}catch{local=false}

function blank(t=-1,d=today) {
  return {id:uid(),t,d,type:0,what:'',result:'',next:'',rule:0,c:null,method:'',memo:'',who:'분석자 A',members:'A',url:''};
}
if(!db) db = connectedWorkspace
  ? {tasks:[], logs:[], drafts:[], stars:[], saved:[], review:[], dense:false, cards:false, collapsed:false}
  : sampleWorkspace();
if (account) db.drafts = db.drafts.filter(row => row.taskId || row.t < 0);
let page=0,date=today,focusId=-1,tab=0,filter=0,sort=0,chosen=new Set(),pick=new Set(),timer,search={q:'',scope:0,mode:-1,start:'',end:'',unit:'',sensor:'',step:'',recipe:'',pm:'',equipment:'',layer:'',category:'',period:'',equipmentStatus:'',basis:'all'},groups=false,rev=0
const T=db.tasks,L=db.logs,latest=t=>L.find(x=>x.t==t),draft=id=>db.drafts.find(o=>o.id===id),status=t=>tag(states[T[t].s],'c'+T[t].s,true),name=t=>T[t]?.n||'업무 미선택',tile=t=>`<span class="sq c${[2,0,4,3,5,1][t%6]}">${ic(symbols[t%8])}</span>`
function msg(s){let el=$('#toast');el.textContent=s;clearTimeout(timer);timer=setTimeout(()=>el.textContent='',3000)}
function menu(){$('aside').classList.toggle('open');$('#veil').hidden=!$('#veil').hidden}
