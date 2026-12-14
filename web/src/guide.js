const stops = [
  { id: 'overview', title: '認識 MSP Lab', detail: '從訊號到產業應用', question: '實驗室為什麼叫多媒體訊號處理實驗室？可以用一個研究題目介紹嗎？', fact: '台科大 MSP Lab 由郭景明教授帶領。研究資料涵蓋影像、視訊、聲音與文字，並和產業合作，例如工業瑕疵檢測。' },
  { id: 'medical', title: '醫學影像觀測站', detail: '看見病灶的形狀', question: '實驗室研究的腦腫瘤分割和分類，有什麼不同？', fact: '官網列有磁振影像中的腦腫瘤分割及分類，也列有眼底影像的青光眼辨識。可用白話解釋任務差異。' },
  { id: 'document', title: '文件解碼站', detail: '讀懂表格的行與列', question: '實驗室為什麼要分析表格結構？只認出文字還缺什麼？', fact: '官網列出表格結構分析、文字超解析度與發票文字分層，可用一張表格解釋結構與文字的差別。' },
  { id: 'learning', title: '學習補給站', detail: '找到自己的入門路線', question: '剛開始學電腦視覺，實驗室的技術論壇有哪些主題可以入門？', fact: '官網介紹的 Medium 論壇由研究人員與專題學生一起撰寫校訂，涵蓋 Linux、Python、電腦視覺、機器學習與深度學習。若建議閱讀順序，說明是個人建議。' },
];
const key = id => 'vroid.guide.v1.' + id;

export function setupGuide(start) {
  const panel = document.querySelector('#quick-guide');
  const list = panel.querySelector('.guide-grid');
  const buttons = new Map();
  const visited = new Set();
  function render() {
    for (const [id, button] of buttons) {
      const done = visited.has(id);
      button.classList.toggle('visited', done);
      button.querySelector('.stamp').textContent = done ? '✓' : '◇';
      button.setAttribute('aria-label', button.querySelector('b').textContent + (done ? '，已探索' : '，開始探索'));
    }
    panel.querySelector('output').textContent = visited.size + ' / ' + stops.length;
  }
  function sync() {
    for (const stop of stops) {
      try { if (localStorage.getItem(key(stop.id))) visited.add(stop.id); } catch {}
    }
    render();
  }
  for (const stop of stops) {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = '<span class="stamp" aria-hidden="true"></span><span><b></b><small></small></span>';
    button.querySelector('b').textContent = stop.title;
    button.querySelector('small').textContent = stop.detail;
    button.onclick = () => {
      if (document.querySelector('#chat-input').disabled) return;
      panel.open = false;
      start(stop.question, stop);
    };
    list.append(button);
    buttons.set(stop.id, button);
  }
  sync();
  window.addEventListener('storage', sync);
  panel.addEventListener('keydown', e => {
    if (e.key === 'Escape') { panel.open = false; panel.querySelector('summary').focus(); }
  });
  return id => {
    visited.add(id);
    try { localStorage.setItem(key(id), '1'); } catch {}
    render();
  };
}
