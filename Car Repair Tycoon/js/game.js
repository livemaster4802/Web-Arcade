/**
 * Car Fixing Tycoon 3D — Full Touch & Desktop Sandbox Edition
 * Dynamic Thumbstick (Zone-Relative Coordinate Math — Zero Delocation):
 * - Uses joyZone.getBoundingClientRect() so touch coordinates always map 1:1 to the joystick container
 * - Snaps the outer ring directly under the user's thumb on touchstart/pointerdown
 * - Smoothly follows drag beyond radius (dynamic follow or clamped) with radial deadzone & spring-back release
 */
class CarFixingTycoonGame {
  constructor() {
    this.resources = new ResourceLoader();
    this.SAVE_KEY = 'car_fixing_tycoon_glb_v8';
    this.SETTINGS_KEY = 'car_fixing_tycoon_settings_v1';
    this.settings = {
      quality: 'AUTO',            // AUTO | LOW | MEDIUM | HIGH
      shadows: !this.isMobile,
      volume: 0.8,               // 0..1
      muted: false
    };
    this.screenMode = 'LOADING'; // 'LOADING' | 'MENU' | 'PLAYING'

    this.hasTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    this.isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || this.hasTouch;

    this.touchMode = 'AUTO';

    this.perf = {
      mode: 'AUTO',
      renderScale: this.isMobile ? 0.85 : 1.0,
      minScale: 0.65,
      maxScale: 1.0,
      frameCounter: 0,
      lastFpsTime: performance.now(),
      currentFps: 60
    };

    this._v1 = new THREE.Vector3();
    this._m4 = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3(1, 1, 1);

    this.state = {
      cash: 500,
      carsFixed: 0,
      upgrades: {
        wrench_upg: 1,
        ai_mech: 0,
        unlock_bay2: 0,
        unlock_bay3: 0,
        vip_showroom: 1
      },
      avatar: {
        face: 'smile',
        head: '#f5cd30',
        torso: '#0284c7',
        arms: '#f5cd30',
        legs: '#1e293b'
      }
    };

    this.player = {
      pos: new THREE.Vector3(0, 0, 10),
      vel: new THREE.Vector3(0, 0, 0),
      yaw: Math.PI,
      grounded: true,
      walkSpeed: 12.5,
      jumpForce: 15.0,
      walkCycle: 0
    };

    this.cam = {
      yaw: 0,
      pitch: 0.42,
      distance: 13.5,
      pointerId: null,
      lastX: 0,
      lastY: 0,
      downX: 0,
      downY: 0,
      moved: false
    };

    this.touchInput = {
      joyPointerId: null,
      originLocalX: 0,
      originLocalY: 0,
      moveX: 0,
      moveZ: 0,
      jumpHeld: false,
      activeTouches: new Map(),
      pinchStartDist: 0,
      pinchStartCamDist: 13.5
    };

    this.keys = {};
    this.bays = [];
    this.workers = [];
    this.kioskMeshes = [];
    this.upgradeOpen = false;
    this.workerSoundCd = 0;
    this.interactivePartMeshes = [];
    this.nearestBay = null;

    this.MAX_PARTICLES = 72;
    this.particlePool = [];
    this.particleCursor = 0;

    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.clock = new THREE.Clock();
    this.isPaused = false;

    this._loadState();
    this._loadSettings();
  }

  _updateLoader(pct, text) {
    const bar = document.getElementById('loader-bar-fill');
    const status = document.getElementById('loader-status');
    const num = document.getElementById('loader-percent');
    if (bar) bar.style.width = `${pct}%`;
    if (status) status.textContent = text;
    if (num) num.textContent = `${pct}%`;
  }

  async init() {
    try {
      this._updateLoader(10, 'Initializing 3D WebGL Renderer...');
      this._setupScene();
      this.resources.setVolume(this.settings.volume);
      this.resources.muted = this.settings.muted;
      this._applyShadows(this.settings.shadows);
      this._applyQualityMode(this.settings.quality);
      this._syncAudioButtons();

      await this.resources.loadAll(
        this.renderer.capabilities.getMaxAnisotropy(),
        (pct, msg) => this._updateLoader(15 + Math.round(pct * 0.70), msg)
      );

      this._updateLoader(90, 'Building 3D Studded Garage & Lifts...');
      this._buildGarageEnvironment();
      this._buildBlockyMechanic();
      this._setupBays();
      this._setupUpgradeTerminal();
      this._setupUpgradeUI();
      this._syncWorkers();
      this._initParticlePool();
      this._setupAvatarEditorUI();
      this._setupEvents();
      this._setupTouchControls();
      this._updateHUD();
    } catch (err) {
      console.error('Initialization recovery:', err);
      if (!this.renderer) {
        this._updateLoader(0, '⚠️ 3D graphics (WebGL) could not start on this device/browser.');
        const sp = document.querySelector('#loading-screen .spinner');
        if (sp) sp.style.display = 'none';
        return;
      }
    }

    this._updateLoader(100, 'Garage Ready!');
    await new Promise((r) => setTimeout(r, 180));

    this.screenMode = 'MENU';
    const loaderEl = document.getElementById('loading-screen');
    if (loaderEl) {
      loaderEl.style.opacity = '0';
      setTimeout(() => loaderEl.classList.add('hidden'), 360);
    }
    document.getElementById('main-menu').classList.remove('hidden');

    this._refreshSaveBanner();

    this._animate();
  }

  _refreshSaveBanner() {
    if (this.state.carsFixed > 0 || this.state.cash !== 500) {
      document.getElementById('menu-save-banner').classList.remove('hidden');
      document.getElementById('menu-save-info').textContent =
        `Cash $${this.state.cash.toLocaleString()} • ${this.state.carsFixed} Cars Fixed`;
    }
  }

  _shouldShowTouchUI() {
    if (this.touchMode === 'ON') return true;
    if (this.touchMode === 'OFF') return false;
    return this.hasTouch || window.innerWidth <= 900;
  }

  _syncTouchVisibility() {
    const touchEl = document.getElementById('touch-controls');
    if (this.screenMode === 'PLAYING' && this._shouldShowTouchUI()) {
      touchEl.classList.remove('hidden');
      if (this._recenterDefaultJoystick) {
        requestAnimationFrame(() => this._recenterDefaultJoystick());
      }
    } else {
      touchEl.classList.add('hidden');
    }
  }

