import { beginMediaTurn, updateExhibits } from './exhibits.js';
import { setupGuide } from './guide.js';
import { initGrowth } from './growth.js';
import { VRMStage } from './vrmStage.js';
import { SceneManager } from './sceneManager.js';
import { TTSQueue } from './ttsQueue.js';
import { getCareReply, reloadRagKnowledge, streamChat } from './chatClient.js';

const el = {
  bgStage: document.getElementById('bg-stage'),
  canvas: document.getElementById('vrm-canvas'),
  emptyCard: document.getElementById('vrm-empty-card'),
  dropOverlay: document.getElementById('drop-overlay'),
  scenePill: document.querySelector('.scene-pill'),
  sceneLabel: document.getElementById('scene-label'),
  bubble: document.getElementById('avatar-bubble'),
  bubbleText: document.getElementById('bubble-text'),
  speakingWave: document.getElementById('speaking-wave'),
  chatForm: document.getElementById('chat-form'),
  chatInput: document.getElementById('chat-input'),
  btnStop: document.getElementById('btn-stop'),
  btnHistory: document.getElementById('btn-history'),
  btnCloseHistory: document.getElementById('btn-close-history'),
  historyDrawer: document.getElementById('history-drawer'),
  historyList: document.getElementById('history-list'),
  btnSettings: document.getElementById('btn-settings'),
  settingsPopover: document.getElementById('settings-popover'),
  settingsStatus: document.getElementById('settings-status'),
  btnPickVrm: document.getElementById('btn-pick-vrm'),
  btnPickVrmHero: document.getElementById('btn-pick-vrm-hero'),
  vrmFileInput: document.getElementById('vrm-file-input'),
  btnResetCam: document.getElementById('btn-reset-cam'),
  btnReloadRag: document.getElementById('btn-reload-rag'),
  btnClearChat: document.getElementById('btn-clear-chat'),
  voiceOpts: Array.from(document.querySelectorAll('.voice-opt')),
};

let voiceProfile = localStorage.getItem('vfinal_voice_profile') || 'B';
let chatHistory = [];
let activeAbort = null;
let bubbleHideTimer = null;

function setSettingsStatus(msg) {
  el.settingsStatus.textContent = msg;
}

function updateVoiceUI() {
  el.voiceOpts.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.voice === voiceProfile);
  });
}

function appendHistoryItem(role, text) {
  const div = document.createElement('div');
  div.className = `hist-msg ${role}`;
  div.textContent = text;
  el.historyList.appendChild(div);
  el.historyList.scrollTop = el.historyList.scrollHeight;
  return div;
}

function showBubbleThinking() {
  el.bubble.classList.remove('care-reply');
  clearTimeout(bubbleHideTimer);
  bubbleHideTimer = null;
  el.bubble.classList.remove('hidden');
  el.bubbleText.innerHTML =
    '<div class="thinking-dots"><span></span><span></span><span></span></div>';
}

function setBubbleText(text) {
  clearTimeout(bubbleHideTimer);
  bubbleHideTimer = null;
  el.bubble.classList.remove('hidden');
  el.bubbleText.textContent = text;
  el.bubbleText.scrollTop = el.bubbleText.scrollHeight;
}

const exhibitScreen = document.querySelector('#tour-player');

function positionBubbleAboveHead({ x, y }) {
  if (el.bubble.classList.contains('hidden')) return;
  const { width, height } = el.bubble.getBoundingClientRect();
  const gap = 16;
  const margin = 12;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  let left = clamp(x - width / 2, margin, innerWidth - width - margin);
  let top = clamp(y - height - 18, 76, innerHeight - height - 84);

  if (!exhibitScreen.hidden) {
    const screen = exhibitScreen.getBoundingClientRect();
    const overlaps = left + width + gap > screen.left && left < screen.right + gap &&
      top + height + gap > screen.top && top < screen.bottom + gap;
    if (overlaps) {
      if (screen.left - gap - width >= margin) {
        left = screen.left - gap - width;
      } else if (screen.top - gap - height >= 76) {
        top = screen.top - gap - height;
      } else {
        top = screen.bottom + gap;
      }
    }
  }
  el.bubble.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
}

// 1. Initialize Background Auto-Scene Manager
const sceneManager = new SceneManager(el.bgStage, {
  onSceneChange: (scene) => {
    el.sceneLabel.textContent = `場景：${scene.name}`;
    el.scenePill.classList.remove('pulse');
    void el.scenePill.offsetWidth;
    el.scenePill.classList.add('pulse');
  },
});

// 2. Initialize 3D VRM Stage
const vrmStage = new VRMStage(el.canvas, {
  onHeadPosition: positionBubbleAboveHead,
  onModelLoaded: (label) => {
    el.emptyCard.classList.add('hidden');
    setSettingsStatus(`已載入模型：${label}`);
  },
  onModelError: (err) => {
    setSettingsStatus(`模型載入失敗：${err?.message || err}`);
  },
});

let careRequest = null;
const rewardLabQuestion = initGrowth(vrmStage, reactToCare);

