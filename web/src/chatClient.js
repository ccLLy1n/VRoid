const GATEWAY_BASE = 'http://127.0.0.1:8000';

/**
 * Incrementally strips `[SCENE:xxx]` and `[EMOTION:xxx]` control tags ANYWHERE in the stream
 * (supporting per-sentence emotion shifts inside one reply) while streaming clean visible text.
 */
class ControlTagParser {
  constructor({ onScene, onEmotion, onText }) {
    this.onScene = onScene || (() => {});
    this.onEmotion = onEmotion || (() => {});
    this.onText = onText || (() => {});
    this.buffer = '';
    this.hasEmittedText = false;
  }

  _emitText(raw) {
    let text = raw;
    if (!this.hasEmittedText) {
      text = text.replace(/^\s+/, '');
    }
    if (!text) return;
    this.hasEmittedText = true;
    this.onText(text);
  }

  push(chunk) {
    this.buffer += chunk;

    while (this.buffer.length > 0) {
      const openIdx = this.buffer.indexOf('[');
      if (openIdx === -1) {
        this._emitText(this.buffer);
        this.buffer = '';
        return;
      }

      if (openIdx > 0) {
        this._emitText(this.buffer.slice(0, openIdx));
        this.buffer = this.buffer.slice(openIdx);
      }

      const closeIdx = this.buffer.indexOf(']');
      if (closeIdx === -1) {
        // Wait for closing bracket unless it's clearly not a short control tag
        if (this.buffer.length > 36) {
          this._emitText(this.buffer.slice(0, 1));
          this.buffer = this.buffer.slice(1);
          continue;
        }
        return;
      }

      const tag = this.buffer.slice(1, closeIdx).trim();
      const sceneMatch = /^SCENE\s*:\s*([a-zA-Z0-9_-]+)$/i.exec(tag);
      const emotionMatch = /^EMOTION\s*:\s*([a-zA-Z0-9_-]+)$/i.exec(tag);

      if (sceneMatch) {
        this.onScene(sceneMatch[1]);
        this.buffer = this.buffer.slice(closeIdx + 1);
        continue;
      }
      if (emotionMatch) {
        this.onEmotion(emotionMatch[1].toLowerCase());
        this.buffer = this.buffer.slice(closeIdx + 1);
        continue;
      }

      // Not a control tag -> emit '[' and keep scanning
      this._emitText('[');
      this.buffer = this.buffer.slice(1);
    }
  }

  flush() {
    if (this.buffer) {
      this._emitText(this.buffer);
      this.buffer = '';
    }
  }
}

/**
 * Splits streamed text into natural spoken phrases while:
 * 1. Keeping each phrase tagged with its own active emotion
 * 2. Merging tiny interjections (< 8 chars like "欸！") into the next phrase so GPT-SoVITS
 *    always has enough context to form natural pitch arcs and never errors on punctuation-only chunks.
 */
class SentenceSplitter {
  constructor(onSentence) {
    this.onSentence = onSentence;
    this.buf = '';
    this.emotion = 'neutral';
  }

  _hasSpeakable(str) {
    return /[\u4e00-\u9fffA-Za-z0-9]/.test(str);
  }

  setEmotion(nextEmotion) {
    const normalized = (nextEmotion || 'neutral').trim().toLowerCase();
    if (normalized === this.emotion) return;
    // If we already accumulated a meaningful phrase under the previous emotion, flush it before switching
    if (this.buf.trim().length >= 8 && this._hasSpeakable(this.buf)) {
      const piece = this.buf.trim();
      this.buf = '';
      this.onSentence(piece, this.emotion);
    }
    this.emotion = normalized;
  }

  push(text) {
    this.buf += text;
    while (true) {
      const strong = /[。！？!?\n]+/.exec(this.buf);
      if (strong) {
        const end = strong.index + strong[0].length;
        const candidate = this.buf.slice(0, end).trim();
        // If too short (< 8 chars), keep it merged with the next phrase unless there's a newline
        if (candidate.length < 8 && !strong[0].includes('\n')) {
          // Check if there is ANOTHER strong delimiter further ahead
          const rest = this.buf.slice(end);
          const second = /[。！？!?\n]+/.exec(rest);
          if (!second) break;
          const end2 = end + second.index + second[0].length;
          const combined = this.buf.slice(0, end2).trim();
          this.buf = this.buf.slice(end2);
          if (combined && this._hasSpeakable(combined)) {
            this.onSentence(combined, this.emotion);
          }
          continue;
        }
        this.buf = this.buf.slice(end);
        if (candidate && this._hasSpeakable(candidate)) {
          this.onSentence(candidate, this.emotion);
        }
        continue;
      }

      if (this.buf.length >= 34) {
        const soft = /[，、；,;：:]+/.exec(this.buf.slice(16));
        if (soft) {
          const end = 16 + soft.index + soft[0].length;
          const piece = this.buf.slice(0, end).trim();
          this.buf = this.buf.slice(end);
          if (piece && this._hasSpeakable(piece)) {
            this.onSentence(piece, this.emotion);
          }
          continue;
        }
      }
      break;
    }
  }

