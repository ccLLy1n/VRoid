export class TTSQueue {
  constructor({
    ttsEndpoint = 'http://127.0.0.1:8001/v1/audio/speech',
    getVoice = () => 'B',
    onLipSync = () => {},
    onSpeakingChange = () => {},
    onSentenceStart = () => {},
    onError = () => {},
  } = {}) {
    this.ttsEndpoint = ttsEndpoint;
    this.getVoice = getVoice;
    this.onLipSync = onLipSync;
    this.onSpeakingChange = onSpeakingChange;
    this.onSentenceStart = onSentenceStart;
    this.onError = onError;

    this.audioCtx = null;
    this.analyser = null;
    this.timeData = null;
    this.freqData = null;

    this.queue = [];
    this.isPlaying = false;
    this.currentSource = null;
    this.sessionToken = 0;
    this.activeControllers = new Set();
    this._rafId = null;
  }

  _ensureAudioContext() {
    if (!this.audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioCtx();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.45;
      this.analyser.connect(this.audioCtx.destination);
      this.timeData = new Uint8Array(this.analyser.fftSize);
      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    }
    if (!this.hold && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
  }

  enqueue(sentence, emotion = 'neutral') {
    const text = (sentence || '').trim();
    if (!text) return;

    this._ensureAudioContext();
    const token = this.sessionToken;
    this.queue.push({ text, emotion, token, voice: this.getVoice() });
    if (!this.isPlaying) return this._drain();
  }

  pause() {
    if (this.hold) return;
    this.hold = new Promise(resolve => { this.release = resolve; });
    if (this.audioCtx) this.audioCtx.suspend().catch(() => {});
    this.onLipSync({ volume: 0, brightness: 0.5 });
  }

  resume() {
    if (!this.hold) return;
    this.hold = null;
    this.release();
    if (this.currentSource && this.playingItem) {
      this.onSentenceStart(this.playingItem.emotion, this.playingItem.text);
      this.onSpeakingChange(true);
    }
    if (this.audioCtx) this.audioCtx.resume().catch(() => {});
  }

  _synthesize(text, emotion, voice) {
    const controller = new AbortController();
    this.activeControllers.add(controller);

    return fetch(this.ttsEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: 'gpt-sovits-v2proplus',
        input: text,
        voice,
        response_format: 'wav',
        speed: 1.0,
        emotion: emotion || 'neutral',
      }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          throw new Error(`TTS HTTP ${res.status}: ${detail.slice(0, 160)}`);
        }
        return res.arrayBuffer();
      })
      .finally(() => {
        this.activeControllers.delete(controller);
      });

  }

  async _drain() {
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.onSpeakingChange(true);
    this._startLipSyncLoop();

    const generation = this.sessionToken;
    while (generation === this.sessionToken && this.queue.length > 0) {
      if (this.hold) await this.hold;
      if (generation !== this.sessionToken) return;
      const item = this.queue.shift();
      if (item.token !== this.sessionToken) continue;

      try {
        const arrayBuf = await this._synthesize(item.text, item.emotion, item.voice);
        if (item.token !== this.sessionToken) continue;

        this._ensureAudioContext();
        const audioBuffer = await this.audioCtx.decodeAudioData(arrayBuf.slice(0));
        if (item.token !== this.sessionToken) continue;

        while (this.hold && item.token === this.sessionToken) await this.hold;
        if (item.token !== this.sessionToken) return;
        this._ensureAudioContext();
        this.playingItem = item;
        this.onSpeakingChange(true);
        this.onSentenceStart(item.emotion, item.text);
        await this._playBuffer(audioBuffer, item.token);
      } catch (err) {
        if (generation === this.sessionToken && err?.name !== 'AbortError') {
          this.onError(err);
        }
      }
    }

    if (generation !== this.sessionToken) return;
    this.playingItem = null;
    this.isPlaying = false;
    this._stopLipSyncLoop();
    this.onLipSync({ volume: 0, brightness: 0.5 });
    this.onSpeakingChange(false);
  }

  _playBuffer(audioBuffer, token) {
    return new Promise((resolve) => {
      if (token !== this.sessionToken) {
        resolve();
        return;
      }
      const source = this.audioCtx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.analyser);
      this.currentSource = source;
      source.onended = () => {
        if (this.currentSource === source) {
          this.currentSource = null;
        }
        resolve();
      };
      source.start(0);
    });
  }

  _startLipSyncLoop() {
    if (this._rafId !== null) return;
    const tick = () => {
      if (this.hold) { this._rafId = requestAnimationFrame(tick); return; }
      if (!this.isPlaying || !this.analyser) {
        this._rafId = null;
        return;
      }
      this.analyser.getByteTimeDomainData(this.timeData);
      let sumSq = 0;
      for (let i = 0; i < this.timeData.length; i += 1) {
        const v = (this.timeData[i] - 128) / 128;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / this.timeData.length);
      const volume = Math.min(1.0, rms * 4.2);

      this.analyser.getByteFrequencyData(this.freqData);
      let low = 0;
      let high = 0;
      const mid = Math.floor(this.freqData.length * 0.25);
      for (let i = 2; i < mid; i += 1) low += this.freqData[i];
      for (let i = mid; i < this.freqData.length * 0.6; i += 1) high += this.freqData[i];
      const brightness = high / Math.max(1, low + high);

      this.onLipSync({ volume, brightness });
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _stopLipSyncLoop() {
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  stop() {
    this.sessionToken += 1;
    this.hold = null;
    this.release?.();
    this.playingItem = null;
    this.queue = [];
    for (const ctrl of this.activeControllers) {
      ctrl.abort();
    }
    this.activeControllers.clear();

    if (this.currentSource) {
      try {
        this.currentSource.stop();
      } catch {}
      this.currentSource = null;
    }
    this.isPlaying = false;
    this._stopLipSyncLoop();
    this.onLipSync({ volume: 0, brightness: 0.5 });
    this.onSpeakingChange(false);
  }
}
