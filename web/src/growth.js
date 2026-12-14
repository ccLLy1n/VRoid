const storageKey = 'vroid.growth.xp.v1';
const levelSize = 100;
const rewards = {
  feed: { xp: 5, label: '餵食' },
  pet: { xp: 3, label: '撫摸' },
  question: { xp: 10, label: '實驗室問答' },
};

function readXP() {
  const xp = Number(localStorage.getItem(storageKey));
  return Number.isSafeInteger(xp) && xp >= 0 ? xp : 0;
}

const bonds = [
  { min: 1, name: '初次相識', tone: '才剛認識，略帶驚喜，有禮地致謝，保留一點距離。', feed: '謝謝你，這顆草莓看起來好甜。', pet: '咦？有點害羞，謝謝你。', emotion: 'surprised' },
  { min: 3, name: '熟悉夥伴', tone: '相處漸熟，輕快自然，願意說出自己的小喜好。', feed: '你挑的草莓好香，我喜歡！', pet: '這樣摸剛剛好，好舒服。', emotion: 'happy' },
  { min: 6, name: '默契好友', tone: '像有默契的好友，可以俏皮地接話或逗對方笑。', feed: '又被你猜中啦，我就是想吃草莓！', pet: '被你發現我在等摸摸啦。', emotion: 'happy' },
  { min: 10, name: '知心搭檔', tone: '非常信任對方，放鬆、坦率，有老朋友間自在的默契。', feed: '來，一人一半，留了最甜的給你。', pet: '嗯，就這樣，跟你待著很安心。', emotion: 'relaxed' },
];

function relationship(xp) {
  const level = Math.floor(xp / levelSize) + 1;
  const tier = bonds.filter(bond => bond.min <= level).at(-1);
  return { ...tier, level, next: bonds.find(bond => bond.min > level) };
}

function render(xp) {
  const bond = relationship(xp);
  document.querySelector('#growth-level').textContent = 'Lv. ' + bond.level;
  document.querySelector('#bond-title').textContent = bond.name;
  document.querySelector('#bond-next').textContent = bond.next ? 'Lv. ' + bond.next.min + ' · ' + bond.next.name : '已達最高默契';
  document.querySelectorAll('.bond-stars i').forEach((star,i) => star.classList.toggle('lit', bond.level >= bonds[i].min));
  document.querySelector('#growth-points').textContent = xp % levelSize + ' / 100 XP';
  document.querySelector('#growth-progress').value = xp % levelSize;
}

export function initGrowth(stage, onCare) {
  const feedback = document.querySelector('#growth-feedback');
  const addXP = async (action) => {
    const save = () => {
      const previous = readXP();
      const reward = rewards[action];
      const next = previous + reward.xp;
      localStorage.setItem(storageKey, String(next));
      render(next);
      const upgraded = Math.floor(next / levelSize) > Math.floor(previous / levelSize);
      feedback.textContent = reward.label + ' +' + reward.xp + ' XP' + (upgraded ? ' · 升級了！' : '');
      return relationship(next);
    };
    try {
      if (navigator.locks) return await navigator.locks.request(storageKey, save);
      return save();
    } catch {
      feedback.textContent = '無法儲存進度，請確認瀏覽器允許網站儲存資料。';
    }
  };

  render(readXP());
  window.addEventListener('storage', (event) => {
    if (!event.key || event.key === storageKey) render(readXP());
  });
  let reactionTimer;
  let recentPets = [];
  const rewardCare = (action) => {
    if (action === 'pet') {
      const now = performance.now();
      recentPets = recentPets.filter(time => now - time < 60000);
      recentPets.push(now);
    }
    const annoyed = action === 'pet' && recentPets.length > 5;
    addXP(action).then(bond => { if (bond) onCare(action, bond, annoyed); });
    if (annoyed || stage.isSpeaking) return;
    const emotion = action === 'feed' ? 'happy' : 'relaxed';
    stage.setEmotion(emotion);
    clearTimeout(reactionTimer);
    reactionTimer = setTimeout(() => {
      if (!stage.isSpeaking && stage.currentEmotion === emotion) stage.setEmotion('neutral');
    }, 1600);
  };
  bindCareGestures(stage, rewardCare, feedback);
  return (question, scene) => {
    const labScene = scene === 'lab_intro' || scene === 'project_demo';
    const topic = /實驗室|研究室|郭景明|專題|碩士班|指導教授|實驗設備|推甄|lab(?:oratory)?\b/i;
    if (labScene || topic.test(question)) addXP('question');
  };
}

