/**
 * Car Repair Tycoon 3D — Optimized & Enhanced Edition
 * - Hardware/Software WebGL detection with safe frame pacing & context-loss recovery
 * - Shared material pooling & static matrix freezing for minimal draw/GC overhead
 * - Dirty-checked, cached DOM HUD with GPU-composited progress bars & floating 3D popups
 * - Smooth exponential camera/turn/FOV damping, hover part highlight, hit recoil & wrench combo system
 */
class CarRepairTycoonGame {
  constructor() {
    this.resources = new ResourceLoader();
    this.SAVE_KEY = 'car_fixing_tycoon_glb_v8';
    this.SETTINGS_KEY = 'car_fixing_tycoon_settings_v2';

    // Detect device capabilities BEFORE building settings & perf defaults
    this.hasTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    this.isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || this.hasTouch;
    this.isSoftwareGl = this._detectSoftwareWebGL();

    this.settings = {
      quality: 'AUTO', // AUTO | LOW | MEDIUM | HIGH
      shadows: !this.isMobile && !this.isSoftwareGl,
      volume: 0.8,
      muted: false,
      touchMode: 'AUTO', // AUTO | ON | OFF
      camSens: 1.0
    };

    this.screenMode = 'LOADING'; // LOADING | MENU | PLAYING
    this.zenMode = false;
    this.contextLost = false;
    this._frameId = 0;

    this.perf = {
      mode: 'AUTO',
      renderScale: this.isSoftwareGl ? 0.75 : (this.isMobile ? 0.85 : 1.0),
      minScale: 0.65,
      maxScale: 1.0,
      frameCounter: 0,
      lastFpsTime: performance.now(),
      currentFps: 60
    };

    // Pre-allocated math helpers (zero GC inside animation loop)
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._projVec = new THREE.Vector3();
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
      targetYaw: Math.PI,
      grounded: true,
      radius: 0.62,
      height: 3.85,
      ridingCollider: null,
      walkSpeed: 12.5,
      sprintMult: 1.38,
      jumpForce: 15.0,
      walkCycle: 0
    };

    this.cam = {
      yaw: 0,
      pitch: 0.42,
      distance: 13.5,
      curYaw: 0,
      curPitch: 0.42,
      curDist: 13.5,
      targetX: 0,
      targetY: 2.8,
      targetZ: 10,
      fov: 52,
      pointerId: null,
      lastX: 0,
      lastY: 0,
      downX: 0,
      downY: 0,
      moved: false
    };

    this.combo = {
      count: 0,
      mult: 1.0,
      timer: 0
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
      pinchStartCamDist: 13.5,
      metrics: null
    };

    this.keys = {};
    this.bays = [];
    this.workers = [];
    this.staticColliders = [];
    this.dynamicColliders = [];
    this._tmpBox3 = new THREE.Box3();
    this.kioskMeshes = [];
    this.interactivePartMeshes = [];
    this.raycastTargets = [];
    this.hoveredMesh = null;
    this.lastHoverTime = 0;
    this.upgradeOpen = false;
    this.workerSoundCd = 0;
    this.nearestBay = null;
    this.nearKiosk = false;
    this._resetArmTimer = null;
    this._popupCount = 0;

    // Shared car material pool (prevents shader recompilation & GC spikes on spawn)
    this.sharedCarMats = null;
    this.carBodyMatCache = new Map();

    // Cached DOM refs & dirty-check state (zero unnecessary DOM writes in render loop)
    this.dom = {};
    this._hudCache = {
      repairVisible: false,
      contextVisible: false,
      carKey: '',
      pct: -1,
      partsMask: -1,
      comboText: '',
      statusText: '',
      nearKiosk: false,
      affordableCount: -1
    };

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