  _setupScene() {
    const container = document.getElementById('game-container');
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x60a5fa);
    this.scene.fog = new THREE.Fog(0x60a5fa, 42, 110);

    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.2, 120);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isMobile,
      powerPreference: 'high-performance'
    });
    this.basePixelRatio = Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.0 : 1.5);
    this._applyRenderScale(this.perf.renderScale);

    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.shadowMap.enabled = !this.isMobile;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(this.renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 0.88);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfffbeb, 0.95);
    sun.position.set(18, 32, 20);
    sun.castShadow = !this.isMobile;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    const d = 28;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    this.scene.add(sun);
  }

  _applyRenderScale(scale) {
    this.perf.renderScale = Math.max(this.perf.minScale, Math.min(this.perf.maxScale, scale));
    this.renderer.setPixelRatio(this.basePixelRatio * this.perf.renderScale);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  _loadSettings() {
    try {
      const raw = localStorage.getItem(this.SETTINGS_KEY);
      if (raw) this.settings = { ...this.settings, ...JSON.parse(raw) };
      const v = Number(this.settings.volume);
      this.settings.volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.8;
    } catch (e) {}
  }

  _saveSettings() {
    try { localStorage.setItem(this.SETTINGS_KEY, JSON.stringify(this.settings)); } catch (e) {}
  }

  _applyQualityMode(mode) {
    this.perf.mode = mode;
    if (mode === 'HIGH') this._applyRenderScale(1.0);
    else if (mode === 'MEDIUM') this._applyRenderScale(0.85);
    else if (mode === 'LOW') this._applyRenderScale(0.65);
    document.getElementById('btn-menu-quality').textContent = `⚡ Quality: ${mode}`;
    document.getElementById('btn-hud-quality').textContent = `⚡ ${mode}`;
    this._syncSettingsUI();
  }

  _applyShadows(on) {
    this.settings.shadows = !!on;
    this.renderer.shadowMap.enabled = this.settings.shadows;
    this.scene.traverse((obj) => {
      if (obj.isDirectionalLight) obj.castShadow = this.settings.shadows;
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => { m.needsUpdate = true; });
      }
    });
    this._syncSettingsUI();
  }

  _syncAudioButtons() {
    const muted = this.resources.muted;
    document.getElementById('btn-menu-audio').textContent = muted ? '🔇 Sound: OFF' : '🔊 Sound: ON';
    document.getElementById('btn-hud-audio').textContent = muted ? '🔇' : '🔊';
    const muteBox = document.getElementById('set-mute');
    if (muteBox) muteBox.checked = muted;
  }

  _syncSettingsUI() {
    document.querySelectorAll('#graphics-quality button').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === this.perf.mode);
    });
    const shadowBox = document.getElementById('set-shadows');
    if (shadowBox) shadowBox.checked = this.settings.shadows;
    const vol = document.getElementById('set-volume');
    if (vol) vol.value = Math.round(this.settings.volume * 100);
    const volLabel = document.getElementById('set-volume-label');
    if (volLabel) volLabel.textContent = `${Math.round(this.settings.volume * 100)}%`;
  }

  _makeStudBlock(w, h, d, hexColor, x, y, z) {
    const tex = (this.resources.textures.diamondPlate || this.resources.textures.floor).clone();
    tex.needsUpdate = true;
    tex.repeat.set(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(d / 2)));

    const mat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(hexColor),
      map: tex
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    return mesh;
  }

  _buildGarageEnvironment() {
    const garageGLB = this.resources.cloneGLB('garage.glb');
    if (garageGLB) {
      garageGLB.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = child.name !== 'GarageFloor';
          child.receiveShadow = true;
          if (child.name === 'GarageFloor') {
            child.material = new THREE.MeshLambertMaterial({ map: this.resources.textures.floor });
          } else if (child.name.includes('Chest')) {
            child.material = new THREE.MeshLambertMaterial({
              color: child.material.color,
              map: this.resources.textures.diamondPlate
            });
          } else if (child.name.includes('Post')) {
            child.material = new THREE.MeshLambertMaterial({
              map: this.resources.textures.hazard
            });
          } else if (child.name.includes('Hazard')) {
            const hTex = this.resources.textures.hazard.clone();
            hTex.needsUpdate = true;
            hTex.repeat.set(16, 1);
            child.material = new THREE.MeshLambertMaterial({ map: hTex });
          } else if (child.name.includes('RoofBeam')) {
            child.material = new THREE.MeshLambertMaterial({
              color: child.material.color,
              map: this.resources.textures.corrugatedMetal
            });
          } else if (child.name.includes('Wall')) {
            const tex = this.resources.textures.brickWall.clone();
            tex.needsUpdate = true;
            tex.repeat.set(child.name === 'BackWall' ? 12 : 9, 3);
            child.material = new THREE.MeshLambertMaterial({
              color: child.material.color,
              map: tex
            });
          }
        }
      });
      this.scene.add(garageGLB);
    } else {
      const floor = new THREE.Mesh(
        new THREE.BoxGeometry(46, 1, 34),
        new THREE.MeshLambertMaterial({ map: this.resources.textures.floor })
      );
      floor.position.set(-3, -0.5, -2);
      floor.receiveShadow = true;
      this.scene.add(floor);
    }

    const signCanvas = document.createElement('canvas');
    signCanvas.width = 640;
    signCanvas.height = 128;
    const ctx = signCanvas.getContext('2d');
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 640, 128);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, 628, 116);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CAR FIXING TYCOON GARAGE', 320, 78);

    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.encoding = THREE.sRGBEncoding;
    const signGLB = this.resources.cloneGLB('garage_sign.glb');
    signTex.flipY = !signGLB;
    signTex.needsUpdate = true;
    const signMat = new THREE.MeshBasicMaterial({ map: signTex });
    let signBoard;
    if (signGLB) {
      signBoard = signGLB;
      signBoard.traverse((c) => { if (c.isMesh) c.material = signMat; });
    } else {
      signBoard = new THREE.Mesh(new THREE.BoxGeometry(16, 2.8, 0.3), signMat);
    }
    signBoard.position.set(-2, 5.5, -17.8);
    this.scene.add(signBoard);
  }

  _createFlippedFaceTexture(faceId) {
    const srcTex = this.resources.textures[`face_${faceId || 'smile'}`] || this.resources.textures.face;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 128, 128);

    // Flip face texture upside-down on canvas so it maps upright onto the curved head surface
    ctx.save();
    ctx.translate(0, 128);
    ctx.scale(1, -1);
    if (srcTex && srcTex.image) {
      ctx.drawImage(srcTex.image, 0, 0, 128, 128);
    } else {
      ctx.fillStyle = '#18181b';
      ctx.fillRect(36, 40, 12, 16);
      ctx.fillRect(80, 40, 12, 16);
      ctx.beginPath();
      ctx.arc(64, 70, 22, 0.2, Math.PI - 0.2);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#18181b';
      ctx.stroke();
    }
    ctx.restore();

    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.flipY = false;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  _createCurvedHeadFaceMesh(headMesh, faceId) {
    headMesh.updateMatrixWorld(true);
    const hBox = new THREE.Box3().setFromObject(headMesh);
    const cx = (hBox.min.x + hBox.max.x) * 0.5;
    const cy = (hBox.min.y + hBox.max.y) * 0.5;
    const cz = (hBox.min.z + hBox.max.z) * 0.5;
    const rx = Math.max(0.1, (hBox.max.x - hBox.min.x) * 0.5) + 0.008;
    const rz = Math.max(0.1, (hBox.max.z - hBox.min.z) * 0.5) + 0.008;
    const faceHeight = (hBox.max.y - hBox.min.y) * 0.66;

    // Curved cylindrical arc across the front (+Z) of Head_Player1Mtl_0
    const arcSpan = Math.PI * 0.62;
    const segU = 24;
    const segV = 8;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let iv = 0; iv <= segV; iv++) {
      const vFrac = iv / segV;
      const py = cy + (vFrac - 0.5) * faceHeight;
      for (let iu = 0; iu <= segU; iu++) {
        const uFrac = iu / segU;
        const theta = (uFrac - 0.5) * arcSpan;
        const px = cx + Math.sin(theta) * rx;
        const pz = cz + Math.cos(theta) * rz;
        positions.push(px, py, pz);
        uvs.push(uFrac, vFrac);
      }
    }

    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = iv * (segU + 1) + iu;
        const b = a + 1;
        const c = (iv + 1) * (segU + 1) + iu;
        const d = c + 1;
        indices.push(a, b, d);
        indices.push(a, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const faceTex = this._createFlippedFaceTexture(faceId || 'smile');
    const faceMat = new THREE.MeshBasicMaterial({
      map: faceTex,
      transparent: true,
      alphaTest: 0.08,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2
    });

    const mesh = new THREE.Mesh(geo, faceMat);
    mesh.renderOrder = 4;
    return { mesh, mat: faceMat };
  }

  _setupNoobCharacterRig(rootModel, customColors = null, faceId = 'smile') {
    rootModel.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(rootModel);
    const rawHeight = Math.max(0.001, rawBox.max.y - rawBox.min.y);
    const targetHeight = 3.9;
    const normScale = targetHeight / rawHeight;

    const rigRoot = new THREE.Group();
    rootModel.scale.multiplyScalar(normScale);
    rootModel.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(rootModel);
    const centerX = (scaledBox.min.x + scaledBox.max.x) * 0.5;
    const centerZ = (scaledBox.min.z + scaledBox.max.z) * 0.5;
    rootModel.position.set(-centerX, -scaledBox.min.y, -centerZ);
    rigRoot.add(rootModel);
    rigRoot.updateMatrixWorld(true);

    const createLimbPivot = (meshName, pivotYRatio = 0.92) => {
      const target = rootModel.getObjectByName(meshName);
      const pivot = new THREE.Group();
      if (!target) return pivot;

      target.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(target);
      const cx = (box.min.x + box.max.x) * 0.5;
      const cz = (box.min.z + box.max.z) * 0.5;
      const py = box.min.y + (box.max.y - box.min.y) * pivotYRatio;

      pivot.position.set(cx, py, cz);
      rigRoot.add(pivot);
      rigRoot.updateMatrixWorld(true);
      pivot.attach(target);
      return pivot;
    };

    const leftArmPivot = createLimbPivot('Arm_Left_Player1Mtl_0', 0.92);
    const rightArmPivot = createLimbPivot('Arm_Right_Player1Mtl_0', 0.92);
    const leftLegPivot = createLimbPivot('Leg_Left_Player1Mtl_0', 0.96);
    const rightLegPivot = createLimbPivot('Leg_Right_Player1Mtl_0', 0.96);

    let baseTex = null;
    rigRoot.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        if (c.material && c.material.map && !baseTex) {
          baseTex = c.material.map;
          baseTex.encoding = THREE.sRGBEncoding;
          baseTex.needsUpdate = true;
        }
      }
    });

    const partMeshes = {
      head: rigRoot.getObjectByName('Head_Player1Mtl_0'),
      torso: rigRoot.getObjectByName('Torso_Player1Mtl_0'),
      lArm: rigRoot.getObjectByName('Arm_Left_Player1Mtl_0'),
      rArm: rigRoot.getObjectByName('Arm_Right_Player1Mtl_0'),
      lLeg: rigRoot.getObjectByName('Leg_Left_Player1Mtl_0'),
      rLeg: rigRoot.getObjectByName('Leg_Right_Player1Mtl_0')
    };

    const mats = {
      head: new THREE.MeshLambertMaterial({ color: 0xffffff, map: baseTex }),
      torso: new THREE.MeshLambertMaterial({ color: 0xffffff, map: baseTex }),
      arms: new THREE.MeshLambertMaterial({ color: 0xffffff, map: baseTex }),
      legs: new THREE.MeshLambertMaterial({ color: 0xffffff, map: baseTex })
    };

    if (partMeshes.head) partMeshes.head.material = mats.head;
    if (partMeshes.torso) partMeshes.torso.material = mats.torso;
    if (partMeshes.lArm) partMeshes.lArm.material = mats.arms;
    if (partMeshes.rArm) partMeshes.rArm.material = mats.arms;
    if (partMeshes.lLeg) partMeshes.lLeg.material = mats.legs;
    if (partMeshes.rLeg) partMeshes.rLeg.material = mats.legs;

    if (customColors) {
      if (customColors.head) mats.head.color.set(customColors.head);
      if (customColors.torso) mats.torso.color.set(customColors.torso);
      if (customColors.arms) mats.arms.color.set(customColors.arms);
      if (customColors.legs) mats.legs.color.set(customColors.legs);
    }

    if (partMeshes.head) {
      const curvedFace = this._createCurvedHeadFaceMesh(partMeshes.head, faceId || 'smile');
      rigRoot.add(curvedFace.mesh);
      mats.face = curvedFace.mat;
      mats.faceMesh = curvedFace.mesh;
    }

    return {
      rigRoot,
      mats,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot
    };
  }

  _buildBlockyMechanic() {
    this.avatarGroup = new THREE.Group();

    const playerGLB = this.resources.cloneGLB('player.glb');
    if (playerGLB) {
      const customOutfit = this.state.avatar && this.state.avatar.customized ? this.state.avatar : null;
      const rig = this._setupNoobCharacterRig(playerGLB, customOutfit, this.state.avatar.face || 'smile');
      this.avatarMats = rig.mats;
      this.leftArmPivot = rig.leftArmPivot;
      this.rightArmPivot = rig.rightArmPivot;
      this.leftLegPivot = rig.leftLegPivot;
      this.rightLegPivot = rig.rightLegPivot;
      this.avatarGroup.add(rig.rigRoot);
    } else {
      this.avatarMats = {
        head: new THREE.MeshLambertMaterial({ color: this.state.avatar.head }),
        torso: new THREE.MeshLambertMaterial({ color: this.state.avatar.torso, map: this.resources.textures.uniform }),
        arms: new THREE.MeshLambertMaterial({ color: this.state.avatar.arms }),
        legs: new THREE.MeshLambertMaterial({ color: this.state.avatar.legs, map: this.resources.textures.uniform })
      };
      const torso = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.6, 0.8), this.avatarMats.torso);
      torso.position.y = 2.2;
      this.avatarGroup.add(torso);
      this.leftArmPivot = new THREE.Group();
      this.rightArmPivot = new THREE.Group();
      this.leftLegPivot = new THREE.Group();
      this.rightLegPivot = new THREE.Group();
    }

    this.avatarGroup.position.copy(this.player.pos);
    this.scene.add(this.avatarGroup);
  }

  _setupBays() {
    const bayX = [-3.5, 4.5, 12.5];
    bayX.forEach((xPos, idx) => {
      const group = new THREE.Group();
      group.position.set(xPos, 0, -5);
      this.scene.add(group);

      // Moving Hydraulic Lift Rails loaded from lift_rails.glb (static posts are inside garage.glb)
      const railMat = new THREE.MeshLambertMaterial({ map: this.resources.textures.hazard });
      const liftGLB = this.resources.cloneGLB('lift_rails.glb');
      const lift = liftGLB || new THREE.Group();
      lift.position.y = 0.2;
      if (liftGLB) {
        liftGLB.traverse((c) => {
          if (c.isMesh) {
            c.material = railMat;
            c.castShadow = true;
            c.receiveShadow = true;
          }
        });
      } else {
        [-1.3, 1.3].forEach((rx) => {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 5.2), railMat);
          rail.position.set(rx, 0, 0);
          lift.add(rail);
        });
      }
      group.add(lift);

      const unlocked =
        idx === 0 ||
        (idx === 1 && this.state.upgrades.unlock_bay2 > 0) ||
        (idx === 2 && this.state.upgrades.unlock_bay3 > 0);

      const bay = {
        index: idx,
        xPos,
        zPos: -5,
        group,
        lift,
        unlocked,
        car: null,
        state: 'empty',
        carZ: 14
      };
      this.bays.push(bay);

      if (unlocked) {
        this._spawnCarInBay(bay);
      }
    });
  }

  _spawnCarInBay(bay) {
    if (bay.car) {
      if (bay.car.mesh) bay.lift.remove(bay.car.mesh);
      (bay.car.mats || []).forEach((m) => m.dispose());
    }

    const maxTier = this.state.upgrades.vip_showroom >= 4 ? 3 : (this.state.upgrades.vip_showroom >= 2 ? 2 : 1);
    const pool = this.resources.garageConfig.vehicles.filter((v) => v.tier <= maxTier);
    const spec = pool[Math.floor(Math.random() * pool.length)];

    const bodyMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(spec.color),
      map: this.resources.textures.carPaint
    });
    const carbonMat = new THREE.MeshLambertMaterial({
      map: this.resources.textures.carbonFiber
    });
    const engineMat = new THREE.MeshLambertMaterial({
      map: this.resources.textures.engineBlock
    });
    const damagedMat = new THREE.MeshLambertMaterial({
      map: this.resources.textures.rust
    });
    const cleanTireMat = new THREE.MeshLambertMaterial({
      map: this.resources.textures.tireTread
    });
    const glassMat = new THREE.MeshLambertMaterial({
      map: this.resources.textures.glass,
      transparent: true,
      opacity: 0.72
    });
    const headlightMat = new THREE.MeshLambertMaterial({
      map: this.resources.textures.headlight,
      emissive: 0xfff3b0,
      emissiveMap: this.resources.textures.headlight,
      emissiveIntensity: 0.65
    });

    const maxHp = Math.round((30 + this.state.carsFixed * 4) * spec.tier);
    const parts = [
      { id: 'engine', name: 'Engine Hood', hp: maxHp, maxHp, fixed: false },
      { id: 'bumper', name: 'Front Bumper', hp: maxHp, maxHp, fixed: false },
      { id: 'front_tires', name: 'Front Wheels', hp: maxHp, maxHp, fixed: false },
      { id: 'rear_tires', name: 'Rear Wheels', hp: maxHp, maxHp, fixed: false }
    ];

    const partMeshes = [];
    let carModel = this.resources.cloneGLB(spec.file);

    if (carModel) {
      // Models face +Z; cars enter from +Z moving toward -Z, so rotate 180° so the bumper leads.
      carModel.rotation.y = Math.PI;
      carModel.traverse((child) => {
        if (!child.isMesh) return;
        child.castShadow = true;

        if (child.name === 'Chassis') {
          child.material = bodyMat;
        } else if (child.name === 'Spoiler') {
          child.material = carbonMat;
        } else if (child.name === 'Cabin') {
          child.material = glassMat;
        } else if (child.name.startsWith('Headlight')) {
          child.material = headlightMat;
        } else if (child.name === 'Part_engine') {
          child.material = damagedMat;
          child.userData = { bayIndex: bay.index, partId: 'engine' };
          partMeshes.push(child);
        } else if (child.name === 'Part_bumper') {
          child.material = damagedMat;
          child.userData = { bayIndex: bay.index, partId: 'bumper' };
          partMeshes.push(child);
        } else if (child.name.startsWith('Part_front_tires')) {
          child.material = damagedMat;
          child.userData = { bayIndex: bay.index, partId: 'front_tires' };
          partMeshes.push(child);
        } else if (child.name.startsWith('Part_rear_tires')) {
          child.material = damagedMat;
          child.userData = { bayIndex: bay.index, partId: 'rear_tires' };
          partMeshes.push(child);
        }
      });
    } else {
      carModel = new THREE.Group();
      const fallbackBox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.9, 4.4), damagedMat);
      fallbackBox.position.y = 0.9;
      fallbackBox.userData = { bayIndex: bay.index, partId: 'engine' };
      carModel.add(fallbackBox);
      partMeshes.push(fallbackBox);
    }

    const reward = Math.round(spec.reward * (1 + (this.state.upgrades.vip_showroom - 1) * 0.25));

    bay.car = {
      spec,
      reward,
      mesh: carModel,
      bodyMat,
      carbonMat,
      engineMat,
      cleanTireMat,
      parts,
      partMeshes,
      mats: [bodyMat, carbonMat, engineMat, damagedMat, cleanTireMat, glassMat, headlightMat]
    };

    bay.carZ = 14;
    carModel.position.z = bay.carZ;
    bay.lift.add(carModel);
    bay.state = 'entering';
    this._rebuildInteractiveParts();
  }

  _rebuildInteractiveParts() {
    this.interactivePartMeshes = [];
    this.bays.forEach((b) => {
      if (b.unlocked && b.car && b.state === 'repairing') {
        this.interactivePartMeshes.push(...b.car.partMeshes);
      }
    });
  }

  /* =========================================================
     UPGRADE TERMINAL (3D kiosk) + TOUCH UPGRADE SCREEN
     ========================================================= */
  _setupUpgradeTerminal() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, 256, 192);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, 244, 180);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('UPGRADES', 128, 82);
    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('TAP TO OPEN', 128, 128);

    const baseMat = new THREE.MeshLambertMaterial({ map: this.resources.textures.diamondPlate });
    const trimMat = new THREE.MeshLambertMaterial({ map: this.resources.textures.hazard });
    const standMat = new THREE.MeshLambertMaterial({ color: 0x64748b, map: this.resources.textures.corrugatedMetal });
    let group = this.resources.cloneGLB('upgrade_terminal.glb');
    const screenTex = new THREE.CanvasTexture(canvas);
    screenTex.encoding = THREE.sRGBEncoding;
    screenTex.flipY = !group;
    screenTex.needsUpdate = true;
    const screenMat = new THREE.MeshBasicMaterial({ map: screenTex });
    let base = null;
    let screen = null;

    if (group) {
      base = group.getObjectByName('KioskBase');
      const trim = group.getObjectByName('KioskTrim');
      const stand = group.getObjectByName('KioskStand');
      screen = group.getObjectByName('KioskScreen');
      if (base) { base.material = baseMat; base.castShadow = true; base.userData = { isKiosk: true }; }
      if (trim) { trim.material = trimMat; }
      if (stand) { stand.material = standMat; }
      if (screen) { screen.material = screenMat; screen.userData = { isKiosk: true }; }
    } else {
      group = new THREE.Group();
      base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 1.2), baseMat);
      base.position.y = 1.1;
      base.castShadow = true;
      base.userData = { isKiosk: true };
      group.add(base);
      screen = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.4, 0.12), screenMat);
      screen.position.set(0, 3.2, 0.45);
      screen.rotation.x = -0.25;
      screen.userData = { isKiosk: true };
      group.add(screen);
    }

    group.position.set(-13, 0, 3);
    group.rotation.y = Math.PI / 2; // face the garage floor / bays
    this.kiosk = { group, screen, base, x: group.position.x, z: group.position.z };
    this.kioskMeshes = [screen, base].filter(Boolean);
    this.scene.add(group);
  }

  _getUpgradeCost(cfg) {
    const lvl = this.state.upgrades[cfg.id] || 0;
    const exp = cfg.id === 'ai_mech' || cfg.id.startsWith('unlock_') ? lvl : Math.max(0, lvl - 1);
    return Math.round(cfg.baseCost * Math.pow(cfg.scale, exp));
  }

  _getUpgradeDesc(cfg) {
    const lvl = this.state.upgrades[cfg.id] || 0;
    switch (cfg.id) {
      case 'wrench_upg':
        return `Your wrench hits harder: ${lvl * 14} → ${(lvl + 1) * 14} damage per tap.`;
      case 'ai_mech':
        return 'Workers walk to cars and fix parts on their own (12 HP/s each).';
      case 'unlock_bay2':
      case 'unlock_bay3':
        return 'Opens another lift bay so more cars can be repaired at once.';
      case 'vip_showroom':
        return 'Attracts better cars and adds +25% reward per level.';
      default:
        return '';
    }
  }

  _setupUpgradeUI() {
    this.upgradeDefs = this.resources.garageConfig.pads || [];
    this.upgradeOpen = false;
    const modal = document.getElementById('upgrade-modal');
    const list = document.getElementById('upgrade-list');

    document.getElementById('btn-close-upgrades').addEventListener('click', () => this._closeUpgrades());
    modal.addEventListener('pointerdown', (e) => {
      if (e.target === modal) this._closeUpgrades();
    });
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('.u-buy');
      if (btn && btn.dataset.id) this._buyUpgrade(btn.dataset.id);
    });
    document.getElementById('btn-hud-upgrades').addEventListener('click', () => this._openUpgrades());
  }

  _openUpgrades() {
    if (this.screenMode !== 'PLAYING') return;
    this.upgradeOpen = true;
    this._renderUpgradeUI();
    document.getElementById('upgrade-modal').classList.remove('hidden');
  }

  _closeUpgrades() {
    this.upgradeOpen = false;
    document.getElementById('upgrade-modal').classList.add('hidden');
  }

  _renderUpgradeUI() {
    const list = document.getElementById('upgrade-list');
    document.getElementById('upgrade-cash').textContent = `$${this.state.cash.toLocaleString()}`;
    const scroll = list.scrollTop;

    list.innerHTML = this.upgradeDefs.map((cfg) => {
      const lvl = this.state.upgrades[cfg.id] || 0;
      const isMax = lvl >= cfg.max;
      const cost = this._getUpgradeCost(cfg);
      const can = this.state.cash >= cost;
      const pips = Array.from({ length: cfg.max }, (_, i) => `<span class="u-pip ${i < lvl ? 'on' : ''}"></span>`).join('');
      const btnClass = isMax ? 'maxed' : (can ? '' : 'cant');
      const btnLabel = isMax ? 'MAXED' : `$${cost.toLocaleString()}<small>${can ? 'BUY' : 'NEED CASH'}</small>`;
      return `
        <div class="upgrade-card" style="--accent:${cfg.color}">
          <div class="u-name">${cfg.name} <span style="color:#94a3b8;font-weight:700">(${lvl}/${cfg.max})</span></div>
          <div class="u-desc">${this._getUpgradeDesc(cfg)}</div>
          <div class="u-pips">${pips}</div>
          <button class="u-buy ${btnClass}" data-id="${cfg.id}" ${isMax ? 'disabled' : ''}>${btnLabel}</button>
        </div>`;
    }).join('');
    list.scrollTop = scroll;
  }

  _buyUpgrade(id) {
    const cfg = this.upgradeDefs.find((u) => u.id === id);
    if (!cfg) return;
    const lvl = this.state.upgrades[id] || 0;
    if (lvl >= cfg.max) return;
    const cost = this._getUpgradeCost(cfg);
    if (this.state.cash < cost) {
      this._showToast('💸 Not enough cash!');
      return;
    }

    this.state.cash -= cost;
    this.state.upgrades[id] = lvl + 1;
    this.resources.playSound('upgrade');

    if (id === 'unlock_bay2') {
      this.bays[1].unlocked = true;
      this._spawnCarInBay(this.bays[1]);
    } else if (id === 'unlock_bay3') {
      this.bays[2].unlocked = true;
      this._spawnCarInBay(this.bays[2]);
    } else if (id === 'ai_mech') {
      this._syncWorkers();
    }

    this._saveState();
    this._updateHUD();
    this._showToast(`⬆️ Purchased ${cfg.name}!`);
  }

  /* =========================================================
     WORKERS (employees) — walk to cars, work on parts, idle in lounge
     ========================================================= */
  _syncWorkers() {
    const count = this.state.upgrades.ai_mech || 0;
    while (this.workers.length < count) {
      this.workers.push(this._createWorker(this.workers.length));
    }
    this._updateHUD();
  }

  _createWorker(i) {
    let rigObj = null;
    let lArm = new THREE.Group();
    let rArm = new THREE.Group();
    let lLeg = new THREE.Group();
    let rLeg = new THREE.Group();

    const model = this.resources.cloneGLB('player.glb');
    if (model) {
      const workerFaceKeys = ['smile', 'focused', 'smirk', 'excited', 'wink'];
      const workerTorsoTints = ['#f59e0b', '#fb923c', '#38bdf8', '#a855f7', '#22c55e'];
      const rig = this._setupNoobCharacterRig(
        model,
        { torso: workerTorsoTints[i % workerTorsoTints.length] },
        workerFaceKeys[i % workerFaceKeys.length]
      );
      rig.rigRoot.scale.setScalar(0.84);
      rigObj = rig.rigRoot;
      lArm = rig.leftArmPivot;
      rArm = rig.rightArmPivot;
      lLeg = rig.leftLegPivot;
      rLeg = rig.rightLegPivot;
    } else {
      rigObj = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.0, 0.7), new THREE.MeshLambertMaterial({ color: 0xf59e0b }));
      box.position.y = 1.0;
      rigObj.add(box);
    }

    const holder = new THREE.Group();
    holder.add(rigObj);
    const start = new THREE.Vector3(-8 + (i % 5) * 1.6, 0, 11.5);
    holder.position.copy(start);
    this.scene.add(holder);

    return {
      index: i,
      group: holder,
      lArm,
      rArm,
      lLeg,
      rLeg,
      pos: start.clone(),
      vel: new THREE.Vector3(),
      yaw: Math.PI,
      maxSpeed: 7.2 + (i % 3) * 0.4,
      walkCycle: 0,
      task: null,
      side: i % 2 === 0 ? -1 : 1,
      path: [],
      goal: new THREE.Vector3(1e6, 0, 1e6),
      retarget: 0.2 + i * 0.15,
      working: false,
      workTime: 0,
      sparkTimer: 0
    };
  }

  _idleSpot(w) {
    return { x: -9 + (w.index % 5) * 2.4, z: 5.5 + Math.floor(w.index / 5) * 2 };
  }

  _planPath(from, to) {
    // Cars/lifts block z < ~1.2 between lanes. Route through the open front aisle when crossing sideways.
    const ROW = 1.4;
    const pts = [];
    const fromBlocked = from.z < ROW - 0.2;
    const toBlocked = to.z < ROW - 0.2;
    const crossX = Math.abs(from.x - to.x) > 1.2;
    if (crossX && (fromBlocked || toBlocked)) {
      if (fromBlocked) pts.push({ x: from.x, z: ROW });
      pts.push({ x: to.x, z: ROW });
    }
    pts.push({ x: to.x, z: to.z });
    return pts;
  }

  _workerPartWorldZ(bay, partId) {
    const m = bay.car.partMeshes.find((pm) => pm.userData.partId === partId);
    if (!m) return bay.zPos;
    m.getWorldPosition(this._v1);
    return this._v1.z;
  }

  _workSpot(w) {
    const bay = this.bays[w.task.bayIndex];
    const wz = this._workerPartWorldZ(bay, w.task.partId);
    const rawZ = wz + ((w.index % 3) - 1) * 0.55;
    const z = Math.max(bay.zPos - 2.5, Math.min(bay.zPos + 2.5, rawZ));
    return { x: bay.xPos + w.side * 2.6, z, bay };
  }

  _taskStillValid(w) {
    if (!w.task) return false;
    const bay = this.bays[w.task.bayIndex];
    if (!bay || !bay.unlocked || !bay.car || bay.state !== 'repairing') return false;
    const part = bay.car.parts.find((p) => p.id === w.task.partId);
    return !!part && !part.fixed;
  }

  _assignWorkerTask(w) {
    let best = null;
    let bestScore = Infinity;
    this.bays.forEach((bay) => {
      if (!bay.unlocked || !bay.car || bay.state !== 'repairing') return;
      if (bay.car.parts.every((p) => p.fixed)) return;
      const crew = this.workers.filter((o) => o !== w && o.task && o.task.bayIndex === bay.index);
      const dist = Math.hypot(w.pos.x - bay.xPos, w.pos.z - bay.zPos);
      const score = crew.length * 10 + dist / 5;
      if (score < bestScore) {
        bestScore = score;
        best = { bay, crew };
      }
    });
    if (!best) {
      w.task = null;
      return;
    }

    // Spread out over damaged parts and over both sides of the car
    let part = null;
    let partLoad = Infinity;
    best.bay.car.parts.forEach((p) => {
      if (p.fixed) return;
      const load = best.crew.filter((o) => o.task.partId === p.id).length;
      if (load < partLoad) {
        partLoad = load;
        part = p;
      }
    });
    if (!part) {
      w.task = null;
      return;
    }
    const leftCount = best.crew.filter((o) => o.side === -1).length;
    const rightCount = best.crew.length - leftCount;
    w.side = leftCount <= rightCount ? -1 : 1;
    w.task = { bayIndex: best.bay.index, partId: part.id };
    w.working = false;
  }

  _updateWorkers(dt, elapsed) {
    if (this.workers.length === 0) return;
    this.workerSoundCd = Math.max(0, (this.workerSoundCd || 0) - dt);

    for (let i = 0; i < this.workers.length; i++) {
      const w = this.workers[i];

      // --- task management
      if (w.task && !this._taskStillValid(w)) {
        const bay = this.bays[w.task.bayIndex];
        const stillWorkable = bay && bay.unlocked && bay.car && bay.state === 'repairing';
        w.task = null;
        w.working = false;
        w.retarget = stillWorkable ? 0 : 0.3 + w.index * 0.12;
      }
      if (!w.task) {
        w.retarget -= dt;
        if (w.retarget <= 0) {
          this._assignWorkerTask(w);
          w.retarget = 0.5;
        }
      }

      // --- goal
      let gx;
      let gz;
      let focus = null;
      if (w.task) {
        const spot = this._workSpot(w);
        gx = spot.x;
        gz = spot.z;
        focus = { x: spot.bay.xPos, z: gz };
      } else {
        const idle = this._idleSpot(w);
        gx = idle.x;
        gz = idle.z;
      }

      if (Math.hypot(gx - w.goal.x, gz - w.goal.z) > 0.7) {
        w.goal.set(gx, 0, gz);
        w.path = this._planPath(w.pos, { x: gx, z: gz });
      } else {
        // keep the final waypoint glued to the (slightly moving) goal
        if (w.path.length > 0) {
          const last = w.path[w.path.length - 1];
          last.x = gx;
          last.z = gz;
        }
      }

      // --- steering
      let desiredX = 0;
      let desiredZ = 0;
      if (w.path.length > 0) {
        const wp = w.path[0];
        const dx = wp.x - w.pos.x;
        const dz = wp.z - w.pos.z;
        const dist = Math.hypot(dx, dz);
        const isFinal = w.path.length === 1;
        if (dist < (isFinal ? 0.12 : 0.55)) {
          w.path.shift();
        } else {
          const slow = isFinal ? Math.min(1, 0.2 + dist / 2.2) : 1;
          desiredX = (dx / dist) * w.maxSpeed * slow;
          desiredZ = (dz / dist) * w.maxSpeed * slow;
        }
      }

      // separation from other workers and the player
      const sepR = 1.5;
      const pushFrom = (ox, oz) => {
        const sx = w.pos.x - ox;
        const sz = w.pos.z - oz;
        const d = Math.hypot(sx, sz);
        if (d > 0.001 && d < sepR) {
          const f = ((sepR - d) / sepR) * w.maxSpeed * 1.3;
          desiredX += (sx / d) * f;
          desiredZ += (sz / d) * f;
        }
      };
      for (let j = 0; j < this.workers.length; j++) {
        if (j !== i) pushFrom(this.workers[j].pos.x, this.workers[j].pos.z);
      }
      pushFrom(this.player.pos.x, this.player.pos.z);

      const blend = Math.min(1, dt * 7);
      w.vel.x += (desiredX - w.vel.x) * blend;
      w.vel.z += (desiredZ - w.vel.z) * blend;
      w.pos.x = Math.max(-23, Math.min(17, w.pos.x + w.vel.x * dt));
      w.pos.z = Math.max(-16, Math.min(13, w.pos.z + w.vel.z * dt));

      const speed = Math.hypot(w.vel.x, w.vel.z);
      const speedRatio = Math.min(1, speed / w.maxSpeed);

      // --- arrive / work
      const atGoal = w.path.length === 0 && Math.hypot(gx - w.pos.x, gz - w.pos.z) < 0.9;
      w.working = !!w.task && atGoal && speed < 1.2;

      // --- facing (smooth, shortest-arc)
      let targetYaw = w.yaw;
      if (speed > 0.6) {
        targetYaw = Math.atan2(w.vel.x, w.vel.z);
      } else if (w.working && focus) {
        targetYaw = Math.atan2(focus.x - w.pos.x, 0.0001); // face the car
      } else if (!w.task) {
        targetYaw = Math.PI; // face the garage while idle
      }
      let dYaw = targetYaw - w.yaw;
      dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
      w.yaw += dYaw * Math.min(1, dt * 10);

      // --- animation
      if (speed > 0.4) {
        w.walkCycle += dt * 13 * speedRatio;
        const swing = Math.sin(w.walkCycle) * 0.75 * speedRatio;
        w.lLeg.rotation.x = swing;
        w.rLeg.rotation.x = -swing;
        w.lArm.rotation.x = -swing * 0.85;
        w.rArm.rotation.x = swing * 0.85;
        w.group.position.y = Math.abs(Math.sin(w.walkCycle)) * 0.07 * speedRatio;
      } else {
        const k = Math.min(1, dt * 10);
        w.lLeg.rotation.x += (0 - w.lLeg.rotation.x) * k;
        w.rLeg.rotation.x += (0 - w.rLeg.rotation.x) * k;
        w.group.position.y += (0 - w.group.position.y) * k;
        if (w.working) {
          w.workTime += dt;
          w.rArm.rotation.x = -1.25 + Math.sin(w.workTime * 11) * 0.55;
          w.lArm.rotation.x += (-0.7 - w.lArm.rotation.x) * k;
        } else {
          w.lArm.rotation.x += (0 - w.lArm.rotation.x) * k;
          w.rArm.rotation.x += (Math.sin(elapsed * 1.6 + w.index) * 0.05 - w.rArm.rotation.x) * k;
        }
      }

      // --- repair work (only while actually standing at the car)
      if (w.working) {
        const bay = this.bays[w.task.bayIndex];
        this.repairBay(bay.index, w.task.partId, 12 * dt);
        w.sparkTimer -= dt;
        if (w.sparkTimer <= 0) {
          w.sparkTimer = 0.45;
          const wz = this._workerPartWorldZ(bay, w.task.partId);
          this._spawnSparks(bay.xPos + w.side * 1.0, 1.6, wz, 3);
          if (this.workerSoundCd <= 0 &&
              Math.hypot(w.pos.x - this.player.pos.x, w.pos.z - this.player.pos.z) < 14) {
            this.resources.playSound('wrench');
            this.workerSoundCd = 0.6;
          }
        }
      }

      w.group.position.x = w.pos.x;
      w.group.position.z = w.pos.z;
      w.group.rotation.y = w.yaw;
    }
  }

  repairBay(bayIndex, partId = null, amount = null) {
    const bay = this.bays[bayIndex];
    if (!bay || !bay.unlocked || !bay.car || bay.state !== 'repairing') return;

    const dmg = amount !== null ? amount : this.state.upgrades.wrench_upg * 14;
    let target = partId ? bay.car.parts.find((p) => p.id === partId && !p.fixed) : null;
    if (!target) target = bay.car.parts.find((p) => !p.fixed);
    if (!target) return;

    target.hp = Math.max(0, target.hp - dmg);
    if (amount === null) {
      this.resources.playSound('wrench');
      const sparkZ = this._workerPartWorldZ(bay, target.id);
      this._spawnSparks(bay.xPos, 1.5, sparkZ);
      this.rightArmPivot.rotation.x = -1.6;
    }

    if (target.hp <= 0 && !target.fixed) {
      target.fixed = true;
      bay.car.partMeshes.forEach((m) => {
        if (m.userData.partId === target.id) {
          if (target.id.includes('tires')) {
            m.material = bay.car.cleanTireMat;
          } else if (target.id === 'engine') {
            m.material = bay.car.engineMat || bay.car.bodyMat;
          } else if (target.id === 'bumper') {
            m.material = bay.car.carbonMat || bay.car.bodyMat;
          } else {
            m.material = bay.car.bodyMat;
          }
        }
      });
    }

    if (bay.car.parts.every((p) => p.fixed)) {
      this.state.cash += bay.car.reward;
      this.state.carsFixed += 1;
      this.resources.playSound('cash');
      this._spawnSparks(bay.xPos, 2.0, bay.zPos);
      this._showToast(`✅ ${bay.car.spec.name} Fixed! +$${bay.car.reward.toLocaleString()}`);
      bay.state = 'exiting';
      this._rebuildInteractiveParts();
      this._saveState();
      this._updateHUD();
    }
  }

  _resolveBayCollision(pos) {
    if (pos.y > 2.6) return; // high enough to hop over a lifted car
    const R = 0.7;
    for (const b of this.bays) {
      if (!b.unlocked || !b.car) continue;
      const minX = b.xPos - 1.8 - R, maxX = b.xPos + 1.8 + R;
      const minZ = b.zPos - 2.6 - R, maxZ = b.zPos + 2.6 + R;
      if (pos.x <= minX || pos.x >= maxX || pos.z <= minZ || pos.z >= maxZ) continue;
      const dl = pos.x - minX, dr = maxX - pos.x, dn = pos.z - minZ, df = maxZ - pos.z;
      const m = Math.min(dl, dr, dn, df);
      if (m === dl) pos.x = minX;
      else if (m === dr) pos.x = maxX;
      else if (m === dn) pos.z = minZ;
      else pos.z = maxZ;
    }
  }

  _triggerJump() {
    if (this.screenMode === 'PLAYING' && this.player.grounded) {
      this.player.vel.y = this.player.jumpForce;
      this.player.grounded = false;
      this.resources.playSound('jump');
    }
  }

  _initParticlePool() {
    const sparkGLB = this.resources.cloneGLB('spark_particle.glb');
    const sparkMesh = sparkGLB ? sparkGLB.getObjectByName('SparkCube') : null;
    const geo = sparkMesh ? sparkMesh.geometry : new THREE.BoxGeometry(0.16, 0.16, 0.16);
    const mat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    this.instancedParticles = new THREE.InstancedMesh(geo, mat, this.MAX_PARTICLES);
    this.instancedParticles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instancedParticles.frustumCulled = false;

    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.MAX_PARTICLES; i++) {
      this.instancedParticles.setMatrixAt(i, zero);
      this.particlePool.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0 });
    }
    this.scene.add(this.instancedParticles);
  }

  _spawnSparks(x, y, z, count = 10) {
    for (let i = 0; i < count; i++) {
      const p = this.particlePool[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % this.MAX_PARTICLES;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 1.6;
      p.y = y;
      p.z = z + (Math.random() - 0.5) * 2.4;
      p.vx = (Math.random() - 0.5) * 5;
      p.vy = 2.5 + Math.random() * 3.5;
      p.vz = (Math.random() - 0.5) * 5;
      p.life = 0.45;
    }
  }

  _setPlayerFace(faceId, fromUserPick = false) {
    this.state.avatar.face = faceId;
    if (fromUserPick) this.state.avatar.faceCustomized = true;
    if (this.avatarMats && this.avatarMats.face) {
      const nextTex = this._createFlippedFaceTexture(faceId);
      if (this.avatarMats.face.map) this.avatarMats.face.map.dispose();
      this.avatarMats.face.map = nextTex;
      this.avatarMats.face.needsUpdate = true;
    }
    if (this.avatarMats && this.avatarMats.faceMesh) {
      this.avatarMats.faceMesh.visible = true;
    }
  }

  _setupAvatarEditorUI() {
    const faces = [
      { id: 'smile', label: 'Classic Smile', file: 'mechanic_face_32x32.png' },
      { id: 'smirk', label: 'Cool Smirk', file: 'mechanic_face_smirk_32x32.png' },
      { id: 'shades', label: 'Boss Shades', file: 'mechanic_face_shades_32x32.png' },
      { id: 'focused', label: 'Grease & Grit', file: 'mechanic_face_focused_32x32.png' },
      { id: 'excited', label: 'Big Grin', file: 'mechanic_face_excited_32x32.png' },
      { id: 'wink', label: 'Playful Wink', file: 'mechanic_face_wink_32x32.png' }
    ];

    const faceContainer = document.getElementById('face-swatches');
    if (faceContainer) {
      faces.forEach((f) => {
        const sw = document.createElement('div');
        sw.className = `face-swatch ${(this.state.avatar.face || 'smile') === f.id ? 'active' : ''}`;
        sw.title = f.label;
        sw.style.backgroundColor = this.state.avatar.head || '#f5cd30';
        sw.style.backgroundImage = `url('./assets/textures/${f.file}')`;
        sw.onclick = () => {
          faceContainer.querySelectorAll('.face-swatch').forEach((s) => s.classList.remove('active'));
          sw.classList.add('active');
          this._setPlayerFace(f.id, true);
          this._saveState();
        };
        faceContainer.appendChild(sw);
      });
    }

    const palette = ['#f5cd30', '#0284c7', '#ef4444', '#22c55e', '#a855f7', '#f97316', '#f8fafc', '#1e293b'];
    document.querySelectorAll('.swatches').forEach((container) => {
      const part = container.dataset.part;
      palette.forEach((hex) => {
        const sw = document.createElement('div');
        sw.className = `swatch ${this.state.avatar[part] === hex ? 'active' : ''}`;
        sw.style.backgroundColor = hex;
        sw.onclick = () => {
          this.state.avatar[part] = hex;
          this.state.avatar.customized = true;
          container.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
          sw.classList.add('active');
          if (this.avatarMats && this.avatarMats[part]) {
            this.avatarMats[part].color.set(hex);
          }

          if (part === 'head') {
            document.querySelectorAll('.face-swatch').forEach((fs) => {
              fs.style.backgroundColor = hex;
            });
          }
          this._saveState();
        };
        container.appendChild(sw);
      });
    });
  }

  /**
   * Fixed Dynamic Thumbstick Controller (Zero Delocation):
   * - All coordinates are measured strictly relative to `joyZone.getBoundingClientRect()`.
   * - `#joystick-base` is anchored at `left: 0; top: 0` inside `#touch-joystick-zone` and positioned
   *   exclusively via `transform: translate3d(x, y, 0)` so CSS `left/top/bottom` never conflict.
   * - Touching anywhere in the left zone spawns the outer ring centered directly on your thumb.
   * - Dragging beyond the outer ring radius smoothly slides the base to follow your thumb (dynamic
   *   follow behavior) while keeping the knob locked on the rim.
   */
  _setupTouchControls() {
    const joyZone = document.getElementById('touch-joystick-zone');
    const joyBase = document.getElementById('joystick-base');
    const joyKnob = document.getElementById('joystick-knob');
    const jumpBtn = document.getElementById('touch-jump-btn');

    const getMetrics = () => {
      const rect = joyZone.getBoundingClientRect();
      const zoneW = rect.width || window.innerWidth * 0.5;
      const zoneH = rect.height || Math.max(200, window.innerHeight - 56);
      const baseSize = joyBase.offsetWidth || (window.innerWidth <= 768 ? 112 : 124);
      const knobSize = joyKnob.offsetWidth || (window.innerWidth <= 768 ? 48 : 54);
      const maxRadius = Math.max(26, (baseSize - knobSize) * 0.52);
      return { rect, zoneW, zoneH, baseSize, halfBase: baseSize / 2, maxRadius };
    };

    const setBaseLocalCenter = (cx, cy) => {
      const { halfBase } = getMetrics();
      const tx = cx - halfBase;
      const ty = cy - halfBase;
      joyBase.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0px)`;
    };

    const setKnobOffset = (kx, ky) => {
      joyKnob.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0px)`;
    };

    const positionAtRestingCorner = () => {
      const { zoneH, halfBase } = getMetrics();
      const margin = window.innerWidth <= 768 ? 22 : 34;
      const restCx = margin + halfBase;
      const restCy = Math.max(halfBase + 10, zoneH - margin - halfBase);
      setBaseLocalCenter(restCx, restCy);
      setKnobOffset(0, 0);
    };

    this._recenterDefaultJoystick = () => {
      if (this.touchInput.joyPointerId === null) {
        positionAtRestingCorner();
      }
    };

    // Place in resting corner initially
    positionAtRestingCorner();

    const resetJoystick = () => {
      this.touchInput.joyPointerId = null;
      this.touchInput.moveX = 0;
      this.touchInput.moveZ = 0;
      joyBase.classList.remove('active');
      joyBase.classList.add('releasing');
      setKnobOffset(0, 0);

      setTimeout(() => {
        if (this.touchInput.joyPointerId === null) {
          joyBase.classList.remove('releasing');
          positionAtRestingCorner();
        }
      }, 140);
    };

    const updateFromLocalPoint = (localX, localY) => {
      const { zoneW, zoneH, halfBase, maxRadius } = getMetrics();
      let dx = localX - this.touchInput.originLocalX;
      let dy = localY - this.touchInput.originLocalY;
      let dist = Math.hypot(dx, dy);

      // Dynamic follow: if thumb drags outside maxRadius, pull base center along with thumb
      if (dist > maxRadius) {
        const excess = dist - maxRadius;
        const angle = Math.atan2(dy, dx);
        const newOriginX = Math.max(
          halfBase + 6,
          Math.min(zoneW - halfBase - 6, this.touchInput.originLocalX + Math.cos(angle) * excess)
        );
        const newOriginY = Math.max(
          halfBase + 6,
          Math.min(zoneH - halfBase - 6, this.touchInput.originLocalY + Math.sin(angle) * excess)
        );
        this.touchInput.originLocalX = newOriginX;
        this.touchInput.originLocalY = newOriginY;
        setBaseLocalCenter(newOriginX, newOriginY);

        dx = localX - newOriginX;
        dy = localY - newOriginY;
        dist = Math.hypot(dx, dy);
      }

      const clampedDist = Math.min(maxRadius, dist);
      const angle = Math.atan2(dy, dx);
      const kx = Math.cos(angle) * clampedDist;
      const ky = Math.sin(angle) * clampedDist;
      setKnobOffset(kx, ky);

      const strength = clampedDist / maxRadius;
      const deadzone = 0.14;
      if (strength < deadzone) {
        this.touchInput.moveX = 0;
        this.touchInput.moveZ = 0;
        return;
      }

      const remapped = (strength - deadzone) / (1 - deadzone);
      this.touchInput.moveX = Math.cos(angle) * remapped;
      this.touchInput.moveZ = -Math.sin(angle) * remapped;
    };

    joyZone.addEventListener('pointerdown', (e) => {
      if (this.screenMode !== 'PLAYING' || this.touchInput.joyPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      joyZone.setPointerCapture(e.pointerId);

      const { rect, zoneW, zoneH, halfBase } = getMetrics();
      const rawLocalX = e.clientX - rect.left;
      const rawLocalY = e.clientY - rect.top;

      // Clamp origin cleanly inside the zone so the ring never clips or jumps
      const originX = Math.max(halfBase + 6, Math.min(zoneW - halfBase - 6, rawLocalX));
      const originY = Math.max(halfBase + 6, Math.min(zoneH - halfBase - 6, rawLocalY));

      this.touchInput.joyPointerId = e.pointerId;
      this.touchInput.originLocalX = originX;
      this.touchInput.originLocalY = originY;

      joyBase.classList.remove('releasing');
      joyBase.classList.add('active');
      setBaseLocalCenter(originX, originY);

      // Immediately reflect any slight offset if clamped near edge, otherwise centered at (0,0)
      updateFromLocalPoint(rawLocalX, rawLocalY);
    });

    joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.touchInput.joyPointerId) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = joyZone.getBoundingClientRect();
      updateFromLocalPoint(e.clientX - rect.left, e.clientY - rect.top);
    });

    const endJoy = (e) => {
      if (e.pointerId === this.touchInput.joyPointerId) {
        e.preventDefault();
        resetJoystick();
      }
    };
    joyZone.addEventListener('pointerup', endJoy);
    joyZone.addEventListener('pointercancel', endJoy);

    // Circular Jump Button
    jumpBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      jumpBtn.setPointerCapture(e.pointerId);
      jumpBtn.classList.add('pressed');
      this.touchInput.jumpHeld = true;
      this._triggerJump();
    });

    const releaseJump = (e) => {
      e.preventDefault();
      jumpBtn.classList.remove('pressed');
      this.touchInput.jumpHeld = false;
    };
    jumpBtn.addEventListener('pointerup', releaseJump);
    jumpBtn.addEventListener('pointercancel', releaseJump);
  }

  _setupEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this._applyRenderScale(this.perf.renderScale);
      this._syncTouchVisibility();
    });

    const clearInputs = () => {
      this.keys = {};
      this.touchInput.jumpHeld = false;
      this.touchInput.activeTouches.clear();
      this.cam.pointerId = null;
    };
    window.addEventListener('blur', clearInputs);
    window.addEventListener('pagehide', () => this._saveState());
    setInterval(() => { if (this.screenMode === 'PLAYING') this._saveState(); }, 15000);
    const resetBtn = document.getElementById('btn-menu-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (!window.confirm('Reset ALL progress (cash, upgrades, outfit)? This cannot be undone.')) return;
        try { localStorage.removeItem(this.SAVE_KEY); } catch (e) {}
        this._saveState = () => {}; // stop pagehide autosave from re-writing old data
        location.reload();
      });
    }
    document.addEventListener('visibilitychange', () => {
      this.isPaused = document.hidden;
      if (this.isPaused) clearInputs();
      else this.clock.getDelta();
    });

    document.getElementById('btn-play').addEventListener('click', () => {
      this.resources._ensureAudioContext();
      this.screenMode = 'PLAYING';
      document.getElementById('main-menu').classList.add('hidden');
      document.querySelectorAll('.game-ui').forEach((el) => el.classList.remove('hidden'));
      this._syncTouchVisibility();
      this._showToast('🔧 Garage Open! Walk to a bay or tap a car to start fixing.');
    });

    document.getElementById('btn-hud-menu').addEventListener('click', () => {
      this._closeUpgrades();
      this._saveState();
      this.screenMode = 'MENU';
      document.querySelectorAll('.game-ui').forEach((el) => el.classList.add('hidden'));
      this._syncTouchVisibility();
      this._refreshSaveBanner();
      document.getElementById('main-menu').classList.remove('hidden');
    });

    const openAvatar = () => document.getElementById('avatar-modal').classList.remove('hidden');
    const closeAvatar = () => document.getElementById('avatar-modal').classList.add('hidden');
    document.getElementById('btn-menu-avatar').addEventListener('click', openAvatar);
    document.getElementById('btn-hud-avatar').addEventListener('click', openAvatar);
    document.getElementById('btn-close-avatar').addEventListener('click', closeAvatar);
    document.getElementById('btn-save-avatar').addEventListener('click', () => {
      closeAvatar();
      this._showToast('👕 Mechanic outfit saved!');
    });

    const settingsModalOpen = () => !document.getElementById('settings-modal').classList.contains('hidden');
    const openSettings = () => {
      this._syncSettingsUI();
      document.getElementById('settings-modal').classList.remove('hidden');
    };
    const closeSettings = () => document.getElementById('settings-modal').classList.add('hidden');
    document.getElementById('btn-menu-settings').addEventListener('click', openSettings);
    document.getElementById('btn-close-settings').addEventListener('click', closeSettings);
    document.getElementById('btn-settings-done').addEventListener('click', closeSettings);

    document.querySelectorAll('#graphics-quality button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.settings.quality = btn.dataset.val;
        this._applyQualityMode(btn.dataset.val);
        this._saveSettings();
      });
    });
    document.getElementById('set-shadows').addEventListener('change', (e) => {
      this._applyShadows(e.target.checked);
      this._saveSettings();
    });
    document.getElementById('set-volume').addEventListener('input', (e) => {
      this.settings.volume = Math.max(0, Math.min(1, Number(e.target.value) / 100));
      this.resources.setVolume(this.settings.volume);
      const label = document.getElementById('set-volume-label');
      if (label) label.textContent = `${Math.round(this.settings.volume * 100)}%`;
      this._saveSettings();
    });
    document.getElementById('set-mute').addEventListener('change', (e) => {
      this.resources.muted = e.target.checked;
      this.settings.muted = e.target.checked;
      this._syncAudioButtons();
      this._saveSettings();
    });

    const toggleSound = () => {
      this.settings.muted = this.resources.toggleMute();
      this._syncAudioButtons();
      this._saveSettings();
    };
    document.getElementById('btn-menu-audio').addEventListener('click', toggleSound);
    document.getElementById('btn-hud-audio').addEventListener('click', toggleSound);

    const cycleTouchMode = () => {
      const modes = ['AUTO', 'ON', 'OFF'];
      this.touchMode = modes[(modes.indexOf(this.touchMode) + 1) % modes.length];
      document.getElementById('btn-menu-touch').textContent = `🕹️ Touch UI: ${this.touchMode}`;
      this._syncTouchVisibility();
      this._showToast(`🕹️ Touch Controls: ${this.touchMode}`);
    };
    document.getElementById('btn-menu-touch').addEventListener('click', cycleTouchMode);
    document.getElementById('btn-hud-touch').addEventListener('click', cycleTouchMode);

    const cycleQuality = () => {
      const modes = ['AUTO', 'HIGH', 'MEDIUM', 'LOW'];
      const next = modes[(modes.indexOf(this.perf.mode) + 1) % modes.length];
      this.settings.quality = next;
      this._applyQualityMode(next);
      this._saveSettings();
    };
    document.getElementById('btn-menu-quality').addEventListener('click', cycleQuality);
    document.getElementById('btn-hud-quality').addEventListener('click', cycleQuality);

    document.getElementById('btn-quick-wrench').addEventListener('click', () => {
      if (this.nearestBay) this.repairBay(this.nearestBay.index);
    });

    const avatarModalOpen = () => !document.getElementById('avatar-modal').classList.contains('hidden');
    window.addEventListener('keydown', (e) => {
      if (this.screenMode === 'PLAYING' && !avatarModalOpen() &&
          ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault(); // stops Space re-clicking the last focused HUD button
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      }
      if (avatarModalOpen()) return;
      if (settingsModalOpen()) {
        if (e.code === 'Escape') closeSettings();
        return;
      }
      this.keys[e.code] = true;
      if (this.screenMode === 'PLAYING') {
        if (e.code === 'Escape' && this.upgradeOpen) {
          this._closeUpgrades();
        } else if (e.code === 'KeyU') {
          if (this.upgradeOpen) this._closeUpgrades(); else this._openUpgrades();
        } else if (this.upgradeOpen) {
          // ignore gameplay keys while the upgrade screen is open
        } else if (e.code === 'Space') {
          this._triggerJump();
        } else if (e.code === 'KeyE' && this.nearKiosk) {
          this._openUpgrades();
        } else if (e.code === 'KeyE' && this.nearestBay) {
          this.repairBay(this.nearestBay.index);
        }
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });

    // Multi-Touch Camera Orbit, Pinch-to-Zoom & Tap-to-Repair Raycast on 3D Canvas
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => {
      if (this.screenMode !== 'PLAYING' || this.upgradeOpen) return;
      this.touchInput.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.touchInput.activeTouches.size === 2) {
        const pts = Array.from(this.touchInput.activeTouches.values());
        this.touchInput.pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        this.touchInput.pinchStartCamDist = this.cam.distance;
        this.cam.pointerId = null;
      } else if (this.cam.pointerId === null) {
        this.cam.pointerId = e.pointerId;
        this.cam.lastX = e.clientX;
        this.cam.lastY = e.clientY;
        this.cam.downX = e.clientX;
        this.cam.downY = e.clientY;
        this.cam.moved = false;
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (this.touchInput.activeTouches.has(e.pointerId)) {
        this.touchInput.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (this.touchInput.activeTouches.size === 2 && this.touchInput.pinchStartDist > 0) {
        const pts = Array.from(this.touchInput.activeTouches.values());
        const curDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const ratio = this.touchInput.pinchStartDist / Math.max(10, curDist);
        this.cam.distance = Math.max(6, Math.min(24, this.touchInput.pinchStartCamDist * ratio));
        return;
      }

      if (e.pointerId !== this.cam.pointerId) return;
      const dx = e.clientX - this.cam.lastX;
      const dy = e.clientY - this.cam.lastY;
      this.cam.lastX = e.clientX;
      this.cam.lastY = e.clientY;

      if (Math.hypot(e.clientX - this.cam.downX, e.clientY - this.cam.downY) > 8) {
        this.cam.moved = true;
      }

      this.cam.yaw -= dx * 0.007;
      this.cam.pitch = Math.max(0.12, Math.min(1.2, this.cam.pitch + dy * 0.006));
    });

    const releaseCamPointer = (e) => {
      this.touchInput.activeTouches.delete(e.pointerId);
      if (e.pointerId === this.cam.pointerId) {
        if (!this.cam.moved && this.screenMode === 'PLAYING') {
          this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
          this.mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
          this.raycaster.setFromCamera(this.mouse, this.camera);
          const hits = this.raycaster.intersectObjects([...this.interactivePartMeshes, ...this.kioskMeshes], false);
          if (hits.length > 0) {
            const ud = hits[0].object.userData;
            if (ud.isKiosk) this._openUpgrades();
            else this.repairBay(ud.bayIndex, ud.partId);
          }
        }
        this.cam.pointerId = null;
      }
    };
    window.addEventListener('pointerup', releaseCamPointer);
    window.addEventListener('pointercancel', releaseCamPointer);

    dom.addEventListener('wheel', (e) => {
      this.cam.distance = Math.max(6, Math.min(24, this.cam.distance + e.deltaY * 0.01));
    });
  }

  _updateSimulation(dt, elapsed) {
    for (let i = 0; i < this.bays.length; i++) {
      const bay = this.bays[i];
      if (!bay.unlocked || !bay.car) continue;

      if (bay.state === 'entering') {
        bay.carZ = Math.max(0, bay.carZ - dt * 10);
        bay.car.mesh.position.z = bay.carZ;
        bay.lift.position.y = 0.2;
        if (bay.carZ === 0) {
          bay.state = 'repairing';
          this._rebuildInteractiveParts();
        }
      } else if (bay.state === 'repairing') {
        bay.lift.position.y += (0.95 - bay.lift.position.y) * Math.min(1, dt * 4);
      } else if (bay.state === 'exiting') {
        if (bay.lift.position.y > 0.22) {
          bay.lift.position.y += (0.2 - bay.lift.position.y) * Math.min(1, dt * 6);
        } else {
          bay.lift.position.y = 0.2;
          bay.carZ += dt * 13;
          bay.car.mesh.position.z = bay.carZ;
          if (bay.carZ > 15) {
            this._spawnCarInBay(bay);
          }
        }
      }
    }

    if (this.screenMode === 'PLAYING') this._updateWorkers(dt, elapsed);

    if (this.screenMode !== 'PLAYING') return;

    if ((this.touchInput.jumpHeld || this.keys['Space']) && this.player.grounded) {
      this._triggerJump();
    }

    let fwd = this.upgradeOpen ? 0 : this.touchInput.moveZ;
    let str = this.upgradeOpen ? 0 : this.touchInput.moveX;
    if (!this.upgradeOpen && (this.keys['KeyW'] || this.keys['ArrowUp'])) fwd += 1;
    if (!this.upgradeOpen && (this.keys['KeyS'] || this.keys['ArrowDown'])) fwd -= 1;
    if (!this.upgradeOpen && (this.keys['KeyA'] || this.keys['ArrowLeft'])) str -= 1;
    if (!this.upgradeOpen && (this.keys['KeyD'] || this.keys['ArrowRight'])) str += 1;

    const mag = Math.hypot(fwd, str);
    if (mag > 1) {
      fwd /= mag;
      str /= mag;
    }

    const sinY = Math.sin(this.cam.yaw);
    const cosY = Math.cos(this.cam.yaw);
    const mx = -sinY * fwd + cosY * str;
    const mz = -cosY * fwd - sinY * str;
    const speedFactor = Math.min(1, Math.hypot(mx, mz));

    if (speedFactor > 0.01) {
      this.player.pos.x = Math.max(-24, Math.min(18, this.player.pos.x + mx * this.player.walkSpeed * dt));
      this.player.pos.z = Math.max(-17, Math.min(13.5, this.player.pos.z + mz * this.player.walkSpeed * dt));
      this._resolveBayCollision(this.player.pos);
      this.player.yaw = Math.atan2(mx, mz);
      this.player.walkCycle += dt * 13 * speedFactor;
    } else {
      this.player.walkCycle = 0;
    }

    this.player.vel.y -= 38 * dt;
    this.player.pos.y += this.player.vel.y * dt;
    if (this.player.pos.y <= 0) {
      this.player.pos.y = 0;
      this.player.vel.y = 0;
      this.player.grounded = true;
    }

    this.avatarGroup.position.copy(this.player.pos);
    this.avatarGroup.rotation.y = this.player.yaw;
    const swing = speedFactor > 0.01 && this.player.grounded ? Math.sin(this.player.walkCycle) * 0.75 * speedFactor : 0;
    this.leftLegPivot.rotation.x = swing;
    this.rightLegPivot.rotation.x = -swing;
    this.leftArmPivot.rotation.x = !this.player.grounded ? -2.2 : -swing * 0.85;
    this.rightArmPivot.rotation.x += ((!this.player.grounded ? -2.2 : swing * 0.85) - this.rightArmPivot.rotation.x) * Math.min(1, dt * 12);

    let closest = null;
    let bestDist = 42;
    this.bays.forEach((b) => {
      if (!b.unlocked || !b.car) return;
      const dSq = (this.player.pos.x - b.xPos) ** 2 + (this.player.pos.z - b.zPos) ** 2;
      if (dSq < bestDist) {
        bestDist = dSq;
        closest = b;
      }
    });
    this.nearestBay = closest;

    const nearKiosk = this.kiosk && Math.hypot(this.player.pos.x - this.kiosk.x, this.player.pos.z - this.kiosk.z) < 4.5;
    this.nearKiosk = !!nearKiosk;
    const statusEl = document.getElementById('hud-bay-status');
    const statusText = nearKiosk ? '🛠️ Press E or tap the terminal to open Upgrades!' : '🔧 Walk near a car or tap parts to repair!';
    if (statusEl && statusEl.textContent !== statusText) statusEl.textContent = statusText;

    const repairHud = document.getElementById('repair-hud');
    if (closest && closest.car) {
      repairHud.classList.remove('hidden');
      const car = closest.car;
      let total = 0;
      let rem = 0;
      let leftParts = 0;
      car.parts.forEach((p) => {
        total += p.maxHp;
        rem += p.hp;
        if (!p.fixed) leftParts++;
      });
      const pct = Math.round(((total - rem) / total) * 100);
      document.getElementById('hud-car-name').textContent = `Bay #${closest.index + 1}: ${car.spec.name}`;
      document.getElementById('hud-car-reward').textContent = `+$${car.reward.toLocaleString()}`;
      document.getElementById('hud-car-bar').style.width = `${pct}%`;
      document.getElementById('hud-car-parts').textContent =
        closest.state === 'entering' ? 'Car arriving...' :
        leftParts === 0 ? 'Complete! Pulling out...' : `${leftParts} Damaged Parts Left (${pct}%)`;
    } else {
      repairHud.classList.add('hidden');
    }
  }

  _updateHUD() {
    document.getElementById('ui-cash').textContent = `$${this.state.cash.toLocaleString()}`;
    const wc = this.state.upgrades.ai_mech || 0;
    document.getElementById('ui-auto').textContent = `${wc} (${wc * 12} HP/s)`;
    if (this.upgradeOpen) this._renderUpgradeUI();
    document.getElementById('ui-fixed').textContent = this.state.carsFixed;
  }

  _showToast(msg) {
    const box = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  _saveState() {
    try {
      localStorage.setItem(this.SAVE_KEY, JSON.stringify(this.state));
    } catch (e) {}
  }

  _loadState() {
    try {
      const raw = localStorage.getItem(this.SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const maxLevels = {
          wrench_upg: 10,
          ai_mech: 5,
          unlock_bay2: 1,
          unlock_bay3: 1,
          vip_showroom: 8
        };
        const mergedUpgrades = { ...this.state.upgrades, ...(parsed.upgrades || {}) };
        for (const [k, maxLvl] of Object.entries(maxLevels)) {
          const minLvl = (k === 'wrench_upg' || k === 'vip_showroom') ? 1 : 0;
          const val = Number(mergedUpgrades[k]);
          mergedUpgrades[k] = Number.isFinite(val) ? Math.max(minLvl, Math.min(maxLvl, Math.floor(val))) : minLvl;
        }
        const cash = Number(parsed.cash);
        const carsFixed = Number(parsed.carsFixed);
        this.state = {
          ...this.state,
          cash: Number.isFinite(cash) ? Math.max(0, Math.floor(cash)) : this.state.cash,
          carsFixed: Number.isFinite(carsFixed) ? Math.max(0, Math.floor(carsFixed)) : this.state.carsFixed,
          upgrades: mergedUpgrades,
          avatar: { ...this.state.avatar, ...(parsed.avatar || {}) }
        };
      }
    } catch (e) {}
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    if (this.isPaused) return;

    const dt = Math.min(this.clock.getDelta(), 0.08);
    const elapsed = this.clock.getElapsedTime();

    this._updateSimulation(dt, elapsed);

    let dirty = false;
    this._q.identity();
    for (let i = 0; i < this.MAX_PARTICLES; i++) {
      const p = this.particlePool[i];
      if (!p || !p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this._s.set(0, 0, 0);
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vy -= 16 * dt;
        const sc = Math.max(0.01, p.life * 2);
        this._s.set(sc, sc, sc);
      }
      this._v1.set(p.x, p.y, p.z);
      this._m4.compose(this._v1, this._q, this._s);
      this.instancedParticles.setMatrixAt(i, this._m4);
      dirty = true;
    }
    if (dirty && this.instancedParticles) this.instancedParticles.instanceMatrix.needsUpdate = true;

    if (this.screenMode === 'MENU') {
      this.camera.position.set(Math.sin(elapsed * 0.25) * 18, 12, Math.cos(elapsed * 0.25) * 18);
      this.camera.lookAt(-2, 2, -4);
    } else {
      const tx = this.player.pos.x;
      const ty = this.player.pos.y + 2.8;
      const tz = this.player.pos.z;
      const hDist = Math.cos(this.cam.pitch) * this.cam.distance;
      const vDist = Math.sin(this.cam.pitch) * this.cam.distance;
      this.camera.position.set(
        tx + Math.sin(this.cam.yaw) * hDist,
        ty + vDist,
        tz + Math.cos(this.cam.yaw) * hDist
      );
      if (this.camera.position.y < 0.8) this.camera.position.y = 0.8;
      this.camera.lookAt(tx, ty, tz);
    }

    this.renderer.render(this.scene, this.camera);

    this.perf.frameCounter++;
    const now = performance.now();
    if (now - this.perf.lastFpsTime >= 500) {
      this.perf.currentFps = Math.round((this.perf.frameCounter * 1000) / (now - this.perf.lastFpsTime));
      this.perf.frameCounter = 0;
      this.perf.lastFpsTime = now;

      if (this.perf.mode === 'AUTO') {
        if (this.perf.currentFps < 45 && this.perf.renderScale > this.perf.minScale) {
          this._applyRenderScale(this.perf.renderScale - 0.1);
        } else if (this.perf.currentFps > 57 && this.perf.renderScale < this.perf.maxScale) {
          this._applyRenderScale(this.perf.renderScale + 0.05);
        }
      }
      document.getElementById('hud-perf').textContent =
        `${this.perf.currentFps} FPS • ${this.perf.renderScale.toFixed(2)}x`;
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  if (typeof THREE === 'undefined' || typeof ResourceLoader === 'undefined') {
    const st = document.getElementById('loader-status');
    if (st) st.textContent = '⚠️ Could not load three.js. Check your internet connection and reload.';
    const sp = document.querySelector('#loading-screen .spinner');
    if (sp) sp.style.display = 'none';
    return;
  }
  const game = new CarFixingTycoonGame();
  game.init();
});
