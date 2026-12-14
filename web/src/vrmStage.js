import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

export class VRMStage {
  constructor(canvas, { onHeadPosition, onModelLoaded, onModelError } = {}) {
    this.canvas = canvas;
    this.onHeadPosition = onHeadPosition || (() => {});
    this.onModelLoaded = onModelLoaded || (() => {});
    this.onModelError = onModelError || (() => {});

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      28,
      window.innerWidth / window.innerHeight,
      0.1,
      50,
    );
    this.camera.position.set(0, 1.38, 2.35);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = true;
    this.controls.minDistance = 0.7;
    this.controls.maxDistance = 6.0;
    this.controls.target.set(0, 1.28, 0);
    this.controls.update();

    this._setupLights();

    this.loader = new GLTFLoader();
    this.loader.register((parser) => new VRMLoaderPlugin(parser));

    this.vrm = null;
    this.defaultCameraPos = new THREE.Vector3(0, 1.38, 2.35);
    this.defaultTarget = new THREE.Vector3(0, 1.28, 0);

    // Look-at target in 3D space
    this.lookAtTarget = new THREE.Object3D();
    this.lookAtTarget.position.set(0, 1.45, 2.0);
    this.scene.add(this.lookAtTarget);

    // Procedural animation states
    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.blinkTimer = 2.4;
    this.blinkProgress = -1;

    // Lip-sync & emotion state
    this.targetMouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
    this.currentMouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
    this.currentEmotion = 'neutral';
    this.emotionWeights = { happy: 0, surprised: 0, relaxed: 0, angry: 0, sad: 0 };
    this.isSpeaking = false;

    this._headWorld = new THREE.Vector3();
    this._headProjected = new THREE.Vector3();

