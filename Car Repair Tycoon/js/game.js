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
      antialias: (!this.isMobile && !this.isSoftwareGl) ? 'MSAA' : 'OFF', // OFF | MSAA | SSAA
      anisotropy: this.isSoftwareGl ? 1 : (this.isMobile ? 2 : 4), // 1 | 2 | 4 | 8 | 16
      shadows: !this.isMobile && !this.isSoftwareGl,
      volume: 0.8,
      muted: false,
      touchMode: 'AUTO', // AUTO | ON | OFF
      camSens: 1.0,
      fov: 60, // Tuned for compact player scale (45..85)
      timeOfDayMode: 'AUTO' // AUTO | DAWN | DAY | SUNSET | NIGHT
    };
    this._activeHwAA = this.settings.antialias !== 'OFF';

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
        worker_agility: 1,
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
      modelScale: 0.64,
      radius: 0.42,
      height: 2.46,
      ridingCollider: null,
      ridingFerris: null,
      sittingSeat: null,
      seatCooldown: 0,
      sitLockTimer: 0,
      walkSpeed: 10.5,
      sprintMult: 1.38,
      jumpForce: 13.8,
      walkCycle: 0
    };

    this.cam = {
      yaw: 0,
      pitch: 0.38,
      distance: 9.6,
      curYaw: 0,
      curPitch: 0.38,
      curDist: 9.6,
      targetX: 0,
      targetY: 1.85,
      targetZ: 10,
      fov: 60,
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
      pinchStartCamDist: 9.6,
      metrics: null
    };

    this.keys = {};
    this.bays = [];
    this.departingCars = [];
    this._nextApproachDir = 'east';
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
    this._lampGeos = null;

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
      contextBtnText: '',
      contextBtnVisible: false,
      affordableCount: -1
    };

    this.MAX_PARTICLES = 72;
    this.particlePool = [];
    this.particleCursor = 0;

    this.MAX_SMOKE = 54;
    this.smokePool = [];
    this.smokeCursor = 0;
    this.instancedSmoke = null;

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
      'set-quality-hint', 'set-aa-hint', 'set-aniso-hint', 'set-time-hint', 'set-shadows', 'set-volume',
      'set-volume-label', 'set-mute', 'set-cam-sens', 'set-cam-sens-label', 'set-fov', 'set-fov-label', 'game-topbar',
      'btn-hud-menu', 'btn-hud-upgrades', 'hud-upg-count', 'btn-hud-avatar',
      'btn-hud-settings', 'btn-hud-audio', 'ico-sound-on', 'ico-sound-off',
      'btn-hud-zen', 'btn-show-hud', 'ui-cash', 'ui-auto', 'ui-fixed',
      'hud-clock', 'hud-perf', 'context-bar', 'hud-bay-status', 'btn-context-open',
      'repair-hud', 'hud-car-name', 'hud-crash-tag', 'hud-combo', 'hud-car-reward',
      'hud-car-bar', 'hud-parts-row', 'btn-quick-wrench', 'touch-controls',
      'touch-joystick-zone', 'joystick-base', 'joystick-knob', 'touch-jump-btn',
      'avatar-modal', 'btn-close-avatar', 'face-swatches',
      'upgrade-modal', 'btn-close-upgrades', 'upgrade-cash', 'upgrade-pwr',
      'upgrade-dps', 'upgrade-list', 'toast-container'
    ];
    ids.forEach((id) => {
      this.dom[id] = document.getElementById(id);
    });
    this.dom.partSegs = Array.from(document.querySelectorAll('#hud-parts-row .part-seg'));
    this._carUidCounter = 1;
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
        this._getEffectiveAnisotropy(),
        (pct, msg) => this._updateLoader(15 + Math.round(pct * 0.72), msg)
      );

      this._updateLoader(88, 'Building 3D Garage & Living City...');
      this._initSharedCarMaterials();
      this._buildGarageEnvironment();
      if (typeof CityWorld !== 'undefined') {
        this.cityWorld = new CityWorld(this);
        this.cityWorld.build();
        this._applyTimeOfDayMode(this.settings.timeOfDayMode || 'AUTO');
      }
      this._buildBlockyMechanic();
      this._setupBays();
      this._setupUpgradeTerminal();
      this._setupUpgradeUI();
      this._syncWorkers();
      this._initParticlePool();
      this._initSmokePool();
      this._applyAnisotropy(this.settings.anisotropy);
      this._applyAntiAliasing(this.settings.antialias);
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

  _mountRenderer(wantHwAA) {
    const container = this.dom['game-container'];
    if (this.renderer) {
      try {
        if (this.renderer.domElement && this.renderer.domElement.parentNode === container) {
          container.removeChild(this.renderer.domElement);
        }
        this.renderer.dispose();
      } catch (e) {}
    }

    this._activeHwAA = !!wantHwAA;
    this.renderer = new THREE.WebGLRenderer({
      antialias: this._activeHwAA,
      powerPreference: 'high-performance'
    });
    this.basePixelRatio = this.isSoftwareGl
      ? 1.0
      : Math.min(window.devicePixelRatio || 1, this.isMobile ? 1.25 : 1.75);

    this.renderer.outputEncoding = THREE.sRGBEncoding;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = this.settings.shadows;
    this.renderer.shadowMap.type = this.isMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this._applyRenderScale(this.perf.renderScale);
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
  }

  _setupScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x5b9be8);
    this.scene.fog = new THREE.Fog(0x5b9be8, 95, 260);

    const initialFov = this.settings.fov || 60;
    this.cam.fov = initialFov;
    this.camera = new THREE.PerspectiveCamera(initialFov, window.innerWidth / window.innerHeight, 0.2, 420);
    this._mountRenderer(this.settings.antialias !== 'OFF');

    // Balanced 3-point workshop + dynamic celestial lighting (updated by CityWorld day/night cycle)
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x2a3342, 0.85);
    this.scene.add(hemi);
    this.hemiLight = hemi;

    const sun = new THREE.DirectionalLight(0xfff5e0, 1.05);
    sun.position.set(45, 95, 55);
    sun.castShadow = this.settings.shadows;
    const shadowMapSize = this.isMobile ? 1024 : 2048;
    sun.shadow.mapSize.width = shadowMapSize;
    sun.shadow.mapSize.height = shadowMapSize;
    sun.shadow.bias = -0.00028;
    sun.shadow.normalBias = 0.035;
    const d = this.isMobile ? 56 : 78;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 280;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;
    this._shadowFrustumHalf = d;
    this._shadowMapSize = shadowMapSize;

    const rim = new THREE.DirectionalLight(0x93c5fd, 0.32);
    rim.position.set(-20, 14, -18);
    this.scene.add(rim);
    this.rimLight = rim;
  }

  _createDamageTex(size, drawFn, rx = 1, ry = 1) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    drawFn(ctx, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.flipY = false;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(rx, ry);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = this._getEffectiveAnisotropy();
    tex.needsUpdate = true;
    return tex;
  }

  _initSharedCarMaterials() {
    // Procedural per-type damage textures (scratched crash primer, cracked windshield, worn tires, shattered lamps)
    const scratchTex = this._createDamageTex(64, (ctx, w, h) => {
      ctx.fillStyle = '#475569';
      ctx.fillRect(0, 0, w, h);
      // Dark scuff blotches & exposed primer patches
      for (let i = 0; i < 28; i++) {
        ctx.fillStyle = i % 3 === 0 ? '#1e293b' : (i % 3 === 1 ? '#64748b' : '#334155');
        ctx.fillRect((i * 19) % w, (i * 29) % h, 8 + (i % 9), 5 + (i % 7));
      }
      // Sharp metallic scrape gouges
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 16; i++) {
        const sx = (i * 17) % w;
        const sy = (i * 23) % h;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + 10 + (i % 10), sy + (i % 2 === 0 ? 4 : -5));
        ctx.stroke();
      }
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 10; i++) {
        const sx = (i * 21 + 5) % w;
        const sy = (i * 13 + 7) % h;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + 12, sy + 5);
        ctx.stroke();
      }
    }, 2, 2);

    const crackedGlassTex = this._createDamageTex(64, (ctx, w, h) => {
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, 0, w, h);
      // Dusty translucent sheen
      ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.fillRect(0, 0, w, h);
      // Radial spiderweb impact cracks
      const cx = w * 0.42;
      const cy = h * 0.48;
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 11; i++) {
        const a = (i / 11) * Math.PI * 2 + (i % 2) * 0.14;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * 34, cy + Math.sin(a) * 34);
        ctx.stroke();
      }
      [7, 15, 24].forEach((r) => {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      });
      // Impact bullseye
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }, 1, 1);

    const wornTireTex = this._createDamageTex(64, (ctx, w, h) => {
      ctx.fillStyle = '#3f362e';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) {
        ctx.fillStyle = y % 16 === 0 ? '#27201b' : '#574a3e';
        ctx.fillRect(0, y, w, 4);
      }
      // Muddy scuffs & frayed rubber streaks
      ctx.fillStyle = '#78624c';
      for (let i = 0; i < 20; i++) {
        ctx.fillRect((i * 13) % w, (i * 19) % h, 9, 4);
      }
    }, 1, 2);

    const brokenLightTex = this._createDamageTex(32, (ctx, w, h) => {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(3, 5); ctx.lineTo(16, 16); ctx.lineTo(29, 10);
      ctx.moveTo(16, 16); ctx.lineTo(8, 28);
      ctx.moveTo(16, 16); ctx.lineTo(25, 27);
      ctx.stroke();
    }, 1, 1);

    const rustMat = new THREE.MeshLambertMaterial({ map: this.resources.textures.rust });
    const rustHoverMat = new THREE.MeshLambertMaterial({
      map: this.resources.textures.rust,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 0.48
    });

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
      damaged: rustMat,
      damagedHover: rustHoverMat,
      damagedRust: rustMat,
      damagedRustHover: rustHoverMat,
      damagedScratched: new THREE.MeshLambertMaterial({ map: scratchTex }),
      damagedScratchedHover: new THREE.MeshLambertMaterial({
        map: scratchTex,
        emissive: new THREE.Color(0xf59e0b),
        emissiveIntensity: 0.48
      }),
      damagedCrackedGlass: new THREE.MeshLambertMaterial({
        map: crackedGlassTex,
        transparent: true,
        opacity: 0.88
      }),
      damagedCrackedGlassHover: new THREE.MeshLambertMaterial({
        map: crackedGlassTex,
        transparent: true,
        opacity: 0.94,
        emissive: new THREE.Color(0xf59e0b),
        emissiveIntensity: 0.52
      }),
      damagedTire: new THREE.MeshLambertMaterial({ map: wornTireTex }),
      damagedTireHover: new THREE.MeshLambertMaterial({
        map: wornTireTex,
        emissive: new THREE.Color(0xf59e0b),
        emissiveIntensity: 0.48
      }),
      damagedLight: new THREE.MeshLambertMaterial({ map: brokenLightTex }),
      damagedLightHover: new THREE.MeshLambertMaterial({
        map: brokenLightTex,
        emissive: new THREE.Color(0xf59e0b),
        emissiveIntensity: 0.58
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
      }),
      hazardOn: new THREE.MeshBasicMaterial({ color: 0xfde047 }),
      hazardOff: new THREE.MeshLambertMaterial({ color: 0x78350f }),
      reverseOn: new THREE.MeshBasicMaterial({ color: 0xf8fafc }),
      reverseOff: new THREE.MeshLambertMaterial({ color: 0x64748b })
    };
    this._lampGeos = {
      hazard: new THREE.BoxGeometry(0.24, 0.14, 0.16),
      reverse: new THREE.BoxGeometry(0.26, 0.13, 0.10)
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
    const aaBoost = this.settings.antialias === 'SSAA' ? (this.isSoftwareGl ? 1.12 : 1.25) : 1.0;
    const maxCap = this.isSoftwareGl ? 1.15 : 2.25;
    const finalRatio = Math.min(maxCap, this.basePixelRatio * this.perf.renderScale * aaBoost);
    if (this.renderer) {
      this.renderer.setPixelRatio(finalRatio);
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    }
  }

  _loadSettings() {
    try {
      const raw = localStorage.getItem(this.SETTINGS_KEY);
      if (raw) this.settings = { ...this.settings, ...JSON.parse(raw) };
      const v = Number(this.settings.volume);
      this.settings.volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.8;
      const sens = Number(this.settings.camSens);
      this.settings.camSens = Number.isFinite(sens) ? Math.max(0.5, Math.min(1.8, sens)) : 1.0;
      const fov = Number(this.settings.fov);
      this.settings.fov = Number.isFinite(fov) ? Math.round(Math.max(45, Math.min(85, fov))) : 60;
      this.cam.fov = this.settings.fov;
      if (!['OFF', 'MSAA', 'SSAA'].includes(this.settings.antialias)) {
        this.settings.antialias = (!this.isMobile && !this.isSoftwareGl) ? 'MSAA' : 'OFF';
      }
      const aniso = Number(this.settings.anisotropy);
      this.settings.anisotropy = [1, 2, 4, 8, 16].includes(aniso)
        ? aniso
        : (this.isSoftwareGl ? 1 : (this.isMobile ? 2 : 4));
      this._activeHwAA = this.settings.antialias !== 'OFF';
      if (!['AUTO', 'DAWN', 'DAY', 'SUNSET', 'NIGHT'].includes(this.settings.timeOfDayMode)) {
        this.settings.timeOfDayMode = 'AUTO';
      }
    } catch (e) {}
  }

  _saveSettings() {
    try { localStorage.setItem(this.SETTINGS_KEY, JSON.stringify(this.settings)); } catch (e) {}
  }

  _getMaxHardwareAnisotropy() {
    return this.renderer ? Math.max(1, this.renderer.capabilities.getMaxAnisotropy() || 1) : 16;
  }

  _getEffectiveAnisotropy() {
    return Math.max(1, Math.min(this._getMaxHardwareAnisotropy(), Number(this.settings.anisotropy) || 1));
  }

  _applyAnisotropy(level) {
    const parsed = Number(level);
    this.settings.anisotropy = [1, 2, 4, 8, 16].includes(parsed) ? parsed : 4;
    const maxHw = this._getMaxHardwareAnisotropy();
    const effective = Math.max(1, Math.min(maxHw, this.settings.anisotropy));

    const updateTex = (tex, isFace = false) => {
      if (!tex || isFace) return;
      if (tex.generateMipmaps === false && tex.minFilter === THREE.NearestFilter) return;
      tex.anisotropy = effective;
      tex.needsUpdate = true;
    };

    if (this.resources && this.resources.textures) {
      for (const [key, tex] of Object.entries(this.resources.textures)) {
        updateTex(tex, key === 'face' || key.startsWith('face_'));
      }
    }

    if (this.scene) {
      this.scene.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m.map) updateTex(m.map, false);
          if (m.emissiveMap) updateTex(m.emissiveMap, false);
        });
      });
    }

    if (this.dom['set-aniso-hint']) {
      this.dom['set-aniso-hint'].textContent =
        this.settings.anisotropy > maxHw
          ? `${effective}x (GPU Max)`
          : (effective === 1 ? '1x · Off' : `${effective}x`);
    }
    this._syncSettingsUI();
  }

  _applyAntiAliasing(mode) {
    const nextMode = ['OFF', 'MSAA', 'SSAA'].includes(mode) ? mode : 'MSAA';
    this.settings.antialias = nextMode;
    const wantHwAA = nextMode !== 'OFF';

    if (this.renderer && this._activeHwAA !== wantHwAA) {
      this._mountRenderer(wantHwAA);
      // Re-mark textures & materials for the new WebGL context
      this._applyAnisotropy(this.settings.anisotropy);
      if (this.scene) {
        this.scene.traverse((obj) => {
          if (obj.isMesh && obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((m) => {
              if (m.map) m.map.needsUpdate = true;
              if (m.emissiveMap) m.emissiveMap.needsUpdate = true;
              m.needsUpdate = true;
            });
          }
        });
      }
      if (this.instancedParticles) {
        this.instancedParticles.instanceMatrix.needsUpdate = true;
      }
      if (this.instancedSmoke) {
        this.instancedSmoke.instanceMatrix.needsUpdate = true;
      }
      if (!this.isSoftwareGl && this.scene && this.camera) {
        this.renderer.compile(this.scene, this.camera);
      }
    } else {
      this._applyRenderScale(this.perf.renderScale);
    }

    if (this.dom['set-aa-hint']) {
      const labels = {
        OFF: 'Off · 1.0x',
        MSAA: 'MSAA · Hardware',
        SSAA: 'Ultra · MSAA + 1.25x'
      };
      this.dom['set-aa-hint'].textContent = labels[nextMode] || nextMode;
    }
    this._syncSettingsUI();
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

  _applyTimeOfDayMode(mode) {
    const valid = ['AUTO', 'DAWN', 'DAY', 'SUNSET', 'NIGHT'];
    const nextMode = valid.includes(mode) ? mode : 'AUTO';
    this.settings.timeOfDayMode = nextMode;
    if (this.cityWorld) {
      this.cityWorld.setCycleMode(nextMode);
    }
    if (this.dom['set-time-hint']) {
      const labels = { AUTO: 'Live Cycle', DAWN: 'Sunrise', DAY: 'Noon', SUNSET: 'Golden Hour', NIGHT: 'Starry Night' };
      this.dom['set-time-hint'].textContent = labels[nextMode] || nextMode;
    }
    this._syncSettingsUI();
  }

  _applyShadows(on) {
    this.settings.shadows = !!on;
    this.renderer.shadowMap.enabled = this.settings.shadows;
    if (this.sunLight) {
      this.sunLight.castShadow = this.settings.shadows;
    }
    this.scene.traverse((obj) => {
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
    document.querySelectorAll('#antialias-group button').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === this.settings.antialias);
    });
    document.querySelectorAll('#anisotropy-group button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.val) === Number(this.settings.anisotropy));
    });
    document.querySelectorAll('#time-of-day-group button').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === (this.settings.timeOfDayMode || 'AUTO'));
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
    if (this.dom['set-fov']) this.dom['set-fov'].value = Math.round(this.settings.fov || 60);
    if (this.dom['set-fov-label']) {
      this.dom['set-fov-label'].textContent = `${Math.round(this.settings.fov || 60)}°`;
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
      tex.anisotropy = this._getEffectiveAnisotropy();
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
    // 2. EXTERIOR FORECOURT, ASPHALT DRIVEWAY (meets City Main Boulevard cleanly at Z = 29)
    // ---------------------------------------------------------
    const outerGround = addPart(
      envRoot,
      new THREE.BoxGeometry(47.2, 0.8, 14.2),
      mats.asphalt,
      -3, -0.52, 22,
      false, true
    );
    outerGround.name = 'ExteriorTarmac';

    // Concrete apron border & curb flanking the front entrance up to Main Boulevard
    addPart(envRoot, new THREE.BoxGeometry(47.2, 0.24, 1.2), mats.curb, -3, -0.08, 15.4, false, true);
    addPart(envRoot, new THREE.BoxGeometry(1.1, 0.28, 14.0), mats.curb, -26.4, 0.02, 22, true, true);
    addPart(envRoot, new THREE.BoxGeometry(1.1, 0.28, 14.0), mats.curb, 20.4, 0.02, 22, true, true);

    // Painted approach lane dividers & directional entry pads outside each bay (x = -3.5, 4.5, 12.5)
    const laneDivX = [-7.5, 0.5, 8.5, 16.5];
    laneDivX.forEach((lx) => {
      for (let dz = 17.5; dz <= 27.5; dz += 4.0) {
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

    rigRoot.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });

    const partMeshes = {
      head: rigRoot.getObjectByName('Head_Player1Mtl_0') || rigRoot.getObjectByName('Head'),
      torso: rigRoot.getObjectByName('Torso_Player1Mtl_0') || rigRoot.getObjectByName('Torso'),
      lArm: rigRoot.getObjectByName('Arm_Left_Player1Mtl_0') || rigRoot.getObjectByName('Arm_Left'),
      rArm: rigRoot.getObjectByName('Arm_Right_Player1Mtl_0') || rigRoot.getObjectByName('Arm_Right'),
      lLeg: rigRoot.getObjectByName('Leg_Left_Player1Mtl_0') || rigRoot.getObjectByName('Leg_Left'),
      rLeg: rigRoot.getObjectByName('Leg_Right_Player1Mtl_0') || rigRoot.getObjectByName('Leg_Right')
    };

    // Note: player.glb's embedded body.png has baked flat yellow/blue/green UV regions,
    // which would multiply and corrupt material.color if assigned as material.map.
    // Using untextured Lambert materials with sRGB-to-linear conversion avoids double-gamma
    // washout under Three.js r128's sRGBEncoding output pipeline.
    const mats = {
      head: new THREE.MeshLambertMaterial({ color: 0xffffff }),
      torso: new THREE.MeshLambertMaterial({ color: 0xffffff }),
      arms: new THREE.MeshLambertMaterial({ color: 0xffffff }),
      legs: new THREE.MeshLambertMaterial({ color: 0xffffff })
    };

    const assignPartMat = (node, mat) => {
      if (!node) return;
      if (node.isMesh) node.material = mat;
      node.traverse((c) => {
        if (c.isMesh) c.material = mat;
      });
    };

    assignPartMat(partMeshes.head, mats.head);
    assignPartMat(partMeshes.torso, mats.torso);
    assignPartMat(partMeshes.lArm, mats.arms);
    assignPartMat(partMeshes.rArm, mats.arms);
    assignPartMat(partMeshes.lLeg, mats.legs);
    assignPartMat(partMeshes.rLeg, mats.legs);

    this._setSRGBColor(mats.head, (customColors && customColors.head) || '#f5cd30');
    this._setSRGBColor(mats.torso, (customColors && customColors.torso) || '#0284c7');
    this._setSRGBColor(mats.arms, (customColors && customColors.arms) || '#f5cd30');
    this._setSRGBColor(mats.legs, (customColors && customColors.legs) || '#1e293b');

    if (partMeshes.head) {
      const curvedFace = this._createCurvedHeadFaceMesh(partMeshes.head, faceId || 'smile');
      curvedFace.mesh.castShadow = false;
      curvedFace.mesh.receiveShadow = false;
      rigRoot.add(curvedFace.mesh);
      mats.face = curvedFace.mat;
      mats.faceMesh = curvedFace.mesh;
    }

    return { rigRoot, mats, leftArmPivot, rightArmPivot, leftLegPivot, rightLegPivot };
  }

  _setSRGBColor(material, hex) {
    if (!material || !hex) return;
    material.color.set(hex);
    if (typeof material.color.convertSRGBToLinear === 'function') {
      material.color.convertSRGBToLinear();
    }
    material.needsUpdate = true;
  }

  _applyAvatarColors() {
    if (!this.avatarMats || !this.state.avatar) return;
    ['head', 'torso', 'arms', 'legs'].forEach((part) => {
      const hex = this.state.avatar[part];
      if (hex && this.avatarMats[part]) {
        this._setSRGBColor(this.avatarMats[part], hex);
      }
    });
  }

  _buildBlockyMechanic() {
    this.avatarGroup = new THREE.Group();

    const playerGLB = this.resources.cloneGLB('player.glb');
    if (playerGLB) {
      const rig = this._setupNoobCharacterRig(playerGLB, this.state.avatar, this.state.avatar.face || 'smile');
      this.avatarMats = rig.mats;
      this.leftArmPivot = rig.leftArmPivot;
      this.rightArmPivot = rig.rightArmPivot;
      this.leftLegPivot = rig.leftLegPivot;
      this.rightLegPivot = rig.rightLegPivot;
      this.avatarGroup.add(rig.rigRoot);
    } else {
      this.avatarMats = {
        head: new THREE.MeshLambertMaterial({ color: this.state.avatar.head }),
        torso: new THREE.MeshLambertMaterial({ color: this.state.avatar.torso }),
        arms: new THREE.MeshLambertMaterial({ color: this.state.avatar.arms }),
        legs: new THREE.MeshLambertMaterial({ color: this.state.avatar.legs })
      };
      const torso = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.6, 0.8), this.avatarMats.torso);
      torso.position.y = 2.2;
      torso.castShadow = true;
      torso.receiveShadow = true;
      this.avatarGroup.add(torso);
      this.leftArmPivot = new THREE.Group();
      this.rightArmPivot = new THREE.Group();
      this.leftLegPivot = new THREE.Group();
      this.rightLegPivot = new THREE.Group();
    }

    // Keep player meshes always included in both camera & shadow passes so player shadow never drops out
    this.avatarGroup.traverse((c) => {
      if (c.isMesh) c.frustumCulled = false;
    });

    this._applyAvatarColors();
    this.avatarGroup.scale.setScalar(this.player.modelScale);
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
        carWorldX: xPos,
        carWorldY: 0.2,
        carWorldZ: -5,
        carYaw: Math.PI,
        prevCarWorldX: xPos,
        prevCarWorldZ: -5,
        colliders: {
          leftRail: makeSlot(`Bay${idx}_LeftRail`),
          rightRail: makeSlot(`Bay${idx}_RightRail`),
          carBody: makeSlot(`Bay${idx}_CarBody`),
          carCabin: makeSlot(`Bay${idx}_CarCabin`)
        }
      };
      this.bays.push(bay);

      if (unlocked) {
        this._spawnCarInBay(bay, true);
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

  _carRoadYForZ(z) {
    if (z >= 15.5) return -0.04;
    if (z >= 12.0) {
      const t = (15.5 - z) / 3.5;
      return -0.04 + t * 0.04;
    }
    if (z >= 1.5) return 0.0;
    const t = Math.max(0, Math.min(1, (1.5 - z) / 6.5));
    return t * 0.2;
  }

  _compileCarRoute(points, reverse = false) {
    const segs = [];
    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      const yaw = reverse ? Math.atan2(-dx, -dz) : Math.atan2(dx, dz);
      segs.push({
        ax: a.x,
        az: a.z,
        bx: b.x,
        bz: b.z,
        len,
        yaw,
        speed: b.speed !== undefined ? b.speed : 1.0,
        start: total
      });
      total += len;
    }
    return { segs, total, reverse };
  }

  _sampleCarRoute(route, dist, out) {
    const d = Math.max(0, Math.min(route.total, dist));
    const segs = route.segs;
    if (!segs.length) return out;
    let seg = segs[segs.length - 1];
    let segIdx = segs.length - 1;
    for (let i = 0; i < segs.length; i++) {
      if (d <= segs[i].start + segs[i].len + 1e-4) {
        seg = segs[i];
        segIdx = i;
        break;
      }
    }
    const t = Math.max(0, Math.min(1, (d - seg.start) / Math.max(1e-4, seg.len)));
    const x = seg.ax + (seg.bx - seg.ax) * t;
    const z = seg.az + (seg.bz - seg.az) * t;

    // Keep long straight street segments arrow-straight; smoothly blend yaw entering curves
    let yaw = seg.yaw;
    if (segIdx < segs.length - 1) {
      const nextYaw = segs[segIdx + 1].yaw;
      const diff = Math.atan2(Math.sin(nextYaw - yaw), Math.cos(nextYaw - yaw));
      const blendSpan = Math.min(seg.len, 2.2);
      const blendT = blendSpan > 1e-4 ? Math.max(0, (d - (seg.start + seg.len - blendSpan)) / blendSpan) : t;
      yaw = yaw + diff * blendT;
    }
    out.x = x;
    out.z = z;
    out.y = this._carRoadYForZ(z);
    out.yaw = yaw;
    out.speed = seg.speed;
    return out;
  }

  _buildApproachRoute(bay, dir, startNear = false) {
    const bx = bay.xPos;
    const bz = bay.zPos; // -5
    const pts = [];

    if (dir === 'east') {
      // Approaching from East along Main Boulevard Westbound lane (Z = 32.8)
      const laneZ = 32.8;
      const startX = startNear
        ? Math.min(62, bx + 34 + bay.index * 11)
        : 84 + Math.random() * 14;
      const turnStartX = bx + 11.5;
      pts.push({ x: startX, z: laneZ, speed: 1.0 });
      pts.push({ x: turnStartX, z: laneZ, speed: 0.92 });

      // Smooth right-hand quadratic Bezier curve from Main Blvd into forecourt bay lane
      const p0x = turnStartX, p0z = laneZ;
      const p1x = bx, p1z = laneZ;
      const p2x = bx, p2z = 20.5;
      const steps = 16;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        const x = u * u * p0x + 2 * u * t * p1x + t * t * p2x;
        const z = u * u * p0z + 2 * u * t * p1z + t * t * p2z;
        pts.push({ x, z, speed: 0.56 });
      }
    } else {
      // Approaching from West along Main Boulevard Eastbound lane (Z = 39.2)
      const laneZ = 39.2;
      const startX = startNear
        ? Math.max(-64, bx - 36 - bay.index * 11)
        : -84 - Math.random() * 14;
      const turnStartX = bx - 12.5;
      pts.push({ x: startX, z: laneZ, speed: 1.0 });
      pts.push({ x: turnStartX, z: laneZ, speed: 0.92 });

      // Smooth wide left-hand quadratic Bezier curve across Main Blvd into forecourt bay lane
      const p0x = turnStartX, p0z = laneZ;
      const p1x = bx, p1z = laneZ;
      const p2x = bx, p2z = 20.5;
      const steps = 18;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        const x = u * u * p0x + 2 * u * t * p1x + t * t * p2x;
        const z = u * u * p0z + 2 * u * t * p1z + t * t * p2z;
        pts.push({ x, z, speed: 0.56 });
      }
    }

    // Straight garage forecourt approach & smooth docking onto hydraulic lift
    pts.push({ x: bx, z: 6.5, speed: 0.64 });
    pts.push({ x: bx, z: 0.5, speed: 0.48 });
    pts.push({ x: bx, z: bz, speed: 0.34 });

    return this._compileCarRoute(pts, false);
  }

  _buildDepartRoutes(bx, startZ, exitDir) {
    // Phase 1: Reverse-turn Bezier arc from forecourt onto Main Boulevard lane
    const revPts = [{ x: bx, z: startZ, speed: 0.55 }];
    const p0x = bx, p0z = startZ;
    let laneZ, p2x, endX;

    if (exitDir === 'west') {
      // Back tail East onto Westbound lane (Z = 32.8) so nose faces West (-X)
      laneZ = 32.8;
      p2x = bx + 11.5;
      endX = -112;
    } else {
      // Back tail West onto Eastbound lane (Z = 39.2) so nose faces East (+X)
      laneZ = 39.2;
      p2x = bx - 12.5;
      endX = 112;
    }

    const p1x = bx, p1z = laneZ, p2z = laneZ;
    const steps = 16;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const x = u * u * p0x + 2 * u * t * p1x + t * t * p2x;
      const z = u * u * p0z + 2 * u * t * p1z + t * t * p2z;
      revPts.push({ x, z, speed: 0.50 });
    }

    // Phase 2: Drive forward down Main Boulevard into the city
    const fwdPts = [
      { x: p2x, z: laneZ, speed: 0.72 },
      { x: p2x + (exitDir === 'west' ? -14 : 14), z: laneZ, speed: 1.0 },
      { x: endX, z: laneZ, speed: 1.15 }
    ];

    return {
      reverseRoute: this._compileCarRoute(revPts, true),
      forwardRoute: this._compileCarRoute(fwdPts, false)
    };
  }

  _attachCarIndicators(carModel, rawBox) {
    const M = this.sharedCarMats;
    const hw = Math.max(0.72, (rawBox.max.x - rawBox.min.x) * 0.5);
    const frontZ = rawBox.max.z - 0.06;
    const rearZ = rawBox.min.z + 0.06;
    const lampY = rawBox.min.y + (rawBox.max.y - rawBox.min.y) * 0.48;

    const hazardMeshes = [];
    const hazardCoords = [
      [-hw + 0.14, lampY, frontZ],
      [hw - 0.14, lampY, frontZ],
      [-hw + 0.14, lampY + 0.05, rearZ],
      [hw - 0.14, lampY + 0.05, rearZ]
    ];
    for (let i = 0; i < hazardCoords.length; i++) {
      const m = new THREE.Mesh(this._lampGeos.hazard, M.hazardOff);
      m.position.set(hazardCoords[i][0], hazardCoords[i][1], hazardCoords[i][2]);
      carModel.add(m);
      hazardMeshes.push(m);
    }

    const reverseMeshes = [];
    const revCoords = [
      [-hw * 0.44, lampY + 0.05, rearZ - 0.02],
      [hw * 0.44, lampY + 0.05, rearZ - 0.02]
    ];
    for (let i = 0; i < revCoords.length; i++) {
      const m = new THREE.Mesh(this._lampGeos.reverse, M.reverseOff);
      m.position.set(revCoords[i][0], revCoords[i][1], revCoords[i][2]);
      carModel.add(m);
      reverseMeshes.push(m);
    }

    const hoodLocal = new THREE.Vector3(
      0,
      rawBox.min.y + (rawBox.max.y - rawBox.min.y) * 0.78,
      rawBox.max.z * 0.62
    );
    return { hazardMeshes, reverseMeshes, hoodLocal };
  }

  _setCarHazardState(car, lit) {
    if (!car || !car.hazardMeshes || car._hazardLit === lit) return;
    car._hazardLit = lit;
    const mat = lit ? this.sharedCarMats.hazardOn : this.sharedCarMats.hazardOff;
    for (let i = 0; i < car.hazardMeshes.length; i++) {
      car.hazardMeshes[i].material = mat;
    }
  }

  _setCarReverseState(car, on) {
    if (!car || !car.reverseMeshes || car._reverseLit === on) return;
    car._reverseLit = on;
    const mat = on ? this.sharedCarMats.reverseOn : this.sharedCarMats.reverseOff;
    for (let i = 0; i < car.reverseMeshes.length; i++) {
      car.reverseMeshes[i].material = mat;
    }
  }

  _handoffDepartingCar(bay) {
    const car = bay.car;
    if (!car || !car.mesh) return;

    // Choose exit direction cleanly; next incoming car spawns from the opposite lane
    const exitDir = Math.random() < 0.5 ? 'west' : 'east';
    const routes = this._buildDepartRoutes(bay.xPos, bay.carWorldZ, exitDir);

    if (car.mesh.parent !== this.scene) {
      this.scene.add(car.mesh);
    }
    car.mesh.position.set(bay.carWorldX, bay.carWorldY, bay.carWorldZ);
    car.mesh.rotation.y = Math.PI;
    this._setCarHazardState(car, false);
    this._setCarReverseState(car, true);

    this.departingCars.push({
      car,
      mesh: car.mesh,
      phase: 'reverseArc',
      dist: 0,
      pauseTimer: 0.26,
      reverseRoute: routes.reverseRoute,
      forwardRoute: routes.forwardRoute,
      exitDir
    });

    bay.car = null;
    bay.state = 'empty';
    // Spawn next customer from the opposite direction so outgoing and incoming vehicles cross cleanly!
    const nextApproachDir = exitDir === 'west' ? 'west' : 'east';
    this._spawnCarInBay(bay, false, nextApproachDir);
  }

  _updateDepartingCars(dt) {
    if (this.departingCars.length === 0) return;
    const sample = { x: 0, y: 0, z: 0, yaw: 0, speed: 1 };

    for (let i = this.departingCars.length - 1; i >= 0; i--) {
      const dc = this.departingCars[i];
      if (dc.phase === 'reverseArc') {
        this._sampleCarRoute(dc.reverseRoute, dc.dist, sample);
        dc.dist += dt * 11.5 * sample.speed;
        this._sampleCarRoute(dc.reverseRoute, dc.dist, sample);
        dc.mesh.position.set(sample.x, sample.y, sample.z);
        dc.mesh.rotation.y = sample.yaw;
        if (dc.dist >= dc.reverseRoute.total) {
          dc.phase = 'shiftPause';
          dc.dist = 0;
          this._setCarReverseState(dc.car, false);
        }
      } else if (dc.phase === 'shiftPause') {
        dc.pauseTimer -= dt;
        if (dc.pauseTimer <= 0) {
          dc.phase = 'driveAway';
          dc.dist = 0;
        }
      } else if (dc.phase === 'driveAway') {
        this._sampleCarRoute(dc.forwardRoute, dc.dist, sample);
        dc.dist += dt * 17.5 * sample.speed;
        this._sampleCarRoute(dc.forwardRoute, dc.dist, sample);
        dc.mesh.position.set(sample.x, sample.y, sample.z);
        dc.mesh.rotation.y = sample.yaw;
        if (dc.dist >= dc.forwardRoute.total) {
          if (dc.mesh.parent) dc.mesh.parent.remove(dc.mesh);
          this.departingCars.splice(i, 1);
        }
      }
    }
  }

  _disposeCarTempGeometries(car) {
    if (!car || !car.partMeshes) return;
    for (let i = 0; i < car.partMeshes.length; i++) {
      const m = car.partMeshes[i];
      if (m.userData && m.userData.dentedGeometry) {
        if (m.userData.cleanGeometry) m.geometry = m.userData.cleanGeometry;
        m.userData.dentedGeometry.dispose();
        m.userData.dentedGeometry = null;
      }
    }
  }

  _generateCarDamageProfile(maxHp) {
    const catalog = {
      engine:      { id: 'engine',      name: 'Engine Hood',  short: 'Hood' },
      bumper:      { id: 'bumper',      name: 'Front Bumper', short: 'Bumper' },
      front_tires: { id: 'front_tires', name: 'Front Wheels', short: 'F. Wheels' },
      rear_tires:  { id: 'rear_tires',  name: 'Rear Wheels',  short: 'R. Wheels' },
      body:        { id: 'body',        name: 'Body Panel',   short: 'Body' },
      glass:       { id: 'glass',       name: 'Windshield',   short: 'Glass' },
      headlights:  { id: 'headlights',  name: 'Headlights',   short: 'Lights' },
      taillights:  { id: 'taillights',  name: 'Taillights',   short: 'Taillights' },
      spoiler:     { id: 'spoiler',     name: 'Rear Wing',    short: 'Wing' }
    };

    // ~34% of incoming vehicles arrive visibly crashed (bent/dented/popped); the rest have varied random wear/part damage
    const isCrashed = Math.random() < 0.34;
    let crashType = null;
    const crashSide = Math.random() < 0.5 ? -1 : 1;
    let chosenIds = [];

    if (isCrashed) {
      const types = ['front', 'rear', 'side'];
      crashType = types[Math.floor(Math.random() * types.length)];
      if (crashType === 'front') {
        const extra = ['body', 'glass', 'front_tires'][Math.floor(Math.random() * 3)];
        chosenIds = ['bumper', 'engine', 'headlights', extra];
      } else if (crashType === 'rear') {
        const extra = ['body', 'glass'][Math.floor(Math.random() * 2)];
        chosenIds = ['spoiler', 'taillights', 'rear_tires', extra];
      } else {
        const extra = ['bumper', 'rear_tires', 'headlights'][Math.floor(Math.random() * 3)];
        chosenIds = ['body', 'glass', 'front_tires', extra];
      }
    } else {
      const allIds = Object.keys(catalog);
      for (let i = allIds.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = allIds[i];
        allIds[i] = allIds[j];
        allIds[j] = tmp;
      }
      const count = 2 + Math.floor(Math.random() * 3); // 2 to 4 different damaged parts per car
      chosenIds = allIds.slice(0, count);
    }

    const damageStyleByPart = {};
    const parts = chosenIds.map((id) => {
      let style = 'rust';
      if (id === 'glass') style = 'crackedGlass';
      else if (id === 'front_tires' || id === 'rear_tires') style = 'wornTire';
      else if (id === 'headlights' || id === 'taillights') style = 'brokenLight';
      else if (isCrashed) style = Math.random() < 0.72 ? 'scratched' : 'rust';
      else style = Math.random() < 0.5 ? 'rust' : 'scratched';
      damageStyleByPart[id] = style;

      const partHp = Math.round(maxHp * (isCrashed ? 1.12 : (0.85 + Math.random() * 0.3)));
      return {
        id,
        name: catalog[id].name,
        short: catalog[id].short,
        hp: partHp,
        maxHp: partHp,
        fixed: false,
        style
      };
    });

    return {
      isCrashed,
      crashType,
      crashSide,
      parts,
      damagedSet: new Set(chosenIds),
      damageStyleByPart
    };
  }

  _applyCrashDeformation(mesh, partId, crashType, sideSign) {
    if (!mesh || !mesh.geometry) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox;
    if (!box) return;

    const cx = (box.min.x + box.max.x) * 0.5;
    const cy = (box.min.y + box.max.y) * 0.5;
    const cz = (box.min.z + box.max.z) * 0.5;

    // Apply rotation/scale around a real attachment pivot in car-local space without altering hierarchy
    const applyPivot = (px, py, pz, rx, ry, rz, sx, sy, sz, tx, ty, tz) => {
      mesh.rotation.set(rx, ry, rz);
      mesh.scale.set(sx, sy, sz);
      const pv = new THREE.Vector3(px * sx, py * sy, pz * sz);
      pv.applyEuler(mesh.rotation);
      mesh.position.set(px + tx - pv.x, py + ty - pv.y, pz + tz - pv.z);
      mesh.userData.isDeformed = true;
    };

    if (partId === 'engine') {
      // Buckled & popped-up hood hinged from rear windshield edge
      const popAngle = -(0.26 + Math.random() * 0.14);
      applyPivot(0, box.max.y, box.min.z, popAngle, sideSign * 0.04, sideSign * 0.08, 1.0, 1.0, 0.94, 0, 0.03, 0);
    } else if (partId === 'bumper') {
      // Hanging crookedly off one side & crushed slightly inward
      applyPivot(cx, cy, cz, 0.12, sideSign * 0.14, sideSign * 0.18, 0.98, 0.92, 0.80, sideSign * 0.05, -0.14, -0.14);
    } else if (partId === 'spoiler') {
      // Snapped & twisted rear wing
      applyPivot(cx, cy, cz, 0.18, sideSign * 0.12, sideSign * 0.24, 1.0, 1.0, 1.0, sideSign * 0.04, -0.09, 0.02);
    } else if (partId === 'front_tires' || partId === 'rear_tires') {
      // Bent-axle wheel camber (stronger on the impacted side)
      const isLeft = mesh.name.endsWith('_L');
      const matchesSide = (sideSign < 0 && isLeft) || (sideSign > 0 && !isLeft);
      const mult = matchesSide ? 1.0 : 0.42;
      applyPivot(cx, cy, cz, 0, sideSign * 0.20 * mult, sideSign * 0.26 * mult, 1.0, 0.88, 0.96, 0, -0.04 * mult, 0);
    } else if (partId === 'headlights' || partId === 'taillights') {
      // Knocked-crooked recessed lamp
      const isLeft = mesh.name.endsWith('_L');
      const matchesSide = (sideSign < 0 && isLeft) || (sideSign > 0 && !isLeft);
      if (matchesSide) {
        const pushZ = partId === 'headlights' ? -0.07 : 0.07;
        applyPivot(cx, cy, cz, 0.10, sideSign * 0.18, sideSign * 0.24, 0.96, 0.92, 0.92, 0, -0.06, pushZ);
      }
    } else if (partId === 'glass') {
      // Subtle crooked cabin roof twist on severe side-swipe wrecks
      if (crashType === 'side') {
        applyPivot(cx, box.min.y, cz, 0.02, 0, sideSign * 0.055, 0.99, 0.96, 1.0, sideSign * 0.03, -0.03, 0);
      }
    } else if (partId === 'body') {
      // Real 3D vertex denting on a cloned Chassis BufferGeometry (restored cleanly on repair!)
      const cleanGeo = mesh.geometry;
      const dentedGeo = cleanGeo.clone();
      const posAttr = dentedGeo.attributes.position;
      if (posAttr) {
        let ix, iy, iz;
        if (crashType === 'front') {
          ix = sideSign * box.max.x * 0.68;
          iy = box.min.y + 0.42;
          iz = box.max.z * 0.90;
        } else if (crashType === 'rear') {
          ix = sideSign * box.max.x * 0.68;
          iy = box.min.y + 0.46;
          iz = box.min.z * 0.90;
        } else {
          ix = sideSign * box.max.x * 0.96;
          iy = box.min.y + 0.50;
          iz = 0.22;
        }
        const radius = 1.18;
        const maxDepth = 0.25;
        for (let i = 0; i < posAttr.count; i++) {
          const vx = posAttr.getX(i);
          const vy = posAttr.getY(i);
          const vz = posAttr.getZ(i);
          const dx = vx - ix;
          const dy = vy - iy;
          const dz = vz - iz;
          const dist = Math.hypot(dx, dy, dz);
          if (dist < radius) {
            const falloff = 1 - dist / radius;
            const crinkle = 1 + Math.sin(vx * 11.0 + vz * 9.0) * 0.18;
            const strength = falloff * falloff * maxDepth * crinkle;
            // Push inward toward car interior spine (0, 0.72, 0)
            const toX = -vx;
            const toY = 0.72 - vy;
            const toZ = -vz;
            const len = Math.hypot(toX, toY, toZ) || 1;
            posAttr.setXYZ(
              i,
              vx + (toX / len) * strength,
              vy + (toY / len) * strength * 0.45,
              vz + (toZ / len) * strength
            );
          }
        }
        posAttr.needsUpdate = true;
        dentedGeo.computeVertexNormals();
        dentedGeo.computeBoundingBox();
        mesh.userData.cleanGeometry = cleanGeo;
        mesh.userData.dentedGeometry = dentedGeo;
        mesh.geometry = dentedGeo;
      }
    }
  }

  _spawnCarInBay(bay, startNear = false, forcedDir = null) {
    if (bay.car && bay.car.mesh) {
      if (this.hoveredMesh && bay.car.partMeshes.includes(this.hoveredMesh)) {
        this.hoveredMesh = null;
      }
      this._disposeCarTempGeometries(bay.car);
      if (bay.car.mesh.parent) {
        bay.car.mesh.parent.remove(bay.car.mesh);
      }
    }

    const maxTier = this.state.upgrades.vip_showroom >= 4 ? 3 : (this.state.upgrades.vip_showroom >= 2 ? 2 : 1);
    const pool = this.resources.garageConfig.vehicles.filter((v) => v.tier <= maxTier);
    const spec = pool[Math.floor(Math.random() * pool.length)];

    const bodyMat = this._getCarBodyMat(spec.color);
    const M = this.sharedCarMats;

    const maxHp = Math.round((30 + this.state.carsFixed * 4) * spec.tier);
    const profile = this._generateCarDamageProfile(maxHp);
    const { isCrashed, crashType, crashSide, parts, damagedSet, damageStyleByPart } = profile;

    const getDamageMats = (style) => {
      if (style === 'scratched') return [M.damagedScratched, M.damagedScratchedHover];
      if (style === 'crackedGlass') return [M.damagedCrackedGlass, M.damagedCrackedGlassHover];
      if (style === 'wornTire') return [M.damagedTire, M.damagedTireHover];
      if (style === 'brokenLight') return [M.damagedLight, M.damagedLightHover];
      return [M.damagedRust, M.damagedRustHover];
    };

    const partMeshes = [];
    const partLocalZ = {};
    let carModel = this.resources.cloneGLB(spec.file);

    if (carModel) {
      carModel.rotation.y = 0;
      carModel.traverse((child) => {
        if (!child.isMesh) return;
        child.castShadow = true;

        let partId = null;
        let cleanMat = null;

        if (child.name === 'Chassis') {
          partId = 'body';
          cleanMat = bodyMat;
        } else if (child.name === 'Spoiler') {
          partId = 'spoiler';
          cleanMat = M.carbon;
        } else if (child.name === 'Trim_Dark') {
          child.material = M.trimDark;
        } else if (child.name === 'Trim_Chrome') {
          child.material = M.trimChrome;
        } else if (child.name === 'Wheel_Rims') {
          child.material = M.wheelRims;
        } else if (child.name === 'Cabin') {
          partId = 'glass';
          cleanMat = M.glass;
        } else if (child.name.startsWith('Headlight')) {
          partId = 'headlights';
          cleanMat = M.headlight;
        } else if (child.name.startsWith('Taillight')) {
          partId = 'taillights';
          cleanMat = M.taillight;
        } else if (child.name === 'Part_engine') {
          partId = 'engine';
          cleanMat = M.engine;
        } else if (child.name === 'Part_bumper') {
          partId = 'bumper';
          cleanMat = M.carbon;
        } else if (child.name.startsWith('Part_front_tires')) {
          partId = 'front_tires';
          cleanMat = M.cleanTire;
        } else if (child.name.startsWith('Part_rear_tires')) {
          partId = 'rear_tires';
          cleanMat = M.cleanTire;
        }

        if (partId) {
          if (damagedSet.has(partId)) {
            const [dmgMat, dmgHoverMat] = getDamageMats(damageStyleByPart[partId]);
            child.material = dmgMat;
            child.userData = {
              bayIndex: bay.index,
              partId,
              fixed: false,
              cleanMat,
              damagedMat: dmgMat,
              damagedHoverMat: dmgHoverMat
            };
            if (isCrashed) {
              this._applyCrashDeformation(child, partId, crashType, crashSide);
            }
            partMeshes.push(child);
          } else {
            child.material = cleanMat;
            child.userData = { bayIndex: bay.index, partId, fixed: true, cleanMat };
          }
        }
      });
    } else {
      carModel = new THREE.Group();
      const firstPart = parts[0] ? parts[0].id : 'engine';
      const fallbackBox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.9, 4.4), M.damagedRust);
      fallbackBox.position.y = 0.9;
      fallbackBox.userData = {
        bayIndex: bay.index,
        partId: firstPart,
        fixed: false,
        cleanMat: bodyMat,
        damagedMat: M.damagedRust,
        damagedHoverMat: M.damagedRustHover
      };
      carModel.add(fallbackBox);
      partMeshes.push(fallbackBox);
    }

    // Measure raw local bounds (nose along +Z) to mount corner hazard blinkers, reverse lamps & hood smoke anchor
    carModel.position.set(0, 0, 0);
    carModel.rotation.set(0, 0, 0);
    carModel.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(carModel);
    if (rawBox.isEmpty()) {
      rawBox.set(new THREE.Vector3(-1.1, 0, -2.2), new THREE.Vector3(1.1, 1.3, 2.2));
    }
    const indicators = this._attachCarIndicators(carModel, rawBox);

    // Measure parked-orientation (rotation.y = Math.PI) multi-tier collision bounds & partLocalZ for AI workers
    carModel.rotation.y = Math.PI;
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
        partBox.setFromObject(pm);
        if (!partBox.isEmpty()) {
          partBox.getCenter(this._v1);
          partLocalZ[pm.userData.partId] = this._v1.z;
        } else {
          pm.getWorldPosition(this._v1);
          partLocalZ[pm.userData.partId] = this._v1.z;
        }
      }
    });

    const baseReward = Math.round(spec.reward * (1 + (this.state.upgrades.vip_showroom - 1) * 0.25));
    const reward = isCrashed ? Math.round(baseReward * 1.25) : baseReward;

    // Alternate approach direction along Main Boulevard so customers arrive naturally from both directions
    const approachDir = forcedDir || this._nextApproachDir;
    this._nextApproachDir = approachDir === 'east' ? 'west' : 'east';
    const approachRoute = this._buildApproachRoute(bay, approachDir, startNear);

    const startSample = { x: bay.xPos, y: -0.04, z: 32.8, yaw: Math.PI, speed: 1 };
    this._sampleCarRoute(approachRoute, 0, startSample);

    bay.car = {
      uid: this._carUidCounter++,
      spec,
      reward,
      isCrashed,
      crashType,
      hasEngineDamage: damagedSet.has('engine'),
      mesh: carModel,
      bodyMat,
      parts,
      partMeshes,
      partLocalZ,
      hazardMeshes: indicators.hazardMeshes,
      reverseMeshes: indicators.reverseMeshes,
      hoodLocal: indicators.hoodLocal,
      _hazardLit: false,
      _reverseLit: false,
      smokeTimer: Math.random() * 0.1,
      approachDir,
      approachRoute,
      routeDist: 0,
      dockedOnLift: false,
      exitingDetached: false,
      bodyBounds: {
        minX: bodyBox.min.x, maxX: bodyBox.max.x,
        minY: bodyBox.min.y, maxY: bodyBox.max.y,
        minZ: bodyBox.min.z, maxZ: bodyBox.max.z,
        halfW: (bodyBox.max.x - bodyBox.min.x) * 0.5,
        halfL: (bodyBox.max.z - bodyBox.min.z) * 0.5
      },
      cabinBounds: cabinBox.isEmpty() ? null : {
        minX: cabinBox.min.x, maxX: cabinBox.max.x,
        minY: cabinBox.min.y, maxY: cabinBox.max.y,
        minZ: cabinBox.min.z, maxZ: cabinBox.max.z,
        halfW: (cabinBox.max.x - cabinBox.min.x) * 0.5,
        halfL: (cabinBox.max.z - cabinBox.min.z) * 0.5
      },
      hitBounce: 0
    };

    bay.lift.position.y = 0.2;
    bay.carWorldX = startSample.x;
    bay.carWorldY = startSample.y;
    bay.carWorldZ = startSample.z;
    bay.carYaw = startSample.yaw;
    bay.prevCarWorldX = startSample.x;
    bay.prevCarWorldZ = startSample.z;
    bay.carZ = startSample.z - bay.zPos;
    bay.prevCarZ = bay.carZ;

    carModel.position.set(startSample.x, startSample.y, startSample.z);
    carModel.rotation.y = startSample.yaw;
    this.scene.add(carModel);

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
    if (this.cityWorld) {
      const ferrisMeshes = this.cityWorld.getFerrisClickableMeshes();
      for (let i = 0; i < ferrisMeshes.length; i++) {
        this.raycastTargets.push(ferrisMeshes[i]);
      }
    }
  }

  /* =========================================================
     UPGRADE TERMINAL (3D kiosk) + COMPACT UPGRADE SCREEN
     ========================================================= */
  _setupUpgradeTerminal() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 320;
    const ctx = canvas.getContext('2d');

    // Deep midnight diagnostic display backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, 320);
    bgGrad.addColorStop(0, '#091322');
    bgGrad.addColorStop(1, '#060c16');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 512, 320);

    // Subtle technical telemetry grid
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 32; x < 512; x += 32) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 320); ctx.stroke();
    }
    for (let y = 32; y < 320; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(512, y); ctx.stroke();
    }

    // Crisp outer display frame
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 496, 304);

    // Top industrial amber status header bar
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(11, 11, 490, 44);
    ctx.fillStyle = '#0b1220';
    ctx.textAlign = 'left';
    ctx.font = '800 20px sans-serif';
    ctx.fillText('GARAGE OS v4.2', 26, 40);
    ctx.textAlign = 'right';
    ctx.font = '800 18px monospace';
    ctx.fillText('SYSTEM READY', 484, 39);

    // Main bold centered title
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 54px sans-serif';
    ctx.fillText('UPGRADES', 256, 132);

    // Three diagnostic telemetry mini-bars (Wrench / Crew / Bays)
    const bars = [
      { label: 'WRENCH', x: 52, pct: 0.78, color: '#38bdf8' },
      { label: 'AI CREW', x: 196, pct: 0.62, color: '#f59e0b' },
      { label: 'BAYS', x: 340, pct: 0.90, color: '#4ade80' }
    ];
    bars.forEach((b) => {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.textAlign = 'left';
      ctx.font = '700 14px monospace';
      ctx.fillText(b.label, b.x, 174);
      ctx.fillStyle = 'rgba(30, 41, 59, 0.95)';
      ctx.fillRect(b.x, 182, 120, 12);
      ctx.fillStyle = b.color;
      ctx.fillRect(b.x, 182, Math.round(120 * b.pct), 12);
    });

    // High-contrast interactive call-to-action bar
    ctx.fillStyle = 'rgba(34, 197, 94, 0.18)';
    ctx.fillRect(58, 224, 396, 62);
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 3;
    ctx.strokeRect(58, 224, 396, 62);
    ctx.fillStyle = '#4ade80';
    ctx.textAlign = 'center';
    ctx.font = '800 30px sans-serif';
    ctx.fillText('TAP OR PRESS E', 256, 265);

    const chassisMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this._setSRGBColor(chassisMat, '#273449');
    const panelMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      map: this.resources.textures.diamondPlate
    });
    this._setSRGBColor(panelMat, '#cbd5e1');
    const trimMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this._setSRGBColor(trimMat, '#f59e0b');
    const hazardMat = new THREE.MeshLambertMaterial({ map: this.resources.textures.hazard });
    const accentMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this._setSRGBColor(accentMat, '#22c55e');

    let group = this.resources.cloneGLB('upgrade_terminal.glb');
    const screenTex = new THREE.CanvasTexture(canvas);
    screenTex.encoding = THREE.sRGBEncoding;
    screenTex.flipY = !group;
    screenTex.minFilter = THREE.LinearMipmapLinearFilter;
    screenTex.magFilter = THREE.LinearFilter;
    screenTex.generateMipmaps = true;
    screenTex.anisotropy = this._getEffectiveAnisotropy();
    screenTex.needsUpdate = true;
    const screenMat = new THREE.MeshBasicMaterial({ map: screenTex });
    let base = null;
    let screen = null;
    const clickableParts = [];

    if (group) {
      const stand = group.getObjectByName('KioskStand');
      base = group.getObjectByName('KioskBase');
      const trim = group.getObjectByName('KioskTrim');
      const hazard = group.getObjectByName('KioskHazard');
      const accent = group.getObjectByName('KioskAccent');
      screen = group.getObjectByName('KioskScreen');

      const bindKioskMesh = (obj, mat, cast = true, receive = true) => {
        if (!obj) return;
        obj.material = mat;
        obj.castShadow = cast;
        obj.receiveShadow = receive;
        obj.userData = { isKiosk: true };
        clickableParts.push(obj);
      };

      bindKioskMesh(stand, chassisMat, true, true);
      bindKioskMesh(base, panelMat, true, true);
      bindKioskMesh(trim, trimMat, true, true);
      bindKioskMesh(hazard, hazardMat, false, true);
      bindKioskMesh(accent, accentMat, false, false);
      bindKioskMesh(screen, screenMat, false, false);
    } else {
      group = new THREE.Group();
      base = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 1.2), chassisMat);
      base.position.y = 1.1;
      base.castShadow = true;
      base.userData = { isKiosk: true };
      group.add(base);
      screen = new THREE.Mesh(new THREE.BoxGeometry(2.04, 1.26, 0.1), screenMat);
      screen.position.set(0, 3.28, 0.14);
      screen.rotation.x = -0.20;
      screen.userData = { isKiosk: true };
      group.add(screen);
      clickableParts.push(base, screen);
    }

    group.position.set(-13, 0, 3);
    group.rotation.y = Math.PI / 2;
    this.scene.add(group);
    this._freezeStatic(group);
    // Register solid colliders for the upgrade terminal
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
    this.kioskMeshes = clickableParts;
    this._rebuildInteractiveParts();
  }

  _getWorkerDps(wrenchLvlOverride = null, agiLvlOverride = null) {
    const wrenchLvl = wrenchLvlOverride !== null ? wrenchLvlOverride : (this.state.upgrades.wrench_upg || 1);
    const agiLvl = agiLvlOverride !== null ? agiLvlOverride : (this.state.upgrades.worker_agility || 1);
    // Workers share garage wrench tech & scale with Crew Agility up to player-level repair potential
    return Math.round((14 + wrenchLvl * 10) * (1 + (agiLvl - 1) * 0.42));
  }

  _getWorkerMoveSpeed(index = 0, agiLvlOverride = null) {
    const agiLvl = agiLvlOverride !== null ? agiLvlOverride : (this.state.upgrades.worker_agility || 1);
    return 8.6 + (agiLvl - 1) * 0.78 + (index % 3) * 0.25;
  }

  _getWorkerRetargetDelay() {
    const agiLvl = this.state.upgrades.worker_agility || 1;
    return Math.max(0.03, 0.18 - (agiLvl - 1) * 0.017);
  }

  _syncWorkerStats() {
    for (let i = 0; i < this.workers.length; i++) {
      const w = this.workers[i];
      w.maxSpeed = this._getWorkerMoveSpeed(w.index);
    }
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
        return `Wrench power: ${lvl * 14} → ${(lvl + 1) * 14} DMG/hit (also boosts crew tools).`;
      case 'ai_mech':
        return `Hires an autonomous mechanic (${this._getWorkerDps()} HP/s · ${this._getWorkerMoveSpeed(0).toFixed(1)} m/s).`;
      case 'worker_agility': {
        const curSpd = this._getWorkerMoveSpeed(0, lvl).toFixed(1);
        const nxtSpd = this._getWorkerMoveSpeed(0, lvl + 1).toFixed(1);
        const curDps = this._getWorkerDps(null, lvl);
        const nxtDps = this._getWorkerDps(null, lvl + 1);
        return `Crew speed ${curSpd} → ${nxtSpd} m/s · Repair ${curDps} → ${nxtDps} HP/s each.`;
      }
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
    this.dom['btn-context-open'].addEventListener('click', () => {
      if (this.player.ridingFerris) this._exitFerrisWheel();
      else if (this.player.sittingSeat) this._standUpFromChair(true);
      else this._openUpgrades();
    });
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
    this.dom['upgrade-dps'].textContent = `${wc * this._getWorkerDps()} HP/s`;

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
    } else if (id === 'worker_agility' || id === 'wrench_upg') {
      this._syncWorkerStats();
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
      rig.rigRoot.scale.setScalar(0.60);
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
      maxSpeed: this._getWorkerMoveSpeed(i),
      walkCycle: 0,
      task: null,
      side: i % 2 === 0 ? -1 : 1,
      path: [],
      goal: new THREE.Vector3(1e6, 0, 1e6),
      retarget: 0.1 + i * 0.08,
      working: false,
      workTime: 0,
      sparkTimer: 0,
      stuckTimer: 0,
      stuckCount: 0,
      replanCd: 0,
      lastProgressPos: start.clone()
    };
  }

  _idleSpot(w) {
    // Open garage standby area in front-west aisle clear of bay drive lanes
    const slots = [
      { x: -10.5, z: 6.5 },
      { x: -8.2,  z: 8.2 },
      { x: -12.6, z: 8.8 },
      { x: -9.8,  z: 10.6 },
      { x: -12.8, z: 5.2 }
    ];
    return slots[w.index % slots.length];
  }

  _ensureWorkerNavGrid() {
    if (this._workerNav) return this._workerNav;
    const minX = -24.2;
    const maxX = 18.2;
    const minZ = -17.2;
    const maxZ = 15.2;
    const cell = 0.75;
    const cols = Math.ceil((maxX - minX) / cell);
    const rows = Math.ceil((maxZ - minZ) / cell);
    const total = cols * rows;

    const staticGrid = new Uint8Array(total);
    const pad = 0.56;

    for (let i = 0; i < this.staticColliders.length; i++) {
      const b = this.staticColliders[i];
      if (!b.active) continue;
      // Ignore overhead beams/roof/mezzanine deck and low flat floor curbs
      if (b.minY >= 2.2 || b.maxY <= 0.28) continue;
      if (b.maxX < minX - 1 || b.minX > maxX + 1 || b.maxZ < minZ - 1 || b.minZ > maxZ + 1) continue;

      const c0 = Math.max(0, Math.floor((b.minX - pad - minX) / cell));
      const c1 = Math.min(cols - 1, Math.floor((b.maxX + pad - minX) / cell));
      const r0 = Math.max(0, Math.floor((b.minZ - pad - minZ) / cell));
      const r1 = Math.min(rows - 1, Math.floor((b.maxZ + pad - minZ) / cell));
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * cols;
        for (let c = c0; c <= c1; c++) {
          staticGrid[rowOff + c] = 1;
        }
      }
    }

    this._workerNav = {
      minX, maxX, minZ, maxZ, cell, cols, rows, total,
      staticGrid,
      workGrid: new Uint8Array(total),
      gScore: new Float32Array(total),
      fScore: new Float32Array(total),
      parent: new Int32Array(total),
      state: new Uint8Array(total),
      heap: new Int32Array(total)
    };
    return this._workerNav;
  }

  _navFindNearestFree(nav, grid, c, r, maxRadius = 7) {
    const clampC = Math.max(0, Math.min(nav.cols - 1, c));
    const clampR = Math.max(0, Math.min(nav.rows - 1, r));
    if (grid[clampR * nav.cols + clampC] === 0) return [clampC, clampR];
    for (let rad = 1; rad <= maxRadius; rad++) {
      let best = null;
      let bestD2 = Infinity;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (Math.abs(dr) !== rad && Math.abs(dc) !== rad) continue;
          const nc = clampC + dc;
          const nr = clampR + dr;
          if (nc < 0 || nc >= nav.cols || nr < 0 || nr >= nav.rows) continue;
          if (grid[nr * nav.cols + nc] === 0) {
            const d2 = dc * dc + dr * dr;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = [nc, nr];
            }
          }
        }
      }
      if (best) return best;
    }
    return [clampC, clampR];
  }

  _navLineClear(nav, grid, c0, r0, c1, r1) {
    const dx = c1 - c0;
    const dr = r1 - r0;
    const steps = Math.max(Math.abs(dx), Math.abs(dr)) * 2;
    if (steps === 0) return true;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const cf = c0 + dx * t;
      const rf = r0 + dr * t;
      const c = Math.round(cf);
      const r = Math.round(rf);
      if (c < 0 || c >= nav.cols || r < 0 || r >= nav.rows) return false;
      if (grid[r * nav.cols + c] !== 0) return false;
    }
    return true;
  }

  _planPath(from, to) {
    const nav = this._ensureWorkerNavGrid();
    const { minX, minZ, cell, cols, rows, total, staticGrid, workGrid, gScore, fScore, parent, state, heap } = nav;

    workGrid.set(staticGrid);

    // Stamp live dynamic obstacles (cars parked on lifts, incoming/exiting cars, lift rails)
    const dynPad = 0.50;
    for (let i = 0; i < this.dynamicColliders.length; i++) {
      const b = this.dynamicColliders[i];
      if (!b.active) continue;
      if (b.minY >= 2.2 || b.maxY <= 0.20) continue;
      if (b.maxX < minX - 1 || b.minX > nav.maxX + 1 || b.maxZ < minZ - 1 || b.minZ > nav.maxZ + 1) continue;
      const c0 = Math.max(0, Math.floor((b.minX - dynPad - minX) / cell));
      const c1 = Math.min(cols - 1, Math.floor((b.maxX + dynPad - minX) / cell));
      const r0 = Math.max(0, Math.floor((b.minZ - dynPad - minZ) / cell));
      const r1 = Math.min(rows - 1, Math.floor((b.maxZ + dynPad - minZ) / cell));
      for (let r = r0; r <= r1; r++) {
        const rowOff = r * cols;
        for (let c = c0; c <= c1; c++) {
          workGrid[rowOff + c] = 1;
        }
      }
    }

    const rawSC = Math.floor((from.x - minX) / cell);
    const rawSR = Math.floor((from.z - minZ) / cell);
    const rawGC = Math.floor((to.x - minX) / cell);
    const rawGR = Math.floor((to.z - minZ) / cell);

    const [sc, sr] = this._navFindNearestFree(nav, workGrid, rawSC, rawSR, 7);
    const [gc, gr] = this._navFindNearestFree(nav, workGrid, rawGC, rawGR, 7);

    const startIdx = sr * cols + sc;
    const goalIdx = gr * cols + gc;

    // Fast path: unobstructed straight line of sight
    if (startIdx === goalIdx || this._navLineClear(nav, workGrid, sc, sr, gc, gr)) {
      return [{ x: minX + (gc + 0.5) * cell, z: minZ + (gr + 0.5) * cell }];
    }

    state.fill(0);
    gScore.fill(1e9);
    parent.fill(-1);

    let heapSize = 0;
    const heapPush = (nodeIdx) => {
      let i = heapSize++;
      heap[i] = nodeIdx;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (fScore[heap[p]] <= fScore[heap[i]]) break;
        const tmp = heap[p];
        heap[p] = heap[i];
        heap[i] = tmp;
        i = p;
      }
    };
    const heapPop = () => {
      const top = heap[0];
      heapSize--;
      if (heapSize > 0) {
        heap[0] = heap[heapSize];
        let i = 0;
        while (true) {
          const l = (i << 1) + 1;
          const r = l + 1;
          let smallest = i;
          if (l < heapSize && fScore[heap[l]] < fScore[heap[smallest]]) smallest = l;
          if (r < heapSize && fScore[heap[r]] < fScore[heap[smallest]]) smallest = r;
          if (smallest === i) break;
          const tmp = heap[i];
          heap[i] = heap[smallest];
          heap[smallest] = tmp;
          i = smallest;
        }
      }
      return top;
    };

    const octile = (c, r) => {
      const dx = Math.abs(c - gc);
      const dz = Math.abs(r - gr);
      return dx + dz + (1.4142 - 2) * (dx < dz ? dx : dz);
    };

    gScore[startIdx] = 0;
    fScore[startIdx] = octile(sc, sr);
    state[startIdx] = 1;
    heapPush(startIdx);

    const dirs = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.4142], [-1, 1, 1.4142], [1, -1, 1.4142], [-1, -1, 1.4142]
    ];

    let found = false;
    let bestNode = startIdx;
    let bestH = octile(sc, sr);
    let iters = 0;

    while (heapSize > 0 && iters < total) {
      iters++;
      const cur = heapPop();
      if (state[cur] === 2) continue;
      state[cur] = 2;

      if (cur === goalIdx) {
        found = true;
        bestNode = cur;
        break;
      }

      const cc = cur % cols;
      const cr = (cur - cc) / cols;
      const ch = octile(cc, cr);
      if (ch < bestH) {
        bestH = ch;
        bestNode = cur;
      }

      for (let d = 0; d < 8; d++) {
        const dc = dirs[d][0];
        const dr = dirs[d][1];
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        const nIdx = nr * cols + nc;
        if (state[nIdx] === 2 || workGrid[nIdx] !== 0) continue;
        // Prevent diagonal corner cutting around lift posts & car bumpers
        if (dc !== 0 && dr !== 0) {
          if (workGrid[cr * cols + nc] !== 0 || workGrid[nr * cols + cc] !== 0) continue;
        }
        const tentativeG = gScore[cur] + dirs[d][2];
        if (tentativeG < gScore[nIdx]) {
          parent[nIdx] = cur;
          gScore[nIdx] = tentativeG;
          fScore[nIdx] = tentativeG + octile(nc, nr);
          state[nIdx] = 1;
          heapPush(nIdx);
        }
      }
    }

    const endNode = found ? goalIdx : bestNode;
    const rawCells = [];
    let cur = endNode;
    let safety = 0;
    while (cur !== -1 && safety++ < total) {
      const cc = cur % cols;
      const cr = (cur - cc) / cols;
      rawCells.push([cc, cr]);
      if (cur === startIdx) break;
      cur = parent[cur];
    }
    rawCells.reverse();

    if (rawCells.length <= 1) {
      return [{ x: minX + (gc + 0.5) * cell, z: minZ + (gr + 0.5) * cell }];
    }

    // String-pulling line-of-sight smoothing for natural diagonal & curved movement
    const smoothed = [rawCells[0]];
    let anchor = 0;
    while (anchor < rawCells.length - 1) {
      let furthest = anchor + 1;
      for (let j = rawCells.length - 1; j > anchor + 1; j--) {
        if (this._navLineClear(nav, workGrid, rawCells[anchor][0], rawCells[anchor][1], rawCells[j][0], rawCells[j][1])) {
          furthest = j;
          break;
        }
      }
      smoothed.push(rawCells[furthest]);
      anchor = furthest;
    }

    const pts = [];
    // Skip index 0 (the worker's starting cell) so they step immediately forward
    for (let i = 1; i < smoothed.length; i++) {
      pts.push({
        x: minX + (smoothed[i][0] + 0.5) * cell,
        z: minZ + (smoothed[i][1] + 0.5) * cell
      });
    }
    if (pts.length === 0) {
      pts.push({ x: minX + (gc + 0.5) * cell, z: minZ + (gr + 0.5) * cell });
    }
    return pts;
  }

  _getWorkerBaySpot(bay, w) {
    const wz = this._workerPartWorldZ(bay, w.task.partId);
    let gz = Math.max(bay.zPos - 2.65, Math.min(bay.zPos + 2.65, wz + ((w.index % 3) - 1) * 0.42));
    // Keep clear of the hydraulic lift post centered at z = bay.zPos (-5.0)
    if (Math.abs(gz - bay.zPos) < 0.85) {
      gz = bay.zPos + (gz >= bay.zPos ? 0.96 : -0.96);
    }
    // Stand cleanly outside lift posts (±2.42m) while staying well inside the 8m bay aisle
    const gx = bay.xPos + w.side * 3.15;
    return { x: gx, z: gz };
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

    // Prefer the nearer side of the bay if side occupancy is equal so workers avoid unnecessary detours
    if (leftCount === rightCount) {
      w.side = w.pos.x <= bestBay.xPos ? -1 : 1;
    } else {
      w.side = leftCount < rightCount ? -1 : 1;
    }
    w.task = { bayIndex: bestBay.index, partId: bestPart.id };
    w.working = false;
    w.stuckCount = 0;
    w.stuckTimer = 0;
    w.goal.set(1e6, 0, 1e6);
  }

  _updateWorkers(dt, elapsed) {
    const count = this.workers.length;
    if (count === 0) return;
    this.workerSoundCd = Math.max(0, this.workerSoundCd - dt);

    const agiLvl = this.state.upgrades.worker_agility || 1;
    const workerDps = this._getWorkerDps();
    const swingRate = 11 + (agiLvl - 1) * 1.15;
    const blend = 1 - Math.exp(-(8 + agiLvl * 0.5) * dt);
    const turnBlend = 1 - Math.exp(-12 * dt);

    for (let i = 0; i < count; i++) {
      const w = this.workers[i];
      w.maxSpeed = this._getWorkerMoveSpeed(w.index);
      if (w.replanCd > 0) w.replanCd = Math.max(0, w.replanCd - dt);

      if (w.task && !this._taskStillValid(w)) {
        const bay = this.bays[w.task.bayIndex];
        const stillWorkable = bay && bay.unlocked && bay.car && bay.state === 'repairing';
        w.task = null;
        w.working = false;
        w.retarget = stillWorkable ? 0 : this._getWorkerRetargetDelay();
      }
      if (!w.task) {
        w.retarget -= dt;
        if (w.retarget <= 0) {
          this._assignWorkerTask(w);
          if (!w.task) w.retarget = 0.25;
        }
      }

      let gx, gz;
      let focusX = 0;
      let hasFocus = false;
      let activeBay = null;

      if (w.task) {
        activeBay = this.bays[w.task.bayIndex];
        const spot = this._getWorkerBaySpot(activeBay, w);
        gx = spot.x;
        gz = spot.z;
        focusX = activeBay.xPos;
        hasFocus = true;
      } else {
        const idle = this._idleSpot(w);
        gx = idle.x;
        gz = idle.z;
      }

      const distToGoal = Math.hypot(gx - w.pos.x, gz - w.pos.z);

      // Generous working reach check so workers NEVER stand next to a car refusing to repair it
      const nearCarSide = !!(
        activeBay &&
        Math.abs(w.pos.x - activeBay.xPos) <= 4.0 &&
        Math.abs(w.pos.x - activeBay.xPos) >= 1.5 &&
        Math.abs(w.pos.z - activeBay.zPos) <= 3.6
      );
      const canWorkNow = !!activeBay && (
        distToGoal < 1.25 ||
        (nearCarSide && w.path.length <= 1 && distToGoal < 2.0) ||
        (w.working && nearCarSide && distToGoal < 2.35)
      );

      if (canWorkNow) {
        w.working = true;
        w.path.length = 0;
        w.stuckTimer = 0;
        w.stuckCount = 0;
      } else {
        w.working = false;
        if (Math.hypot(gx - w.goal.x, gz - w.goal.z) > 0.65 || (w.path.length === 0 && distToGoal >= 0.85 && w.replanCd <= 0)) {
          w.goal.set(gx, 0, gz);
          w.path = this._planPath(w.pos, { x: gx, z: gz });
          w.replanCd = 0.35;
        }
      }

      let desiredX = 0;
      let desiredZ = 0;
      if (!w.working && w.path.length > 0) {
        while (w.path.length > 0) {
          const wp = w.path[0];
          const dx = wp.x - w.pos.x;
          const dz = wp.z - w.pos.z;
          const dist = Math.hypot(dx, dz);
          const isFinal = w.path.length === 1;
          if (dist < (isFinal ? 0.55 : 0.72)) {
            w.path.shift();
          } else {
            const slow = isFinal ? Math.min(1, 0.35 + dist / 1.8) : 1;
            desiredX = (dx / dist) * w.maxSpeed * slow;
            desiredZ = (dz / dist) * w.maxSpeed * slow;
            break;
          }
        }
      }

      // Soft separation (much gentler while actively repairing so workers never knock each other off a job)
      const sepR = w.working ? 0.95 : 1.25;
      const sepScale = w.working ? 0.35 : 0.95;
      for (let j = 0; j < count; j++) {
        if (j === i) continue;
        const sx = w.pos.x - this.workers[j].pos.x;
        const sz = w.pos.z - this.workers[j].pos.z;
        const d = Math.hypot(sx, sz);
        if (d > 0.001 && d < sepR) {
          const f = ((sepR - d) / sepR) * w.maxSpeed * sepScale;
          desiredX += (sx / d) * f;
          desiredZ += (sz / d) * f;
        }
      }
      if (!w.working) {
        const sx = w.pos.x - this.player.pos.x;
        const sz = w.pos.z - this.player.pos.z;
        const d = Math.hypot(sx, sz);
        if (d > 0.001 && d < 1.25) {
          const f = ((1.25 - d) / 1.25) * w.maxSpeed * 0.9;
          desiredX += (sx / d) * f;
          desiredZ += (sz / d) * f;
        }
      }

      w.vel.x += (desiredX - w.vel.x) * blend;
      w.vel.z += (desiredZ - w.vel.z) * blend;
      w.pos.x += w.vel.x * dt;
      w.pos.z += w.vel.z * dt;
      this._resolveHorizontalObstacles(w.pos, 0.48, 2.45, 0.35);

      // Automatic stuck detection & intelligent alternate-route rerouting
      if (!w.working && distToGoal > 1.1) {
        w.stuckTimer += dt;
        if (w.stuckTimer >= 0.55) {
          const moved = Math.hypot(w.pos.x - w.lastProgressPos.x, w.pos.z - w.lastProgressPos.z);
          w.lastProgressPos.copy(w.pos);
          w.stuckTimer = 0;
          if (moved < 0.38) {
            w.stuckCount++;
            if (activeBay && w.stuckCount >= 2) {
              // Flip to opposite side of the bay to pick an unobstructed approach
              w.side = -w.side;
              const altSpot = this._getWorkerBaySpot(activeBay, w);
              gx = altSpot.x;
              gz = altSpot.z;
              w.goal.set(gx, 0, gz);
            }
            w.path = this._planPath(w.pos, { x: gx, z: gz });
            w.replanCd = 0.3;
            // Final anti-wedge assist if completely pinned in a corner by multiple actors
            if (w.stuckCount >= 4 && w.path.length > 0) {
              const nx = w.path[0].x - w.pos.x;
              const nz = w.path[0].z - w.pos.z;
              const nd = Math.hypot(nx, nz);
              if (nd > 0.05) {
                w.pos.x += (nx / nd) * Math.min(0.6, nd);
                w.pos.z += (nz / nd) * Math.min(0.6, nd);
                this._resolveHorizontalObstacles(w.pos, 0.48, 2.45, 0.35);
              }
              w.stuckCount = 0;
            }
          } else {
            w.stuckCount = 0;
          }
        }
      } else {
        w.lastProgressPos.copy(w.pos);
        w.stuckTimer = 0;
      }

      const speed = Math.hypot(w.vel.x, w.vel.z);
      const speedRatio = Math.min(1, speed / Math.max(1, w.maxSpeed));

      let targetYaw = w.yaw;
      if (w.working && hasFocus) targetYaw = Math.atan2(focusX - w.pos.x, 0.0001);
      else if (speed > 0.5) targetYaw = Math.atan2(w.vel.x, w.vel.z);
      else if (!w.task) targetYaw = Math.PI;

      let dYaw = targetYaw - w.yaw;
      dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw));
      w.yaw += dYaw * turnBlend;

      if (!w.working && speed > 0.4) {
        w.walkCycle += dt * (11.5 + speedRatio * 4.5) * speedRatio;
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
          w.rArm.rotation.x = -1.25 + Math.sin(w.workTime * swingRate) * 0.62;
          w.lArm.rotation.x += (-0.72 - w.lArm.rotation.x) * turnBlend;
        } else {
          w.lArm.rotation.x += (0 - w.lArm.rotation.x) * turnBlend;
          w.rArm.rotation.x += (Math.sin(elapsed * 1.6 + w.index) * 0.05 - w.rArm.rotation.x) * turnBlend;
        }
      }

      if (w.working && activeBay) {
        this.repairBay(activeBay.index, w.task.partId, workerDps * dt);
        w.sparkTimer -= dt;
        if (w.sparkTimer <= 0) {
          w.sparkTimer = Math.max(0.22, 0.46 - (agiLvl - 1) * 0.025);
          const wz = this._workerPartWorldZ(activeBay, w.task.partId);
          this._spawnSparks(activeBay.xPos + w.side * 1.0, 1.55, wz, agiLvl >= 5 ? 5 : 3);
          if (this.workerSoundCd <= 0 &&
              Math.hypot(w.pos.x - this.player.pos.x, w.pos.z - this.player.pos.z) < 14) {
            this.resources.playSound('wrench');
            this.workerSoundCd = 0.55;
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
      if (target.id === 'engine') bay.car.hasEngineDamage = false;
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
          if (m.userData.cleanMat) {
            m.material = m.userData.cleanMat;
          } else if (target.id.includes('tires')) {
            m.material = M.cleanTire;
          } else if (target.id === 'engine') {
            m.material = M.engine;
          } else if (target.id === 'bumper' || target.id === 'spoiler') {
            m.material = M.carbon;
          } else if (target.id === 'glass') {
            m.material = M.glass;
          } else if (target.id === 'headlights') {
            m.material = M.headlight;
          } else if (target.id === 'taillights') {
            m.material = M.taillight;
          } else {
            m.material = bay.car.bodyMat;
          }
          // Snap bent/popped/crumpled crashed parts smoothly back to factory alignment
          if (m.userData.isDeformed) {
            m.position.set(0, 0, 0);
            m.rotation.set(0, 0, 0);
            m.scale.set(1, 1, 1);
            m.userData.isDeformed = false;
          }
          if (m.userData.dentedGeometry) {
            if (m.userData.cleanGeometry) m.geometry = m.userData.cleanGeometry;
            m.userData.dentedGeometry.dispose();
            m.userData.dentedGeometry = null;
          }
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
      const dCarX = b.carWorldX - b.prevCarWorldX;
      const dCarZ = b.carWorldZ - b.prevCarWorldZ;
      b.prevLiftY = liftY;
      b.prevCarWorldX = b.carWorldX;
      b.prevCarWorldZ = b.carWorldZ;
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
        const cx = b.carWorldX;
        const cy = b.car.dockedOnLift ? liftY : b.carWorldY;
        const cz = b.carWorldZ;
        const absCos = Math.abs(Math.cos(b.carYaw));
        const absSin = Math.abs(Math.sin(b.carYaw));
        const bb = b.car.bodyBounds;
        const bExtX = absCos * bb.halfW + absSin * bb.halfL;
        const bExtZ = absSin * bb.halfW + absCos * bb.halfL;

        cb.minX = cx - bExtX;      cb.maxX = cx + bExtX;
        cb.minY = cy + bb.minY;    cb.maxY = cy + bb.maxY;
        cb.minZ = cz - bExtZ;      cb.maxZ = cz + bExtZ;
        cb.dx = dCarX; cb.dy = b.car.dockedOnLift ? dLiftY : 0; cb.dz = dCarZ;
        cb.active = true;

        if (b.car.cabinBounds) {
          const kb = b.car.cabinBounds;
          const kExtX = absCos * kb.halfW + absSin * kb.halfL;
          const kExtZ = absSin * kb.halfW + absCos * kb.halfL;
          cc.minX = cx - kExtX;    cc.maxX = cx + kExtX;
          cc.minY = cy + kb.minY;  cc.maxY = cy + kb.maxY;
          cc.minZ = cz - kExtZ;    cc.maxZ = cz + kExtZ;
          cc.dx = dCarX; cc.dy = b.car.dockedOnLift ? dLiftY : 0; cc.dz = dCarZ;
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
      // Keep inside explorable city district boundaries (garage walls remain solid colliders)
      if (pos.x < -108 + radius) { pos.x = -108 + radius; moved = true; }
      if (pos.x > 108 - radius) { pos.x = 108 - radius; moved = true; }
      if (pos.z < -86 + radius) { pos.z = -86 + radius; moved = true; }
      if (pos.z > 106 - radius) { pos.z = 106 - radius; moved = true; }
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
    const minSep = R + 0.40;
    const minSepSq = minSep * minSep;
    for (let i = 0; i < this.workers.length; i++) {
      const w = this.workers[i];
      if (pos.y > 2.2) continue; // jumping over a worker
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
        this._resolveHorizontalObstacles(w.pos, 0.40, 2.35, 0.35);
      }
    }

    // Re-clamp player against walls/obstacles after worker separation
    this._resolveHorizontalObstacles(pos, R, H, stepUp);
  }

  _clampCameraToGarage(tx, ty, tz, desiredX, desiredY, desiredZ) {
    // Only ray-clip against interior garage walls & roof when player is inside the garage;
    // outside in the city, allow sweeping free-orbit views of the skyline, Ferris wheel & sky!
    const insideGarage = (tx > -25.4 && tx < 19.4 && tz > -18.4 && tz < 14.8);
    if (!insideGarage) {
      this.camera.position.set(desiredX, Math.max(0.65, desiredY), desiredZ);
      return;
    }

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
      clipAxis(ty, dy, 0.65, 7.55);
    }

    this.camera.position.set(
      tx + dx * tMin,
      Math.max(0.65, ty + dy * tMin),
      tz + dz * tMin
    );
  }

  _boardFerrisWheel() {
    if (this.screenMode !== 'PLAYING' || !this.cityWorld || this.player.ridingFerris) return;
    if (this.player.sittingSeat) {
      this.player.sittingSeat = null;
      this.player.seatCooldown = 0.8;
    }
    const gondolaIndex = this.cityWorld.getLowestGondolaIndex();
    this.player.ridingFerris = { gondolaIndex };
    this.player.vel.set(0, 0, 0);
    this.player.grounded = false;
    this.player.ridingCollider = null;
    this.player.yaw = this.cityWorld.getFerrisYaw();
    this.player.targetYaw = this.player.yaw;
    this.cityWorld.getGondolaSeatWorldPos(gondolaIndex, this.player.pos);
    if (this.avatarGroup) {
      this.avatarGroup.scale.setScalar(0.56);
      this.avatarGroup.position.copy(this.player.pos);
      this.avatarGroup.rotation.y = this.player.yaw;
    }
    this.cam.distance = Math.max(this.cam.distance, 12.5);
    this.resources.playSound('jump');
    this._showToast('Riding Starlight Wheel · Press Space to exit');
  }

  _exitFerrisWheel() {
    if (!this.player.ridingFerris) return;
    this.player.ridingFerris = null;
    if (this.avatarGroup) {
      this.avatarGroup.scale.setScalar(this.player.modelScale);
    }
    if (this.cityWorld) {
      this.cityWorld.getFerrisExitPos(this.player.pos);
    }
    this.player.pos.y = 0.65;
    this.player.vel.set(0, 0, 0);
    this.player.grounded = true;
    this.keys['Space'] = false;
    this.touchInput.jumpHeld = false;
    this.cam.distance = Math.min(this.cam.distance, 16);
    this.resources.playSound('jump');
    this._showToast('Exited Starlight Wheel');
  }

  _sitOnChair(seat) {
    if (!seat || this.player.ridingFerris || this.player.sittingSeat) return;
    this.player.sittingSeat = seat;
    this.player.sitLockTimer = 0.35;
    this.player.vel.set(0, 0, 0);
    this.player.grounded = true;
    this.player.ridingCollider = null;
    this.player.yaw = seat.yaw;
    this.player.targetYaw = seat.yaw;

    const sinY = Math.sin(seat.yaw);
    const cosY = Math.cos(seat.yaw);
    this.player.pos.set(
      seat.x + sinY * 0.08,
      seat.seatY - 1.07 * this.player.modelScale,
      seat.z + cosY * 0.08
    );
    if (this.avatarGroup) {
      this.avatarGroup.position.copy(this.player.pos);
      this.avatarGroup.rotation.y = seat.yaw;
    }
    // Clear Space hold so jumping onto a chair doesn't immediately stand back up
    this.keys['Space'] = false;
    this.touchInput.jumpHeld = false;
    this.resources.playSound('jump');
    this._showToast(`Sitting on ${seat.label} · Space or move to stand`);
  }

  _standUpFromChair(withHop = false) {
    const seat = this.player.sittingSeat;
    if (!seat) return;
    this.player.sittingSeat = null;
    this.player.seatCooldown = 0.9;
    this.player.sitLockTimer = 0;

    // Step cleanly slightly in front of the seat
    const sinY = Math.sin(seat.yaw);
    const cosY = Math.cos(seat.yaw);
    this.player.pos.set(
      seat.x + sinY * 0.85,
      Math.max(0.08, seat.y + 0.08),
      seat.z + cosY * 0.85
    );
    if (withHop) {
      this.player.vel.set(0, 8.8, 0);
      this.player.grounded = false;
    } else {
      this.player.vel.set(0, 0, 0);
      this.player.grounded = true;
    }
    this.keys['Space'] = false;
    this.touchInput.jumpHeld = false;
    if (this.avatarGroup) {
      this.avatarGroup.position.copy(this.player.pos);
    }
    this.resources.playSound('jump');
  }

  _triggerJump() {
    if (this.screenMode !== 'PLAYING') return;
    if (this.player.ridingFerris) {
      this._exitFerrisWheel();
      return;
    }
    if (this.player.sittingSeat) {
      this._standUpFromChair(true);
      return;
    }
    if (this.player.grounded) {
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
    this.instancedParticles.visible = false;

    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.MAX_PARTICLES; i++) {
      this.instancedParticles.setMatrixAt(i, zero);
      this.particlePool.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0 });
    }
    this.scene.add(this.instancedParticles);
  }

  _initSmokePool() {
    const geo = new THREE.IcosahedronGeometry(0.28, 1);
    const mat = new THREE.MeshLambertMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.44,
      depthWrite: false
    });
    this.instancedSmoke = new THREE.InstancedMesh(geo, mat, this.MAX_SMOKE);
    this.instancedSmoke.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instancedSmoke.frustumCulled = false;
    this.instancedSmoke.visible = false;

    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.MAX_SMOKE; i++) {
      this.instancedSmoke.setMatrixAt(i, zero);
      this.smokePool.push({
        active: false,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1.3
      });
    }
    this.scene.add(this.instancedSmoke);
  }

  _spawnSmokePuff(x, y, z) {
    if (!this.instancedSmoke || this.smokePool.length === 0) return;
    this.instancedSmoke.visible = true;
    const p = this.smokePool[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.MAX_SMOKE;
    p.active = true;
    p.x = x + (Math.random() - 0.5) * 0.34;
    p.y = y + Math.random() * 0.12;
    p.z = z + (Math.random() - 0.5) * 0.34;
    p.vx = 0.25 + (Math.random() - 0.5) * 0.65;
    p.vy = 1.45 + Math.random() * 0.85;
    p.vz = (Math.random() - 0.5) * 0.55;
    p.maxLife = 1.1 + Math.random() * 0.38;
    p.life = p.maxLife;
  }

  _updateSmokePool(dt) {
    if (!this.instancedSmoke || !this.instancedSmoke.visible) return;
    let dirty = false;
    let aliveCount = 0;
    this._q.identity();
    for (let i = 0; i < this.MAX_SMOKE; i++) {
      const p = this.smokePool[i];
      if (!p || !p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this._s.set(0, 0, 0);
      } else {
        aliveCount++;
        const age = 1 - p.life / p.maxLife; // 0 -> 1
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        // Soft expand then taper out cleanly at the end of life
        const grow = 0.45 + age * 1.45;
        const fadeOut = age > 0.72 ? Math.max(0.01, (1 - age) / 0.28) : 1.0;
        const sc = grow * fadeOut;
        this._s.set(sc, sc * 0.86, sc);
      }
      this._v1.set(p.x, p.y, p.z);
      this._m4.compose(this._v1, this._q, this._s);
      this.instancedSmoke.setMatrixAt(i, this._m4);
      dirty = true;
    }
    if (dirty) this.instancedSmoke.instanceMatrix.needsUpdate = true;
    if (aliveCount === 0) this.instancedSmoke.visible = false;
  }

  _spawnSparks(x, y, z, count = 10) {
    if (!this.instancedParticles || this.particlePool.length === 0) return;
    this.instancedParticles.visible = true;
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
          this._applyAvatarColors();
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

    if (this.hoveredMesh && !this.hoveredMesh.userData.isKiosk && !this.hoveredMesh.userData.isFerrisWheel && !this.hoveredMesh.userData.fixed) {
      this.hoveredMesh.material = this.hoveredMesh.userData.damagedMat || this.sharedCarMats.damaged;
    }
    this.hoveredMesh = nextHover;
    if (this.hoveredMesh) {
      this.renderer.domElement.style.cursor = 'pointer';
      if (!this.hoveredMesh.userData.isKiosk && !this.hoveredMesh.userData.isFerrisWheel && !this.hoveredMesh.userData.fixed) {
        this.hoveredMesh.material = this.hoveredMesh.userData.damagedHoverMat || this.sharedCarMats.damagedHover;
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

    document.querySelectorAll('#antialias-group button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._applyAntiAliasing(btn.dataset.val);
        this._saveSettings();
      });
    });

    document.querySelectorAll('#anisotropy-group button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._applyAnisotropy(Number(btn.dataset.val));
        this._saveSettings();
      });
    });

    document.querySelectorAll('#time-of-day-group button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._applyTimeOfDayMode(btn.dataset.val);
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

    if (this.dom['set-fov']) {
      this.dom['set-fov'].addEventListener('input', (e) => {
        const nextFov = Math.round(Math.max(45, Math.min(85, Number(e.target.value) || 60)));
        this.settings.fov = nextFov;
        this.cam.fov = nextFov;
        if (this.camera) {
          this.camera.fov = nextFov;
          this.camera.updateProjectionMatrix();
        }
        if (this.dom['set-fov-label']) this.dom['set-fov-label'].textContent = `${nextFov}°`;
        this._saveSettings();
      });
    }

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
    // Bound to #game-container so hot-swapping WebGLRenderer for Anti-Aliasing keeps listeners intact
    const containerEl = this.dom['game-container'];
    containerEl.addEventListener('pointerdown', (e) => {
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
        const maxDist = this.player.ridingFerris ? 34 : 20;
        this.cam.distance = Math.max(4.5, Math.min(maxDist, this.touchInput.pinchStartCamDist * ratio));
        return;
      }

      if (e.pointerId !== this.cam.pointerId) {
        if (this.cam.pointerId === null && this.renderer && e.target === this.renderer.domElement) {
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
            if (ud.isFerrisWheel) this._boardFerrisWheel();
            else if (ud.isKiosk) this._openUpgrades();
            else if (!this.player.ridingFerris) this.repairBay(ud.bayIndex, ud.partId);
          }
        }
        this.cam.pointerId = null;
      }
    };
    window.addEventListener('pointerup', releaseCamPointer);
    window.addEventListener('pointercancel', releaseCamPointer);

    containerEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      const maxDist = this.player.ridingFerris ? 34 : 20;
      this.cam.distance = Math.max(4.5, Math.min(maxDist, this.cam.distance + e.deltaY * 0.01));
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
    const hazardFlashOn = Math.sin(elapsed * Math.PI * 4.4) > 0;
    const routeSample = { x: 0, y: 0, z: 0, yaw: Math.PI, speed: 1 };

    for (let i = 0; i < this.bays.length; i++) {
      const bay = this.bays[i];
      if (!bay.unlocked || !bay.car) continue;
      const car = bay.car;

      // Decay hit recoil bounce on car
      if (car.hitBounce > 0.005) {
        car.hitBounce *= Math.exp(-14 * dt);
        const s = 1 - car.hitBounce * 0.055;
        const sy = 1 + car.hitBounce * 0.04;
        car.mesh.scale.set(1 / s, sy, 1 / s);
      } else if (car.hitBounce !== 0) {
        car.hitBounce = 0;
        car.mesh.scale.set(1, 1, 1);
      }

      if (bay.state === 'entering') {
        bay.lift.position.y = 0.2;
        this._sampleCarRoute(car.approachRoute, car.routeDist, routeSample);
        // Smooth docking deceleration over the final 5 meters onto the hydraulic lift
        const remaining = car.approachRoute.total - car.routeDist;
        const dockSlow = remaining < 5.0 ? Math.max(0.32, remaining / 5.0) : 1.0;
        car.routeDist = Math.min(car.approachRoute.total, car.routeDist + dt * 16.5 * routeSample.speed * dockSlow);
        this._sampleCarRoute(car.approachRoute, car.routeDist, routeSample);

        bay.carWorldX = routeSample.x;
        bay.carWorldY = routeSample.y;
        bay.carWorldZ = routeSample.z;
        bay.carYaw = routeSample.yaw;
        bay.carZ = routeSample.z - bay.zPos;
        car.mesh.position.set(routeSample.x, routeSample.y, routeSample.z);
        car.mesh.rotation.y = routeSample.yaw;

        // Flashing amber hazard blinkers & rising hood engine smoke while arriving from the city
        this._setCarHazardState(car, hazardFlashOn);
        this._setCarReverseState(car, false);
        if (car.hasEngineDamage || car.isCrashed) {
          car.smokeTimer -= dt;
          if (car.smokeTimer <= 0) {
            car.smokeTimer = (car.isCrashed ? 0.09 : 0.14) + Math.random() * 0.05;
            const sinY = Math.sin(routeSample.yaw);
            const cosY = Math.cos(routeSample.yaw);
            const hx = routeSample.x + sinY * car.hoodLocal.z;
            const hy = routeSample.y + car.hoodLocal.y;
            const hz = routeSample.z + cosY * car.hoodLocal.z;
            this._spawnSmokePuff(hx, hy, hz);
          }
        }

        if (car.routeDist >= car.approachRoute.total - 0.02) {
          // Reparent cleanly onto the hydraulic lift rails for smooth elevation & repair
          this._setCarHazardState(car, false);
          car.dockedOnLift = true;
          car.mesh.position.set(0, 0, 0);
          car.mesh.rotation.y = Math.PI;
          bay.lift.add(car.mesh);
          bay.carWorldX = bay.xPos;
          bay.carWorldY = bay.lift.position.y;
          bay.carWorldZ = bay.zPos;
          bay.carYaw = Math.PI;
          bay.carZ = 0;
          bay.state = 'repairing';
          this._updateBayBeacon(bay);
          this._rebuildInteractiveParts();
        }
      } else if (bay.state === 'repairing') {
        bay.lift.position.y += (0.95 - bay.lift.position.y) * liftEase;
        bay.carWorldX = bay.xPos;
        bay.carWorldY = bay.lift.position.y;
        bay.carWorldZ = bay.zPos;
        bay.carYaw = Math.PI;
        // Crashed vehicles with unfixed engines emit light lingering hood smoke on the lift until repaired
        if (car.isCrashed && car.hasEngineDamage) {
          car.smokeTimer -= dt;
          if (car.smokeTimer <= 0) {
            car.smokeTimer = 0.24 + Math.random() * 0.12;
            this._spawnSmokePuff(
              bay.xPos + (Math.random() - 0.5) * 0.35,
              bay.lift.position.y + car.hoodLocal.y + 0.12,
              bay.zPos - car.hoodLocal.z
            );
          }
        }
      } else if (bay.state === 'exiting') {
        if (bay.lift.position.y > 0.22) {
          bay.lift.position.y += (0.2 - bay.lift.position.y) * liftDownEase;
          bay.carWorldY = bay.lift.position.y;
        } else {
          bay.lift.position.y = 0.2;
          if (!car.exitingDetached) {
            car.exitingDetached = true;
            car.dockedOnLift = false;
            this.scene.add(car.mesh);
            bay.carWorldX = bay.xPos;
            bay.carWorldY = 0.2;
            bay.carWorldZ = bay.zPos;
            bay.carYaw = Math.PI;
            bay.carZ = 0;
            car.mesh.position.set(bay.carWorldX, bay.carWorldY, bay.carWorldZ);
            car.mesh.rotation.y = Math.PI;
            this._setCarReverseState(car, true);
          }

          // Smooth straight reverse out of the garage bay onto the forecourt driveway
          bay.carWorldZ += dt * 11.2;
          bay.carWorldY = this._carRoadYForZ(bay.carWorldZ);
          bay.carZ = bay.carWorldZ - bay.zPos;
          car.mesh.position.set(bay.carWorldX, bay.carWorldY, bay.carWorldZ);
          car.mesh.rotation.y = Math.PI;

          // Once clear of the garage doorway apron, hand off to departing city traffic & summon next customer
          if (bay.carWorldZ >= 17.5) {
            this._handoffDepartingCar(bay);
          }
        }
      }
    }

    this._updateDepartingCars(dt);
    this._syncDynamicColliders();

    if (this.screenMode === 'PLAYING') this._updateWorkers(dt, elapsed);
    if (this.screenMode !== 'PLAYING') return;

    if (this.player.seatCooldown > 0) {
      this.player.seatCooldown = Math.max(0, this.player.seatCooldown - dt);
    }

    const ridingFerris = !!(this.player.ridingFerris && this.cityWorld);
    if (ridingFerris) {
      if (this.touchInput.jumpHeld || this.keys['Space']) {
        this._exitFerrisWheel();
      } else {
        this.cityWorld.getGondolaSeatWorldPos(this.player.ridingFerris.gondolaIndex, this.player.pos);
        this.player.yaw = this.cityWorld.getFerrisYaw();
        this.avatarGroup.position.copy(this.player.pos);
        this.avatarGroup.rotation.y = this.player.yaw;
        // Relaxed seated riding pose inside the panoramic gondola
        this.leftLegPivot.rotation.x = -1.22;
        this.rightLegPivot.rotation.x = -1.22;
        this.leftArmPivot.rotation.x = -0.35;
        this.rightArmPivot.rotation.x = -0.35;
      }
    }

    if (!this.player.ridingFerris && this.player.sittingSeat) {
      const seat = this.player.sittingSeat;
      if (this.player.sitLockTimer > 0) {
        this.player.sitLockTimer = Math.max(0, this.player.sitLockTimer - dt);
      }

      const moveIntent = !this.upgradeOpen && (
        Math.abs(this.touchInput.moveX) > 0.25 ||
        Math.abs(this.touchInput.moveZ) > 0.25 ||
        this.keys['KeyW'] || this.keys['ArrowUp'] ||
        this.keys['KeyS'] || this.keys['ArrowDown'] ||
        this.keys['KeyA'] || this.keys['ArrowLeft'] ||
        this.keys['KeyD'] || this.keys['ArrowRight']
      );

      if (this.touchInput.jumpHeld || this.keys['Space']) {
        this._standUpFromChair(true);
      } else if (this.player.sitLockTimer <= 0 && moveIntent) {
        this._standUpFromChair(false);
      } else {
        const sinY = Math.sin(seat.yaw);
        const cosY = Math.cos(seat.yaw);
        this.player.pos.set(
          seat.x + sinY * 0.08,
          seat.seatY - 1.07 * this.player.modelScale,
          seat.z + cosY * 0.08
        );
        this.player.yaw = seat.yaw;
        this.avatarGroup.position.copy(this.player.pos);
        this.avatarGroup.rotation.y = seat.yaw;
        // Relaxed seated pose on city chair/bench
        const idleWave = Math.sin(elapsed * 1.6) * 0.04;
        this.leftLegPivot.rotation.x = -1.36;
        this.rightLegPivot.rotation.x = -1.36;
        this.leftArmPivot.rotation.x = -0.32 + idleWave;
        this.rightArmPivot.rotation.x = -0.32 - idleWave;
      }
    }

    if (!this.player.ridingFerris && !this.player.sittingSeat) {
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

      // Smooth FOV boost while sprinting (anchored to configured base FOV)
      const baseFov = this.settings.fov || 60;
      const targetFov = sprinting ? Math.min(92, baseFov + 4.0) : baseFov;
      if (Math.abs(this.cam.fov - targetFov) > 0.05) {
        this.cam.fov += (targetFov - this.cam.fov) * (1 - Math.exp(-9 * dt));
        this.camera.fov = this.cam.fov;
        this.camera.updateProjectionMatrix();
      }

      this.player.vel.y -= 38 * dt;
      this.player.pos.y += this.player.vel.y * dt;

      // Resolve full 3D collision against every static & dynamic object in the garage & city
      this._resolvePlayerCollision(prevY);

      // Sit automatically when jumping over an open city chair/bench or walking very close to it
      if (this.cityWorld && this.player.seatCooldown <= 0) {
        const openSeat = this.cityWorld.findOpenSeatForPlayer(this.player.pos, this.player.vel.y, this.player.grounded);
        if (openSeat) {
          this._sitOnChair(openSeat);
        }
      }

      if (!this.player.sittingSeat) {
        this.avatarGroup.position.copy(this.player.pos);
        this.avatarGroup.rotation.y = this.player.yaw;
        const swing = speedFactor > 0.01 && this.player.grounded ? Math.sin(this.player.walkCycle) * 0.75 * speedFactor : 0;
        this.leftLegPivot.rotation.x = swing;
        this.rightLegPivot.rotation.x = -swing;
        this.leftArmPivot.rotation.x = !this.player.grounded ? -2.2 : -swing * 0.85;
        this.rightArmPivot.rotation.x += ((!this.player.grounded ? -2.2 : swing * 0.85) - this.rightArmPivot.rotation.x) * (1 - Math.exp(-14 * dt));
      }
    }

    // Find nearest unlocked bay (disabled while riding Ferris wheel or sitting on a city chair)
    let closest = null;
    if (!this.player.ridingFerris && !this.player.sittingSeat) {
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
    }
    this.nearestBay = closest;

    const nearKiosk = !this.player.ridingFerris && !this.player.sittingSeat && !!(this.kiosk && Math.hypot(this.player.pos.x - this.kiosk.x, this.player.pos.z - this.kiosk.z) < 4.8);
    this.nearKiosk = nearKiosk;
    if (this.kiosk && this.kiosk.ringMat) {
      const targetOp = nearKiosk ? 0.82 : 0.28;
      this.kiosk.ringMat.opacity += (targetOp - this.kiosk.ringMat.opacity) * (1 - Math.exp(-8 * dt));
    }

    if (this.zenMode) return;

    // Dirty-checked HUD sync (only touches DOM when state actually changes)
    const H = this._hudCache;
    const isRiding = !!this.player.ridingFerris;
    const isSitting = !!this.player.sittingSeat;
    const showRepair = !isRiding && !isSitting && !!(closest && closest.car && closest.state === 'repairing');
    const approachingBay = !isRiding && !isSitting && !showRepair && closest && closest.car && closest.state === 'entering' ? closest : null;

    if (showRepair !== H.repairVisible) {
      this.dom['repair-hud'].classList.toggle('hidden', !showRepair);
      H.repairVisible = showRepair;
    }

    const showContext = !showRepair && (isRiding || isSitting || nearKiosk || !!approachingBay || !this.isMobile);
    if (showContext !== H.contextVisible) {
      this.dom['context-bar'].classList.toggle('hidden', !showContext);
      H.contextVisible = showContext;
    }

    if (showContext) {
      const nextStatus = isRiding
        ? 'Starlight Wheel · Press Space to exit'
        : (isSitting
          ? `${this.player.sittingSeat.label} · Press Space or move to stand`
          : (nearKiosk
            ? 'Upgrade Terminal · Expand bays & hire crew'
            : (approachingBay
              ? `Bay ${approachingBay.index + 1} · ${approachingBay.car.spec.name} arriving from Main Blvd...`
              : 'Walk near a car, explore the city, sit on chairs, or click Starlight Wheel')));
      if (nextStatus !== H.statusText) {
        this.dom['hud-bay-status'].textContent = nextStatus;
        H.statusText = nextStatus;
      }
      const btnVisible = isRiding || isSitting || nearKiosk;
      const btnText = isRiding ? 'Exit (Space)' : (isSitting ? 'Stand Up (Space)' : 'Open (E)');
      if (btnVisible !== H.contextBtnVisible) {
        this.dom['btn-context-open'].classList.toggle('hidden', !btnVisible);
        H.contextBtnVisible = btnVisible;
      }
      if (btnText !== H.contextBtnText) {
        this.dom['btn-context-open'].textContent = btnText;
        H.contextBtnText = btnText;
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
      const carKey = `${closest.index}:${car.uid}:${car.spec.id}:${car.reward}:${closest.state}`;

      if (carKey !== H.carKey) {
        this.dom['hud-car-name'].textContent = `Bay ${closest.index + 1} · ${car.spec.name}`;
        this.dom['hud-car-reward'].textContent = `+$${car.reward.toLocaleString()}`;
        if (this.dom['hud-crash-tag']) {
          this.dom['hud-crash-tag'].classList.toggle('hidden', !car.isCrashed);
        }
        // Rebuild repair part buttons dynamically for this specific car's damaged parts
        const row = this.dom['hud-parts-row'];
        if (row) {
          row.style.gridTemplateColumns = `repeat(${Math.max(1, car.parts.length)}, 1fr)`;
          row.textContent = '';
          const segs = [];
          for (let i = 0; i < car.parts.length; i++) {
            const p = car.parts[i];
            const btn = document.createElement('button');
            btn.className = p.fixed ? 'part-seg fixed' : 'part-seg';
            btn.dataset.part = p.id;
            btn.type = 'button';
            btn.textContent = p.short || p.name;
            row.appendChild(btn);
            segs.push(btn);
          }
          this.dom.partSegs = segs;
        }
        H.carKey = carKey;
        H.partsMask = partsMask;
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
          worker_agility: 10,
          unlock_bay2: 1,
          unlock_bay3: 1,
          vip_showroom: 8
        };
        const mergedUpgrades = { ...this.state.upgrades, ...(parsed.upgrades || {}) };
        for (const [k, maxLvl] of Object.entries(maxLevels)) {
          const minLvl = (k === 'wrench_upg' || k === 'vip_showroom' || k === 'worker_agility') ? 1 : 0;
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

    if (this.cityWorld) this.cityWorld.update(dt, elapsed);
    this._updateSimulation(dt, elapsed);

    let dirty = false;
    let activeParticles = 0;
    if (this.instancedParticles && this.instancedParticles.visible) {
      this._q.identity();
      for (let i = 0; i < this.MAX_PARTICLES; i++) {
        const p = this.particlePool[i];
        if (!p || !p.active) continue;
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          this._s.set(0, 0, 0);
        } else {
          activeParticles++;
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
      if (dirty) this.instancedParticles.instanceMatrix.needsUpdate = true;
      if (activeParticles === 0) this.instancedParticles.visible = false;
    }
    this._updateSmokePool(dt);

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
      this.cam.targetY += (this.player.pos.y + 1.85 - this.cam.targetY) * tgtDamp;
      this.cam.targetZ += (this.player.pos.z - this.cam.targetZ) * tgtDamp;

      const hDist = Math.cos(this.cam.curPitch) * this.cam.curDist;
      const vDist = Math.sin(this.cam.curPitch) * this.cam.curDist;
      const desiredX = this.cam.targetX + Math.sin(this.cam.curYaw) * hDist;
      const desiredY = Math.max(0.65, this.cam.targetY + vDist);
      const desiredZ = this.cam.targetZ + Math.cos(this.cam.curYaw) * hDist;
      this._clampCameraToGarage(this.cam.targetX, this.cam.targetY, this.cam.targetZ, desiredX, desiredY, desiredZ);
      this.camera.lookAt(this.cam.targetX, this.cam.targetY, this.cam.targetZ);
    }

    // Sync shadow camera tracking & frustum culling to exact current-frame camera transform
    this.camera.updateMatrixWorld();
    if (this.cityWorld && this.cityWorld.syncCameraAndShadows) {
      this.cityWorld.syncCameraAndShadows();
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