function inside(region, x, y) {
  return region && region.rx > 0 && region.ry > 0 &&
    ((x - region.x) / region.rx) ** 2 + ((y - region.y) / region.ry) ** 2 <= 1;
}

function bindCareGestures(stage, reward, feedback) {
  const canvas = stage.canvas;
  const food = document.querySelector('#growth-food');
  let stroke = null;
  let held = null;
  let drag = null;
  const resetStroke = () => { stroke = null; canvas.classList.remove('petting'); };
  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 ||
        !inside(stage.getCareTargets()?.head, event.clientX, event.clientY)) return;
    event.stopImmediatePropagation();
    held = event.pointerId;
    canvas.setPointerCapture(held);
    resetStroke();
  }, true);
  canvas.addEventListener('pointermove', event => {
    const head = stage.getCareTargets()?.head;
    if (drag || !event.isPrimary || (event.buttons && event.pointerId !== held) ||
        !inside(head, event.clientX, event.clientY)) { resetStroke(); return; }
    canvas.classList.add('petting');
    const x = event.clientX;
    const now = performance.now();
    if (!stroke || now - stroke.time > 1000 || stroke.model !== stage.vrm) {
      stroke = { anchor: x, direction: 0, time: now, model: stage.vrm };
      return;
    }
    stroke.time = now;
    const delta = x - stroke.anchor;
    const direction = Math.sign(delta);
    if (stroke.direction === direction) { stroke.anchor = x; return; }
    if (Math.abs(delta) < Math.max(5, head.rx * 0.42)) return;
    if (stroke.direction) { reward('pet'); stroke = null; return; }
    stroke.direction = direction;
    stroke.anchor = x;
  });
  canvas.addEventListener('pointerleave', resetStroke);
  canvas.addEventListener('lostpointercapture', () => { held = null; resetStroke(); });

  const finish = (event, drop) => {
    if (!drag || (event.pointerId != null && event.pointerId !== drag.id)) return;
    const targets = stage.getCareTargets();
    const hit = drop && drag.model === stage.vrm && targets?.faceVisible &&
      inside(targets.mouth, event.clientX, event.clientY);
    cancelAnimationFrame(drag.frame);
    drag.icon.remove();
    drag.marker.remove();
    drag = null;
    if (hit) reward('feed');
    else feedback.textContent = '把草莓拖到嘴邊的圓圈，再放開。';
  };
  food.addEventListener('pointerdown', event => {
    if (drag || !event.isPrimary || event.button !== 0) return;
    if (!stage.vrm) { feedback.textContent = '請先載入角色。'; return; }
    event.preventDefault();
    resetStroke();
    const icon = document.createElement('span');
    icon.className = 'care-drag-icon';
    icon.textContent = food.textContent;
    const marker = document.createElement('span');
    marker.className = 'care-mouth-marker';
    icon.setAttribute('aria-hidden', 'true');
    marker.setAttribute('aria-hidden', 'true');
    document.body.append(marker, icon);
    drag = { id: event.pointerId, model: stage.vrm, icon, marker,
      x: event.clientX, y: event.clientY, frame: 0 };
    food.setPointerCapture(event.pointerId);
    const draw = () => {
      const targets = stage.getCareTargets();
      marker.hidden = !targets?.faceVisible;
      if (targets?.faceVisible) {
        const mouth = targets.mouth;
        Object.assign(marker.style, { left: mouth.x + 'px', top: mouth.y + 'px',
          width: mouth.rx * 2 + 'px', height: mouth.ry * 2 + 'px' });
        marker.classList.toggle('ready', inside(mouth, drag.x, drag.y));
      }
      icon.style.left = drag.x + 'px';
      icon.style.top = drag.y + 'px';
      drag.frame = requestAnimationFrame(draw);
    };
    draw();
  });
  window.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) { drag.x = event.clientX; drag.y = event.clientY; }
  });
  window.addEventListener('pointerup', event => finish(event, true), true);
  window.addEventListener('pointercancel', event => finish(event, false));
  window.addEventListener('blur', event => { resetStroke(); finish(event, false); });
}