async function reactToCare(action, bond, annoyed) {
  if (careRequest && (!annoyed || careRequest.annoyed)) return;
  const previousVideo = careRequest?.pausedVideo;
  if (careRequest) {
    careRequest.abort();
    careQueue.stop();
  }
  if ((action !== 'pet' && (activeAbort || ttsQueue.isPlaying))) return;
  const video = document.querySelector('#tour-player:not([hidden]) video');
  const resumeVideo = video && (!video.paused || previousVideo === video);
  if (resumeVideo) video.pause();
  ttsQueue.pause();
  vrmStage.setEmotion(annoyed ? 'angry' : action === 'pet' ? 'relaxed' : 'happy');
  setBubbleText(annoyed ? '先別摸了，讓我休息一下！' : action === 'pet' ? '摸摸頭…' : '收到草莓…');
  const controller = new AbortController();
  controller.annoyed = annoyed;
  controller.pausedVideo = resumeVideo ? video : null;
  careRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 15000);
  const model = vrmStage.vrm;
  let reply = annoyed ? { text: '摸太多次了，讓我休息一下啦！', emotion: 'angry' } : { text: bond[action], emotion: bond.emotion };
  try {
    reply = await getCareReply(action, bond, controller.signal, annoyed);
  } catch {
    // Keep the interaction responsive when inference is unavailable.
  } finally {
    clearTimeout(timeout);
  }
  if (careRequest !== controller) return;
  if (model !== vrmStage.vrm) { careRequest = null; ttsQueue.resume(); closeIdleBubble(); return; }
  el.bubble.classList.add('care-reply');
  setBubbleText(reply.text);
  vrmStage.setEmotion(reply.emotion);
  try {
    await careQueue.enqueue(reply.text, reply.emotion);
  } finally {
    if (careRequest === controller) {
      careRequest = null;
      ttsQueue.resume();
      closeIdleBubble();
      if (resumeVideo && video.isConnected && !video.closest('#tour-player').hidden) video.play().catch(() => {});
    }
  }
}

// 3. Initialize Sentence-Queued GPT-SoVITS TTS + Lip-Sync
const playbackOptions = {
  getVoice: () => voiceProfile,
  onLipSync: (metrics) => vrmStage.setLipSync(metrics),
  onSentenceStart: (emotion, sentence) => {
    setBubbleText(sentence);
    vrmStage.setEmotion(emotion);
  },
  onSpeakingChange: (speaking) => {
    vrmStage.setSpeaking(speaking);
    el.speakingWave.classList.toggle('hidden', !speaking);
    if (!speaking) closeIdleBubble();
  },
  onError: (err) => {
    showBubbleError("語音暫時無法播放，完整回答可在對話紀錄查看。");
    console.error('[TTS]', err);
    setSettingsStatus(`語音錯誤：${err.message}`);
  },
};
const ttsQueue = new TTSQueue(playbackOptions);
const careQueue = new TTSQueue(playbackOptions);

function closeIdleBubble() {
  if (activeAbort || careRequest || ttsQueue.isPlaying || careQueue.isPlaying || bubbleHideTimer) return;
  el.bubble.classList.add('hidden');
  vrmStage.setEmotion('neutral');
}

function showBubbleError(message) {
  setBubbleText(message);
  bubbleHideTimer = setTimeout(() => {
    bubbleHideTimer = null;
    closeIdleBubble();
  }, 6000);
}

function setBusy(busy) {
  el.btnStop.classList.toggle('hidden', !busy);
  el.chatInput.disabled = false;
}

function stopCurrentTurn() {
  careRequest?.abort();
  careRequest = null;
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  careQueue.stop();
  ttsQueue.stop();
  vrmStage.setEmotion('neutral');
  setBusy(false);
}

const markStopVisited = setupGuide(handleUserMessage);