    this._bindEvents();
    this._animate();
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.15);
    hemi.position.set(0, 3, 0);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff7ed, 1.45);
    key.position.set(1.8, 2.6, 2.4);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x93c5fd, 0.75);
    rim.position.set(-2.2, 2.0, -1.8);
    this.scene.add(rim);
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    window.addEventListener('pointermove', (e) => {
      const nx = (e.clientX / window.innerWidth) * 2 - 1;
      const ny = -(e.clientY / window.innerHeight) * 2 + 1;
      const baseY = this.defaultTarget.y + 0.12;
      this.lookAtTarget.position.set(nx * 0.9, baseY + ny * 0.45, 2.0);
    });
  }

  async loadVRMFromURL(url, label = 'avatar.vrm') {
    return new Promise((resolve, reject) => {
      this.loader.load(
        url,
        (gltf) => {
          const vrm = gltf.userData.vrm;
          if (!vrm) {
            const err = new Error('此檔案不是有效的 VRM 模型');
            this.onModelError(err);
            reject(err);
            return;
          }
          this._setVRM(vrm, label);
          resolve(vrm);
        },
        undefined,
        (err) => {
          this.onModelError(err);
          reject(err);
        },
      );
    });
  }

  async loadVRMFromFile(file) {
    const objectUrl = URL.createObjectURL(file);
    try {
      return await this.loadVRMFromURL(objectUrl, file.name);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  _setVRM(vrm, label) {
    if (this.vrm) {
      this.scene.remove(this.vrm.scene);
      VRMUtils.deepDispose(this.vrm.scene);
      this.vrm = null;
    }

    VRMUtils.removeUnnecessaryVertices(vrm.scene);
    VRMUtils.combineSkeletons(vrm.scene);
    VRMUtils.rotateVRM0(vrm);

    vrm.scene.traverse((obj) => {
      obj.frustumCulled = false;
    });

    this.vrm = vrm;
    this.scene.add(vrm.scene);

    if (vrm.lookAt) {
      vrm.lookAt.target = this.lookAtTarget;
    }

    this._applyRelaxedPose();
    vrm.update(0);
    this.scene.updateMatrixWorld(true);
    this.mouthAnchor = this._findMouthAnchor();
    this._frameModel();
    this.onModelLoaded(label);
  }

  _applyRelaxedPose() {
    if (!this.vrm?.humanoid) return;
    const h = this.vrm.humanoid;
    const leftUpper = h.getNormalizedBoneNode('leftUpperArm');
    const rightUpper = h.getNormalizedBoneNode('rightUpperArm');
    const leftLower = h.getNormalizedBoneNode('leftLowerArm');
    const rightLower = h.getNormalizedBoneNode('rightLowerArm');

    // Normalized humanoid bones use consistent VRM 1.0 convention across 0.x & 1.0
    if (leftUpper) {
      leftUpper.rotation.z = -1.18;
      leftUpper.rotation.x = 0.08;
    }
    if (rightUpper) {
      rightUpper.rotation.z = 1.18;
      rightUpper.rotation.x = 0.08;
    }
    if (leftLower) {
      leftLower.rotation.z = -0.14;
      leftLower.rotation.y = 0.16;
    }
    if (rightLower) {
      rightLower.rotation.z = 0.14;
      rightLower.rotation.y = -0.16;
    }
  }

  _frameModel() {
    if (!this.vrm) return;
    const head = this.vrm.humanoid?.getNormalizedBoneNode('head');
    const chest =
      this.vrm.humanoid?.getNormalizedBoneNode('upperChest') ||
      this.vrm.humanoid?.getNormalizedBoneNode('chest') ||
      this.vrm.humanoid?.getNormalizedBoneNode('spine');

    const headPos = new THREE.Vector3(0, 1.62, 0);
    const chestPos = new THREE.Vector3(0, 1.4, 0);
    if (head) head.getWorldPosition(headPos);
    if (chest) chest.getWorldPosition(chestPos);

    // Frame waist-to-head with ~25% headroom above the crown for the floating speech bubble
    const targetY = headPos.y - 0.08;
    const dist = Math.max(2.15, (headPos.y - chestPos.y) * 9.5);

    this.defaultTarget.set(headPos.x, targetY, headPos.z);
    this.defaultCameraPos.set(headPos.x, targetY + 0.04, headPos.z + dist);

    this.resetCamera();
  }

  _findMouthAnchor() {
    const head = this.vrm.humanoid?.getRawBoneNode('head');
    const expression = this.vrm.expressionManager?.getExpression('aa');
    if (!head || !expression) return null;
    const points = [];
    const mouthPoints = [];
    for (const bind of expression.binds) {
      for (const mesh of bind.primitives || []) {
        const geometry = mesh.geometry;
        const morph = geometry.morphAttributes.position?.[bind.index];
        if (!morph) continue;
        const isMouth = /mouth|lip/i.test(mesh.material?.name || '');
        const indices = geometry.index ? new Set(geometry.index.array) : null;
        const visit = index => {
          const delta = new THREE.Vector3().fromBufferAttribute(morph, index);
          if (!geometry.morphTargetsRelative) {
            delta.sub(new THREE.Vector3().fromBufferAttribute(geometry.attributes.position, index));
          }
          if (delta.lengthSq() < 1e-10) return;
          const world = mesh.localToWorld(mesh.getVertexPosition(index, new THREE.Vector3()));
          (isMouth ? mouthPoints : points).push(world);
        };
        if (indices) indices.forEach(visit);
        else for (let i = 0; i < morph.count; i++) visit(i);
      }
    }
    // At initial load the avatar faces +Z. Use the front of the closed mouth,
    // excluding teeth/tongue vertices deeper inside the head.
    const candidates = mouthPoints.length ? mouthPoints : points;
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.z - a.z);
    const front = candidates.slice(0, Math.max(1, Math.ceil(candidates.length * 0.25)));
    const center = new THREE.Vector3();
    for (const point of front) center.add(point);
    return head.worldToLocal(center.divideScalar(front.length));
  }

  getCareTargets() {
    const rig = this.vrm?.humanoid;
    const position = key => rig?.getRawBoneNode(key)?.getWorldPosition(new THREE.Vector3());
    const head = position('head');
    const hips = position('hips');
    if (!head || !hips) return null;
    const size = head.distanceTo(hips) * 0.13;
    const left = position('leftEye');
    const right = position('rightEye');
    const up = new THREE.Vector3(0, 1, 0);
    const forward = new THREE.Vector3(0, 0, 1);
    const rotation = rig.getNormalizedBoneNode('head')?.getWorldQuaternion(new THREE.Quaternion());
    if (rotation) { up.applyQuaternion(rotation); forward.applyQuaternion(rotation); }
    const eyes = left && right ? left.lerp(right, 0.5)
      : head.clone().addScaledVector(up, size * 0.8).addScaledVector(forward, size * 0.65);
    const rect = this.canvas.getBoundingClientRect();
    const screen = point => {
      const projected = point.clone().project(this.camera);
      return { x: rect.left + (1 + projected.x) * rect.width / 2,
        y: rect.top + (1 - projected.y) * rect.height / 2 };
    };
    const region = (point, width, height) => {
      const center = screen(point);
      const edge = screen(point.clone().addScaledVector(new THREE.Vector3(1, 0, 0)
        .applyQuaternion(this.camera.quaternion), size));
      const pixels = Math.abs(edge.x - center.x);
      return { ...center, rx: pixels * width, ry: pixels * height };
    };
    return {
      head: region(eyes.clone().addScaledVector(up, size * 0.72), 1.08, 0.83),
      mouth: region(this.mouthAnchor ? rig.getRawBoneNode('head').localToWorld(this.mouthAnchor.clone()) : eyes.clone().addScaledVector(up, -size * 0.49)
        .addScaledVector(forward, size * 0.23), 0.53, 0.38),
      faceVisible: forward.dot(this.camera.position.clone().sub(head).normalize()) > -0.1,
    };
  }

  resetCamera() {
    this.camera.position.copy(this.defaultCameraPos);
    this.controls.target.copy(this.defaultTarget);
    this.controls.update();
  }

  setEmotion(emotion) {
    const key = String(emotion || 'neutral').trim().toLowerCase();
    const aliasMap = {
      excited: 'happy',
      joy: 'happy',
      smile: 'happy',
      cheerful: 'happy',
      playful: 'happy',
      calm: 'relaxed',
      friendly: 'relaxed',
      warm: 'relaxed',
      shocked: 'surprised',
      amazed: 'surprised',
      curious: 'surprised',
      annoyed: 'angry',
      tsundere: 'angry',
      sarcastic: 'angry',
      sorry: 'sad',
      tired: 'sad',
    };
    const normalized = aliasMap[key] || key;
    const valid = ['neutral', 'happy', 'surprised', 'relaxed', 'angry', 'sad'];
    this.currentEmotion = valid.includes(normalized) ? normalized : 'neutral';
  }

  setSpeaking(speaking) {
    this.isSpeaking = Boolean(speaking);
    if (!speaking) {
      this.targetMouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
    }
  }

  setLipSync({ volume = 0, brightness = 0.5 }) {
    if (!this.isSpeaking || volume < 0.025) {
      this.targetMouth = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };
      return;
    }
    const open = Math.min(1.0, volume * 1.45);
    const wave = Math.sin(this.elapsed * 14.0) * 0.5 + 0.5;
    if (brightness > 0.62) {
      this.targetMouth = { aa: open * 0.35, ih: open * 0.72, ou: 0.05, ee: open * 0.32, oh: 0 };
    } else if (brightness < 0.36) {
      this.targetMouth = { aa: open * 0.4, ih: 0.05, ou: open * 0.72, ee: 0, oh: open * 0.45 };
    } else {
      this.targetMouth = {
        aa: open * (0.65 + wave * 0.25),
        ih: open * 0.18,
        ou: open * 0.16,
        ee: open * 0.12,
        oh: open * (0.28 * (1 - wave)),
      };
    }
  }

  _updateIdleMotion(dt) {
    if (!this.vrm?.humanoid) return;
    const t = this.elapsed;
    const h = this.vrm.humanoid;

    const spine = h.getNormalizedBoneNode('spine');
    const chest = h.getNormalizedBoneNode('upperChest') || h.getNormalizedBoneNode('chest');
    const head = h.getNormalizedBoneNode('head');
    const neck = h.getNormalizedBoneNode('neck');
    const leftUpper = h.getNormalizedBoneNode('leftUpperArm');
    const rightUpper = h.getNormalizedBoneNode('rightUpperArm');

    // Subtle breathing & gentle upper-body life
    const breath = Math.sin(t * 1.65);
    if (spine) {
      spine.rotation.x = breath * 0.015;
      spine.rotation.z = Math.sin(t * 0.62) * 0.014;
    }
    if (chest) {
      chest.rotation.x = breath * 0.018;
    }

    const speakAmp = this.isSpeaking ? 1.8 : 1.0;
    if (neck) {
      neck.rotation.y = Math.sin(t * 0.85) * 0.035 * speakAmp;
      neck.rotation.x = Math.sin(t * 1.15) * 0.02 * speakAmp;
    }
    if (head) {
      head.rotation.z = Math.sin(t * 0.72) * 0.026 * speakAmp;
      head.rotation.x = Math.cos(t * 1.05) * 0.018 * speakAmp;
    }

    if (leftUpper) {
      leftUpper.rotation.z = -1.18 + breath * 0.022;
    }
    if (rightUpper) {
      rightUpper.rotation.z = 1.18 - breath * 0.022;
    }
  }

  _updateExpressions(dt) {
    const em = this.vrm?.expressionManager;
    if (!em) return;

    // 1. Auto blink
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0 && this.blinkProgress < 0) {
      this.blinkProgress = 0;
    }
    let blinkVal = 0;
    if (this.blinkProgress >= 0) {
      this.blinkProgress += dt * 7.5;
      if (this.blinkProgress >= Math.PI) {
        this.blinkProgress = -1;
        this.blinkTimer = 2.4 + Math.random() * 3.4;
      } else {
        blinkVal = Math.sin(this.blinkProgress);
      }
    }
    em.setValue('blink', blinkVal);

    // 2. Emotion smooth blend
    const speed = Math.min(1, dt * 5.0);
    for (const key of ['happy', 'surprised', 'relaxed', 'angry', 'sad']) {
      const target = this.currentEmotion === key ? 0.72 : 0;
      this.emotionWeights[key] = THREE.MathUtils.lerp(this.emotionWeights[key], target, speed);
      em.setValue(key, this.emotionWeights[key]);
    }

    // 3. Lip-sync smooth blend
    const mouthSpeed = Math.min(1, dt * 20.0);
    for (const vowel of ['aa', 'ih', 'ou', 'ee', 'oh']) {
      this.currentMouth[vowel] = THREE.MathUtils.lerp(
        this.currentMouth[vowel],
        this.targetMouth[vowel],
        mouthSpeed,
      );
      em.setValue(vowel, this.currentMouth[vowel]);
    }
  }

  _emitHeadPosition() {
    if (!this.vrm?.humanoid) {
      this.onHeadPosition({
        x: window.innerWidth * 0.5,
        y: window.innerHeight * 0.28,
        hasModel: false,
      });
      return;
    }

    const head = this.vrm.humanoid.getNormalizedBoneNode('head');
    if (!head) return;

    head.getWorldPosition(this._headWorld);
    // Offset slightly above the top of the head
    this._headWorld.y += 0.24;

    this._headProjected.copy(this._headWorld).project(this.camera);
    const x = (this._headProjected.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-this._headProjected.y * 0.5 + 0.5) * window.innerHeight;

    this.onHeadPosition({ x, y, hasModel: true });
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.elapsed += dt;

    if (this.vrm) {
      this._updateIdleMotion(dt);
      this._updateExpressions(dt);
      this.vrm.update(dt);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this._emitHeadPosition();
  }
}
