/**
 * ResourceLoader (.GLB 3D Models + Textures + Web Audio Pipeline)
 * Loads binary glTF 2.0 (.glb) assets from ./assets/models/ using THREE.GLTFLoader,
 * plus studded textures and WAV audio effects with timeout fallbacks.
 */
class ResourceLoader {
  constructor() {
    this.basePath = './assets';
    this.textures = {};
    this.glbModels = {}; // Cached glTF scenes keyed by filename (e.g. 'garage.glb', 'player.glb', 'car_sedan.glb')
    this.audioBuffers = {};
    this.rawAudioData = {};
    this.audioCtx = null;
    this.garageConfig = null;
    this.muted = false;
    this.masterVolume = 0.8;
  }

  _ensureAudioContext() {
    if (!this.audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    this._decodePendingAudio();
  }

  async _decodePendingAudio() {
    if (!this.audioCtx) return;
    for (const [key, arrayBuf] of Object.entries(this.rawAudioData)) {
      if (!this.audioBuffers[key] && arrayBuf) {
        try {
          const copy = arrayBuf.slice(0);
          this.audioBuffers[key] = await this.audioCtx.decodeAudioData(copy);
        } catch (e) {}
      }
    }
  }

  async loadAll(maxAnisotropy = 4, onProgress = () => {}) {
    const texLoader = new THREE.TextureLoader();
    const gltfLoader = typeof THREE.GLTFLoader !== 'undefined' ? new THREE.GLTFLoader() : null;

    const texFiles = [
      ['floor', 'garage_floor_32x32.png', 14, 14],
      ['hazard', 'hazard_stripe_32x32.png', 1, 6],
      ['carPaint', 'car_paint_32x32.png', 1, 1],
      ['carbonFiber', 'carbon_fiber_32x32.png', 2, 2],
      ['diamondPlate', 'diamond_plate_32x32.png', 2, 2],
      ['engineBlock', 'engine_block_32x32.png', 1, 1],
      ['brickWall', 'brick_wall_32x32.png', 8, 3],
      ['corrugatedMetal', 'corrugated_metal_32x32.png', 6, 1],
      ['rust', 'rust_metal_32x32.png', 1, 1],
      ['tireTread', 'tire_tread_32x32.png', 1, 2],
      ['glass', 'windshield_glass_32x32.png', 1, 1],
      ['headlight', 'headlight_lens_32x32.png', 1, 1],
      ['uniform', 'mechanic_uniform_32x32.png', 1, 1],
      ['face', 'mechanic_face_32x32.png', 1, 1],
      ['face_smile', 'mechanic_face_32x32.png', 1, 1],
      ['face_smirk', 'mechanic_face_smirk_32x32.png', 1, 1],
      ['face_shades', 'mechanic_face_shades_32x32.png', 1, 1],
      ['face_focused', 'mechanic_face_focused_32x32.png', 1, 1],
      ['face_excited', 'mechanic_face_excited_32x32.png', 1, 1],
      ['face_wink', 'mechanic_face_wink_32x32.png', 1, 1],
      ['wrenchSteel', 'wrench_steel_32x32.png', 1, 1]
    ];

    const glbFiles = [
      'garage.glb',
      'player.glb',
      'lift_rails.glb',
      'upgrade_terminal.glb',
      'garage_sign.glb',
      'spark_particle.glb',
      'car_sedan.glb',
      'car_hatch.glb',
      'car_truck.glb',
      'car_super.glb',
      'prop_tool_chest.glb',
      'prop_air_compressor.glb',
      'prop_tire_rack.glb',
      'prop_oil_drums.glb',
      'smoke_puff.glb',
      'city_diner.glb',
      'city_patio_set.glb',
      'city_cafe_chair.glb',
      'city_park_bench.glb',
      'city_house.glb',
      'city_tower.glb',
      'city_ferris_wheel.glb',
      'city_fountain.glb',
      'city_streetlamp.glb',
      'city_tree.glb',
      'city_grass_tuft.glb',
      'city_flower.glb',
      'city_forest_pine.glb',
      'city_forest_oak.glb',
      'city_cloud.glb',
      'city_celestial.glb',
      'traffic_sedan.glb',
      'traffic_taxi.glb',
      'traffic_sport.glb',
      'traffic_truck.glb'
    ];

    const soundFiles = {
      wrench: 'wrench.wav',
      cash: 'cash.wav',
      jump: 'jump.wav',
      upgrade: 'upgrade.wav'
    };

    const total = texFiles.length + glbFiles.length + Object.keys(soundFiles).length + 1;
    let done = 0;

    const tick = (msg) => {
      done++;
      onProgress(Math.min(100, Math.round((done / total) * 100)), msg);
    };

    // 1. Load Textures (glTF 2.0 UV convention uses top-left origin -> flipY = false)
    const loadTex = (key, file, rx, ry) =>
      new Promise((resolve) => {
        let settled = false;
        const finish = (tex, label) => {
          if (settled) return;
          settled = true;
          tex.encoding = THREE.sRGBEncoding;
          tex.flipY = false;
          tex.needsUpdate = true;
          this.textures[key] = tex;
          tick(label);
          resolve(tex);
        };
        const timer = setTimeout(() => {
          finish(this._createFallbackTexture(key, rx, ry), `Prepared texture: ${key}`);
        }, 2500);

        texLoader.load(
          `${this.basePath}/textures/${file}`,
          (tex) => {
            clearTimeout(timer);
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            tex.repeat.set(rx, ry);
            const isFaceSprite = key === 'face' || key.startsWith('face_');
            if (isFaceSprite) {
              tex.magFilter = THREE.NearestFilter;
              tex.minFilter = THREE.NearestFilter;
              tex.generateMipmaps = false;
            } else {
              tex.magFilter = THREE.NearestFilter;
              tex.minFilter = THREE.LinearMipmapLinearFilter;
              tex.generateMipmaps = true;
              tex.anisotropy = Math.max(1, maxAnisotropy);
            }
            finish(tex, `Loaded texture: ${file}`);
          },
          undefined,
          () => {
            clearTimeout(timer);
            finish(this._createFallbackTexture(key, rx, ry), `Prepared texture: ${key}`);
          }
        );
      });

    await Promise.all(texFiles.map(([k, f, rx, ry]) => loadTex(k, f, rx, ry)));

    // 2. Load .GLB 3D Models via GLTFLoader
    const loadGLB = (file) =>
      new Promise((resolve) => {
        if (!gltfLoader) {
          tick(`Fallback 3D mesh: ${file}`);
          resolve(null);
          return;
        }
        let settled = false;
        const finish = (sceneObj, label) => {
          if (settled) return;
          settled = true;
          if (sceneObj) this.glbModels[file] = sceneObj;
          tick(label);
          resolve(sceneObj);
        };
        const timer = setTimeout(() => finish(null, `Prepared 3D model: ${file}`), 5500);

        gltfLoader.load(
          `${this.basePath}/models/${file}`,
          (gltf) => {
            clearTimeout(timer);
            finish(gltf.scene, `Loaded 3D model: ${file}`);
          },
          undefined,
          () => {
            clearTimeout(timer);
            finish(null, `Fallback 3D model: ${file}`);
          }
        );
      });

    await Promise.all(glbFiles.map((file) => loadGLB(file)));

    // 3. Pre-fetch WAV Audio buffers
    await Promise.all(
      Object.entries(soundFiles).map(async ([key, file]) => {
        try {
          const controller = new AbortController();
          const tId = setTimeout(() => controller.abort(), 2500);
          const resp = await fetch(`${this.basePath}/audio/${file}`, { signal: controller.signal });
          clearTimeout(tId);
          if (resp.ok) {
            const buf = await resp.arrayBuffer();
            this.rawAudioData[key] = buf;
            if (this.audioCtx) {
              this.audioBuffers[key] = await this.audioCtx.decodeAudioData(buf.slice(0));
            }
          }
        } catch (e) {}
        tick(`Loaded audio: ${file}`);
      })
    );

    // 4. Load Garage Config JSON
    try {
      const controller = new AbortController();
      const tId = setTimeout(() => controller.abort(), 2500);
      const resp = await fetch(`${this.basePath}/models/garage_config.json`, { signal: controller.signal });
      clearTimeout(tId);
      if (resp.ok) this.garageConfig = await resp.json();
    } catch (e) {}

    if (!this.garageConfig) {
      this.garageConfig = this._defaultGarageConfig();
    }
    tick('Loaded 3D Garage Configuration');
  }

  cloneGLB(filename) {
    const src = this.glbModels[filename];
    return src ? src.clone(true) : null;
  }

  getGLBGeometry(filename, nodeName = null) {
    const src = this.glbModels[filename];
    if (!src) return null;
    if (nodeName) {
      const target = src.getObjectByName(nodeName);
      if (target && target.isMesh && target.geometry) return target.geometry;
    }
    let found = null;
    src.traverse((child) => {
      if (!found && child.isMesh && child.geometry) found = child.geometry;
    });
    return found;
  }

  async playSound(name) {
    if (this.muted) return;
    this._ensureAudioContext();
    if (!this.audioBuffers[name] && this.rawAudioData[name] && this.audioCtx) {
      try {
        this.audioBuffers[name] = await this.audioCtx.decodeAudioData(this.rawAudioData[name].slice(0));
      } catch (e) {}
    }
    const buffer = this.audioBuffers[name];
    if (buffer && this.audioCtx) {
      try {
        const src = this.audioCtx.createBufferSource();
        const gain = this.audioCtx.createGain();
        gain.gain.value = 0.45 * this.masterVolume;
        src.buffer = buffer;
        src.connect(gain);
        gain.connect(this.audioCtx.destination);
        src.start(0);
      } catch (e) {}
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  setVolume(v) {
    this.masterVolume = Math.max(0, Math.min(1, v));
  }

  _createFallbackTexture(key, rx, ry) {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    if (key === 'floor') {
      ctx.fillStyle = '#383e48';
      ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = '#48505c';
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          if ((x + y) % 2 === 0) ctx.fillRect(x * 32, y * 32, 32, 32);
          ctx.beginPath();
          ctx.arc(x * 32 + 16, y * 32 + 16, 7, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (key === 'face' || key.startsWith('face_')) {
      ctx.clearRect(0, 0, 128, 128);
      ctx.fillStyle = '#18181b';
      ctx.fillRect(38, 42, 10, 14);
      ctx.fillRect(80, 42, 10, 14);
      ctx.beginPath();
      ctx.arc(64, 68, 22, 0.2, Math.PI - 0.2);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#18181b';
      ctx.stroke();
    } else if (key === 'rust') {
      ctx.fillStyle = '#8c4a32';
      ctx.fillRect(0, 0, 128, 128);
    } else {
      ctx.fillStyle = '#dadde2';
      ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = '#eef1f6';
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          ctx.beginPath();
          ctx.arc(x * 32 + 16, y * 32 + 16, 8, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.flipY = false;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(rx, ry);
    return tex;
  }

  _defaultGarageConfig() {
    return {
      models: {
        garage: 'garage.glb',
        player: 'player.glb',
        liftRails: 'lift_rails.glb',
        upgradeTerminal: 'upgrade_terminal.glb',
        garageSign: 'garage_sign.glb',
        sparkParticle: 'spark_particle.glb',
        toolChest: 'prop_tool_chest.glb',
        airCompressor: 'prop_air_compressor.glb',
        tireRack: 'prop_tire_rack.glb',
        oilDrums: 'prop_oil_drums.glb',
        smokePuff: 'smoke_puff.glb',
        cityDiner: 'city_diner.glb',
        cityPatioSet: 'city_patio_set.glb',
        cityCafeChair: 'city_cafe_chair.glb',
        cityParkBench: 'city_park_bench.glb',
        cityHouse: 'city_house.glb',
        cityTower: 'city_tower.glb',
        cityFerrisWheel: 'city_ferris_wheel.glb',
        cityFountain: 'city_fountain.glb',
        cityStreetlamp: 'city_streetlamp.glb',
        cityTree: 'city_tree.glb',
        cityGrassTuft: 'city_grass_tuft.glb',
        cityFlower: 'city_flower.glb',
        cityForestPine: 'city_forest_pine.glb',
        cityForestOak: 'city_forest_oak.glb',
        cityCloud: 'city_cloud.glb',
        cityCelestial: 'city_celestial.glb',
        trafficSedan: 'traffic_sedan.glb',
        trafficTaxi: 'traffic_taxi.glb',
        trafficSport: 'traffic_sport.glb',
        trafficTruck: 'traffic_truck.glb'
      },
      vehicles: [
        { id: 'sedan', name: 'Metro Block Sedan', tier: 1, reward: 280, color: '#ef4444', file: 'car_sedan.glb' },
        { id: 'hatch', name: 'Turbo Brick Hatch', tier: 1, reward: 360, color: '#3b82f6', file: 'car_hatch.glb' },
        { id: 'truck', name: 'Titan 4x4 Pickup', tier: 2, reward: 580, color: '#22c55e', file: 'car_truck.glb' },
        { id: 'super', name: 'Apex V12 Supercar', tier: 3, reward: 980, color: '#f59e0b', file: 'car_super.glb' }
      ],
      pads: [
        { id: 'wrench_upg', name: 'Titanium Impact Wrench', baseCost: 150, scale: 1.65, max: 10, x: -13, z: 5, color: '#f59e0b' },
        { id: 'ai_mech', name: 'Hire Worker', baseCost: 300, scale: 1.85, max: 5, x: -13, z: -1, color: '#38bdf8' },
        { id: 'worker_agility', name: 'Crew Agility & Turbo Tools', baseCost: 350, scale: 1.72, max: 10, x: -13, z: -4, color: '#06b6d4' },
        { id: 'unlock_bay2', name: 'Unlock Repair Bay #2', baseCost: 650, scale: 2.5, max: 1, x: -13, z: -7, color: '#22c55e' },
        { id: 'unlock_bay3', name: 'Unlock Repair Bay #3', baseCost: 1400, scale: 2.5, max: 1, x: -13, z: -13, color: '#a855f7' },
        { id: 'vip_showroom', name: 'VIP Dealership Boost', baseCost: 500, scale: 1.8, max: 8, x: -19, z: -4, color: '#ec4899' }
      ]
    };
  }
}
