// Filter and sort the complete list first. Only mount the visible page.
function appendPages(panel, rows, renderRows, size = 100, remote = null) {
  const total = remote?.total ?? rows.length;
  if (total <= size) {
    panel.insertAdjacentHTML('beforeend',renderRows(rows));
    return;
  }
  const count = Math.ceil(total / size);
  const controls = document.createElement('div');
  controls.className = 'row pageControls';
  controls.innerHTML = '<button class="btn" data-first>처음</button><button class="btn" data-prev>이전</button>' +
    '<label><input type="number" aria-label="페이지 번호" min="1" max="' + count + '"> / ' + count + '쪽</label>' +
    '<button class="btn" data-next>다음</button><button class="btn" data-last>마지막</button>' +
    '<small role="status"></small>';
  const body = document.createElement('div');
  body.className = 'pageBody';
  panel.append(controls,body);
  const input = controls.querySelector('input');
  const [first,prev,next,last] = controls.querySelectorAll('button');
  let current = remote?.page ?? 1;
  function draw(number) {
    const target = Number.isInteger(number) ? Math.min(count,Math.max(1,number)) : current;
    if(remote && target!==current) return remote.load(target);
    current = target;
    const start = (current-1)*size;
    input.value = current;
    first.disabled = prev.disabled = current===1;
    next.disabled = last.disabled = current===count;
    controls.querySelector('small').textContent = (start+1)+'–'+Math.min(start+size,total)+'건 표시';
    body.innerHTML = renderRows(remote ? rows : rows.slice(start,start+size));
  }
  first.onclick = ()=>draw(1);
  prev.onclick = ()=>draw(current-1);
  next.onclick = ()=>draw(current+1);
  last.onclick = ()=>draw(count);
  input.onchange = ()=>draw(input.valueAsNumber);
  input.onkeydown = event=>{ if(event.key==='Enter') input.blur(); };
  draw(current);
}