  _detectSoftwareWebGL() {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param) || '');
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    } catch (e) {
      return false;
    }
  }

  _cacheDom() {
    const ids = [
      'game-container', 'world-popups', 'loading-screen', 'loader-bar-fill',
      'loader-status', 'loader-percent', 'main-menu', 'menu-save-banner',
      'menu-save-info', 'btn-play', 'btn-menu-avatar', 'btn-menu-settings',
      'btn-menu-reset', 'settings-modal', 'btn-close-settings', 'btn-settings-done',
      'set-quality-hint', 'set-shadows', 'set-volume', 'set-volume-label',
      'set-mute', 'set-cam-sens', 'set-cam-sens-label', 'game-topbar',
      'btn-hud-menu', 'btn-hud-upgrades', 'hud-upg-count', 'btn-hud-avatar',
      'btn-hud-settings', 'btn-hud-audio', 'ico-sound-on', 'ico-sound-off',
      'btn-hud-zen', 'btn-show-hud', 'ui-cash', 'ui-auto', 'ui-fixed',
      'hud-perf', 'context-bar', 'hud-bay-status', 'btn-context-open',
      'repair-hud', 'hud-car-name', 'hud-combo', 'hud-car-reward',
      'hud-car-bar', 'hud-parts-row', 'btn-quick-wrench', 'touch-controls',
      'touch-joystick-zone', 'joystick-base', 'joystick-knob', 'touch-jump-btn',
      'avatar-modal', 'btn-close-avatar', 'face-swatches', 'btn-save-avatar',
      'upgrade-modal', 'btn-close-upgrades', 'upgrade-cash', 'upgrade-pwr',
      'upgrade-dps', 'upgrade-list', 'toast-container'
    ];
    ids.forEach((id) => {
      this.dom[id] = document.getElementById(id);
    });
    this.dom.partSegs = Array.from(document.querySelectorAll('#hud-parts-row .part-seg'));
  }

  _updateLoader(pct, text) {
    if (this.dom['loader-bar-fill']) this.dom['loader-bar-fill'].style.width = `${pct}%`;
    if (this.dom['loader-status']) this.dom['loader-status'].textContent = text;
    if (this.dom['loader-percent']) this.dom['loader-percent'].textContent = `${pct}%`;
  }

  async init() {
    this._cacheDom();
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
        (pct, msg) => this._updateLoader(15 + Math.round(pct * 0.72), msg)
      );

      this._updateLoader(90, 'Building 3D Garage & Hydraulic Bays...');
      this._initSharedCarMaterials();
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

      // Pre-warm shaders on hardware GPUs so first car spawn has zero hitch
      if (!this.isSoftwareGl) {
        this.renderer.compile(this.scene, this.camera);
      }
    } catch (err) {
      console.error('Initialization recovery:', err);
      if (!this.renderer) {
        this._updateLoader(0, '3D graphics (WebGL) could not start on this browser.');
        const sp = document.querySelector('#loading-screen .spinner');
        if (sp) sp.style.display = 'none';
        return;
      }
    }

    this._updateLoader(100, 'Garage Ready');
    await new Promise((r) => setTimeout(r, 140));

    this.screenMode = 'MENU';
    const loaderEl = this.dom['loading-screen'];
    if (loaderEl) {
      loaderEl.style.opacity = '0';
      setTimeout(() => loaderEl.classList.add('hidden'), 300);
    }
    this.dom['main-menu'].classList.remove('hidden');

    this._refreshSaveBanner();
    this._scheduleNextFrame();
  }

  _refreshSaveBanner() {
    if (this.state.carsFixed > 0 || this.state.cash !== 500) {
      this.dom['menu-save-banner'].classList.remove('hidden');
      this.dom['menu-save-info'].textContent =
        `$${this.state.cash.toLocaleString()} · ${this.state.carsFixed} Fixed`;
    }
  }

  _shouldShowTouchUI() {
    if (this.settings.touchMode === 'ON') return true;
    if (this.settings.touchMode === 'OFF') return false;
    return this.hasTouch || window.innerWidth <= 900;
  }

  _syncTouchVisibility() {
    const touchEl = this.dom['touch-controls'];
    if (this.screenMode === 'PLAYING' && !this.zenMode && this._shouldShowTouchUI()) {
      touchEl.classList.remove('hidden');
      if (this._recenterDefaultJoystick) {
        requestAnimationFrame(() => this._recenterDefaultJoystick());
      }
    } else {
      touchEl.classList.add('hidden');
    }
  }

  _setupScene() {
    const container = this.dom['game-container'];
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x5b9be8);
    this.scene.fog = new THREE.Fog(0x5b9be8, 44, 115);

    this.camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.25, 130);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isMobile && !this.isSoftwareGl,
      powerPreference: 'high-performance'
    });
    this.basePixelRatio = this.isSoftwareGl
      ? 1.0
      : Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.75);
    this._applyRenderScale(this.perf.renderScale);

    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = this.settings.shadows;
    this.renderer.shadowMap.type = this.isMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // WebGL context loss safety
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.clock.getDelta();
    });

    // Balanced 3-point workshop lighting (warm key + cool sky/ground fill + subtle rim)
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x2a3342, 0.85);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff5e0, 1.05);
    sun.position.set(16, 30, 18);
    sun.castShadow = this.settings.shadows;
    sun.shadow.mapSize.width = this.isMobile ? 512 : 1024;
    sun.shadow.mapSize.height = this.isMobile ? 512 : 1024;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    const d = 26;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 70;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x93c5fd, 0.32);
    rim.position.set(-20, 14, -18);
    this.scene.add(rim);
  }

  _initSharedCarMaterials() {
    this.sharedCarMats = {
      carbon: new THREE.MeshLambertMaterial({ map: this.resources.textures.carbonFiber }),
      trimDark: new THREE.MeshLambertMaterial({
        color: 0x334155,
        map: this.resources.textures.carbonFiber
      }),
      trimChrome: new THREE.MeshLambertMaterial({
        color: 0xe2e8f0,
        map: this.resources.textures.wrenchSteel
      }),
      wheelRims: new THREE.MeshLambertMaterial({
        color: 0xcbd5e1,
        map: this.resources.textures.diamondPlate
      }),
      engine: new THREE.MeshLambertMaterial({ map: this.resources.textures.engineBlock }),
      damaged: new THREE.MeshLambertMaterial({ map: this.resources.textures.rust }),
      damagedHover: new THREE.MeshLambertMaterial({
        map: this.resources.textures.rust,
        emissive: new THREE.Color(0xf59e0b),
        emissiveIntensity: 0.48
      }),
      cleanTire: new THREE.MeshLambertMaterial({ map: this.resources.textures.tireTread }),
      glass: new THREE.MeshLambertMaterial({
        map: this.resources.textures.glass,
        transparent: true,
        opacity: 0.72
      }),
      headlight: new THREE.MeshLambertMaterial({
        map: this.resources.textures.headlight,
        emissive: 0xfff3b0,
        emissiveMap: this.resources.textures.headlight,
        emissiveIntensity: 0.75
      }),
      taillight: new THREE.MeshLambertMaterial({
        color: 0xef4444,
        emissive: 0xdc2626,
        emissiveIntensity: 0.82
      })
    };
  }

  _getCarBodyMat(hexColor) {
    if (!this.carBodyMatCache.has(hexColor)) {
      this.carBodyMatCache.set(
        hexColor,
        new THREE.MeshLambertMaterial({
          color: new THREE.Color(hexColor),
          map: this.resources.textures.carPaint
        })
      );
    }
    return this.carBodyMatCache.get(hexColor);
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
      const sens = Number(this.settings.camSens);
      this.settings.camSens = Number.isFinite(sens) ? Math.max(0.5, Math.min(1.8, sens)) : 1.0;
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
    if (this.dom['set-quality-hint']) {
      this.dom['set-quality-hint'].textContent = `${mode} · ${this.perf.renderScale.toFixed(2)}x`;
    }
    this._syncSettingsUI();
  }

  _applyShadows(on) {
    this.settings.shadows = !!on;
    this.renderer.shadowMap.enabled = this.settings.shadows;
    this.scene.traverse((obj) => {
      if (obj.isDirectionalLight && obj.shadow && obj.shadow.camera.far === 70) {
        obj.castShadow = this.settings.shadows;
      }
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => { m.needsUpdate = true; });
      }
    });
    this._syncSettingsUI();
  }

  _syncAudioButtons() {
    const muted = this.resources.muted;
    if (this.dom['ico-sound-on']) this.dom['ico-sound-on'].classList.toggle('hidden', muted);
    if (this.dom['ico-sound-off']) this.dom['ico-sound-off'].classList.toggle('hidden', !muted);
    if (this.dom['set-mute']) this.dom['set-mute'].checked = muted;
  }

  _syncSettingsUI() {
    document.querySelectorAll('#graphics-quality button').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === this.perf.mode);
    });
    document.querySelectorAll('#touch-mode-group button').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === this.settings.touchMode);
    });
    if (this.dom['set-shadows']) this.dom['set-shadows'].checked = this.settings.shadows;
    if (this.dom['set-volume']) this.dom['set-volume'].value = Math.round(this.settings.volume * 100);
    if (this.dom['set-volume-label']) {
      this.dom['set-volume-label'].textContent = `${Math.round(this.settings.volume * 100)}%`;
    }
    if (this.dom['set-cam-sens']) this.dom['set-cam-sens'].value = Math.round(this.settings.camSens * 100);
    if (this.dom['set-cam-sens-label']) {
      this.dom['set-cam-sens-label'].textContent = `${this.settings.camSens.toFixed(1)}x`;
    }
  }

  _freezeStatic(obj) {
    obj.updateMatrixWorld(true);
    obj.traverse((c) => {
      c.updateMatrix();
      c.matrixAutoUpdate = false;
    });
  }

  _addStaticCollidersFrom(root, skipNames = null) {
    root.updateMatrixWorld(true);
    root.traverse((child) => {
      if (!child.isMesh) return;
      if (skipNames && skipNames.has(child.name)) return;
      this._tmpBox3.setFromObject(child);
      if (this._tmpBox3.isEmpty()) return;
      this.staticColliders.push({
        minX: this._tmpBox3.min.x,
        maxX: this._tmpBox3.max.x,
        minY: this._tmpBox3.min.y,
        maxY: this._tmpBox3.max.y,
        minZ: this._tmpBox3.min.z,
        maxZ: this._tmpBox3.max.z,
        dx: 0,
        dy: 0,
        dz: 0,
        active: true,
        tag: child.name || 'static'
      });
    });
  }

  _addColliderBox(minX, maxX, minY, maxY, minZ, maxZ, tag = 'static') {
    this.staticColliders.push({
      minX,
      maxX,
      minY,
      maxY,
      minZ,
      maxZ,
      dx: 0,
      dy: 0,
      dz: 0,
      active: true,
      tag
    });
  }

  _createProceduralCanvasTex(w, h, drawFn, repeatX = 1, repeatY = 1) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    drawFn(ctx, w, h);
    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    if (this.renderer) {
      tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    }
    tex.needsUpdate = true;
    return tex;
  }

  _buildGarageEnvironment() {
    const envRoot = new THREE.Group();
    envRoot.name = 'GarageStructureRoot';

    const addPart = (parent, geo, mat, x, y, z, castShadow = true, receiveShadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = castShadow;
      m.receiveShadow = receiveShadow;
      parent.add(m);
      return m;
    };

    // ---------------------------------------------------------
    // 1. PROCEDURAL ARCHITECTURAL TEXTURES & SHARED MATERIALS
    // ---------------------------------------------------------
    const epoxyFloorTex = this._createProceduralCanvasTex(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#2d3542';
      ctx.fillRect(0, 0, w, h);
      // 4x4 industrial epoxy tiles with expansion joints & subtle speckle
      for (let ty = 0; ty < 4; ty++) {
        for (let tx = 0; tx < 4; tx++) {
          ctx.fillStyle = (tx + ty) % 2 === 0 ? '#323b49' : '#2b3340';
          ctx.fillRect(tx * 64 + 2, ty * 64 + 2, 60, 60);
          ctx.fillStyle = 'rgba(255,255,255,0.035)';
          ctx.fillRect(tx * 64 + 4, ty * 64 + 4, 56, 4);
          // Non-slip stud dots
          ctx.fillStyle = 'rgba(15,23,42,0.28)';
          for (let sy = 16; sy < 64; sy += 16) {
            for (let sx = 16; sx < 64; sx += 16) {
              ctx.beginPath();
              ctx.arc(tx * 64 + sx, ty * 64 + sy, 2.2, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }
      ctx.strokeStyle = '#1e242d';
      ctx.lineWidth = 3;
      for (let i = 0; i <= 4; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 64, 0); ctx.lineTo(i * 64, h);
        ctx.moveTo(0, i * 64); ctx.lineTo(w, i * 64);
        ctx.stroke();
      }
    }, 11, 8);

    const asphaltTex = this._createProceduralCanvasTex(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#1b2028';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        const v = 24 + ((i * 37) % 26);
        ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
        ctx.fillRect((i * 73) % w, (i * 131) % h, 2, 2);
      }
    }, 18, 18);

    const grateTex = this._createProceduralCanvasTex(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#090d14';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 4;
      for (let y = 8; y < h; y += 16) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 2;
      for (let x = 16; x < w; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
    }, 2, 5);

    const checkerTex = this._createProceduralCanvasTex(128, 128, (ctx, w, h) => {
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          ctx.fillStyle = (x + y) % 2 === 0 ? '#0f172a' : '#e2e8f0';
          ctx.fillRect(x * 32, y * 32, 32, 32);
        }
      }
    }, 3, 4);

    const wallCladdingTex = this.resources.textures.corrugatedMetal.clone();
    wallCladdingTex.needsUpdate = true;
    wallCladdingTex.repeat.set(14, 3);

    const brickLowerTex = this.resources.textures.brickWall.clone();
    brickLowerTex.needsUpdate = true;
    brickLowerTex.repeat.set(14, 2);

    const hazardLongTex = this.resources.textures.hazard.clone();
    hazardLongTex.needsUpdate = true;
    hazardLongTex.repeat.set(18, 1);

    const mats = {
      floor: new THREE.MeshLambertMaterial({ map: epoxyFloorTex }),
      asphalt: new THREE.MeshLambertMaterial({ map: asphaltTex }),
      curb: new THREE.MeshLambertMaterial({ color: 0x64748b }),
      lowerWall: new THREE.MeshLambertMaterial({ color: 0x94a3b8, map: brickLowerTex }),
      upperCladding: new THREE.MeshLambertMaterial({ color: 0x334155, map: wallCladdingTex }),
      darkSteel: new THREE.MeshLambertMaterial({ color: 0x1e293b }),
      midSteel: new THREE.MeshLambertMaterial({ color: 0x475569, map: this.resources.textures.corrugatedMetal }),
      brushedSteel: new THREE.MeshLambertMaterial({ color: 0x94a3b8, map: this.resources.textures.diamondPlate }),
      safetyAmber: new THREE.MeshLambertMaterial({ color: 0xf59e0b }),
      crimsonMetal: new THREE.MeshLambertMaterial({ color: 0xdc2626 }),
      cobaltMetal: new THREE.MeshLambertMaterial({ color: 0x0284c7 }),
      emeraldMetal: new THREE.MeshLambertMaterial({ color: 0x16a34a }),
      hazardStrip: new THREE.MeshLambertMaterial({ map: hazardLongTex }),
      hazardPost: new THREE.MeshLambertMaterial({ map: this.resources.textures.hazard }),
      grate: new THREE.MeshLambertMaterial({ map: grateTex }),
      checker: new THREE.MeshLambertMaterial({ map: checkerTex }),
      rubberTire: new THREE.MeshLambertMaterial({ color: 0x18181b, map: this.resources.textures.tireTread }),
      skylight: new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.52 }),
      windowGlow: new THREE.MeshBasicMaterial({ color: 0x93c5fd }),
      ledLight: new THREE.MeshBasicMaterial({ color: 0xfffbeb }),
      amberBeacon: new THREE.MeshBasicMaterial({ color: 0xf59e0b }),
      lanePaint: new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })
    };

    // ---------------------------------------------------------
    // 2. EXTERIOR FORECOURT, ASPHALT DRIVEWAY & PERIMETER
    // ---------------------------------------------------------
    const outerGround = addPart(
      envRoot,
      new THREE.BoxGeometry(150, 0.8, 140),
      mats.asphalt,
      -3, -0.52, 12,
      false, true
    );
    outerGround.name = 'ExteriorTarmac';

    // Concrete apron border & curb flanking the front entrance
    addPart(envRoot, new THREE.BoxGeometry(47.2, 0.24, 1.2), mats.curb, -3, -0.08, 15.4, false, true);
    addPart(envRoot, new THREE.BoxGeometry(1.1, 0.35, 28), mats.curb, -26.4, 0.05, 29, true, true);
    addPart(envRoot, new THREE.BoxGeometry(1.1, 0.35, 28), mats.curb, 20.4, 0.05, 29, true, true);

    // Painted approach lane dividers & directional entry pads outside each bay (x = -3.5, 4.5, 12.5)
    const laneDivX = [-7.5, 0.5, 8.5, 16.5];
    laneDivX.forEach((lx) => {
      for (let dz = 17.5; dz <= 33.5; dz += 4.0) {
        addPart(envRoot, new THREE.BoxGeometry(0.22, 0.02, 2.1), mats.lanePaint, lx, -0.1, dz, false, false);
      }
    });

    // Exterior protective bollards along the front building piers
    const bollardX = [-24.6, -15.9, 0.5, 8.5, 18.6];
    const bollardGeo = new THREE.CylinderGeometry(0.18, 0.2, 1.15, 10);
    bollardX.forEach((bx) => {
      addPart(envRoot, bollardGeo, mats.safetyAmber, bx, 0.58, 15.25, true, true);
    });

    // ---------------------------------------------------------
    // 3. WORKSHOP FLOOR, RECESSED BAY APRONS & SAFETY WALKWAYS
    // ---------------------------------------------------------
    const mainSlab = addPart(
      envRoot,
      new THREE.BoxGeometry(46, 1.0, 34),
      mats.floor,
      -3, -0.5, -2,
      false, true
    );
    mainSlab.name = 'GarageFloor';

    // Pedestrian safety corridor lines along z = 1.4 and leading to Upgrade Kiosk (x = -13, z = 3)
    addPart(envRoot, new THREE.BoxGeometry(36, 0.015, 0.14), mats.lanePaint, -0.5, 0.008, 1.65, false, false);
    addPart(envRoot, new THREE.BoxGeometry(0.14, 0.015, 6.2), mats.lanePaint, -10.2, 0.008, 3.0, false, false);

    // 3 Bay Service Pits / Drainage Grates & Floor Number Stencils
    const bayPositions = [-3.5, 4.5, 12.5];
    bayPositions.forEach((bx, idx) => {
      // Hazard border frame around each hydraulic lift bay
      addPart(envRoot, new THREE.BoxGeometry(4.9, 0.02, 0.18), mats.safetyAmber, bx, 0.01, -8.1, false, true);
      addPart(envRoot, new THREE.BoxGeometry(4.9, 0.02, 0.18), mats.safetyAmber, bx, 0.01, -1.9, false, true);
      addPart(envRoot, new THREE.BoxGeometry(0.18, 0.02, 6.38), mats.safetyAmber, bx - 2.36, 0.01, -5.0, false, true);
      addPart(envRoot, new THREE.BoxGeometry(0.18, 0.02, 6.38), mats.safetyAmber, bx + 2.36, 0.01, -5.0, false, true);

      // Center steel oil-drainage floor grate between the lift rails
      addPart(envRoot, new THREE.BoxGeometry(1.75, 0.025, 4.8), mats.grate, bx, 0.012, -5.0, false, true);

      // Painted "BAY 01 / 02 / 03" floor stencil pad at bay entrance
      const bayStencilTex = this._createProceduralCanvasTex(256, 96, (ctx, w, h) => {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 6;
        ctx.strokeRect(4, 4, w - 8, h - 8);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 44px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`BAY 0${idx + 1}`, w / 2, h / 2 + 2);
      });
      const stencilMat = new THREE.MeshBasicMaterial({
        map: bayStencilTex,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      });
      addPart(envRoot, new THREE.BoxGeometry(2.6, 0.018, 0.95), stencilMat, bx, 0.009, -0.75, false, false);
    });

    // ---------------------------------------------------------
    // 4. MULTI-TIER ARCHITECTURAL WALLS, COLUMNS & WINDOWS
    // ---------------------------------------------------------
    // Back Wall (z ∈ [-19, -18], x ∈ [-26, 20], total height 9.0m)
    addPart(envRoot, new THREE.BoxGeometry(46, 3.5, 1.0), mats.lowerWall, -3, 1.75, -18.5, true, true);
    addPart(envRoot, new THREE.BoxGeometry(45.2, 0.42, 1.08), mats.hazardStrip, -3, 3.65, -18.48, false, true);
    addPart(envRoot, new THREE.BoxGeometry(46, 5.2, 0.95), mats.upperCladding, -3, 6.4, -18.52, true, true);
    this._addColliderBox(-26, 20, 0, 9.0, -19.0, -18.0, 'BackWall');

    // Left (West) Wall (x ∈ [-26, -25], z ∈ [-19, 15], total height 9.0m)
    addPart(envRoot, new THREE.BoxGeometry(1.0, 3.5, 34), mats.lowerWall, -25.5, 1.75, -2, true, true);
    addPart(envRoot, new THREE.BoxGeometry(1.08, 0.42, 33.4), mats.hazardStrip, -25.48, 3.65, -2, false, true);
    addPart(envRoot, new THREE.BoxGeometry(0.95, 5.2, 34), mats.upperCladding, -25.52, 6.4, -2, true, true);
    this._addColliderBox(-26.0, -25.0, 0, 9.0, -19.0, 15.0, 'LeftWall');

    // Right (East) Wall (x ∈ [19, 20], z ∈ [-19, 15], total height 9.0m)
    addPart(envRoot, new THREE.BoxGeometry(1.0, 3.5, 34), mats.lowerWall, 19.5, 1.75, -2, true, true);
    addPart(envRoot, new THREE.BoxGeometry(1.08, 0.42, 33.4), mats.hazardStrip, 19.48, 3.65, -2, false, true);
    addPart(envRoot, new THREE.BoxGeometry(0.95, 5.2, 34), mats.upperCladding, 19.52, 6.4, -2, true, true);
    this._addColliderBox(19.0, 20.0, 0, 9.0, -19.0, 15.0, 'RightWall');

    // Structural Steel H-Columns along Back, Left & Right walls
    const backColGeo = new THREE.BoxGeometry(0.55, 9.0, 0.65);
    [-24.6, -16.0, -7.5, 0.5, 8.5, 18.6].forEach((cx) => {
      addPart(envRoot, backColGeo, mats.darkSteel, cx, 4.5, -17.95, true, true);
      this._addColliderBox(cx - 0.28, cx + 0.28, 0, 9.0, -18.3, -17.62, 'BackColumn');
    });

    const sideColGeo = new THREE.BoxGeometry(0.65, 9.0, 0.55);
    [-14.5, -7.0, 0.5, 8.0].forEach((cz) => {
      addPart(envRoot, sideColGeo, mats.darkSteel, -24.92, 4.5, cz, true, true);
      addPart(envRoot, sideColGeo, mats.darkSteel, 18.92, 4.5, cz, true, true);
      this._addColliderBox(18.6, 19.25, 0, 9.0, cz - 0.28, cz + 0.28, 'EastColumn');
    });

    // Framed Industrial Clerestory Windows on East Wall & Back Wall
    [-10.8, -3.2, 4.2].forEach((wz) => {
      addPart(envRoot, new THREE.BoxGeometry(0.28, 2.2, 5.2), mats.darkSteel, 18.96, 6.5, wz, false, false);
      addPart(envRoot, new THREE.BoxGeometry(0.14, 1.85, 4.8), mats.windowGlow, 18.88, 6.5, wz, false, false);
      addPart(envRoot, new THREE.BoxGeometry(0.22, 1.9, 0.12), mats.darkSteel, 18.85, 6.5, wz - 1.2, false, false);
      addPart(envRoot, new THREE.BoxGeometry(0.22, 1.9, 0.12), mats.darkSteel, 18.85, 6.5, wz + 1.2, false, false);
    });

    [-20.3, -11.7, 13.5].forEach((wx) => {
      addPart(envRoot, new THREE.BoxGeometry(5.6, 1.95, 0.28), mats.darkSteel, wx, 6.7, -17.98, false, false);
      addPart(envRoot, new THREE.BoxGeometry(5.2, 1.6, 0.14), mats.windowGlow, wx, 6.7, -17.9, false, false);
    });

    // ---------------------------------------------------------
    // 5. FRONT FACADE PORTAL, ROLLED-UP BAY DOORS & CANOPY
    // ---------------------------------------------------------
    // Front structural piers positioned strictly between car lanes (lanes at x = -3.5, 4.5, 12.5)
    const frontPiers = [
      { x: -24.6, w: 1.6, tag: 'FrontPier_West' },
      { x: -15.9, w: 1.2, tag: 'FrontPier_Showroom' },
      { x: 0.5,   w: 0.72, tag: 'FrontPier_Bay01' },
      { x: 8.5,   w: 0.72, tag: 'FrontPier_Bay12' },
      { x: 18.6,  w: 1.6, tag: 'FrontPier_East' }
    ];
    frontPiers.forEach((p) => {
      addPart(envRoot, new THREE.BoxGeometry(p.w, 9.0, 0.85), mats.darkSteel, p.x, 4.5, 14.55, true, true);
      addPart(envRoot, new THREE.BoxGeometry(p.w + 0.08, 1.1, 0.92), mats.safetyAmber, p.x, 0.55, 14.55, false, true);
      this._addColliderBox(p.x - p.w * 0.5, p.x + p.w * 0.5, 0, 9.0, 14.12, 14.98, p.tag);
    });

    // West Wing glazed showroom front window wall (x ∈ [-23.8, -16.5], z = 14.55)
    addPart(envRoot, new THREE.BoxGeometry(7.3, 1.1, 0.75), mats.lowerWall, -20.25, 0.55, 14.55, true, true);
    addPart(envRoot, new THREE.BoxGeometry(7.1, 3.8, 0.18), mats.skylight, -20.25, 3.0, 14.55, false, false);
    addPart(envRoot, new THREE.BoxGeometry(0.16, 3.8, 0.28), mats.darkSteel, -20.25, 3.0, 14.55, false, false);
    this._addColliderBox(-23.9, -16.5, 0, 5.2, 14.15, 14.95, 'ShowroomFrontWall');

    // Overhead Front Fascia Header Beam (y = 5.3..9.0m, clear for all incoming/exiting trucks & cars)
    addPart(envRoot, new THREE.BoxGeometry(46, 3.7, 0.95), mats.upperCladding, -3, 7.15, 14.55, true, true);
    addPart(envRoot, new THREE.BoxGeometry(46.2, 0.36, 1.15), mats.safetyAmber, -3, 5.3, 14.55, false, true);
    this._addColliderBox(-26, 20, 5.15, 9.0, 14.08, 15.02, 'FrontHeaderBeam');

    // 3 Rolled-Up Sectional Garage Door Drums tucked above Bay 1, Bay 2, Bay 3 entrances
    bayPositions.forEach((bx) => {
      const doorDrum = addPart(envRoot, new THREE.BoxGeometry(6.6, 0.85, 0.75), mats.brushedSteel, bx, 5.55, 14.05, true, true);
      doorDrum.name = 'RolledBayDoor';
      addPart(envRoot, new THREE.BoxGeometry(6.5, 0.22, 0.82), mats.hazardStrip, bx, 5.12, 14.05, false, true);
    });

    // Exterior Cantilevered Entrance Canopy & Marquee Sign on Front Facade
    addPart(envRoot, new THREE.BoxGeometry(36, 0.32, 2.2), mats.darkSteel, 1.5, 5.45, 15.9, true, true);

    // ---------------------------------------------------------
    // 6. TRUSSED INDUSTRIAL ROOF, SKYLIGHTS, LED BAYS & HVAC
    // ---------------------------------------------------------
    // Perimeter Roof Parapet & Roof Deck strips (with 2 long translucent skylight bays)
    addPart(envRoot, new THREE.BoxGeometry(46.4, 0.45, 7.5), mats.darkSteel, -3, 9.0, -15.25, true, true);
    addPart(envRoot, new THREE.BoxGeometry(46.4, 0.32, 4.8), mats.skylight, -3, 9.05, -9.1, false, false);
    addPart(envRoot, new THREE.BoxGeometry(46.4, 0.45, 8.2), mats.darkSteel, -3, 9.0, -2.6, true, true);
    addPart(envRoot, new THREE.BoxGeometry(46.4, 0.32, 4.8), mats.skylight, -3, 9.05, 3.9, false, false);
    addPart(envRoot, new THREE.BoxGeometry(46.4, 0.45, 8.8), mats.darkSteel, -3, 9.0, 10.7, true, true);

    // 5 Heavy Steel Roof Trusses with bottom chord, top chord & vertical web struts (y = 7.85..8.85m)
    const trussZ = [-14.5, -7.8, -1.0, 5.8, 12.4];
    trussZ.forEach((tz) => {
      addPart(envRoot, new THREE.BoxGeometry(45.0, 0.28, 0.38), mats.midSteel, -3, 7.95, tz, true, true);
      addPart(envRoot, new THREE.BoxGeometry(45.0, 0.24, 0.38), mats.darkSteel, -3, 8.72, tz, false, true);
      for (let sx = -21; sx <= 15; sx += 6) {
        addPart(envRoot, new THREE.BoxGeometry(0.22, 0.76, 0.28), mats.midSteel, sx, 8.34, tz, false, false);
      }
      // 4 Suspended High-Bay LED Light Fixtures per truss
      [-19.5, -3.5, 4.5, 12.5].forEach((lx) => {
        addPart(envRoot, new THREE.BoxGeometry(2.4, 0.14, 0.52), mats.darkSteel, lx, 7.76, tz, false, false);
        addPart(envRoot, new THREE.BoxGeometry(2.2, 0.06, 0.38), mats.ledLight, lx, 7.68, tz, false, false);
      });
    });

    // Overhead Galvanized Spiral HVAC Ventilation Duct running along z = -11.5
    const hvacGeo = new THREE.CylinderGeometry(0.48, 0.48, 43.5, 14);
    hvacGeo.rotateZ(Math.PI / 2);
    addPart(envRoot, hvacGeo, mats.brushedSteel, -3, 8.25, -11.5, false, false);

    // ---------------------------------------------------------
    // 7. COMPOSITE 2-POST HYDRAULIC LIFT GANTRIES (3 BAYS)
    // ---------------------------------------------------------
    bayPositions.forEach((bx, idx) => {
      [-2.1, 2.1].forEach((offset, sideIdx) => {
        const px = bx + offset;
        const pz = -5.0;
        const sign = sideIdx === 0 ? -1 : 1;

        // Bolted floor baseplate
        addPart(envRoot, new THREE.BoxGeometry(0.76, 0.14, 0.76), mats.darkSteel, px, 0.07, pz, true, true);
        // Main heavy hydraulic column
        addPart(envRoot, new THREE.BoxGeometry(0.48, 4.75, 0.48), mats.hazardPost, px, 2.38, pz, true, true);
        // Inner vertical carriage guide channel
        addPart(envRoot, new THREE.BoxGeometry(0.14, 4.5, 0.24), mats.darkSteel, px - sign * 0.22, 2.35, pz, false, true);
        // Side hydraulic pump motor & control box on outer face of left post
        if (sideIdx === 0) {
          addPart(envRoot, new THREE.BoxGeometry(0.28, 0.72, 0.34), mats.crimsonMetal, px - 0.34, 1.55, pz, true, true);
          addPart(envRoot, new THREE.BoxGeometry(0.12, 1.8, 0.12), mats.brushedSteel, px - 0.3, 2.75, pz, false, false);
        } else {
          // Pneumatic air-reel box on outer face of right post
          addPart(envRoot, new THREE.BoxGeometry(0.24, 0.48, 0.36), mats.safetyAmber, px + 0.32, 1.65, pz, true, true);
        }

        // Solid collider for each hydraulic lift post
        this._addColliderBox(px - 0.32, px + 0.32, 0, 4.85, pz - 0.32, pz + 0.32, `Bay${idx}_Post${sideIdx}`);
      });

      // Overhead Cable-Equalizer Gantry Crossbeam connecting the two posts at y = 4.65m (walkable clearance underneath)
      addPart(envRoot, new THREE.BoxGeometry(4.85, 0.32, 0.44), mats.darkSteel, bx, 4.68, -5.0, true, true);
      addPart(envRoot, new THREE.BoxGeometry(4.7, 0.12, 0.48), mats.safetyAmber, bx, 4.88, -5.0, false, true);
      this._addColliderBox(bx - 2.42, bx + 2.42, 4.52, 4.95, -5.24, -4.76, `Bay${idx}_GantryBeam`);
    });

    // ---------------------------------------------------------
    // 8. WEST WING MEZZANINE DECK, WALKABLE STAIRS & SHOWROOM
    // ---------------------------------------------------------
    // Elevated Steel Mezzanine Deck (x ∈ [-25.0, -16.8], z ∈ [-18.0, -7.2], top surface at y = 3.60m)
    addPart(envRoot, new THREE.BoxGeometry(8.2, 0.34, 10.8), mats.midSteel, -20.9, 3.43, -12.6, true, true);
    addPart(envRoot, new THREE.BoxGeometry(8.24, 0.18, 10.84), mats.hazardStrip, -20.9, 3.52, -12.6, false, true);
    this._addColliderBox(-25.0, -16.8, 3.26, 3.60, -18.0, -7.2, 'MezzanineDeck');

    // 4 Mezzanine Support Columns (ground to y = 3.6m)
    const mezzCols = [
      [-17.1, -17.5],
      [-17.1, -12.5],
      [-17.1, -7.5],
      [-21.5, -7.5]
    ];
    mezzCols.forEach(([mcx, mcz], idx) => {
      addPart(envRoot, new THREE.BoxGeometry(0.45, 3.5, 0.45), mats.darkSteel, mcx, 1.75, mcz, true, true);
      addPart(envRoot, new THREE.BoxGeometry(0.54, 0.8, 0.54), mats.hazardPost, mcx, 0.4, mcz, false, true);
      this._addColliderBox(mcx - 0.25, mcx + 0.25, 0, 3.5, mcz - 0.25, mcz + 0.25, `MezzCol_${idx}`);
    });

    // Mezzanine Safety Handrails along East edge (x = -16.95) & South edge (z = -7.35, leaving stair opening at x ∈ [-24.8, -22.2])
    addPart(envRoot, new THREE.BoxGeometry(0.14, 1.05, 10.6), mats.safetyAmber, -16.95, 4.12, -12.6, true, true);
    this._addColliderBox(-17.1, -16.8, 3.6, 4.7, -18.0, -7.2, 'MezzRail_East');

    addPart(envRoot, new THREE.BoxGeometry(5.1, 1.05, 0.14), mats.safetyAmber, -19.45, 4.12, -7.32, true, true);
    this._addColliderBox(-22.0, -16.8, 3.6, 4.7, -7.45, -7.2, 'MezzRail_South');

    // Supervisor Desk & Blueprint Board on top of the Mezzanine Deck
    addPart(envRoot, new THREE.BoxGeometry(3.2, 0.85, 1.2), mats.cobaltMetal, -20.5, 4.02, -15.8, true, true);
    addPart(envRoot, new THREE.BoxGeometry(1.1, 0.72, 0.16), mats.windowGlow, -20.5, 4.82, -16.1, false, false);
    this._addColliderBox(-22.1, -18.9, 3.6, 4.55, -16.4, -15.2, 'MezzSupervisorDesk');

    // Walkable 12-Step Steel Staircase along West Wall (x ∈ [-24.8, -22.2], z from -0.6 to -7.2, 0.30m rise per step!)
    for (let s = 0; s < 12; s++) {
      const stepTopY = (s + 1) * 0.30;
      const stepMinZ = -0.6 - (s + 1) * 0.55;
      const stepMaxZ = -0.6 - s * 0.55;
      const stepCenterZ = (stepMinZ + stepMaxZ) * 0.5;
      addPart(envRoot, new THREE.BoxGeometry(2.5, stepTopY, 0.55), mats.brushedSteel, -23.5, stepTopY * 0.5, stepCenterZ, true, true);
      this._addColliderBox(-24.75, -22.25, 0, stepTopY, stepMinZ, stepMaxZ, `MezzStair_${s}`);
    }
    // Outer Stair Stringer / Guardrail along x = -22.15 so player stays smoothly aligned on stairs
    addPart(envRoot, new THREE.BoxGeometry(0.16, 1.1, 6.6), mats.safetyAmber, -22.15, 2.2, -3.9, true, true);
    this._addColliderBox(-22.25, -22.05, 0, 3.8, -7.2, -0.6, 'MezzStairRail');

    // Ground-Level Under-Mezzanine Parts Storage & Diagnostic Workbench (x ∈ [-24.6, -18.0], z ∈ [-17.4, -14.8])
    addPart(envRoot, new THREE.BoxGeometry(5.6, 2.5, 1.5), mats.darkSteel, -21.2, 1.25, -16.8, true, true);
    addPart(envRoot, new THREE.BoxGeometry(5.4, 0.14, 1.4), mats.safetyAmber, -21.2, 1.3, -16.8, false, true);
    addPart(envRoot, new THREE.BoxGeometry(5.4, 0.14, 1.4), mats.safetyAmber, -21.2, 2.4, -16.8, false, true);
    addPart(envRoot, new THREE.BoxGeometry(1.4, 0.9, 1.1), mats.crimsonMetal, -22.6, 0.45, -16.8, true, true);
    addPart(envRoot, new THREE.BoxGeometry(1.4, 0.9, 1.1), mats.cobaltMetal, -19.8, 0.45, -16.8, true, true);
    this._addColliderBox(-24.0, -18.4, 0, 2.6, -17.6, -16.0, 'UnderMezzRack');

    // VIP Showroom Checkered Display Platform & Dyno Console in Front-West Corner (x ∈ [-24.4, -17.4], z ∈ [4.2, 12.8])
    addPart(envRoot, new THREE.BoxGeometry(6.8, 0.22, 8.4), mats.checker, -20.9, 0.11, 8.5, false, true);
    addPart(envRoot, new THREE.BoxGeometry(7.0, 0.24, 0.22), mats.safetyAmber, -20.9, 0.12, 4.2, false, true);
    addPart(envRoot, new THREE.BoxGeometry(0.22, 0.24, 8.6), mats.safetyAmber, -17.4, 0.12, 8.5, false, true);
    this._addColliderBox(-24.4, -17.4, 0, 0.22, 4.2, 12.8, 'VIPShowroomPlatform');

    // Showroom Service Counter & Display Rack along West Wall (x ∈ [-24.6, -22.8], z ∈ [5.5, 11.5])
    addPart(envRoot, new THREE.BoxGeometry(1.6, 1.15, 5.4), mats.crimsonMetal, -23.7, 0.58, 8.5, true, true);
    addPart(envRoot, new THREE.BoxGeometry(1.75, 0.14, 5.6), mats.brushedSteel, -23.65, 1.2, 8.5, true, true);
    this._addColliderBox(-24.6, -22.75, 0, 1.28, 5.7, 11.3, 'ShowroomCounter');

    // ---------------------------------------------------------
    // 9. BACK WALL & EAST WALL WORKSHOP EQUIPMENT LINEUP
    // ---------------------------------------------------------
    // Multi-Part Rolling Mechanic Tool Chests (Left at x = -10.5, Center-Right at x = 8.5, z = -16.9)
    [-10.5, 8.5].forEach((tx, idx) => {
      // Main cabinet body
      addPart(envRoot, new THREE.BoxGeometry(3.4, 1.85, 1.45), mats.crimsonMetal, tx, 0.95, -16.95, true, true);
      // Stainless worktop & drawer trim strips
      addPart(envRoot, new THREE.BoxGeometry(3.5, 0.14, 1.55), mats.brushedSteel, tx, 1.92, -16.95, true, true);
      for (let dy = 0.45; dy <= 1.55; dy += 0.36) {
        addPart(envRoot, new THREE.BoxGeometry(3.1, 0.08, 0.08), mats.brushedSteel, tx, dy, -16.2, false, false);
      }
      // Pegboard backing panel on wall above chest
      addPart(envRoot, new THREE.BoxGeometry(3.4, 1.6, 0.16), mats.darkSteel, tx, 2.85, -17.88, false, true);
      this._addColliderBox(tx - 1.75, tx + 1.75, 0, 2.0, -17.75, -16.15, `ToolChest_${idx}`);
    });

    // Heavy Industrial Air Compressor Station (x = 0.5, z = -16.85)
    const compTankGeo = new THREE.CylinderGeometry(0.62, 0.62, 2.6, 14);
    compTankGeo.rotateZ(Math.PI / 2);
    addPart(envRoot, compTankGeo, mats.cobaltMetal, 0.5, 0.92, -16.85, true, true);
    addPart(envRoot, new THREE.BoxGeometry(2.2, 0.32, 1.1), mats.darkSteel, 0.5, 0.16, -16.85, true, true);
    addPart(envRoot, new THREE.BoxGeometry(0.95, 0.72, 0.75), mats.brushedSteel, 0.15, 1.82, -16.85, true, true);
    addPart(envRoot, new THREE.BoxGeometry(0.55, 0.55, 0.65), mats.safetyAmber, 0.95, 1.72, -16.85, true, true);
    this._addColliderBox(-0.85, 1.85, 0, 2.25, -17.6, -16.1, 'AirCompressor');

    // East Wall Tire Rack & Wheel Balancer Station (x = 17.8, z = -12.0 and z = -4.5)
    addPart(envRoot, new THREE.BoxGeometry(1.5, 3.1, 5.2), mats.darkSteel, 18.05, 1.55, -12.2, true, true);
    addPart(envRoot, new THREE.BoxGeometry(1.55, 0.14, 5.1), mats.safetyAmber, 18.05, 1.25, -12.2, false, true);
    addPart(envRoot, new THREE.BoxGeometry(1.55, 0.14, 5.1), mats.safetyAmber, 18.05, 2.45, -12.2, false, true);
    const tireGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.36, 14);
    tireGeo.rotateX(Math.PI / 2);
    for (let tz = -14.1; tz <= -10.3; tz += 0.95) {
      addPart(envRoot, tireGeo, mats.rubberTire, 17.95, 0.68, tz, true, true);
      addPart(envRoot, tireGeo, mats.rubberTire, 17.95, 1.85, tz, true, true);
    }
    this._addColliderBox(17.2, 19.0, 0, 3.15, -14.85, -9.55, 'EastTireRack');

    // East Wall Oil Drum Spill Pallet & Fluid Containment Station (x = 17.85, z = 3.5)
    addPart(envRoot, new THREE.BoxGeometry(1.75, 0.28, 3.4), mats.safetyAmber, 17.95, 0.14, 3.5, true, true);
    const drumGeo = new THREE.CylinderGeometry(0.44, 0.44, 1.32, 14);
    addPart(envRoot, drumGeo, mats.cobaltMetal, 17.95, 0.94, 2.45, true, true);
    addPart(envRoot, drumGeo, mats.crimsonMetal, 17.95, 0.94, 3.5, true, true);
    addPart(envRoot, drumGeo, mats.emeraldMetal, 17.95, 0.94, 4.55, true, true);
    this._addColliderBox(17.05, 19.0, 0, 1.65, 1.75, 5.25, 'EastOilDrums');

    this.scene.add(envRoot);
    this._freezeStatic(envRoot);

    // ---------------------------------------------------------
    // 10. ILLUMINATED MAIN BACKBOARD MARQUEE & EXTERIOR FASCIA SIGN
    // ---------------------------------------------------------
    const signTex = this._createProceduralCanvasTex(768, 160, (ctx, w, h) => {
      ctx.fillStyle = '#0b111e';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 8;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(22, 22, 10, h - 44);
      ctx.fillRect(w - 32, 22, 10, h - 44);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '800 52px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('VOLCAN AUTO WORKS', w / 2, 82);
      ctx.fillStyle = '#f59e0b';
      ctx.font = '700 22px sans-serif';
      ctx.fillText('3-BAY HYDRAULIC SERVICE · DYNO & PERFORMANCE TUNING', w / 2, 124);
    });
    const signGLB = this.resources.cloneGLB('garage_sign.glb');
    signTex.flipY = !signGLB;
    signTex.needsUpdate = true;
    const signMat = new THREE.MeshBasicMaterial({ map: signTex });

    const buildMarqueeSign = () => {
      const cloned = this.resources.cloneGLB('garage_sign.glb');
      if (cloned) {
        cloned.traverse((c) => {
          if (!c.isMesh) return;
          c.material = c.name === 'SignFrame' ? mats.darkSteel : signMat;
          c.castShadow = true;
        });
        return cloned;
      }
      return new THREE.Mesh(new THREE.BoxGeometry(16.0, 2.8, 0.32), signMat);
    };

    // Interior Back Wall Marquee Sign Board
    const interiorSign = buildMarqueeSign();
    interiorSign.position.set(1.5, 6.25, -17.8);
    this.scene.add(interiorSign);
    this._freezeStatic(interiorSign);
    this._addColliderBox(-6.75, 9.75, 4.8, 7.7, -18.0, -17.6, 'InteriorSignBoard');

    // Exterior Front Fascia Marquee Sign Board
    const exteriorSign = buildMarqueeSign();
    exteriorSign.position.set(1.5, 7.2, 15.1);
    this.scene.add(exteriorSign);
    this._freezeStatic(exteriorSign);
  }

  _createFlippedFaceTexture(faceId) {
    const srcTex = this.resources.textures[`face_${faceId || 'smile'}`] || this.resources.textures.face;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 128, 128);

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

    const arcSpan = Math.PI * 0.62;
    const segU = 16;
    const segV = 4;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let iv = 0; iv <= segV; iv++) {
      const vFrac = iv / segV;
      const py = cy + (vFrac - 0.5) * faceHeight;
      for (let iu = 0; iu <= segU; iu++) {
        const uFrac = iu / segU;
        const theta = (uFrac - 0.5) * arcSpan;
        positions.push(cx + Math.sin(theta) * rx, py, cz + Math.cos(theta) * rz);
        uvs.push(uFrac, vFrac);
      }
    }

    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = iv * (segU + 1) + iu;
        const b = a + 1;
        const c = (iv + 1) * (segU + 1) + iu;
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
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
    const normScale = 3.9 / rawHeight;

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

    return { rigRoot, mats, leftArmPivot, rightArmPivot, leftLegPivot, rightLegPivot };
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
    const sharedRailMat = new THREE.MeshLambertMaterial({ map: this.resources.textures.hazard });
    const crossBeamMat = new THREE.MeshLambertMaterial({
      color: 0x334155,
      map: this.resources.textures.corrugatedMetal
    });
    const beaconGeo = new THREE.BoxGeometry(3.2, 0.16, 0.22);

    bayX.forEach((xPos, idx) => {
      const group = new THREE.Group();
      group.position.set(xPos, 0, -5);
      this.scene.add(group);

      const liftGLB = this.resources.cloneGLB('lift_rails.glb');
      const lift = liftGLB || new THREE.Group();
      lift.position.y = 0.2;
      if (liftGLB) {
        liftGLB.traverse((c) => {
          if (c.isMesh) {
            c.material = c.name === 'CrossBeam' ? crossBeamMat : sharedRailMat;
            c.castShadow = true;
            c.receiveShadow = true;
          }
        });
      } else {
        [-1.3, 1.3].forEach((rx) => {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 5.2), sharedRailMat);
          rail.position.set(rx, 0, 0);
          lift.add(rail);
        });
      }
      group.add(lift);

      // Overhead bay status indicator bar (locked = slate, active = amber, done = green)
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0x334155 });
      const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(0, 5.2, -3.2);
      group.add(beacon);
      this._addStaticCollidersFrom(beacon);

      const unlocked =
        idx === 0 ||
        (idx === 1 && this.state.upgrades.unlock_bay2 > 0) ||
        (idx === 2 && this.state.upgrades.unlock_bay3 > 0);

      // Pre-allocate dynamic collider slots for both lift rails + car hull + car cabin
      const makeSlot = (tag) => {
        const slot = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0, dx: 0, dy: 0, dz: 0, active: false, tag };
        this.dynamicColliders.push(slot);
        return slot;
      };

      const bay = {
        index: idx,
        xPos,
        zPos: -5,
        group,
        lift,
        beaconMat,
        unlocked,
        car: null,
        state: 'empty',
        carZ: 14,
        prevLiftY: 0.2,
        prevCarZ: 14,
        colliders: {
          leftRail: makeSlot(`Bay${idx}_LeftRail`),
          rightRail: makeSlot(`Bay${idx}_RightRail`),
          carBody: makeSlot(`Bay${idx}_CarBody`),
          carCabin: makeSlot(`Bay${idx}_CarCabin`)
        }
      };
      this.bays.push(bay);

      if (unlocked) {
        this._spawnCarInBay(bay);
      } else {
        beaconMat.color.setHex(0x334155);
      }
    });
    this._syncDynamicColliders();
  }

  _updateBayBeacon(bay) {
    if (!bay.beaconMat) return;
    if (!bay.unlocked) bay.beaconMat.color.setHex(0x334155);
    else if (bay.state === 'exiting') bay.beaconMat.color.setHex(0x22c55e);
    else if (bay.state === 'repairing') bay.beaconMat.color.setHex(0xf59e0b);
    else bay.beaconMat.color.setHex(0x38bdf8);
  }

  _spawnCarInBay(bay) {
    if (bay.car && bay.car.mesh) {
      if (this.hoveredMesh && bay.car.partMeshes.includes(this.hoveredMesh)) {
        this.hoveredMesh = null;
      }
      bay.lift.remove(bay.car.mesh);
    }

    const maxTier = this.state.upgrades.vip_showroom >= 4 ? 3 : (this.state.upgrades.vip_showroom >= 2 ? 2 : 1);
    const pool = this.resources.garageConfig.vehicles.filter((v) => v.tier <= maxTier);
    const spec = pool[Math.floor(Math.random() * pool.length)];

    const bodyMat = this._getCarBodyMat(spec.color);
    const M = this.sharedCarMats;

    const maxHp = Math.round((30 + this.state.carsFixed * 4) * spec.tier);
    const parts = [
      { id: 'engine', name: 'Engine Hood', hp: maxHp, maxHp, fixed: false },
      { id: 'bumper', name: 'Front Bumper', hp: maxHp, maxHp, fixed: false },
      { id: 'front_tires', name: 'Front Wheels', hp: maxHp, maxHp, fixed: false },
      { id: 'rear_tires', name: 'Rear Wheels', hp: maxHp, maxHp, fixed: false }
    ];

    const partMeshes = [];
    const partLocalZ = {};
    let carModel = this.resources.cloneGLB(spec.file);

    if (carModel) {
      carModel.rotation.y = Math.PI;
      carModel.traverse((child) => {
        if (!child.isMesh) return;
        child.castShadow = true;

        if (child.name === 'Chassis') {
          child.material = bodyMat;
        } else if (child.name === 'Spoiler') {
          child.material = M.carbon;
        } else if (child.name === 'Trim_Dark') {
          child.material = M.trimDark;
        } else if (child.name === 'Trim_Chrome') {
          child.material = M.trimChrome;
        } else if (child.name === 'Wheel_Rims') {
          child.material = M.wheelRims;
        } else if (child.name === 'Cabin') {
          child.material = M.glass;
        } else if (child.name.startsWith('Headlight')) {
          child.material = M.headlight;
        } else if (child.name.startsWith('Taillight')) {
          child.material = M.taillight;
        } else if (child.name === 'Part_engine') {
          child.material = M.damaged;
          child.userData = { bayIndex: bay.index, partId: 'engine', fixed: false };
          partMeshes.push(child);
        } else if (child.name === 'Part_bumper') {
          child.material = M.damaged;
          child.userData = { bayIndex: bay.index, partId: 'bumper', fixed: false };
          partMeshes.push(child);
        } else if (child.name.startsWith('Part_front_tires')) {
          child.material = M.damaged;
          child.userData = { bayIndex: bay.index, partId: 'front_tires', fixed: false };
          partMeshes.push(child);
        } else if (child.name.startsWith('Part_rear_tires')) {
          child.material = M.damaged;
          child.userData = { bayIndex: bay.index, partId: 'rear_tires', fixed: false };
          partMeshes.push(child);
        }
      });
    } else {
      carModel = new THREE.Group();
      const fallbackBox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.9, 4.4), M.damaged);
      fallbackBox.position.y = 0.9;
      fallbackBox.userData = { bayIndex: bay.index, partId: 'engine', fixed: false };
      carModel.add(fallbackBox);
      partMeshes.push(fallbackBox);
    }

    // Cache local Z positions & exact multi-tier collision bounds (lower hull + upper cabin) once at spawn
    carModel.position.set(0, 0, 0);
    carModel.updateMatrixWorld(true);
    const bodyBox = new THREE.Box3();
    const cabinBox = new THREE.Box3();
    const partBox = new THREE.Box3();
    carModel.traverse((child) => {
      if (!child.isMesh) return;
      partBox.setFromObject(child);
      if (child.name === 'Cabin' || child.name === 'Spoiler') {
        cabinBox.union(partBox);
      } else {
        bodyBox.union(partBox);
      }
    });
    if (bodyBox.isEmpty()) {
      bodyBox.set(new THREE.Vector3(-1.25, 0, -2.35), new THREE.Vector3(1.25, 1.25, 2.35));
    }

    partMeshes.forEach((pm) => {
      if (partLocalZ[pm.userData.partId] === undefined) {
        pm.getWorldPosition(this._v1);
        partLocalZ[pm.userData.partId] = this._v1.z;
      }
    });

    const reward = Math.round(spec.reward * (1 + (this.state.upgrades.vip_showroom - 1) * 0.25));

    bay.car = {
      spec,
      reward,
      mesh: carModel,
      bodyMat,
      parts,
      partMeshes,
      partLocalZ,
      bodyBounds: {
        minX: bodyBox.min.x, maxX: bodyBox.max.x,
        minY: bodyBox.min.y, maxY: bodyBox.max.y,
        minZ: bodyBox.min.z, maxZ: bodyBox.max.z
      },
      cabinBounds: cabinBox.isEmpty() ? null : {
        minX: cabinBox.min.x, maxX: cabinBox.max.x,
        minY: cabinBox.min.y, maxY: cabinBox.max.y,
        minZ: cabinBox.min.z, maxZ: cabinBox.max.z
      },
      hitBounce: 0
    };

    bay.carZ = 14;
    bay.prevCarZ = 14;
    carModel.position.z = bay.carZ;
    bay.lift.add(carModel);
    bay.state = 'entering';
    this._updateBayBeacon(bay);
    this._syncDynamicColliders();
    this._rebuildInteractiveParts();
  }

  _rebuildInteractiveParts() {
    this.interactivePartMeshes.length = 0;
    this.raycastTargets.length = 0;
    for (let i = 0; i < this.bays.length; i++) {
      const b = this.bays[i];
      if (b.unlocked && b.car && b.state === 'repairing') {
        for (let j = 0; j < b.car.partMeshes.length; j++) {
          const pm = b.car.partMeshes[j];
          if (!pm.userData.fixed) {
            this.interactivePartMeshes.push(pm);
            this.raycastTargets.push(pm);
          }
        }
      }
    }
    for (let i = 0; i < this.kioskMeshes.length; i++) {
      this.raycastTargets.push(this.kioskMeshes[i]);
    }
  }

  /* =========================================================
     UPGRADE TERMINAL (3D kiosk) + COMPACT UPGRADE SCREEN
     ========================================================= */
  _setupUpgradeTerminal() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, 256, 192);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 7;
    ctx.strokeRect(6, 6, 244, 180);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = '800 34px sans-serif';
    ctx.fillText('UPGRADES', 128, 82);
    ctx.fillStyle = '#4ade80';
    ctx.font = '700 24px sans-serif';
    ctx.fillText('TAP OR PRESS E', 128, 128);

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
    group.rotation.y = Math.PI / 2;
    this.scene.add(group);
    this._freezeStatic(group);
    // Register solid colliders for every upgrade terminal part (base, trim, stand, screen)
    this._addStaticCollidersFrom(group);

    // Subtle ground interaction ring in front of the upgrade terminal
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.7, 2.05, 32), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(-11.4, 0.04, 3);
    this.scene.add(ring);
    this._freezeStatic(ring);

    this.kiosk = { group, screen, base, ringMat, x: -13, z: 3 };
    this.kioskMeshes = [screen, base].filter(Boolean);
    this._rebuildInteractiveParts();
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
        return `Wrench power: ${lvl * 14} → ${(lvl + 1) * 14} DMG per hit.`;
      case 'ai_mech':
        return 'Hires an autonomous mechanic (12 HP/s repair speed).';
      case 'unlock_bay2':
      case 'unlock_bay3':
        return 'Unlocks an additional hydraulic bay for parallel repairs.';
      case 'vip_showroom':
        return 'Attracts higher-tier cars & adds +25% cash payout.';
      default:
        return '';
    }
  }

  _countAffordableUpgrades() {
    if (!this.upgradeDefs) return 0;
    let count = 0;
    for (let i = 0; i < this.upgradeDefs.length; i++) {
      const cfg = this.upgradeDefs[i];
      const lvl = this.state.upgrades[cfg.id] || 0;
      if (lvl < cfg.max && this.state.cash >= this._getUpgradeCost(cfg)) count++;
    }
    return count;
  }

  _setupUpgradeUI() {
    this.upgradeDefs = this.resources.garageConfig.pads || [];
    this.upgradeOpen = false;
    const modal = this.dom['upgrade-modal'];
    const list = this.dom['upgrade-list'];

    this.dom['btn-close-upgrades'].addEventListener('click', () => this._closeUpgrades());
    modal.addEventListener('pointerdown', (e) => {
      if (e.target === modal) this._closeUpgrades();
    });
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('.u-buy');
      if (btn && btn.dataset.id) this._buyUpgrade(btn.dataset.id);
    });
    this.dom['btn-hud-upgrades'].addEventListener('click', () => this._openUpgrades());
    this.dom['btn-context-open'].addEventListener('click', () => this._openUpgrades());
  }

  _openUpgrades() {
    if (this.screenMode !== 'PLAYING') return;
    this.upgradeOpen = true;
    this._renderUpgradeUI();
    this.dom['upgrade-modal'].classList.remove('hidden');
  }

  _closeUpgrades() {
    this.upgradeOpen = false;
    this.dom['upgrade-modal'].classList.add('hidden');
  }

  _renderUpgradeUI() {
    const list = this.dom['upgrade-list'];
    const wc = this.state.upgrades.ai_mech || 0;
    this.dom['upgrade-cash'].textContent = `$${this.state.cash.toLocaleString()}`;
    this.dom['upgrade-pwr'].textContent = `${this.state.upgrades.wrench_upg * 14} DMG`;
    this.dom['upgrade-dps'].textContent = `${wc * 12} HP/s`;

    const scroll = list.scrollTop;
    list.innerHTML = this.upgradeDefs.map((cfg) => {
      const lvl = this.state.upgrades[cfg.id] || 0;
      const isMax = lvl >= cfg.max;
      const cost = this._getUpgradeCost(cfg);
      const can = this.state.cash >= cost;
      const pips = Array.from({ length: cfg.max }, (_, i) => `<span class="u-pip ${i < lvl ? 'on' : ''}"></span>`).join('');
      const btnClass = isMax ? 'maxed' : (can ? '' : 'cant');
      const btnLabel = isMax ? 'MAX' : `$${cost.toLocaleString()}<small>${can ? 'BUY' : 'LOCKED'}</small>`;
      return `
        <div class="upgrade-card" style="--accent-item:${cfg.color}">
          <div class="u-head">
            <span class="u-swatch"></span>
            <span class="u-name">${cfg.name}</span>
            <span class="u-lvl mono">${lvl}/${cfg.max}</span>
          </div>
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
      this._showToast('Not enough cash');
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
    this._showToast(`Upgraded ${cfg.name}`);
  }

  /* =========================================================
     WORKERS — allocation-light steering & cached part targets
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
      maxSpeed: 7.4 + (i % 3) * 0.4,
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
    const ROW = 1.4;
    const pts = [];
    const fromBlocked = from.z < ROW - 0.2;
    const toBlocked = to.z < ROW - 0.2;
    if (Math.abs(from.x - to.x) > 1.2 && (fromBlocked || toBlocked)) {
      if (fromBlocked) pts.push({ x: from.x, z: ROW });
      pts.push({ x: to.x, z: ROW });
    }
    pts.push({ x: to.x, z: to.z });
    return pts;
  }

  _workerPartWorldZ(bay, partId) {
    if (!bay || !bay.car) return bay ? bay.zPos : -5;
    const localZ = bay.car.partLocalZ[partId];
    return bay.zPos + bay.carZ + (localZ !== undefined ? localZ : 0);
  }

  _taskStillValid(w) {
    if (!w.task) return false;
    const bay = this.bays[w.task.bayIndex];
    if (!bay || !bay.unlocked || !bay.car || bay.state !== 'repairing') return false;
    const parts = bay.car.parts;
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].id === w.task.partId) return !parts[i].fixed;
    }
    return false;
  }

  _assignWorkerTask(w) {
    let bestBay = null;
    let bestScore = Infinity;

    for (let b = 0; b < this.bays.length; b++) {
      const bay = this.bays[b];
      if (!bay.unlocked || !bay.car || bay.state !== 'repairing') continue;
      let hasDamaged = false;
      for (let p = 0; p < bay.car.parts.length; p++) {
        if (!bay.car.parts[p].fixed) { hasDamaged = true; break; }
      }
      if (!hasDamaged) continue;

      let crewCount = 0;
      for (let k = 0; k < this.workers.length; k++) {
        const o = this.workers[k];
        if (o !== w && o.task && o.task.bayIndex === bay.index) crewCount++;
      }
      const dist = Math.hypot(w.pos.x - bay.xPos, w.pos.z - bay.zPos);
      const score = crewCount * 10 + dist * 0.2;
      if (score < bestScore) {
        bestScore = score;
        bestBay = bay;
      }
    }

    if (!bestBay) {
      w.task = null;
      return;
    }

    let bestPart = null;
    let partLoad = Infinity;
    let leftCount = 0;
    let rightCount = 0;

    for (let k = 0; k < this.workers.length; k++) {
      const o = this.workers[k];
      if (o !== w && o.task && o.task.bayIndex === bestBay.index) {
        if (o.side === -1) leftCount++; else rightCount++;
      }
    }

    for (let p = 0; p < bestBay.car.parts.length; p++) {
      const part = bestBay.car.parts[p];
      if (part.fixed) continue;
      let load = 0;
      for (let k = 0; k < this.workers.length; k++) {
        const o = this.workers[k];
        if (o !== w && o.task && o.task.bayIndex === bestBay.index && o.task.partId === part.id) load++;
      }
      if (load < partLoad) {
        partLoad = load;
        bestPart = part;
      }
    }

    if (!bestPart) {
      w.task = null;
      return;
    }

    w.side = leftCount <= rightCount ? -1 : 1;
    w.task = { bayIndex: bestBay.index, partId: bestPart.id };
    w.working = false;
  }

  _updateWorkers(dt, elapsed) {
    const count = this.workers.length;
    if (count === 0) return;
    this.workerSoundCd = Math.max(0, this.workerSoundCd - dt);

    const blend = 1 - Math.exp(-7 * dt);
    const turnBlend = 1 - Math.exp(-10 * dt);

    for (let i = 0; i < count; i++) {
      const w = this.workers[i];

      if (w.task && !this._taskStillValid(w)) {
        const bay = this.bays[w.task.bayIndex];
        const stillWorkable = bay && bay.unlocked && bay.car && bay.state === 'repairing';
        w.task = null;
        w.working = false;
        w.retarget = stillWorkable ? 0 : 0.25 + w.index * 0.1;
      }
      if (!w.task) {
        w.retarget -= dt;
        if (w.retarget <= 0) {
          this._assignWorkerTask(w);
          w.retarget = 0.45;
        }
      }

      let gx, gz;
      let focusX = 0;
      let hasFocus = false;
      if (w.task) {
        const bay = this.bays[w.task.bayIndex];
        const wz = this._workerPartWorldZ(bay, w.task.partId);
        const rawZ = wz + ((w.index % 3) - 1) * 0.55;
        // Stand cleanly outside lift posts (posts sit at bay.xPos ± 2.1, outer edge ± 2.34)
        gx = bay.xPos + w.side * 2.95;
        gz = Math.max(bay.zPos - 2.5, Math.min(bay.zPos + 2.5, rawZ));
        focusX = bay.xPos;
        hasFocus = true;
      } else {
        const idle = this._idleSpot(w);
        gx = idle.x;
        gz = idle.z;
      }

      if (Math.hypot(gx - w.goal.x, gz - w.goal.z) > 0.7) {
        w.goal.set(gx, 0, gz);
        w.path = this._planPath(w.pos, { x: gx, z: gz });
      } else if (w.path.length > 0) {
        const last = w.path[w.path.length - 1];
        last.x = gx;
        last.z = gz;
      }

      let desiredX = 0;
      let desiredZ = 0;
      if (w.path.length > 0) {
        const wp = w.path[0];
        const dx = wp.x - w.pos.x;
        const dz = wp.z - w.pos.z;
        const dist = Math.hypot(dx, dz);
        const isFinal = w.path.length === 1;
        if (dist < (isFinal ? 0.14 : 0.55)) {
          w.path.shift();
        } else {
          const slow = isFinal ? Math.min(1, 0.2 + dist / 2.2) : 1;
          desiredX = (dx / dist) * w.maxSpeed * slow;
          desiredZ = (dz / dist) * w.maxSpeed * slow;
        }
      }

      // Separation
      const sepR = 1.45;
      for (let j = 0; j < count; j++) {
        if (j === i) continue;
        const sx = w.pos.x - this.workers[j].pos.x;
        const sz = w.pos.z - this.workers[j].pos.z;
        const d = Math.hypot(sx, sz);
        if (d > 0.001 && d < sepR) {
          const f = ((sepR - d) / sepR) * w.maxSpeed * 1.3;
          desiredX += (sx / d) * f;
          desiredZ += (sz / d) * f;
        }
      }
      {
        const sx = w.pos.x - this.player.pos.x;
        const sz = w.pos.z - this.player.pos.z;
        const d = Math.hypot(sx, sz);
        if (d > 0.001 && d < sepR) {
          const f = ((sepR - d) / sepR) * w.maxSpeed * 1.3;
          desiredX += (sx / d) * f;
          desiredZ += (sz / d) * f;
        }
      }

      w.vel.x += (desiredX - w.vel.x) * blend;
      w.vel.z += (desiredZ - w.vel.z) * blend;
      w.pos.x += w.vel.x * dt;
      w.pos.z += w.vel.z * dt;
      this._resolveHorizontalObstacles(w.pos, 0.52, 3.25, 0.35);

      const speed = Math.hypot(w.vel.x, w.vel.z);
      const speedRatio = Math.min(1, speed / w.maxSpeed);

      const atGoal = w.path.length === 0 && Math.hypot(gx - w.pos.x, gz - w.pos.z) < 1.15;
      w.working = !!w.task && atGoal && speed < 1.2;

      let targetYaw = w.yaw;
      if (speed > 0.6) targetYaw = Math.atan2(w.vel.x, w.vel.z);
      else if (w.working && hasFocus) targetYaw = Math.atan2(focusX - w.pos.x, 0.0001);
      else if (!w.task) targetYaw = Math.PI;

      let dYaw = targetYaw - w.yaw;
      dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
      w.yaw += dYaw * turnBlend;

      if (speed > 0.4) {
        w.walkCycle += dt * 13 * speedRatio;
        const swing = Math.sin(w.walkCycle) * 0.75 * speedRatio;
        w.lLeg.rotation.x = swing;
        w.rLeg.rotation.x = -swing;
        w.lArm.rotation.x = -swing * 0.85;
        w.rArm.rotation.x = swing * 0.85;
        w.group.position.y = Math.abs(Math.sin(w.walkCycle)) * 0.07 * speedRatio;
      } else {
        w.lLeg.rotation.x += (0 - w.lLeg.rotation.x) * turnBlend;
        w.rLeg.rotation.x += (0 - w.rLeg.rotation.x) * turnBlend;
        w.group.position.y += (0 - w.group.position.y) * turnBlend;
        if (w.working) {
          w.workTime += dt;
          w.rArm.rotation.x = -1.25 + Math.sin(w.workTime * 11) * 0.55;
          w.lArm.rotation.x += (-0.7 - w.lArm.rotation.x) * turnBlend;
        } else {
          w.lArm.rotation.x += (0 - w.lArm.rotation.x) * turnBlend;
          w.rArm.rotation.x += (Math.sin(elapsed * 1.6 + w.index) * 0.05 - w.rArm.rotation.x) * turnBlend;
        }
      }

      if (w.working) {
        const bay = this.bays[w.task.bayIndex];
        this.repairBay(bay.index, w.task.partId, 12 * dt);
        w.sparkTimer -= dt;
        if (w.sparkTimer <= 0) {
          w.sparkTimer = 0.48;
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

  _spawnWorldPopup(worldX, worldY, worldZ, text, variant = '') {
    const container = this.dom['world-popups'];
    if (!container || this.zenMode || this._popupCount >= 14) return;

    this._projVec.set(worldX, worldY, worldZ).project(this.camera);
    if (this._projVec.z > 1) return; // behind camera

    const sx = (this._projVec.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-this._projVec.y * 0.5 + 0.5) * window.innerHeight;

    const el = document.createElement('div');
    el.className = `world-pop${variant ? ' ' + variant : ''}`;
    el.textContent = text;
    el.style.setProperty('--px', `${Math.round(sx - 18)}px`);
    el.style.setProperty('--py', `${Math.round(sy - 12)}px`);
    container.appendChild(el);
    this._popupCount++;

    setTimeout(() => {
      el.remove();
      this._popupCount = Math.max(0, this._popupCount - 1);
    }, 740);
  }

  repairBay(bayIndex, partId = null, amount = null) {
    const bay = this.bays[bayIndex];
    if (!bay || !bay.unlocked || !bay.car || bay.state !== 'repairing') return;

    const isManual = amount === null;
    let dmg = amount;
    if (isManual) {
      // Build active wrench combo streak (up to 2.5x damage!)
      this.combo.count = Math.min(15, this.combo.count + 1);
      this.combo.timer = 2.4;
      this.combo.mult = Math.min(2.5, 1 + Math.floor(this.combo.count / 3) * 0.25);
      dmg = Math.round(this.state.upgrades.wrench_upg * 14 * this.combo.mult);
    }

    let target = partId ? bay.car.parts.find((p) => p.id === partId && !p.fixed) : null;
    if (!target) target = bay.car.parts.find((p) => !p.fixed);
    if (!target) return;

    target.hp = Math.max(0, target.hp - dmg);

    if (isManual) {
      this.resources.playSound('wrench');
      const sparkZ = this._workerPartWorldZ(bay, target.id);
      this._spawnSparks(bay.xPos, 1.5, sparkZ, this.combo.mult >= 1.75 ? 14 : 9);
      this.rightArmPivot.rotation.x = -1.65;
      bay.car.hitBounce = 1.0;

      const label = this.combo.mult > 1 ? `-${dmg} x${this.combo.mult.toFixed(2).replace(/\.?0+$/, '')}` : `-${dmg}`;
      this._spawnWorldPopup(
        bay.xPos + (Math.random() - 0.5) * 0.9,
        bay.lift.position.y + 2.1,
        sparkZ,
        label,
        this.combo.mult >= 1.5 ? 'combo' : ''
      );
    }

    if (target.hp <= 0 && !target.fixed) {
      target.fixed = true;
      const M = this.sharedCarMats;
      let removedHover = false;
      for (let i = 0; i < bay.car.partMeshes.length; i++) {
        const m = bay.car.partMeshes[i];
        if (m.userData.partId === target.id) {
          m.userData.fixed = true;
          if (this.hoveredMesh === m) {
            this.hoveredMesh = null;
            removedHover = true;
          }
          if (target.id.includes('tires')) m.material = M.cleanTire;
          else if (target.id === 'engine') m.material = M.engine;
          else if (target.id === 'bumper') m.material = M.carbon;
          else m.material = bay.car.bodyMat;
        }
      }
      if (removedHover) this.renderer.domElement.style.cursor = 'default';
      this._rebuildInteractiveParts();
    }

    if (bay.car.parts.every((p) => p.fixed)) {
      this.state.cash += bay.car.reward;
      this.state.carsFixed += 1;
      this.resources.playSound('cash');
      this._spawnSparks(bay.xPos, 2.0, bay.zPos, 18);
      this._spawnWorldPopup(bay.xPos, 3.3, bay.zPos, `+$${bay.car.reward.toLocaleString()}`, 'cash');
      this._showToast(`${bay.car.spec.name} repaired · +$${bay.car.reward.toLocaleString()}`);
      bay.state = 'exiting';
      this._updateBayBeacon(bay);
      this._rebuildInteractiveParts();
      this._saveState();
      this._updateHUD();
    }
  }

  _syncDynamicColliders() {
    for (let i = 0; i < this.bays.length; i++) {
      const b = this.bays[i];
      const liftY = b.lift.position.y;
      const dLiftY = liftY - b.prevLiftY;
      const dCarZ = b.carZ - b.prevCarZ;
      b.prevLiftY = liftY;
      b.prevCarZ = b.carZ;

      const lr = b.colliders.leftRail;
      lr.minX = b.xPos - 1.55; lr.maxX = b.xPos - 1.05;
      lr.minY = liftY - 0.08;  lr.maxY = liftY + 0.08;
      lr.minZ = b.zPos - 2.6;  lr.maxZ = b.zPos + 2.6;
      lr.dx = 0; lr.dy = dLiftY; lr.dz = 0;
      lr.active = true;

      const rr = b.colliders.rightRail;
      rr.minX = b.xPos + 1.05; rr.maxX = b.xPos + 1.55;
      rr.minY = liftY - 0.08;  rr.maxY = liftY + 0.08;
      rr.minZ = b.zPos - 2.6;  rr.maxZ = b.zPos + 2.6;
      rr.dx = 0; rr.dy = dLiftY; rr.dz = 0;
      rr.active = true;

      const cb = b.colliders.carBody;
      const cc = b.colliders.carCabin;
      if (b.unlocked && b.car) {
        const cz = b.zPos + b.carZ;
        const bb = b.car.bodyBounds;
        cb.minX = b.xPos + bb.minX; cb.maxX = b.xPos + bb.maxX;
        cb.minY = liftY + bb.minY;  cb.maxY = liftY + bb.maxY;
        cb.minZ = cz + bb.minZ;     cb.maxZ = cz + bb.maxZ;
        cb.dx = 0; cb.dy = dLiftY;  cb.dz = dCarZ;
        cb.active = true;

        if (b.car.cabinBounds) {
          const kb = b.car.cabinBounds;
          cc.minX = b.xPos + kb.minX; cc.maxX = b.xPos + kb.maxX;
          cc.minY = liftY + kb.minY;  cc.maxY = liftY + kb.maxY;
          cc.minZ = cz + kb.minZ;     cc.maxZ = cz + kb.maxZ;
          cc.dx = 0; cc.dy = dLiftY;  cc.dz = dCarZ;
          cc.active = true;
        } else {
          cc.active = false;
        }
      } else {
        cb.active = false;
        cc.active = false;
      }
    }
  }

  _pushCircleOutOfBox(pos, radius, box) {
    const cx = Math.max(box.minX, Math.min(pos.x, box.maxX));
    const cz = Math.max(box.minZ, Math.min(pos.z, box.maxZ));
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const distSq = dx * dx + dz * dz;
    if (distSq >= radius * radius) return false;

    if (distSq > 1e-8) {
      const dist = Math.sqrt(distSq);
      const push = radius - dist;
      pos.x += (dx / dist) * push;
      pos.z += (dz / dist) * push;
    } else {
      // Center is inside the box — push out along the shortest axis
      const dl = pos.x - box.minX;
      const dr = box.maxX - pos.x;
      const dn = pos.z - box.minZ;
      const df = box.maxZ - pos.z;
      const m = Math.min(dl, dr, dn, df);
      if (m === dl) pos.x = box.minX - radius;
      else if (m === dr) pos.x = box.maxX + radius;
      else if (m === dn) pos.z = box.minZ - radius;
      else pos.z = box.maxZ + radius;
    }
    return true;
  }

  _resolveHorizontalObstacles(pos, radius, height, stepAllowance = 0.35) {
    const minY = pos.y + stepAllowance;
    const maxY = pos.y + height - 0.08;
    const lists = [this.staticColliders, this.dynamicColliders];

    for (let iter = 0; iter < 2; iter++) {
      let moved = false;
      for (let l = 0; l < lists.length; l++) {
        const arr = lists[l];
        for (let i = 0; i < arr.length; i++) {
          const box = arr[i];
          if (!box.active) continue;
          if (maxY <= box.minY || minY >= box.maxY) continue;
          if (this._pushCircleOutOfBox(pos, radius, box)) moved = true;
        }
      }
      // Keep inside garage floor boundaries
      if (pos.x < -25 + radius) { pos.x = -25 + radius; moved = true; }
      if (pos.x > 19 - radius) { pos.x = 19 - radius; moved = true; }
      if (pos.z < -18 + radius) { pos.z = -18 + radius; moved = true; }
      if (pos.z > 15 - radius) { pos.z = 15 - radius; moved = true; }
      if (!moved) break;
    }
  }

  _resolvePlayerCollision(prevY) {
    const pos = this.player.pos;
    const vel = this.player.vel;
    const R = this.player.radius;
    const H = this.player.height;
    const stepUp = 0.36;
    const footR = R * 0.86;
    const lists = [this.staticColliders, this.dynamicColliders];

    // 1. Vertical support (landing on top of objects / stepping onto low rails) & ceiling bonk
    let supportY = 0;
    let supportBox = null;

    for (let l = 0; l < lists.length; l++) {
      const arr = lists[l];
      for (let i = 0; i < arr.length; i++) {
        const box = arr[i];
        if (!box.active) continue;
        const cx = Math.max(box.minX, Math.min(pos.x, box.maxX));
        const cz = Math.max(box.minZ, Math.min(pos.z, box.maxZ));
        const dx = pos.x - cx;
        const dz = pos.z - cz;
        if (dx * dx + dz * dz >= footR * footR) continue;

        // Landing on top or smooth step-up onto low rails
        if (vel.y <= 0 && prevY >= box.maxY - stepUp && pos.y <= box.maxY + 0.08) {
          if (box.maxY > supportY) {
            supportY = box.maxY;
            supportBox = box;
          }
        } else if (vel.y > 0 && prevY + H <= box.minY + 0.25 && pos.y + H > box.minY) {
          // Ceiling / underside bonk (roof beams, garage sign, raised cars)
          pos.y = box.minY - H;
          vel.y = 0;
        }
      }
    }

    if (pos.y <= supportY) {
      pos.y = supportY;
      vel.y = 0;
      this.player.grounded = true;
      this.player.ridingCollider = supportBox;
    } else {
      this.player.grounded = false;
      this.player.ridingCollider = null;
    }

    // 2. Horizontal circle-vs-AABB push-out against every solid static & dynamic object
    this._resolveHorizontalObstacles(pos, R, H, stepUp);

    // 3. Solid cylinder-vs-cylinder collision against every hired mechanic worker
    const minSep = R + 0.52;
    const minSepSq = minSep * minSep;
    for (let i = 0; i < this.workers.length; i++) {
      const w = this.workers[i];
      if (pos.y > 3.1) continue; // jumping over a worker
      const dx = pos.x - w.pos.x;
      const dz = pos.z - w.pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minSepSq) {
        const dist = dSq > 1e-6 ? Math.sqrt(dSq) : 0.001;
        const overlap = minSep - dist;
        const nx = dSq > 1e-6 ? dx / dist : 1;
        const nz = dSq > 1e-6 ? dz / dist : 0;
        pos.x += nx * overlap * 0.65;
        pos.z += nz * overlap * 0.65;
        w.pos.x -= nx * overlap * 0.35;
        w.pos.z -= nz * overlap * 0.35;
        this._resolveHorizontalObstacles(w.pos, 0.52, 3.25, 0.35);
      }
    }

    // Re-clamp player against walls/obstacles after worker separation
    this._resolveHorizontalObstacles(pos, R, H, stepUp);
  }

  _clampCameraToGarage(tx, ty, tz, desiredX, desiredY, desiredZ) {
    // Ray-clip from target -> desired camera against solid garage walls so camera never clips outside
    let tMin = 1.0;
    const dx = desiredX - tx;
    const dy = desiredY - ty;
    const dz = desiredZ - tz;

    const clipAxis = (origin, delta, minBound, maxBound) => {
      if (delta < -1e-4 && origin + delta < minBound) {
        tMin = Math.min(tMin, Math.max(0.08, (minBound - origin) / delta));
      } else if (delta > 1e-4 && origin + delta > maxBound) {
        tMin = Math.min(tMin, Math.max(0.08, (maxBound - origin) / delta));
      }
    };

    clipAxis(tx, dx, -24.45, 18.45);
    clipAxis(tz, dz, -17.45, 22.0);
    if (desiredZ < 14.2) {
      clipAxis(ty, dy, 0.85, 7.55);
    }

    this.camera.position.set(
      tx + dx * tMin,
      Math.max(0.85, ty + dy * tMin),
      tz + dz * tMin
    );
  }

  _triggerJump() {
    if (this.screenMode === 'PLAYING' && this.player.grounded) {
      this.player.vel.y = this.player.jumpForce;
      this.player.grounded = false;
      this.player.ridingCollider = null;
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
      p.x = x + (Math.random() - 0.5) * 1.5;
      p.y = y;
      p.z = z + (Math.random() - 0.5) * 2.2;
      p.vx = (Math.random() - 0.5) * 5.2;
      p.vy = 2.6 + Math.random() * 3.6;
      p.vz = (Math.random() - 0.5) * 5.2;
      p.life = 0.42;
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

    const faceContainer = this.dom['face-swatches'];
    if (faceContainer) {
      faces.forEach((f) => {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = `face-swatch ${(this.state.avatar.face || 'smile') === f.id ? 'active' : ''}`;
        sw.title = f.label;
        sw.setAttribute('aria-label', f.label);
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
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = `swatch ${this.state.avatar[part] === hex ? 'active' : ''}`;
        sw.style.backgroundColor = hex;
        sw.setAttribute('aria-label', `${part} ${hex}`);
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

  _setupTouchControls() {
    const joyZone = this.dom['touch-joystick-zone'];
    const joyBase = this.dom['joystick-base'];
    const joyKnob = this.dom['joystick-knob'];
    const jumpBtn = this.dom['touch-jump-btn'];

    const refreshMetrics = () => {
      const rect = joyZone.getBoundingClientRect();
      const zoneW = rect.width || window.innerWidth * 0.48;
      const zoneH = rect.height || Math.max(200, window.innerHeight - 52);
      const baseSize = joyBase.offsetWidth || (window.innerWidth <= 768 ? 98 : 108);
      const knobSize = joyKnob.offsetWidth || (window.innerWidth <= 768 ? 42 : 46);
      const maxRadius = Math.max(24, (baseSize - knobSize) * 0.52);
      this.touchInput.metrics = { rect, zoneW, zoneH, baseSize, halfBase: baseSize / 2, maxRadius };
      return this.touchInput.metrics;
    };

    const getMetrics = () => this.touchInput.metrics || refreshMetrics();

    const setBaseLocalCenter = (cx, cy) => {
      const { halfBase } = getMetrics();
      joyBase.style.transform = `translate3d(${(cx - halfBase).toFixed(1)}px, ${(cy - halfBase).toFixed(1)}px, 0px)`;
    };

    const setKnobOffset = (kx, ky) => {
      joyKnob.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0px)`;
    };

    const positionAtRestingCorner = () => {
      const { zoneH, halfBase } = refreshMetrics();
      const margin = window.innerWidth <= 768 ? 16 : 26;
      setBaseLocalCenter(margin + halfBase, Math.max(halfBase + 10, zoneH - margin - halfBase));
      setKnobOffset(0, 0);
    };

    this._recenterDefaultJoystick = () => {
      if (this.touchInput.joyPointerId === null) positionAtRestingCorner();
    };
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

      if (dist > maxRadius) {
        const excess = dist - maxRadius;
        const angle = Math.atan2(dy, dx);
        const newOriginX = Math.max(halfBase + 6, Math.min(zoneW - halfBase - 6, this.touchInput.originLocalX + Math.cos(angle) * excess));
        const newOriginY = Math.max(halfBase + 6, Math.min(zoneH - halfBase - 6, this.touchInput.originLocalY + Math.sin(angle) * excess));
        this.touchInput.originLocalX = newOriginX;
        this.touchInput.originLocalY = newOriginY;
        setBaseLocalCenter(newOriginX, newOriginY);
        dx = localX - newOriginX;
        dy = localY - newOriginY;
        dist = Math.hypot(dx, dy);
      }

      const clampedDist = Math.min(maxRadius, dist);
      const angle = Math.atan2(dy, dx);
      setKnobOffset(Math.cos(angle) * clampedDist, Math.sin(angle) * clampedDist);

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

      const { rect, zoneW, zoneH, halfBase } = refreshMetrics();
      const rawLocalX = e.clientX - rect.left;
      const rawLocalY = e.clientY - rect.top;

      const originX = Math.max(halfBase + 6, Math.min(zoneW - halfBase - 6, rawLocalX));
      const originY = Math.max(halfBase + 6, Math.min(zoneH - halfBase - 6, rawLocalY));

      this.touchInput.joyPointerId = e.pointerId;
      this.touchInput.originLocalX = originX;
      this.touchInput.originLocalY = originY;

      joyBase.classList.remove('releasing');
      joyBase.classList.add('active');
      setBaseLocalCenter(originX, originY);
      updateFromLocalPoint(rawLocalX, rawLocalY);
    });

    joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.touchInput.joyPointerId) return;
      e.preventDefault();
      e.stopPropagation();
      const { rect } = getMetrics();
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

  _setZenMode(enabled) {
    this.zenMode = !!enabled;
    const playing = this.screenMode === 'PLAYING';
    this.dom['game-topbar'].classList.toggle('hidden', !playing || this.zenMode);
    this.dom['btn-show-hud'].classList.toggle('hidden', !playing || !this.zenMode);
    if (this.zenMode) {
      this.dom['repair-hud'].classList.add('hidden');
      this.dom['context-bar'].classList.add('hidden');
      this._hudCache.repairVisible = false;
      this._hudCache.contextVisible = false;
    }
    this._syncTouchVisibility();
  }

  _updateHoverHighlight(clientX, clientY) {
    if (this.screenMode !== 'PLAYING' || this.upgradeOpen || this.isMobile) return;
    const now = performance.now();
    if (now - this.lastHoverTime < 48) return;
    this.lastHoverTime = now;

    this.mouse.x = (clientX / window.innerWidth) * 2 - 1;
    this.mouse.y = -(clientY / window.innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const hits = this.raycaster.intersectObjects(this.raycastTargets, false);

    const nextHover = hits.length > 0 ? hits[0].object : null;
    if (nextHover === this.hoveredMesh) return;

    if (this.hoveredMesh && !this.hoveredMesh.userData.isKiosk && !this.hoveredMesh.userData.fixed) {
      this.hoveredMesh.material = this.sharedCarMats.damaged;
    }
    this.hoveredMesh = nextHover;
    if (this.hoveredMesh) {
      this.renderer.domElement.style.cursor = 'pointer';
      if (!this.hoveredMesh.userData.isKiosk && !this.hoveredMesh.userData.fixed) {
        this.hoveredMesh.material = this.sharedCarMats.damagedHover;
      }
    } else {
      this.renderer.domElement.style.cursor = 'default';
    }
  }

  _setupEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this._applyRenderScale(this.perf.renderScale);
      this.touchInput.metrics = null;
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

    // Inline 2-tap reset confirmation (iframe-safe, zero window.confirm)
    const resetBtn = this.dom['btn-menu-reset'];
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (!resetBtn.classList.contains('confirming')) {
          resetBtn.classList.add('confirming');
          resetBtn.textContent = 'Click again to wipe save';
          clearTimeout(this._resetArmTimer);
          this._resetArmTimer = setTimeout(() => {
            resetBtn.classList.remove('confirming');
            resetBtn.textContent = 'Reset Save';
          }, 3000);
          return;
        }
        try { localStorage.removeItem(this.SAVE_KEY); } catch (e) {}
        this._saveState = () => {};
        location.reload();
      });
    }

    document.addEventListener('visibilitychange', () => {
      this.isPaused = document.hidden;
      if (this.isPaused) clearInputs();
      else this.clock.getDelta();
    });

    this.dom['btn-play'].addEventListener('click', () => {
      this.resources._ensureAudioContext();
      this.screenMode = 'PLAYING';
      this.dom['main-menu'].classList.add('hidden');
      this._setZenMode(false);
      this._showToast('Garage open · Walk to a bay or click damaged car parts');
    });

    const returnToMenu = () => {
      this._closeUpgrades();
      this._saveState();
      this.screenMode = 'MENU';
      this.zenMode = false;
      this.dom['game-topbar'].classList.add('hidden');
      this.dom['btn-show-hud'].classList.add('hidden');
      this.dom['repair-hud'].classList.add('hidden');
      this.dom['context-bar'].classList.add('hidden');
      this._hudCache.repairVisible = false;
      this._hudCache.contextVisible = false;
      this._syncTouchVisibility();
      this._refreshSaveBanner();
      this.dom['main-menu'].classList.remove('hidden');
    };
    this.dom['btn-hud-menu'].addEventListener('click', returnToMenu);

    this.dom['btn-hud-zen'].addEventListener('click', () => this._setZenMode(true));
    this.dom['btn-show-hud'].addEventListener('click', () => this._setZenMode(false));

    const openAvatar = () => this.dom['avatar-modal'].classList.remove('hidden');
    const closeAvatar = () => this.dom['avatar-modal'].classList.add('hidden');
    this.dom['btn-menu-avatar'].addEventListener('click', openAvatar);
    this.dom['btn-hud-avatar'].addEventListener('click', openAvatar);
    this.dom['btn-close-avatar'].addEventListener('click', closeAvatar);
    this.dom['avatar-modal'].addEventListener('pointerdown', (e) => {
      if (e.target === this.dom['avatar-modal']) closeAvatar();
    });
    this.dom['btn-save-avatar'].addEventListener('click', () => {
      closeAvatar();
      this._showToast('Mechanic outfit updated');
    });

    const openSettings = () => {
      this._syncSettingsUI();
      this.dom['settings-modal'].classList.remove('hidden');
    };
    const closeSettings = () => this.dom['settings-modal'].classList.add('hidden');
    this.dom['btn-menu-settings'].addEventListener('click', openSettings);
    this.dom['btn-hud-settings'].addEventListener('click', openSettings);
    this.dom['btn-close-settings'].addEventListener('click', closeSettings);
    this.dom['btn-settings-done'].addEventListener('click', closeSettings);
    this.dom['settings-modal'].addEventListener('pointerdown', (e) => {
      if (e.target === this.dom['settings-modal']) closeSettings();
    });

    document.querySelectorAll('#graphics-quality button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.settings.quality = btn.dataset.val;
        this._applyQualityMode(btn.dataset.val);
        this._saveSettings();
      });
    });

    document.querySelectorAll('#touch-mode-group button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.settings.touchMode = btn.dataset.val;
        this._syncTouchVisibility();
        this._syncSettingsUI();
        this._saveSettings();
      });
    });

    this.dom['set-shadows'].addEventListener('change', (e) => {
      this._applyShadows(e.target.checked);
      this._saveSettings();
    });

    this.dom['set-volume'].addEventListener('input', (e) => {
      this.settings.volume = Math.max(0, Math.min(1, Number(e.target.value) / 100));
      this.resources.setVolume(this.settings.volume);
      this.dom['set-volume-label'].textContent = `${Math.round(this.settings.volume * 100)}%`;
      this._saveSettings();
    });

    this.dom['set-cam-sens'].addEventListener('input', (e) => {
      this.settings.camSens = Math.max(0.5, Math.min(1.8, Number(e.target.value) / 100));
      this.dom['set-cam-sens-label'].textContent = `${this.settings.camSens.toFixed(1)}x`;
      this._saveSettings();
    });

    this.dom['set-mute'].addEventListener('change', (e) => {
      this.resources.muted = e.target.checked;
      this.settings.muted = e.target.checked;
      this._syncAudioButtons();
      this._saveSettings();
    });

    this.dom['btn-hud-audio'].addEventListener('click', () => {
      this.settings.muted = this.resources.toggleMute();
      this._syncAudioButtons();
      this._saveSettings();
    });

    // Clickable part segments inside compact repair dock
    this.dom['hud-parts-row'].addEventListener('click', (e) => {
      const btn = e.target.closest('.part-seg');
      if (btn && !btn.classList.contains('fixed') && this.nearestBay) {
        this.repairBay(this.nearestBay.index, btn.dataset.part);
      }
    });

    this.dom['btn-quick-wrench'].addEventListener('click', () => {
      if (this.nearestBay) this.repairBay(this.nearestBay.index);
    });

    const modalOpen = (id) => !this.dom[id].classList.contains('hidden');
    window.addEventListener('keydown', (e) => {
      if (this.screenMode === 'PLAYING' && !modalOpen('avatar-modal') && !modalOpen('settings-modal') &&
          ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      }
      if (modalOpen('avatar-modal')) {
        if (e.code === 'Escape') closeAvatar();
        return;
      }
      if (modalOpen('settings-modal')) {
        if (e.code === 'Escape') closeSettings();
        return;
      }

      this.keys[e.code] = true;
      if (this.screenMode === 'PLAYING') {
        if (e.code === 'Escape') {
          if (this.upgradeOpen) this._closeUpgrades();
          else returnToMenu();
        } else if (e.code === 'KeyH' && !this.upgradeOpen) {
          this._setZenMode(!this.zenMode);
        } else if (e.code === 'KeyU') {
          if (this.upgradeOpen) this._closeUpgrades(); else this._openUpgrades();
        } else if (this.upgradeOpen) {
          return;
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

    // Multi-Touch Camera Orbit, Pinch-to-Zoom, Hover Highlight & Tap-to-Repair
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

      if (e.pointerId !== this.cam.pointerId) {
        if (this.cam.pointerId === null && e.target === dom) {
          this._updateHoverHighlight(e.clientX, e.clientY);
        }
        return;
      }

      const dx = e.clientX - this.cam.lastX;
      const dy = e.clientY - this.cam.lastY;
      this.cam.lastX = e.clientX;
      this.cam.lastY = e.clientY;

      if (Math.hypot(e.clientX - this.cam.downX, e.clientY - this.cam.downY) > 8) {
        this.cam.moved = true;
      }

      const sens = this.settings.camSens;
      this.cam.yaw -= dx * 0.007 * sens;
      this.cam.pitch = Math.max(0.12, Math.min(1.2, this.cam.pitch + dy * 0.006 * sens));
    });

    const releaseCamPointer = (e) => {
      this.touchInput.activeTouches.delete(e.pointerId);
      if (e.pointerId === this.cam.pointerId) {
        if (!this.cam.moved && this.screenMode === 'PLAYING') {
          this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
          this.mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
          this.raycaster.setFromCamera(this.mouse, this.camera);
          const hits = this.raycaster.intersectObjects(this.raycastTargets, false);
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
      e.preventDefault();
      this.cam.distance = Math.max(6, Math.min(24, this.cam.distance + e.deltaY * 0.01));
    }, { passive: false });
  }

  _updateSimulation(dt, elapsed) {
    // Decay combo streak cleanly
    if (this.combo.timer > 0) {
      this.combo.timer -= dt;
      if (this.combo.timer <= 0) {
        this.combo.count = 0;
        this.combo.mult = 1.0;
      }
    }

    const liftEase = 1 - Math.exp(-5 * dt);
    const liftDownEase = 1 - Math.exp(-7 * dt);

    for (let i = 0; i < this.bays.length; i++) {
      const bay = this.bays[i];
      if (!bay.unlocked || !bay.car) continue;

      // Decay hit recoil bounce on car
      if (bay.car.hitBounce > 0.005) {
        bay.car.hitBounce *= Math.exp(-14 * dt);
        const s = 1 - bay.car.hitBounce * 0.055;
        const sy = 1 + bay.car.hitBounce * 0.04;
        bay.car.mesh.scale.set(1 / s, sy, 1 / s);
      } else if (bay.car.hitBounce !== 0) {
        bay.car.hitBounce = 0;
        bay.car.mesh.scale.set(1, 1, 1);
      }

      if (bay.state === 'entering') {
        bay.carZ = Math.max(0, bay.carZ - dt * 11);
        bay.car.mesh.position.z = bay.carZ;
        bay.lift.position.y = 0.2;
        if (bay.carZ === 0) {
          bay.state = 'repairing';
          this._updateBayBeacon(bay);
          this._rebuildInteractiveParts();
        }
      } else if (bay.state === 'repairing') {
        bay.lift.position.y += (0.95 - bay.lift.position.y) * liftEase;
      } else if (bay.state === 'exiting') {
        if (bay.lift.position.y > 0.22) {
          bay.lift.position.y += (0.2 - bay.lift.position.y) * liftDownEase;
        } else {
          bay.lift.position.y = 0.2;
          bay.carZ += dt * 14;
          bay.car.mesh.position.z = bay.carZ;
          if (bay.carZ > 15) {
            this._spawnCarInBay(bay);
          }
        }
      }
    }

    this._syncDynamicColliders();

    if (this.screenMode === 'PLAYING') this._updateWorkers(dt, elapsed);
    if (this.screenMode !== 'PLAYING') return;

    // If standing on a moving lift or car, carry the player smoothly with it
    if (this.player.ridingCollider && this.player.ridingCollider.active) {
      this.player.pos.x += this.player.ridingCollider.dx;
      this.player.pos.y += this.player.ridingCollider.dy;
      this.player.pos.z += this.player.ridingCollider.dz;
    }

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

    const sinY = Math.sin(this.cam.curYaw);
    const cosY = Math.cos(this.cam.curYaw);
    const mx = -sinY * fwd + cosY * str;
    const mz = -cosY * fwd - sinY * str;
    const speedFactor = Math.min(1, Math.hypot(mx, mz));
    const sprinting = speedFactor > 0.2 && (this.keys['ShiftLeft'] || this.keys['ShiftRight']);
    const moveSpeed = this.player.walkSpeed * (sprinting ? this.player.sprintMult : 1.0);

    const prevY = this.player.pos.y;
    if (speedFactor > 0.01) {
      this.player.pos.x += mx * moveSpeed * dt;
      this.player.pos.z += mz * moveSpeed * dt;
      this.player.targetYaw = Math.atan2(mx, mz);
      this.player.walkCycle += dt * (sprinting ? 17 : 13) * speedFactor;
    } else {
      this.player.walkCycle = 0;
    }

    // Smooth shortest-arc character rotation
    let dYaw = this.player.targetYaw - this.player.yaw;
    dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
    this.player.yaw += dYaw * (1 - Math.exp(-16 * dt));

    // Smooth FOV boost while sprinting
    const targetFov = sprinting ? 55.5 : 52;
    if (Math.abs(this.cam.fov - targetFov) > 0.05) {
      this.cam.fov += (targetFov - this.cam.fov) * (1 - Math.exp(-9 * dt));
      this.camera.fov = this.cam.fov;
      this.camera.updateProjectionMatrix();
    }

    this.player.vel.y -= 38 * dt;
    this.player.pos.y += this.player.vel.y * dt;

    // Resolve full 3D collision against every static & dynamic object in the garage
    this._resolvePlayerCollision(prevY);

    this.avatarGroup.position.copy(this.player.pos);
    this.avatarGroup.rotation.y = this.player.yaw;
    const swing = speedFactor > 0.01 && this.player.grounded ? Math.sin(this.player.walkCycle) * 0.75 * speedFactor : 0;
    this.leftLegPivot.rotation.x = swing;
    this.rightLegPivot.rotation.x = -swing;
    this.leftArmPivot.rotation.x = !this.player.grounded ? -2.2 : -swing * 0.85;
    this.rightArmPivot.rotation.x += ((!this.player.grounded ? -2.2 : swing * 0.85) - this.rightArmPivot.rotation.x) * (1 - Math.exp(-14 * dt));

    // Find nearest unlocked bay
    let closest = null;
    let bestDist = 42;
    for (let i = 0; i < this.bays.length; i++) {
      const b = this.bays[i];
      if (!b.unlocked || !b.car) continue;
      const dx = this.player.pos.x - b.xPos;
      const dz = this.player.pos.z - b.zPos;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDist) {
        bestDist = dSq;
        closest = b;
      }
    }
    this.nearestBay = closest;

    const nearKiosk = !!(this.kiosk && Math.hypot(this.player.pos.x - this.kiosk.x, this.player.pos.z - this.kiosk.z) < 4.8);
    this.nearKiosk = nearKiosk;
    if (this.kiosk && this.kiosk.ringMat) {
      const targetOp = nearKiosk ? 0.82 : 0.28;
      this.kiosk.ringMat.opacity += (targetOp - this.kiosk.ringMat.opacity) * (1 - Math.exp(-8 * dt));
    }

    if (this.zenMode) return;

    // Dirty-checked HUD sync (only touches DOM when state actually changes)
    const H = this._hudCache;
    const showRepair = !!(closest && closest.car);

    if (showRepair !== H.repairVisible) {
      this.dom['repair-hud'].classList.toggle('hidden', !showRepair);
      H.repairVisible = showRepair;
    }

    const showContext = !showRepair && (nearKiosk || !this.isMobile);
    if (showContext !== H.contextVisible) {
      this.dom['context-bar'].classList.toggle('hidden', !showContext);
      H.contextVisible = showContext;
    }

    if (showContext) {
      const nextStatus = nearKiosk
        ? 'Upgrade Terminal · Expand bays & hire crew'
        : 'Walk near a car or click damaged parts to repair';
      if (nextStatus !== H.statusText) {
        this.dom['hud-bay-status'].textContent = nextStatus;
        H.statusText = nextStatus;
      }
      if (nearKiosk !== H.nearKiosk) {
        this.dom['btn-context-open'].classList.toggle('hidden', !nearKiosk);
        H.nearKiosk = nearKiosk;
      }
    }

    if (showRepair) {
      const car = closest.car;
      let total = 0;
      let rem = 0;
      let partsMask = 0;
      for (let i = 0; i < car.parts.length; i++) {
        const p = car.parts[i];
        total += p.maxHp;
        rem += p.hp;
        if (p.fixed) partsMask |= (1 << i);
      }
      const pct = total > 0 ? Math.round(((total - rem) / total) * 100) : 100;
      const carKey = `${closest.index}:${car.spec.id}:${car.reward}:${closest.state}`;

      if (carKey !== H.carKey) {
        this.dom['hud-car-name'].textContent = `Bay ${closest.index + 1} · ${car.spec.name}`;
        this.dom['hud-car-reward'].textContent = `+$${car.reward.toLocaleString()}`;
        H.carKey = carKey;
      }
      if (pct !== H.pct) {
        this.dom['hud-car-bar'].style.transform = `scaleX(${(pct / 100).toFixed(3)})`;
        H.pct = pct;
      }
      if (partsMask !== H.partsMask) {
        for (let i = 0; i < this.dom.partSegs.length; i++) {
          const seg = this.dom.partSegs[i];
          const isFixed = !!(partsMask & (1 << i));
          seg.classList.toggle('fixed', isFixed);
        }
        H.partsMask = partsMask;
      }

      const comboText = this.combo.mult > 1 ? `x${this.combo.mult.toFixed(2).replace(/\.?0+$/, '')} Combo` : '';
      if (comboText !== H.comboText) {
        this.dom['hud-combo'].textContent = comboText;
        this.dom['hud-combo'].classList.toggle('hidden', !comboText);
        H.comboText = comboText;
      }
    }
  }

  _updateHUD() {
    this.dom['ui-cash'].textContent = `$${this.state.cash.toLocaleString()}`;
    const wc = this.state.upgrades.ai_mech || 0;
    this.dom['ui-auto'].textContent = `${wc}`;
    this.dom['ui-fixed'].textContent = `${this.state.carsFixed}`;

    const affordable = this._countAffordableUpgrades();
    if (affordable !== this._hudCache.affordableCount) {
      this._hudCache.affordableCount = affordable;
      const badge = this.dom['hud-upg-count'];
      if (badge) {
        badge.textContent = `${affordable}`;
        badge.classList.toggle('hidden', affordable <= 0);
      }
    }

    if (this.upgradeOpen) this._renderUpgradeUI();
  }

  _showToast(msg) {
    const box = this.dom['toast-container'];
    if (!box) return;
    while (box.children.length >= 2) box.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2200);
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

  _afterSoftwareDraw(cb) {
    const gl = this.renderer.getContext();
    if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext && gl.fenceSync) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          this._frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          this._frameId = window.setTimeout(cb, 80);
        }
      };
      this._frameId = window.setTimeout(poll, 6);
    } else {
      this._frameId = window.setTimeout(cb, 80);
    }
  }

  _scheduleNextFrame() {
    if (this.isSoftwareGl) {
      this._afterSoftwareDraw(() => this._animate());
    } else {
      this._frameId = requestAnimationFrame(() => this._animate());
    }
  }

  _animate() {
    if (this.isPaused || this.contextLost) {
      this._scheduleNextFrame();
      return;
    }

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
      this.camera.position.set(
        -2 + Math.sin(elapsed * 0.28) * 13.5,
        5.3 + Math.cos(elapsed * 0.22) * 0.85,
        10.2 + Math.cos(elapsed * 0.28) * 3.0
      );
      this.camera.lookAt(-1.5, 2.2, -6.5);
    } else {
      const camDamp = 1 - Math.exp(-14 * dt);
      const tgtDamp = 1 - Math.exp(-12 * dt);
      this.cam.curYaw += (this.cam.yaw - this.cam.curYaw) * camDamp;
      this.cam.curPitch += (this.cam.pitch - this.cam.curPitch) * camDamp;
      this.cam.curDist += (this.cam.distance - this.cam.curDist) * camDamp;
      this.cam.targetX += (this.player.pos.x - this.cam.targetX) * tgtDamp;
      this.cam.targetY += (this.player.pos.y + 2.8 - this.cam.targetY) * tgtDamp;
      this.cam.targetZ += (this.player.pos.z - this.cam.targetZ) * tgtDamp;

      const hDist = Math.cos(this.cam.curPitch) * this.cam.curDist;
      const vDist = Math.sin(this.cam.curPitch) * this.cam.curDist;
      const desiredX = this.cam.targetX + Math.sin(this.cam.curYaw) * hDist;
      const desiredY = Math.max(0.85, this.cam.targetY + vDist);
      const desiredZ = this.cam.targetZ + Math.cos(this.cam.curYaw) * hDist;
      this._clampCameraToGarage(this.cam.targetX, this.cam.targetY, this.cam.targetZ, desiredX, desiredY, desiredZ);
      this.camera.lookAt(this.cam.targetX, this.cam.targetY, this.cam.targetZ);
    }

    this.renderer.render(this.scene, this.camera);

    this.perf.frameCounter++;
    const now = performance.now();
    if (now - this.perf.lastFpsTime >= 600) {
      this.perf.currentFps = Math.round((this.perf.frameCounter * 1000) / (now - this.perf.lastFpsTime));
      this.perf.frameCounter = 0;
      this.perf.lastFpsTime = now;

      if (this.perf.mode === 'AUTO' && !this.isSoftwareGl) {
        if (this.perf.currentFps < 45 && this.perf.renderScale > this.perf.minScale) {
          this._applyRenderScale(this.perf.renderScale - 0.1);
        } else if (this.perf.currentFps > 57 && this.perf.renderScale < this.perf.maxScale) {
          this._applyRenderScale(this.perf.renderScale + 0.05);
        }
      }
      if (this.dom['hud-perf']) {
        this.dom['hud-perf'].textContent = `${this.perf.currentFps} FPS`;
      }
    }

    this._scheduleNextFrame();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  if (typeof THREE === 'undefined' || typeof ResourceLoader === 'undefined') {
    const st = document.getElementById('loader-status');
    if (st) st.textContent = 'Could not load Three.js. Check your connection and reload.';
    const sp = document.querySelector('#loading-screen .spinner');
    if (sp) sp.style.display = 'none';
    return;
  }
  const game = new CarRepairTycoonGame();
  game.init();
});