  flush() {
    const rest = this.buf.trim();
    this.buf = '';
    if (rest && this._hasSpeakable(rest)) {
      this.onSentence(rest, this.emotion);
    }
  }
}

export async function streamChat({
  messages,
  model = 'airi-local-vlm',
  signal,
  onScene,
  onEmotion,
  onDelta,
  onSentence,
}) {
  const response = await fetch(`${GATEWAY_BASE}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      model,
      stream: true,
      messages,
    }),
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gateway HTTP ${response.status}: ${errText.slice(0, 200)}`);
  }

  let completed = false;
  let fullVisibleText = '';
  let detectedScene = null;
  let firstEmotionEmitted = false;

  const splitter = new SentenceSplitter((sentence, emo) => {
    if (onSentence) onSentence(sentence, emo);
  });

  const tagParser = new ControlTagParser({
    onScene: (sceneId) => {
      detectedScene = sceneId;
      if (onScene) onScene(sceneId);
    },
    onEmotion: (emotion) => {
      splitter.setEmotion(emotion);
      if (!firstEmotionEmitted) {
        firstEmotionEmitted = true;
        if (onEmotion) onEmotion(emotion);
      }
    },
    onText: (visible) => {
      fullVisibleText += visible;
      if (onDelta) onDelta(visible, fullVisibleText);
      splitter.push(visible);
    },
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let sseBuffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuffer += decoder.decode(value, { stream: true });

    const lines = sseBuffer.split(/\r?\n/);
    sseBuffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const dataStr = line.slice(5).trim();
      if (dataStr === '[DONE]') completed = true;
      if (!dataStr || completed) continue;

      try {
        const parsed = JSON.parse(dataStr);
        const content = parsed.choices?.[0]?.delta?.content;
        if (content) {
          tagParser.push(content);
        }
      } catch {
        // Ignore partial JSON frames
      }
    }
  }

  tagParser.flush();
  splitter.flush();

  return { text: fullVisibleText.trim(), scene: detectedScene, completed };
}

export async function reloadRagKnowledge() {
  const res = await fetch(`${GATEWAY_BASE}/rag/ingest`, { method: 'POST' });
  if (!res.ok) throw new Error(`RAG ingest HTTP ${res.status}`);
  return res.json();
}

export async function getCareReply(action, bond, signal, annoyed = false) {
  const response = await fetch(GATEWAY_BASE + '/v1/chat/completions', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'airi-local-vlm', stream: false, max_tokens: 100,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: `你是台灣實驗室的導覽學姊。你與玩家的關係為 Lv. ${bond.level}「${bond.name}」。互動語氣：${bond.tone} 在此階段內，等級越高越熟悉。根據這次動作，選擇符合熟悉程度的表情，自然回一句繁體中文短句（20字內）。不要報出等級、編造共同經歷或加旁白。只輸出 JSON，text 是台詞， emotion 選 ${annoyed ? 'angry。你被連續摸頭太多次，現在生氣了，依熟悉程度請對方停手' : 'happy、relaxed、surprised 或 neutral'}。` },
        { role: 'user', content: annoyed ? '我在一分鐘內已經摸了你的頭超過五次。' : action === 'feed' ? '我剛餵了你一顆草莓。' : '我剛輕輕摸了摸你的頭。' },
      ],
    }),
  });
  if (!response.ok) throw new Error('互動回應 HTTP ' + response.status);
  const data = await response.json();
  const reply = JSON.parse(data.choices[0].message.content);
  if (typeof reply.text !== 'string' || !reply.text.trim()) throw new Error('互動台詞為空');
  return { text: reply.text.trim().slice(0, 60),
    emotion: annoyed ? 'angry' : ['happy', 'surprised', 'relaxed', 'neutral'].includes(reply.emotion) ? reply.emotion : bond.emotion };
}