async function handleUserMessage(userText, stop = null) {
  const cleaned = userText.trim();
  if (!cleaned) return;

  stopCurrentTurn();
  setBusy(true);
  beginMediaTurn(cleaned, stop);
  appendHistoryItem('user', cleaned);
  showBubbleThinking();

  // Keep a compact sliding window of recent turns
  const recentHistory = chatHistory.slice(-12);
  const messages = [
    { role: 'system', content: sceneManager.buildSceneSystemPrompt() + (stop ? '\n本次導覽依據 MSP Lab 官網簡介：' + stop.fact + ' 不要虛構研究成效、數據或文章名稱。' : '') },
    ...recentHistory,
    { role: 'user', content: cleaned },
  ];

  const controller = new AbortController();
  activeAbort = controller;

  let assistantHistoryEl = null;
  let sceneSwitchedByTag = false;

  try {
    const result = await streamChat({
      messages,
      signal: controller.signal,
      onScene: (sceneId) => {
        if (sceneManager.switchTo(sceneId)) {
          sceneSwitchedByTag = true;
        }
      },
      onEmotion: (emotion) => {
        if (careRequest || controller.signal.aborted) return;
        vrmStage.setEmotion(emotion || 'neutral');
      },
      onDelta: (_delta, fullText) => {
        if (controller.signal.aborted) return;
        updateExhibits(cleaned + " " + fullText);
        if (!assistantHistoryEl) {
          assistantHistoryEl = appendHistoryItem('assistant', fullText);
        } else {
          assistantHistoryEl.textContent = fullText;
          el.historyList.scrollTop = el.historyList.scrollHeight;
        }
      },
      onSentence: (sentence, emotion) => {
        if (controller.signal.aborted) return;
        for (const phrase of sentence.match(/.{1,44}(?:[，、；,;]|$)|.{1,44}/gu) || []) {
          ttsQueue.enqueue(phrase, emotion);
        }
      },
    });

    if (controller.signal.aborted) return;
    if (!sceneSwitchedByTag) {
      const fallbackScene =
        sceneManager.matchSceneByKeywords(cleaned) ||
        sceneManager.matchSceneByKeywords(result.text);
      if (fallbackScene) {
        sceneManager.switchTo(fallbackScene);
      }
    }

    if (result.text) {
      if (result.completed && !controller.signal.aborted) {
        rewardLabQuestion(cleaned, result.scene);
        if (stop) markStopVisited(stop.id);
      }
      chatHistory.push({ role: 'user', content: cleaned });
      chatHistory.push({ role: 'assistant', content: result.text });
    }
  } catch (err) {
    if (err?.name !== 'AbortError') {
      console.error('[Chat]', err);
      showBubbleError(`連線失敗：${err.message}`);
    }
  } finally {
    if (activeAbort === controller) {
      activeAbort = null;
      closeIdleBubble();
      setBusy(false);
      el.chatInput.focus();
    }
  }
}

// --- Event Wiring ---
el.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = el.chatInput.value;
  if (!text.trim()) return;
  el.chatInput.value = '';
  handleUserMessage(text);
});

el.btnStop.addEventListener('click', () => {
  stopCurrentTurn();
  el.chatInput.focus();
});

el.btnHistory.addEventListener('click', () => {
  el.settingsPopover.classList.add('hidden');
  el.historyDrawer.classList.toggle('hidden');
});

el.btnCloseHistory.addEventListener('click', () => {
  el.historyDrawer.classList.add('hidden');
});

el.btnSettings.addEventListener('click', () => {
  el.historyDrawer.classList.add('hidden');
  el.settingsPopover.classList.toggle('hidden');
});

document.addEventListener('click', (e) => {
  if (
    !el.settingsPopover.classList.contains('hidden') &&
    !el.settingsPopover.contains(e.target) &&
    !el.btnSettings.contains(e.target)
  ) {
    el.settingsPopover.classList.add('hidden');
  }
});

el.voiceOpts.forEach((btn) => {
  btn.addEventListener('click', () => {
    voiceProfile = btn.dataset.voice || 'B';
    localStorage.setItem('vfinal_voice_profile', voiceProfile);
    updateVoiceUI();
    setSettingsStatus(`已切換音色：Profile ${voiceProfile}`);
  });
});

el.btnResetCam.addEventListener('click', () => {
  vrmStage.resetCamera();
  setSettingsStatus('已重設鏡頭視角');
});

el.btnReloadRag.addEventListener('click', async () => {
  setSettingsStatus('正在重新索引知識庫...');
  try {
    const res = await reloadRagKnowledge();
    setSettingsStatus(`索引完成：${res.total_sources} 份文件、${res.total_chunks} 段`);
  } catch (err) {
    setSettingsStatus(`索引失敗：${err.message}`);
  }
});

el.btnClearChat.addEventListener('click', () => {
  stopCurrentTurn();
  chatHistory = [];
  beginMediaTurn('');
  el.historyList.innerHTML = '';
  el.bubble.classList.add('hidden');
  sceneManager.switchTo('default');
  setSettingsStatus('已清除對話紀錄');
});

// VRM file picker + drag & drop
const openVrmPicker = () => el.vrmFileInput.click();
el.btnPickVrm.addEventListener('click', openVrmPicker);
el.btnPickVrmHero.addEventListener('click', openVrmPicker);

el.vrmFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  await vrmStage.loadVRMFromFile(file);
  el.vrmFileInput.value = '';
});

let dragCounter = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragCounter += 1;
  el.dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) el.dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragCounter = 0;
  el.dropOverlay.classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (file && file.name.toLowerCase().endsWith('.vrm')) {
    await vrmStage.loadVRMFromFile(file);
  } else if (file) {
    setSettingsStatus('請拖曳副檔名為 .vrm 的 3D 角色模型');
  }
});

// --- Bootstrap ---
async function bootstrap() {
  updateVoiceUI();
  await sceneManager.init();

  // Auto-load default VRM if placed in web/public/avatar/avatar.vrm
  try {
    const probe = await fetch('/avatar/avatar.vrm', { method: 'HEAD' });
    if (probe.ok) {
      await vrmStage.loadVRMFromURL('/avatar/avatar.vrm', 'avatar.vrm');
    }
  } catch {
    // No pre-placed avatar.vrm yet; keep empty card visible
  }

  el.chatInput.focus();
}

bootstrap();
