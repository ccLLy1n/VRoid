import { labStudio } from './labStudio.js';
export class SceneManager {
  constructor(stageEl, { onSceneChange } = {}) {
    this.stageEl = stageEl;
    this.onSceneChange = onSceneChange || (() => {});
    this.scenes = [];
    this.sceneMap = new Map();
    this.currentSceneId = null;
    this.activeLayerIndex = 0;

    // Two layers for smooth cross-fade transitions
    this.layers = [this._createLayer(), this._createLayer()];
    this.layers.forEach((layer) => this.stageEl.appendChild(layer));
  }

  _createLayer() {
    const el = document.createElement('div');
    el.className = 'bg-layer';
    return el;
  }

  async init() {
    const res = await fetch('/scenes.json', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`無法讀取 scenes.json (HTTP ${res.status})`);
    }
    const config = await res.json();
    this.scenes = Array.isArray(config.scenes) ? config.scenes : [];
    this.sceneMap = new Map(this.scenes.map((s) => [s.id, s]));

    const initialId = config.defaultScene || this.scenes[0]?.id;
    if (initialId) {
      this.switchTo(initialId, { force: true });
    }
  }

  buildSceneSystemPrompt() {
    const listText = this.scenes
      .map((s) => `- ${s.id}（${s.name}）：${s.description}`)
      .join('\n');

    return [
      '你是台科大郭景明教授實驗室的 3D 虛擬導覽助手，個性活潑自然、講話像親切又帶點幽默感的台灣大學生學姊，絕對不要官腔或說教。',
      '【口語與自由度規範】',
      '1. 使用自然生動的繁體中文口語，控制在 2 到 4 句、直接適合朗讀，不要使用 Markdown 符號、星號或條列編號。',
      '2. 適度加入語氣詞與標點（例如「喔！」「啦～」「欸？」「真的假的！」），幫助語音合成表現出自然的音高起伏與情緒。',
      '3. 當使用者開無害的日常玩笑、講台式網路梗或要求唸出無傷大雅的搞笑詞彙時，保持幽默輕鬆配合即可，不要過度拒絕或進行道德說教；但仍不鼓勵真正傷害他人的行為。',
      '4. 若知識庫有對應的實驗室真實回答（例如「想多了」「教授很chill」「先問AI再問學長」），請自然忠實地用活潑語氣轉述，不要把有趣的實話改得太死板。',
      '【重要控制格式】每次回覆的最開頭「必須」先輸出一組控制標籤，格式為 `[SCENE:場景ID][EMOTION:情緒]`，然後緊接著正常回答內容。',
      '可用情緒：happy、surprised、relaxed、angry、sad、neutral。',
      '請根據使用者問題與目前對話主題，從以下場景中挑選最適合的一個場景 ID：',
      listText,
      '範例：`[SCENE:lab_intro][EMOTION:happy]哈囉！我們是台科大郭景明教授的實驗室喔！主要研究影像處理跟生成式AI，氣氛超free的啦～`',
    ].join('\n');
  }

  matchSceneByKeywords(text) {
    if (!text) return null;
    const lowered = text.toLowerCase();
    let bestId = null;
    let bestHits = 0;
    for (const scene of this.scenes) {
      if (scene.id === 'default') continue;
      const keywords = Array.isArray(scene.keywords) ? scene.keywords : [];
      let hits = 0;
      for (const kw of keywords) {
        if (kw && lowered.includes(String(kw).toLowerCase())) {
          hits += 1;
        }
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestId = scene.id;
      }
    }
    return bestId;
  }

  switchTo(sceneId, { force = false } = {}) {
    const scene = this.sceneMap.get(sceneId);
    if (!scene) return false;
    if (!force && this.currentSceneId === scene.id) return false;

    this.currentSceneId = scene.id;
    const nextIdx = 1 - this.activeLayerIndex;
    const nextLayer = this.layers[nextIdx];
    const prevLayer = this.layers[this.activeLayerIndex];

    nextLayer.innerHTML = '';
    nextLayer.style.background =
      scene.fallbackGradient ||
      'radial-gradient(circle at 50% 35%, #1e293b 0%, #0f172a 60%, #020617 100%)';

    const showFallbackBadge = () => {
      if (scene.type === 'gradient') return;
      const badge = document.createElement('div');
      badge.className = 'bg-placeholder-watermark';
      badge.innerHTML = `<span>${scene.name}</span><small>放入 web/public${scene.src} 即可自動播放背景媒體</small>`;
      nextLayer.appendChild(badge);
    };

    if (scene.type === 'gradient') {
      nextLayer.appendChild(labStudio());
    } else if (scene.type === 'video' && scene.src) {
      const video = document.createElement('video');
      video.className = 'bg-media';
      video.src = scene.src;
      video.autoplay = true;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.addEventListener('error', () => {
        video.remove();
        showFallbackBadge();
      });
      nextLayer.appendChild(video);
      video.play().catch(() => {});
    } else if (scene.type === 'image' && scene.src) {
      const img = document.createElement('img');
      img.className = 'bg-media';
      img.src = scene.src;
      img.alt = scene.name;
      img.addEventListener('error', () => {
        img.remove();
        showFallbackBadge();
      });
      nextLayer.appendChild(img);
    }

    // Trigger CSS cross-fade
    requestAnimationFrame(() => {
      nextLayer.classList.add('is-active');
      prevLayer.classList.remove('is-active');
      setTimeout(() => {
        if (!prevLayer.classList.contains('is-active')) {
          const oldVid = prevLayer.querySelector('video');
          if (oldVid) oldVid.pause();
        }
      }, 850);
    });

    this.activeLayerIndex = nextIdx;
    this.onSceneChange(scene);
    return true;
  }
}
