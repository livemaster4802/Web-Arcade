/**
 * CityWorld — Surrounding 3D City, Animated Traffic, Ferris Wheel,
 * Restaurant, Homes, Park, Trees, Chairs & Procedural Atmosphere / Day-Night Cycle
 * Compatible with Three.js r128 (sRGBEncoding + ACESFilmicToneMapping)
 */
class CityWorld {
  constructor(game) {
    this.game = game;
    this.scene = game.scene;
    this.root = new THREE.Group();
    this.root.name = 'CityWorldRoot';

    // Day/night cycle state: timeOfDay in [0, 24), starts at 10.2 (bright morning)
    this.timeOfDay = 10.2;
    this.cycleMode = 'AUTO'; // AUTO | DAWN | DAY | SUNSET | NIGHT
    this.dayDurationSec = 1440; // Full 24h cycle = 24 minutes (12 min day + 12 min night)

    // Dynamic animation references
    this.trafficCars = [];
    this.clouds = [];
    this.ferrisWheel = null;
    this.seats = [];
    this.seatedNpcs = [];
    this.walkingPeds = [];
    this.fountainAnim = null;
    this.windUniform = { value: 0 };
    this.skyUniforms = null;
    this.skyGroup = null;
    this.sunMesh = null;
    this.moonMesh = null;
    this.starPoints = null;
    this.starMat = null;

    // Materials whose emissive/color brightness tracks nightFactor
    this.nightMaterials = {
      windows: [],
      lamps: [],
      neonSigns: [],
      ferrisBulbs: [],
      headlights: [],
      taillights: [],
      beaconLights: []
    };

    // Reusable colors/vectors (zero GC inside update loop)
    this._c1 = new THREE.Color();
    this._c2 = new THREE.Color();
    this._cZenith = new THREE.Color();
    this._cMid = new THREE.Color();
    this._cHorizon = new THREE.Color();
    this._cSunColor = new THREE.Color();
    this._cHemiSky = new THREE.Color();
    this._cHemiGnd = new THREE.Color();
    this._sunDir = new THREE.Vector3();
    this._moonDir = new THREE.Vector3();
    this._lightDir = new THREE.Vector3();
    this._lsUp = new THREE.Vector3();
    this._lsRight = new THREE.Vector3();
    this._lsWorldUp = new THREE.Vector3(0, 1, 0);
    this._shadowTarget = new THREE.Vector3();
    this._camPos = new THREE.Vector3();
    this._camFwd = new THREE.Vector3();
    this._frustum = new THREE.Frustum();
    this._projScreenMatrix = new THREE.Matrix4();
    this._tmpSphere = new THREE.Sphere();
    this._hasFrustum = false;
    this._cullChunks = [];
    this._cullFrame = 0;
    this._sunSin = 0.6;
    this._lampHaloGroup = null;

    // Shared unit BoxGeometry reused across static city boxes to cut GPU buffer memory & draw setup
    this._unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    // Pre-allocated linear-space sky/lighting palette (zero per-frame GC inside _updateAtmosphere)
    this._pal = {
      dayZenith: this._srgbColor('#1d4ed8'),
      dayMid: this._srgbColor('#38bdf8'),
      dayHorizon: this._srgbColor('#bae6fd'),
      nightZenith: this._srgbColor('#030712'),
      nightMid: this._srgbColor('#0b132b'),
      nightHorizon: this._srgbColor('#172554'),
      twiZenith: this._srgbColor('#312e81'),
      twiMid: this._srgbColor('#f97316'),
      twiHorizon: this._srgbColor('#fbbf24'),
      sunGlowDay: this._srgbColor('#fef08a'),
      sunGlowTwi: this._srgbColor('#fb923c'),
      cloudDay: this._srgbColor('#ffffff'),
      cloudTwi: this._srgbColor('#fdba74'),
      cloudNight: this._srgbColor('#1e293b'),
      sunDay: this._srgbColor('#fff7e6'),
      sunTwi: this._srgbColor('#fb923c'),
      moonSilver: this._srgbColor('#93c5fd'),
      hemiSkyNight: this._srgbColor('#1e3a8a'),
      hemiSkyDay: this._srgbColor('#dbeafe'),
      hemiSkyTwi: this._srgbColor('#fdba74'),
      hemiGndNight: this._srgbColor('#0f172a'),
      hemiGndDay: this._srgbColor('#334155')
    };

    this._lastTimeLabel = '';
  }

  _srgbColor(hex) {
    const c = new THREE.Color(hex);
    if (typeof c.convertSRGBToLinear === 'function') c.convertSRGBToLinear();
    return c;
  }

  _makeLambert(hex, extra = {}) {
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff, ...extra });
    m.color.copy(this._srgbColor(hex));
    return m;
  }

  _makeBasic(hex, extra = {}) {
    const m = new THREE.MeshBasicMaterial({ color: 0xffffff, ...extra });
    m.color.copy(this._srgbColor(hex));
    return m;
  }

  _applyWindSway(mat, amp = 0.14, freq = 2.0, baseY = 0.0) {
    const windTime = this.windUniform;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = windTime;
      shader.uniforms.uWindAmp = { value: amp };
      shader.uniforms.uWindFreq = { value: freq };
      shader.uniforms.uWindBaseY = { value: baseY };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uWindTime;
          uniform float uWindAmp;
          uniform float uWindFreq;
          uniform float uWindBaseY;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float wH = max(0.0, position.y - uWindBaseY);
          #ifdef USE_INSTANCING
            vec2 wXZ = instanceMatrix[3].xz;
          #else
            vec2 wXZ = vec2(0.0);
          #endif
          float wPhase = uWindTime * uWindFreq + wXZ.x * 0.13 + wXZ.y * 0.11;
          float wGust = sin(wPhase) * 0.72 + sin(wPhase * 1.9 + 1.3) * 0.28;
          transformed.x += wGust * uWindAmp * wH;
          transformed.z += cos(wPhase * 0.85 + 0.7) * uWindAmp * 0.52 * wH;`
        );
    };
    mat.customProgramCacheKey = () => `city_wind_${amp}_${freq}_${baseY}`;
    return mat;
  }

  _createCanvasTex(w, h, drawFn, repeatX = 1, repeatY = 1) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    drawFn(ctx, w, h);
    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.wrapT = repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = this.game._getEffectiveAnisotropy ? this.game._getEffectiveAnisotropy() : 4;
    tex.needsUpdate = true;
    return tex;
  }

  _addBox(parent, w, h, d, mat, x, y, z, castShadow = false, receiveShadow = true) {
    const mesh = new THREE.Mesh(this._unitBoxGeo, mat);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    parent.add(mesh);
    return mesh;
  }

  _registerCullChunk(obj, cx, cy, cz, radius, maxDist = 240, keepForShadow = false) {
    this._cullChunks.push({
      obj,
      sphere: new THREE.Sphere(new THREE.Vector3(cx, cy, cz), radius),
      maxDistSq: maxDist * maxDist,
      keepForShadow
    });
  }

  build() {
    this._buildAtmosphereAndSky();
    this._buildTerrainAndRoads();
    this._buildRestaurant();
    this._buildHomes();
    this._buildCityBuildings();
    this._buildFerrisWheel();
    this._buildParkAndChairs();
    this._buildFountainWater();
    this._buildSeatedNPCs();
    this._buildTreesAndStreetlamps();
    this._buildGrassAndFlowers();
    this._buildBoundaryForest();
    this._buildBoundaryFog();
    this._buildWalkingPedestrians();
    this._buildTrafficCars();

    this.scene.add(this.root);
    // Apply initial atmosphere & shadow frustum immediately
    this.update(0, 0);
    this.syncCameraAndShadows();
  }

  /* =========================================================
     1. PROCEDURAL ATMOSPHERE, SKY DOME, SUN, MOON, STARS & CLOUDS
     ========================================================= */
  _buildAtmosphereAndSky() {
    this.skyGroup = new THREE.Group();
    this.skyGroup.name = 'SkyAtmosphereGroup';

    // Custom atmospheric scattering sky dome shader
    this.skyUniforms = {
      uZenithColor: { value: this._srgbColor('#1d4ed8') },
      uMidColor: { value: this._srgbColor('#38bdf8') },
      uHorizonColor: { value: this._srgbColor('#bae6fd') },
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4).normalize() },
      uSunGlowColor: { value: this._srgbColor('#fde68a') },
      uSunGlowStrength: { value: 0.55 }
    };

    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uZenithColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunGlowColor;
        uniform float uSunGlowStrength;
        varying vec3 vWorldDir;
        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
          col = mix(col, uZenithColor, smoothstep(0.22, 0.88, h));

          // Solar horizon scattering & atmospheric halo
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 7.0) * 0.42 + pow(sunDot, 48.0) * 0.55;
          float horizonBand = exp(-abs(dir.y) * 5.0) * pow(sunDot, 2.5) * 0.45;
          col += uSunGlowColor * (halo + horizonBand) * uSunGlowStrength;

          gl_FragColor = vec4(col, 1.0);
        }
      `
    });

    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(320, 28, 18), skyMat);
    skyDome.renderOrder = -10;
    this.skyGroup.add(skyDome);

    // 950 Twinkling Stars across upper celestial dome
    const starCount = 950;
    const starPos = new Float32Array(starCount * 3);
    const starCols = new Float32Array(starCount * 3);
    const starPalette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xbfdbfe),
      new THREE.Color(0xfef3c7),
      new THREE.Color(0xe0f2fe),
      new THREE.Color(0xfde68a)
    ];
    for (let i = 0; i < starCount; i++) {
      const u = Math.random();
      const v = Math.random();
      const theta = u * Math.PI * 2;
      // Concentrate stars above horizon (y > 0.06)
      const phi = Math.acos(0.08 + v * 0.92);
      const r = 290;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const sc = starPalette[i % starPalette.length];
      const bright = 0.65 + Math.random() * 0.35;
      starCols[i * 3] = sc.r * bright;
      starCols[i * 3 + 1] = sc.g * bright;
      starCols[i * 3 + 2] = sc.b * bright;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCols, 3));

    const starSpriteTex = this._createCanvasTex(64, 64, (ctx, w, h) => {
      const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.28, 'rgba(255,255,255,0.85)');
      g.addColorStop(0.65, 'rgba(200,225,255,0.22)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    this.starMat = new THREE.PointsMaterial({
      size: 3.4,
      map: starSpriteTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false
    });
    this.starPoints = new THREE.Points(starGeo, this.starMat);
    this.starPoints.renderOrder = -8;
    this.skyGroup.add(this.starPoints);

    // Sun Disc + Radial Corona Sprite
    const sunHaloTex = this._createCanvasTex(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
      g.addColorStop(0, 'rgba(255,253,235,1)');
      g.addColorStop(0.26, 'rgba(254,240,138,0.95)');
      g.addColorStop(0.52, 'rgba(251,146,60,0.42)');
      g.addColorStop(1, 'rgba(251,146,60,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    this.sunMesh = new THREE.Group();
    const sunCore = new THREE.Mesh(
      new THREE.SphereGeometry(9.5, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xfffbeb, fog: false })
    );
    const sunSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: sunHaloTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      })
    );
    sunSprite.scale.set(58, 58, 1);
    this.sunMesh.add(sunCore, sunSprite);
    this.skyGroup.add(this.sunMesh);

    // Cratered Moon Disc + Soft Silver-Blue Halo
    const moonTex = this._createCanvasTex(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(0, 0, w, h);
      const craters = [
        [36, 42, 16, '#cbd5e1'], [78, 34, 12, '#94a3b8'],
        [62, 74, 20, '#cbd5e1'], [96, 82, 10, '#94a3b8'],
        [28, 86, 11, '#94a3b8'], [54, 24, 8, '#cbd5e1'],
        [88, 56, 13, '#cbd5e1']
      ];
      craters.forEach(([cx, cy, cr, col]) => {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(cx, cy, cr, 0, Math.PI * 2);
        ctx.fill();
      });
    });
    const moonHaloTex = this._createCanvasTex(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
      g.addColorStop(0, 'rgba(224,242,254,0.85)');
      g.addColorStop(0.35, 'rgba(147,197,253,0.32)');
      g.addColorStop(1, 'rgba(147,197,253,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    this.moonMesh = new THREE.Group();
    const moonCore = new THREE.Mesh(
      new THREE.SphereGeometry(8.2, 18, 14),
      new THREE.MeshBasicMaterial({ map: moonTex, fog: false })
    );
    const moonSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: moonHaloTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      })
    );
    moonSprite.scale.set(44, 44, 1);
    this.moonMesh.add(moonCore, moonSprite);
    this.skyGroup.add(this.moonMesh);

    // High-altitude Stylized Drifting Clouds
    this.cloudMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      fog: true
    });
    const cloudPuffGeo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 18; i++) {
      const cg = new THREE.Group();
      const puffs = 3 + (i % 3);
      for (let p = 0; p < puffs; p++) {
        const m = new THREE.Mesh(cloudPuffGeo, this.cloudMat);
        const w = 10 + (p === 1 ? 8 : 2) + (i % 4) * 2;
        const h = 2.8 + (p === 1 ? 1.8 : 0.4);
        const d = 6 + (i % 3) * 2.5;
        m.scale.set(w, h, d);
        m.position.set((p - 1) * 7.5, p === 1 ? 1.4 : 0, ((p % 2) - 0.5) * 3.5);
        cg.add(m);
      }
      cg.position.set(
        -190 + (i * 23) % 380,
        66 + (i % 5) * 6.5,
        -170 + ((i * 59) % 340)
      );
      cg.userData = { speed: 1.4 + (i % 4) * 0.45 };
      this.clouds.push(cg);
      this.skyGroup.add(cg);
    }

    this.scene.add(this.skyGroup);
  }

  /* =========================================================
     2. CITY TERRAIN, AVENUES, SIDEWALKS, CROSSWALKS & PLAZAS
     ========================================================= */
  _buildTerrainAndRoads() {
    const g = new THREE.Group();
    g.name = 'CityTerrainAndRoads';

    // Expansive green city & suburban horizon ground plane
    const grassTex = this._createCanvasTex(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#3f8f47';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 180; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(15,60,25,0.09)';
        ctx.fillRect((i * 37) % w, (i * 53) % h, 6, 6);
      }
    }, 34, 34);
    const grassMat = new THREE.MeshLambertMaterial({ map: grassTex });
    this._addBox(g, 420, 0.4, 420, grassMat, 0, -0.38, 10, false, true);

    // Asphalt city avenue material
    const asphaltTex = this._createCanvasTex(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#2b3240';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 140; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.08)';
        ctx.fillRect((i * 29) % w, (i * 41) % h, 4, 4);
      }
    }, 18, 18);
    const roadMat = new THREE.MeshLambertMaterial({ map: asphaltTex });

    // Concrete sidewalk paving
    const sidewalkTex = this._createCanvasTex(128, 128, (ctx, w, h) => {
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
      ctx.lineWidth = 3;
      ctx.strokeRect(1, 1, w - 2, h - 2);
      ctx.beginPath();
      ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h);
      ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2);
      ctx.stroke();
    }, 24, 24);
    const sidewalkMat = new THREE.MeshLambertMaterial({ map: sidewalkTex });

    // Paved urban aprons around each block (slightly raised curb look)
    const yellowLineMat = this._makeBasic('#facc15', { polygonOffset: true, polygonOffsetFactor: -1 });
    const whiteLineMat = this._makeBasic('#f8fafc', { polygonOffset: true, polygonOffsetFactor: -1 });

    // --- 4 Major Connecting City Avenues ---
    // 1. Main South Boulevard (Z = 36, width 14m, X = -140..140)
    this._addBox(g, 280, 0.16, 14, roadMat, 0, -0.14, 36, false, true);
    // 2. North Cross Avenue (Z = -38, width 14m, X = -140..140)
    this._addBox(g, 280, 0.16, 14, roadMat, 0, -0.14, -38, false, true);
    // 3. South Waterfront / Park Avenue (Z = 94, width 14m, X = -140..140)
    this._addBox(g, 280, 0.16, 14, roadMat, 0, -0.14, 94, false, true);
    // 4. West Avenue (X = -46, width 14m, Z = -120..120)
    this._addBox(g, 14, 0.17, 240, roadMat, -46, -0.135, 10, false, true);
    // 5. East Avenue (X = 40, width 14m, Z = -120..120)
    this._addBox(g, 14, 0.17, 240, roadMat, 40, -0.135, 10, false, true);
    // 6. Far East Boulevard past Ferris wheel (X = 112, width 14m)
    this._addBox(g, 14, 0.17, 240, roadMat, 112, -0.135, 10, false, true);
    // 7. Far West Residential Avenue (X = -112, width 14m)
    this._addBox(g, 14, 0.17, 240, roadMat, -112, -0.135, 10, false, true);

    // Garage forecourt driveway connection smoothly meeting Main South Boulevard (Z = 15..29)
    this._addBox(g, 52, 0.16, 16, roadMat, -3, -0.14, 22, false, true);

    // Sidewalks flanking Main Boulevard, East/West Avenues & City Blocks
    const sidewalks = [
      // Garage front left/right sidewalk aprons (leaving bay driveway open)
      [-32.5, 19, 13, 20],
      [26.5, 19, 13, 20],
      // South-Central block (Restaurant & Park: X=-37..31, Z=44..86)
      [-3, 65, 68, 42],
      // East Ferris Wheel & Boardwalk Plaza (X=49..103, Z=44..86)
      [76, 65, 54, 42],
      // East Downtown Skyline block (X=49..103, Z=-29..27)
      [76, -1, 54, 56],
      // North Downtown block (X=-37..31, Z=-92..-47)
      [-3, -69.5, 68, 45]
    ];
    sidewalks.forEach(([sx, sz, sw, sd]) => {
      this._addBox(g, sw, 0.22, sd, sidewalkMat, sx, -0.11, sz, false, true);
    });

    // Dashed yellow center road dividers along East-West avenues
    [36, -38, 94].forEach((rz) => {
      for (let x = -126; x <= 126; x += 8) {
        if (Math.abs(x - (-46)) < 8 || Math.abs(x - 40) < 8 || Math.abs(x - 112) < 8 || Math.abs(x - (-112)) < 8) continue;
        this._addBox(g, 3.8, 0.02, 0.28, yellowLineMat, x, -0.05, rz, false, false);
      }
    });
    // Dashed yellow center road dividers along North-South avenues
    [-46, 40, 112, -112].forEach((rx) => {
      for (let z = -104; z <= 116; z += 8) {
        if (Math.abs(z - 36) < 8 || Math.abs(z - (-38)) < 8 || Math.abs(z - 94) < 8) continue;
        this._addBox(g, 0.28, 0.02, 3.8, yellowLineMat, rx, -0.045, z, false, false);
      }
    });

    // Crisp zebra crosswalks connecting the Garage -> Restaurant & Park & Ferris Wheel
    const addCrosswalkNS = (cx, cz) => {
      for (let ox = -4.2; ox <= 4.2; ox += 1.4) {
        this._addBox(g, 0.65, 0.02, 11.2, whiteLineMat, cx + ox, -0.045, cz, false, false);
      }
    };
    const addCrosswalkEW = (cx, cz) => {
      for (let oz = -4.2; oz <= 4.2; oz += 1.4) {
        this._addBox(g, 11.2, 0.02, 0.65, whiteLineMat, cx, -0.045, cz + oz, false, false);
      }
    };
    addCrosswalkNS(-12, 36);
    addCrosswalkNS(18, 36);
    addCrosswalkEW(40, 56);
    addCrosswalkEW(-46, 56);
    addCrosswalkEW(40, 18);

    this.game._freezeStatic(g);
    this.root.add(g);
  }

  /* =========================================================
     3. CITY DINER / RESTAURANT WITH PATIO TABLES & CHAIRS
     ========================================================= */
  _buildRestaurant() {
    const rest = new THREE.Group();
    rest.name = 'CityDinerRestaurant';
    // Located across Main Boulevard at X = -14, Z = 60, facing North (-Z) toward Garage
    rest.position.set(-14, 0, 62);

    const wallCream = this._makeLambert('#f1e6d2');
    const brickWarm = this._makeLambert('#9a3412');
    const trimDark = this._makeLambert('#1e293b');
    const roofDark = this._makeLambert('#334155');
    const awningRed = this._makeLambert('#dc2626');
    const awningWhite = this._makeLambert('#f8fafc');
    const chromeMat = this._makeLambert('#cbd5e1');

    // Warm interior glowing restaurant window material (ramps up at night)
    const dinerWinMat = new THREE.MeshLambertMaterial({
      color: this._srgbColor('#7dd3fc'),
      emissive: this._srgbColor('#fbbf24'),
      emissiveIntensity: 0.25
    });
    this.nightMaterials.windows.push({ mat: dinerWinMat, dayEmissive: 0.18, nightEmissive: 1.15 });

    // Main diner building footprint: 22m wide x 7.2m high x 14m deep
    this._addBox(rest, 22, 2.2, 14, brickWarm, 0, 1.1, 0, true, true);
    this._addBox(rest, 22.2, 4.4, 14.2, wallCream, 0, 4.4, 0, true, true);
    this._addBox(rest, 23.0, 0.75, 15.0, trimDark, 0, 6.95, 0, true, true);
    this._addBox(rest, 21.4, 0.4, 13.4, roofDark, 0, 7.45, 0, true, true);

    // Rooftop kitchen exhaust hood & HVAC units
    this._addBox(rest, 3.2, 1.4, 2.6, chromeMat, -5.5, 8.2, 2.2, true, true);
    this._addBox(rest, 2.4, 1.0, 2.2, trimDark, 6.0, 8.0, 1.8, true, true);

    // Panoramic front dining glass windows (facing -Z toward the Main Boulevard!)
    [-6.6, 6.6].forEach((wx) => {
      this._addBox(rest, 6.2, 3.2, 0.25, trimDark, wx, 3.5, -7.08, false, false);
      this._addBox(rest, 5.7, 2.75, 0.3, dinerWinMat, wx, 3.5, -7.12, false, false);
    });
    // Side dining windows
    [-11.1, 11.1].forEach((sx) => {
      this._addBox(rest, 0.26, 2.9, 6.8, trimDark, sx, 3.5, -1.0, false, false);
      this._addBox(rest, 0.3, 2.5, 6.3, dinerWinMat, sx, 3.5, -1.0, false, false);
    });

    // Double glass entrance vestibule
    this._addBox(rest, 3.8, 3.6, 0.45, trimDark, 0, 1.8, -7.15, false, false);
    this._addBox(rest, 3.2, 3.1, 0.5, dinerWinMat, 0, 1.65, -7.18, false, false);
    this._addBox(rest, 0.14, 3.1, 0.56, chromeMat, 0, 1.65, -7.2, false, false);

    // Striped Red & White Cantilevered Diner Awning across front facade
    for (let i = 0; i < 11; i++) {
      const ax = -10.0 + i * 2.0;
      const stripe = this._addBox(rest, 2.02, 0.28, 3.1, i % 2 === 0 ? awningRed : awningWhite, ax, 5.25, -8.45, true, true);
      stripe.rotation.x = -0.24;
    }

    // Glowing Rooftop Marquee Sign ("SUNSET DINER & GRILL")
    const dinerSignTex = this._createCanvasTex(512, 128, (ctx, w, h) => {
      ctx.fillStyle = '#140b18';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = 8;
      ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.fillStyle = '#fef08a';
      ctx.font = '800 44px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('SUNSET DINER', w / 2, 62);
      ctx.fillStyle = '#38bdf8';
      ctx.font = '700 22px sans-serif';
      ctx.fillText('BURGERS · COFFEE · 24H GRILL', w / 2, 100);
    });
    const dinerSignMat = new THREE.MeshBasicMaterial({ map: dinerSignTex });
    this._addBox(rest, 13.8, 3.1, 0.55, trimDark, 0, 8.95, -6.5, true, false);
    const signFace = new THREE.Mesh(new THREE.PlaneGeometry(13.2, 2.7), dinerSignMat);
    signFace.position.set(0, 8.95, -6.82);
    signFace.rotation.y = Math.PI; // faces -Z toward garage!
    rest.add(signFace);

    // Outdoor Dining Patio Terrace in front of restaurant (Z = -13..-8) with Tables, Chairs & Umbrellas!
    const patioFloor = this._makeLambert('#b45309');
    this._addBox(rest, 23.0, 0.14, 7.6, patioFloor, 0, 0.07, -11.2, false, true);
    // Low wrought-iron patio rail posts
    for (let rx = -11; rx <= 11; rx += 3.66) {
      if (Math.abs(rx) < 2.2) continue; // leave walkway entrance open
      this._addBox(rest, 0.14, 0.95, 0.14, trimDark, rx, 0.55, -14.8, false, true);
    }
    this._addBox(rest, 8.8, 0.1, 0.12, trimDark, -6.6, 0.96, -14.8, false, true);
    this._addBox(rest, 8.8, 0.1, 0.12, trimDark, 6.6, 0.96, -14.8, false, true);

    // 4 Patio Dining Sets (Round Cafe Table + 4 Cafe Chairs + Striped Umbrella)
    const tableTopMat = this._makeLambert('#f8fafc');
    const chairWoodMat = this._makeLambert('#d97706');
    const umbColors = ['#ef4444', '#0ea5e9', '#f59e0b', '#10b981'];
    [-8.2, -4.1, 4.1, 8.2].forEach((tx, idx) => {
      const tz = -11.6;
      // Table pedestal & round top
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.05, 8), trimDark);
      pole.position.set(tx, 0.62, tz);
      rest.add(pole);
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.08, 12), tableTopMat);
      top.position.set(tx, 1.15, tz);
      top.castShadow = true;
      rest.add(top);

      // Sun Umbrella
      const umbPole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.3, 6), chromeMat);
      umbPole.position.set(tx, 2.25, tz);
      rest.add(umbPole);
      const umbTop = new THREE.Mesh(new THREE.ConeGeometry(1.55, 0.65, 8), this._makeLambert(umbColors[idx]));
      umbTop.position.set(tx, 3.45, tz);
      umbTop.castShadow = true;
      rest.add(umbTop);

      // 4 Chairs placed around each table (registered as sit-able Sunset Diner seats)
      [[0, -1.25, 0], [0, 1.25, Math.PI], [-1.25, 0, Math.PI / 2], [1.25, 0, -Math.PI / 2]].forEach(([ox, oz, ry], cIdx) => {
        const ch = this._createCafeChair(chairWoodMat, trimDark);
        ch.position.set(tx + ox, 0.14, tz + oz);
        ch.rotation.y = ry;
        rest.add(ch);

        this.seats.push({
          id: `diner_t${idx}_c${cIdx}`,
          label: 'Sunset Diner Chair',
          zone: 'diner',
          x: -14 + tx + ox,
          y: 0.14,
          seatY: 0.70,
          z: 62 + tz + oz,
          yaw: ry,
          occupiedByNpc: false
        });
      });
    });

    this.game._freezeStatic(rest);
    this.root.add(rest);
    this._registerCullChunk(rest, -14, 5, 58, 22, 230, true);
    // Solid collider for restaurant building so player walks cleanly around patio & walls
    this.game._addColliderBox(-25.2, -2.8, 0, 8.0, 54.8, 69.2, 'CityRestaurant');
  }

  _createCafeChair(seatMat, frameMat) {
    const ch = new THREE.Group();
    // Seat cushion/wood
    this._addBox(ch, 0.56, 0.07, 0.54, seatMat, 0, 0.56, 0, false, true);
    // Backrest panel
    this._addBox(ch, 0.54, 0.48, 0.06, seatMat, 0, 0.86, -0.24, false, true);
    // 4 slender steel legs
    [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]].forEach(([lx, lz]) => {
      this._addBox(ch, 0.055, 0.56, 0.055, frameMat, lx, 0.28, lz, false, false);
    });
    return ch;
  }

  _createParkBench(woodMat, ironMat) {
    const b = new THREE.Group();
    // 2 horizontal wooden seat slats
    this._addBox(b, 2.3, 0.07, 0.24, woodMat, 0, 0.58, 0.14, true, true);
    this._addBox(b, 2.3, 0.07, 0.24, woodMat, 0, 0.58, -0.14, true, true);
    // 2 angled wooden backrest slats
    const back1 = this._addBox(b, 2.3, 0.18, 0.06, woodMat, 0, 0.92, -0.32, true, true);
    back1.rotation.x = -0.18;
    const back2 = this._addBox(b, 2.3, 0.18, 0.06, woodMat, 0, 1.15, -0.36, true, true);
    back2.rotation.x = -0.18;
    // Wrought-iron end frames & armrests
    [-0.98, 0.98].forEach((fx) => {
      this._addBox(b, 0.08, 0.58, 0.08, ironMat, fx, 0.29, 0.22, false, true);
      this._addBox(b, 0.08, 1.12, 0.08, ironMat, fx, 0.56, -0.28, false, true);
      this._addBox(b, 0.09, 0.07, 0.62, ironMat, fx, 0.78, -0.02, false, true);
    });
    return b;
  }

  /* =========================================================
     4. NEIGHBORHOOD HOMES (COZY GABLED HOUSES WITH LIT WINDOWS)
     ========================================================= */
  _buildHomes() {
    const homesGroup = new THREE.Group();
    homesGroup.name = 'ResidentialHomes';

    const homeSpecs = [
      { x: -72, z: 58, rotY: Math.PI / 2, wall: '#fef3c7', roof: '#b91c1c', trim: '#ffffff', door: '#7c2d12', w: 13, d: 11, h: 6.2 },
      { x: -72, z: 78, rotY: Math.PI / 2, wall: '#dcfce7', roof: '#334155', trim: '#f8fafc', door: '#1e3a8a', w: 12.5, d: 10.5, h: 6.0 },
      { x: -72, z: 10, rotY: Math.PI / 2, wall: '#e0f2fe', roof: '#9a3412', trim: '#ffffff', door: '#b45309', w: 13.5, d: 11, h: 6.5 },
      { x: -72, z: -12, rotY: Math.PI / 2, wall: '#fce7f3', roof: '#475569', trim: '#ffffff', door: '#0f766e', w: 12.5, d: 10.5, h: 6.0 },
      { x: -94, z: 58, rotY: -Math.PI / 2, wall: '#ffedd5', roof: '#7f1d1d', trim: '#f8fafc', door: '#1e293b', w: 13, d: 11, h: 6.2 },
      { x: -94, z: 10, rotY: -Math.PI / 2, wall: '#ede9fe', roof: '#1e293b', trim: '#ffffff', door: '#9a3412', w: 13, d: 11, h: 6.2 },
      { x: -72, z: -64, rotY: 0, wall: '#fef9c3', roof: '#991b1b', trim: '#ffffff', door: '#1e3a8a', w: 14, d: 11, h: 6.4 },
      { x: -94, z: -64, rotY: 0, wall: '#d1fae5', roof: '#334155', trim: '#ffffff', door: '#7c2d12', w: 13, d: 11, h: 6.0 }
    ];

    const houseWinMat = new THREE.MeshLambertMaterial({
      color: this._srgbColor('#93c5fd'),
      emissive: this._srgbColor('#fde047'),
      emissiveIntensity: 0.1
    });
    this.nightMaterials.windows.push({ mat: houseWinMat, dayEmissive: 0.08, nightEmissive: 1.05 });

    const porchMat = this._makeLambert('#cbd5e1');
    const chimneyMat = this._makeLambert('#7f1d1d');
    const hedgeMat = this._makeLambert('#15803d');
    const pathMat = this._makeLambert('#94a3b8');

    homeSpecs.forEach((s, idx) => {
      const house = new THREE.Group();
      house.position.set(s.x, 0, s.z);
      house.rotation.y = s.rotY;

      const wallMat = this._makeLambert(s.wall);
      const roofMat = this._makeLambert(s.roof);
      const trimMat = this._makeLambert(s.trim);
      const doorMat = this._makeLambert(s.door);

      // Foundation plinth
      this._addBox(house, s.w + 0.5, 0.55, s.d + 0.5, porchMat, 0, 0.275, 0, true, true);
      // Main 2-story house body
      this._addBox(house, s.w, s.h, s.d, wallMat, 0, 0.55 + s.h * 0.5, 0, true, true);

      // Pitched triangular gable roof (extruded prism via CylinderGeometry(3) or angled roof slabs)
      const roofH = 3.6;
      const slopeLen = Math.hypot(s.d * 0.5 + 0.85, roofH);
      const slopeAng = Math.atan2(roofH, s.d * 0.5 + 0.85);
      const roofFront = this._addBox(house, s.w + 1.1, 0.36, slopeLen, roofMat, 0, 0.55 + s.h + roofH * 0.5 - 0.1, s.d * 0.25 + 0.15, true, true);
      roofFront.rotation.x = slopeAng;
      const roofBack = this._addBox(house, s.w + 1.1, 0.36, slopeLen, roofMat, 0, 0.55 + s.h + roofH * 0.5 - 0.1, -(s.d * 0.25 + 0.15), true, true);
      roofBack.rotation.x = -slopeAng;

      // Gable end-cap triangular filler blocks
      const gableGeo = new THREE.ConeGeometry(s.d * 0.52, roofH, 4);
      gableGeo.rotateY(Math.PI / 4);
      const gableMesh = new THREE.Mesh(gableGeo, wallMat);
      gableMesh.scale.set(s.w / (s.d * 0.72), 0.96, 1.0);
      gableMesh.position.set(0, 0.55 + s.h + roofH * 0.44, 0);
      gableMesh.castShadow = true;
      gableMesh.receiveShadow = true;
      house.add(gableMesh);

      // Brick chimney
      this._addBox(house, 1.35, 3.4, 1.35, chimneyMat, s.w * 0.28, 0.55 + s.h + 2.2, -1.5, true, true);

      // Front porch deck, overhang awning & twin white columns (+Z = front face)
      const fz = s.d * 0.5;
      this._addBox(house, 5.2, 0.45, 2.4, porchMat, 0, 0.225, fz + 1.2, false, true);
      this._addBox(house, 5.4, 0.24, 2.5, roofMat, 0, 3.65, fz + 1.2, true, true);
      this._addBox(house, 0.26, 3.2, 0.26, trimMat, -2.2, 2.0, fz + 2.1, true, true);
      this._addBox(house, 0.26, 3.2, 0.26, trimMat, 2.2, 2.0, fz + 2.1, true, true);

      // Front door & warm porch light
      this._addBox(house, 1.65, 2.85, 0.22, doorMat, 0, 1.85, fz + 0.08, false, true);
      // Ground & second-floor framed windows (front & sides)
      [[-3.8, 2.4], [3.8, 2.4], [-3.8, 5.1], [0, 5.1], [3.8, 5.1]].forEach(([wx, wy]) => {
        this._addBox(house, 2.1, 1.65, 0.16, trimMat, wx, wy, fz + 0.05, false, false);
        this._addBox(house, 1.75, 1.32, 0.20, houseWinMat, wx, wy, fz + 0.08, false, false);
      });

      // Front walkway + decorative garden hedge bushes
      this._addBox(house, 2.4, 0.08, 6.5, pathMat, 0, 0.04, fz + 5.5, false, true);
      this._addBox(house, 3.6, 1.1, 1.1, hedgeMat, -4.2, 0.55, fz + 1.3, true, true);
      this._addBox(house, 3.6, 1.1, 1.1, hedgeMat, 4.2, 0.55, fz + 1.3, true, true);

      homesGroup.add(house);
      this._registerCullChunk(house, s.x, 5.2, s.z, 13.5, 240, true);

      // Solid collider around home footprint
      const halfW = (Math.abs(Math.sin(s.rotY)) > 0.5 ? s.d : s.w) * 0.5 + 0.5;
      const halfD = (Math.abs(Math.sin(s.rotY)) > 0.5 ? s.w : s.d) * 0.5 + 0.5;
      this.game._addColliderBox(s.x - halfW, s.x + halfW, 0, 9.0, s.z - halfD, s.z + halfD, `CityHome_${idx}`);
    });

    this.game._freezeStatic(homesGroup);
    this.root.add(homesGroup);
  }

  /* =========================================================
     5. MULTI-STORY CITY BUILDINGS & DOWNTOWN SKYSCRAPERS
     ========================================================= */
  _buildCityBuildings() {
    const bldGroup = new THREE.Group();
    bldGroup.name = 'CitySkylineBuildings';

    // Procedural lit/unlit architectural window facade textures (3 distinct tower styles!)
    const makeWindowTex = (baseHex, frameHex, litHex, cols, rows, seed) => {
      return this._createCanvasTex(256, 512, (ctx, w, h) => {
        ctx.fillStyle = baseHex;
        ctx.fillRect(0, 0, w, h);
        const cw = w / cols;
        const rh = h / rows;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const hash = Math.sin((r * 17 + c * 31 + seed * 13) * 12.9898) * 43758.5453;
            const frac = hash - Math.floor(hash);
            const lit = frac > 0.34;
            ctx.fillStyle = frameHex;
            ctx.fillRect(c * cw + 4, r * rh + 6, cw - 8, rh - 12);
            ctx.fillStyle = lit ? litHex : '#1e293b';
            ctx.fillRect(c * cw + 7, r * rh + 9, cw - 14, rh - 18);
          }
        }
      });
    };

    const facadeConfigs = [
      { base: '#334155', frame: '#1e293b', lit: '#fde68a', em: '#f59e0b', cols: 4, rows: 10 },
      { base: '#475569', frame: '#0f172a', lit: '#bae6fd', em: '#38bdf8', cols: 5, rows: 12 },
      { base: '#7c2d12', frame: '#451a03', lit: '#fef08a', em: '#fbbf24', cols: 4, rows: 8 },
      { base: '#64748b', frame: '#1e293b', lit: '#fef3c7', em: '#fb923c', cols: 4, rows: 9 }
    ];

    const facadeMats = facadeConfigs.map((cfg, idx) => {
      const tex = makeWindowTex(cfg.base, cfg.frame, cfg.lit, cfg.cols, cfg.rows, idx + 1);
      const mat = new THREE.MeshLambertMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: this._srgbColor(cfg.em),
        emissiveIntensity: 0.08
      });
      this.nightMaterials.windows.push({ mat, dayEmissive: 0.06, nightEmissive: 0.92 });
      return mat;
    });

    const roofMat = this._makeLambert('#1e293b');
    const lobbyMat = this._makeLambert('#0f172a');
    const chromeMat = this._makeLambert('#94a3b8');
    const beaconMat = this._makeBasic('#ef4444');
    this.nightMaterials.beaconLights.push(beaconMat);

    // 14 Skyscrapers & Mid-Rise City Buildings framing East, North, and South-West blocks
    const towers = [
      // East Downtown Skyline (X = 56..98, Z = -24..22)
      { x: 64, z: 12, w: 18, h: 36, d: 18, style: 0, spire: true },
      { x: 90, z: 10, w: 20, h: 52, d: 18, style: 1, spire: true },
      { x: 64, z: -14, w: 18, h: 28, d: 18, style: 2, spire: false },
      { x: 90, z: -16, w: 20, h: 44, d: 20, style: 3, spire: true },
      // North Skyline behind Garage (X = -32..26, Z = -82..-54)
      { x: -24, z: -64, w: 20, h: 38, d: 18, style: 1, spire: true },
      { x: 0, z: -70, w: 22, h: 56, d: 20, style: 0, spire: true },
      { x: 24, z: -64, w: 18, h: 32, d: 18, style: 3, spire: false },
      { x: 66, z: -64, w: 20, h: 46, d: 18, style: 1, spire: true },
      { x: 92, z: -66, w: 18, h: 34, d: 18, style: 2, spire: false },
      // South-West Corner Commercial Plaza (beside Diner)
      { x: -32, z: 74, w: 14, h: 24, d: 16, style: 2, spire: false },
      { x: -32, z: 54, w: 14, h: 18, d: 14, style: 3, spire: false },
      // Distant South Waterfront Skyline (behind Park/Ferris Wheel)
      { x: -16, z: 118, w: 24, h: 42, d: 18, style: 0, spire: true },
      { x: 18, z: 120, w: 22, h: 34, d: 18, style: 1, spire: false },
      { x: 134, z: 22, w: 22, h: 48, d: 20, style: 1, spire: true }
    ];

    towers.forEach((t, idx) => {
      const b = new THREE.Group();
      b.position.set(t.x, 0, t.z);

      const mat = facadeMats[t.style % facadeMats.length];
      // Ground-floor lobby podium
      this._addBox(b, t.w + 0.6, 3.8, t.d + 0.6, lobbyMat, 0, 1.9, 0, true, true);
      // Main tower shaft
      this._addBox(b, t.w, t.h - 3.8, t.d, mat, 0, 3.8 + (t.h - 3.8) * 0.5, 0, true, true);
      // Stepped crown parapet & rooftop mechanical penthouse
      this._addBox(b, t.w + 0.5, 0.9, t.d + 0.5, roofMat, 0, t.h + 0.35, 0, true, true);
      this._addBox(b, t.w * 0.62, 3.2, t.d * 0.62, roofMat, 0, t.h + 2.2, 0, true, true);

      if (t.spire) {
        const spireH = 10 + (idx % 3) * 4;
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.36, spireH, 8), chromeMat);
        mast.position.set(0, t.h + 3.8 + spireH * 0.5, 0);
        mast.castShadow = true;
        b.add(mast);
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), beaconMat);
        beacon.position.set(0, t.h + 3.8 + spireH + 0.35, 0);
        b.add(beacon);
      }

      bldGroup.add(b);
      const bRad = Math.hypot(t.w * 0.5, t.h * 0.55, t.d * 0.5) + 4;
      this._registerCullChunk(b, t.x, t.h * 0.5, t.z, bRad, 310, true);
      this.game._addColliderBox(
        t.x - t.w * 0.5 - 0.4,
        t.x + t.w * 0.5 + 0.4,
        0,
        t.h + 2,
        t.z - t.d * 0.5 - 0.4,
        t.z + t.d * 0.5 + 0.4,
        `CityTower_${idx}`
      );
    });

    this.game._freezeStatic(bldGroup);
    this.root.add(bldGroup);
  }

  /* =========================================================
     6. GIANT ANIMATED FERRIS WHEEL ("STARLIGHT WHEEL")
     ========================================================= */
  _buildFerrisWheel() {
    const fwGroup = new THREE.Group();
    fwGroup.name = 'CityFerrisWheel';
    // Towering East-South Boardwalk Landmark — dramatically visible from Garage front doors!
    const fwX = 76;
    const fwZ = 65;
    fwGroup.position.set(fwX, 0, fwZ);
    fwGroup.rotation.y = -0.35; // Angled slightly toward the garage & main boulevard

    const steelWhite = this._makeLambert('#e2e8f0');
    const steelNavy = this._makeLambert('#1e3a5f');
    const deckWood = this._makeLambert('#78350f');
    const goldMat = this._makeLambert('#f59e0b');
    const boothWall = this._makeLambert('#dc2626');
    const boothCream = this._makeLambert('#fef3c7');

    const radius = 19.5;
    const hubY = 23.5;

    // Raised Boardwalk Plaza Deck & Steps
    const deckTop = this._addBox(fwGroup, 30, 0.65, 22, deckWood, 0, 0.325, 0, false, true);
    const deckTrim = this._addBox(fwGroup, 31, 0.25, 23, steelNavy, 0, 0.125, 0, false, true);

    // 4 Heavy Inclined A-Frame Support Legs (2 front, 2 back)
    const legLen = Math.hypot(9.5, hubY - 0.5);
    const legAng = Math.atan2(9.5, hubY - 0.5);
    const legGeo = new THREE.CylinderGeometry(0.52, 0.72, legLen, 10);
    [[-3.8, -1], [-3.8, 1], [3.8, -1], [3.8, 1]].forEach(([zOff, side]) => {
      const leg = new THREE.Mesh(legGeo, steelNavy);
      leg.position.set(side * 4.75, hubY * 0.5 + 0.25, zOff);
      leg.rotation.z = side * legAng;
      leg.castShadow = true;
      fwGroup.add(leg);
    });
    // Cross-bracing horizontal beams between A-frame piers
    [-3.8, 3.8].forEach((zOff) => {
      this._addBox(fwGroup, 13.5, 0.6, 0.6, steelWhite, 0, 8.5, zOff, true, true);
      this._addBox(fwGroup, 8.2, 0.55, 0.55, steelWhite, 0, 15.5, zOff, true, true);
    });

    // Main Horizontal Axle Shaft & Illuminated Center Hub
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 9.2, 14), goldMat);
    axle.rotation.x = Math.PI / 2;
    axle.position.set(0, hubY, 0);
    axle.castShadow = true;
    fwGroup.add(axle);

    // Boardwalk Ticket Booth beside the Ferris Wheel
    this._addBox(fwGroup, 4.6, 3.2, 3.6, boothWall, -11.5, 2.25, 6.5, true, true);
    this._addBox(fwGroup, 5.1, 0.55, 4.1, boothCream, -11.5, 4.05, 6.5, true, true);
    const boothSignTex = this._createCanvasTex(256, 84, (ctx, w, h) => {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 5;
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.fillStyle = '#fef08a';
      ctx.font = '800 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('STARLIGHT WHEEL', w / 2, 34);
      ctx.fillStyle = '#4ade80';
      ctx.font = '800 18px sans-serif';
      ctx.fillText('CLICK TO RIDE', w / 2, 64);
    });
    const bSign = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 1.35), new THREE.MeshBasicMaterial({ map: boothSignTex }));
    bSign.position.set(-11.5, 5.05, 8.58);
    fwGroup.add(bSign);

    // Subtle glowing boarding zone ring on the boardwalk in front of the ticket booth
    const boardRingMat = new THREE.MeshBasicMaterial({
      color: this._srgbColor('#38bdf8'),
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const boardRing = new THREE.Mesh(new THREE.RingGeometry(1.8, 2.25, 28), boardRingMat);
    boardRing.rotation.x = -Math.PI / 2;
    boardRing.position.set(-11.5, 0.70, 10.6);
    fwGroup.add(boardRing);

    // --- ROTATING WHEEL ROTOR ---
    const rotor = new THREE.Group();
    rotor.position.set(0, hubY, 0);

    // Dual Outer Structural Steel Rims & Inner Truss Rings
    const outerRimGeo = new THREE.TorusGeometry(radius, 0.42, 8, 36);
    const innerRimGeo = new THREE.TorusGeometry(radius * 0.72, 0.28, 8, 28);
    [-2.1, 2.1].forEach((zOff) => {
      const rOut = new THREE.Mesh(outerRimGeo, steelWhite);
      rOut.position.z = zOff;
      rOut.castShadow = true;
      rotor.add(rOut);
      const rIn = new THREE.Mesh(innerRimGeo, goldMat);
      rIn.position.z = zOff;
      rotor.add(rIn);
    });

    // Illuminated Center Starburst Medallion
    const hubCapBase = this._srgbColor('#fef08a');
    const hubCapMat = new THREE.MeshBasicMaterial({ color: hubCapBase.clone() });
    this.nightMaterials.ferrisBulbs.push({ mat: hubCapMat, base: hubCapBase });
    [-2.4, 2.4].forEach((zOff) => {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 0.35, 16), hubCapMat);
      cap.rotation.x = Math.PI / 2;
      cap.position.z = zOff;
      rotor.add(cap);
    });

    // 12 Radial Spokes, Rim LED Bulbs & Counter-Rotating Panoramic Passenger Gondolas
    const gondolaCount = 12;
    const gondolaColors = ['#ef4444', '#f59e0b', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7'];
    const gondolas = [];
    const spokeGeo = new THREE.CylinderGeometry(0.16, 0.16, radius * 2, 6);
    const crossBarGeo = new THREE.CylinderGeometry(0.14, 0.14, 4.4, 6);
    const bulbGeo = new THREE.SphereGeometry(0.42, 8, 8);
    const gondolaGlassMat = new THREE.MeshLambertMaterial({
      color: this._srgbColor('#bae6fd'),
      emissive: this._srgbColor('#fef08a'),
      emissiveIntensity: 0.16,
      transparent: true,
      opacity: 0.30,
      depthWrite: false
    });
    this.nightMaterials.windows.push({ mat: gondolaGlassMat, dayEmissive: 0.12, nightEmissive: 0.75 });
    const seatBenchMat = this._makeLambert('#1e293b');

    // 6 diameter spokes (12 radii)
    for (let i = 0; i < gondolaCount / 2; i++) {
      const ang = (i / (gondolaCount / 2)) * Math.PI;
      [-2.1, 2.1].forEach((zOff) => {
        const sp = new THREE.Mesh(spokeGeo, steelWhite);
        sp.rotation.z = ang;
        sp.position.z = zOff;
        rotor.add(sp);
      });
    }

    const bulbPalette = ['#fde047', '#38bdf8', '#fb7185', '#4ade80'];
    const bulbMats = bulbPalette.map((hex) => {
      const base = this._srgbColor(hex);
      const bm = new THREE.MeshBasicMaterial({ color: base.clone() });
      this.nightMaterials.ferrisBulbs.push({ mat: bm, base });
      return bm;
    });

    for (let i = 0; i < gondolaCount; i++) {
      const ang = (i / gondolaCount) * Math.PI * 2;
      const gx = Math.cos(ang) * radius;
      const gy = Math.sin(ang) * radius;

      // Horizontal suspension bar between front & back rims
      const bar = new THREE.Mesh(crossBarGeo, goldMat);
      bar.rotation.x = Math.PI / 2;
      bar.position.set(gx, gy, 0);
      rotor.add(bar);

      // Glowing LED rim lights on front & back of rim
      [-2.55, 2.55].forEach((bz) => {
        const bulb = new THREE.Mesh(bulbGeo, bulbMats[i % bulbMats.length]);
        bulb.position.set(gx, gy, bz);
        rotor.add(bulb);
      });

      // Counter-rotating Panoramic Passenger Cabin suspended beneath bar
      const cabin = new THREE.Group();
      cabin.position.set(gx, gy, 0);
      const cabMat = this._makeLambert(gondolaColors[i % gondolaColors.length]);
      // Hanger rod
      this._addBox(cabin, 0.14, 0.75, 0.14, steelNavy, 0, -0.38, 0, false, false);
      // Roof cap
      this._addBox(cabin, 2.5, 0.24, 2.3, steelWhite, 0, -0.78, 0, false, false);
      // 4 slender corner window mullions
      [[-1.12, -1.02], [1.12, -1.02], [-1.12, 1.02], [1.12, 1.02]].forEach(([mx, mz]) => {
        this._addBox(cabin, 0.10, 1.48, 0.10, steelWhite, mx, -1.62, mz, false, false);
      });
      // Semi-transparent panoramic glass enclosure (so rider is clearly visible inside!)
      this._addBox(cabin, 2.22, 1.42, 2.02, gondolaGlassMat, 0, -1.62, 0, false, false);
      // Colorful lower gondola hull & interior seat bench
      this._addBox(cabin, 2.45, 0.95, 2.22, cabMat, 0, -2.82, 0, true, true);
      this._addBox(cabin, 1.85, 0.16, 0.85, seatBenchMat, 0, -2.30, -0.35, false, false);

      rotor.add(cabin);
      gondolas.push(cabin);
    }

    fwGroup.add(rotor);
    this.root.add(fwGroup);

    // Tag all meshes in the Starlight Wheel area as clickable to board the Ferris Wheel
    this.ferrisClickMeshes = [];
    fwGroup.traverse((c) => {
      if (c.isMesh) {
        c.userData = { ...(c.userData || {}), isFerrisWheel: true };
        this.ferrisClickMeshes.push(c);
      }
    });

    // Compute world exit spot cleanly on the boardwalk in front of the ticket booth
    fwGroup.updateMatrixWorld(true);
    const exitWorld = new THREE.Vector3(-11.5, 0.68, 12.6).applyMatrix4(fwGroup.matrixWorld);
    const areaCenter = new THREE.Vector3(fwX, 0, fwZ);

    this.ferrisWheel = {
      group: fwGroup,
      rotor,
      gondolas,
      boardRingMat,
      exitWorld,
      areaCenter,
      sphere: new THREE.Sphere(new THREE.Vector3(fwX, hubY, fwZ), 29),
      angle: 0,
      speed: 0.24,
      deckTop,
      deckTrim
    };

    // Colliders for the Ferris wheel support piers & ticket booth
    this.game._addColliderBox(fwX - 11, fwX + 11, 0, 5.5, fwZ - 6, fwZ + 6, 'FerrisWheelPiers');
  }

  getFerrisClickableMeshes() {
    return this.ferrisClickMeshes || [];
  }

  getLowestGondolaIndex() {
    if (!this.ferrisWheel) return 0;
    this.ferrisWheel.group.updateMatrixWorld(true);
    let bestIdx = 0;
    let lowestY = Infinity;
    const tmp = this._vTmp || (this._vTmp = new THREE.Vector3());
    const gs = this.ferrisWheel.gondolas;
    for (let i = 0; i < gs.length; i++) {
      gs[i].getWorldPosition(tmp);
      if (tmp.y < lowestY) {
        lowestY = tmp.y;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  getGondolaSeatWorldPos(index, outVec) {
    if (!this.ferrisWheel) return outVec;
    const gs = this.ferrisWheel.gondolas;
    const cabin = gs[index % gs.length];
    if (!cabin) return outVec;
    this.ferrisWheel.group.updateMatrixWorld(true);
    // Rider sits neatly inside the cabin just above the bench floor (local y = -2.75)
    outVec.set(0, -2.75, 0.08).applyMatrix4(cabin.matrixWorld);
    return outVec;
  }

  getFerrisExitPos(outVec) {
    if (this.ferrisWheel && this.ferrisWheel.exitWorld) {
      outVec.copy(this.ferrisWheel.exitWorld);
    }
    return outVec;
  }

  getFerrisYaw() {
    return this.ferrisWheel ? this.ferrisWheel.group.rotation.y : 0;
  }

  /* =========================================================
     7. CENTRAL CITY PARK, FOUNTAIN & SIDEWALK CHAIRS / BENCHES
     ========================================================= */
  _buildParkAndChairs() {
    const park = new THREE.Group();
    park.name = 'CityParkAndChairs';

    // Park green turf block beside the Restaurant (X = 5..30, Z = 48..84)
    const parkGrass = this._makeLambert('#22c55e');
    const stoneMat = this._makeLambert('#cbd5e1');
    const waterMat = this._makeLambert('#0ea5e9');
    const benchWood = this._makeLambert('#b45309');
    const benchIron = this._makeLambert('#1e293b');
    const chairWood = this._makeLambert('#d97706');

    this._addBox(park, 24.5, 0.14, 34.5, parkGrass, 17.5, 0.04, 66, false, true);
    // Crisscrossing stone park walkways
    this._addBox(park, 3.6, 0.16, 34.5, stoneMat, 17.5, 0.05, 66, false, true);
    this._addBox(park, 24.5, 0.16, 3.6, stoneMat, 17.5, 0.05, 66, false, true);

    // Centerpiece Tiered Circular Fountain at (17.5, 66)
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.5, 0.9, 18), stoneMat);
    basin.position.set(17.5, 0.48, 66);
    basin.castShadow = true;
    basin.receiveShadow = true;
    park.add(basin);
    const water = new THREE.Mesh(new THREE.CylinderGeometry(3.65, 3.65, 0.18, 18), waterMat);
    water.position.set(17.5, 0.86, 66);
    park.add(water);
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.85, 2.3, 12), stoneMat);
    pedestal.position.set(17.5, 1.55, 66);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    park.add(pedestal);
    const topBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 0.7, 0.55, 14), stoneMat);
    topBowl.position.set(17.5, 2.65, 66);
    topBowl.castShadow = true;
    topBowl.receiveShadow = true;
    park.add(topBowl);
    this.game._addColliderBox(13.2, 21.8, 0, 2.8, 61.7, 70.3, 'ParkFountain');

    // Park Benches & Street Chairs distributed throughout the park, boardwalk & sidewalks!
    const benchSpots = [
      // Around the Park Fountain
      [11.5, 61.5, Math.PI * 0.25],
      [23.5, 61.5, -Math.PI * 0.25],
      [11.5, 70.5, Math.PI * 0.75],
      [23.5, 70.5, -Math.PI * 0.75],
      // Facing Main Boulevard sidewalk outside Garage & Park
      [10.5, 46.8, Math.PI],
      [24.5, 46.8, Math.PI],
      [-31.5, 26.5, 0],
      [26.5, 26.5, 0],
      // Boardwalk benches overlooking the Ferris Wheel
      [56.5, 52.0, Math.PI * 0.5],
      [56.5, 74.0, Math.PI * 0.5],
      [76.0, 48.0, Math.PI],
      // Residential sidewalk benches
      [-55.5, 48.0, Math.PI * 0.5],
      [-55.5, 18.0, Math.PI * 0.5]
    ];

    benchSpots.forEach(([bx, bz, ry], bIdx) => {
      const bench = this._createParkBench(benchWood, benchIron);
      bench.position.set(bx, 0.08, bz);
      bench.rotation.y = ry;
      park.add(bench);

      const zone = bIdx < 4 ? 'park' : (bIdx < 8 ? 'boulevard' : (bIdx < 11 ? 'boardwalk' : 'residential'));
      const label = zone === 'boardwalk'
        ? 'Boardwalk Bench'
        : (zone === 'park' ? 'Park Fountain Bench' : 'Sidewalk Bench');
      // Register left & right seat slots on each 2.3m wide bench so player can sit beside NPCs!
      const cosR = Math.cos(ry);
      const sinR = Math.sin(ry);
      [-0.56, 0.56].forEach((sx, sideIdx) => {
        this.seats.push({
          id: `bench_${bIdx}_${sideIdx}`,
          label,
          zone,
          x: bx + sx * cosR,
          y: 0.08,
          seatY: 0.66,
          z: bz - sx * sinR,
          yaw: ry,
          occupiedByNpc: false
        });
      });
    });

    // Extra casual sidewalk lounge chairs near the Garage waiting area & Park chess nook
    const chairSpots = [
      [-28.5, 17.5, 0.3], [-27.0, 17.5, -0.2],
      [24.2, 17.5, -0.35], [25.7, 17.5, 0.25],
      [9.5, 53.5, 0.4], [11.2, 53.5, -0.4],
      [23.8, 78.5, 2.7], [25.5, 78.5, -2.7]
    ];
    chairSpots.forEach(([cx, cz, ry], cIdx) => {
      const ch = this._createCafeChair(chairWood, benchIron);
      ch.position.set(cx, 0.06, cz);
      ch.rotation.y = ry;
      park.add(ch);

      const isGarageSide = cIdx < 4;
      this.seats.push({
        id: `chair_${cIdx}`,
        label: isGarageSide ? 'Sidewalk Chair' : 'Park Chair',
        zone: isGarageSide ? 'garage_sidewalk' : 'park_nook',
        x: cx,
        y: 0.06,
        seatY: 0.62,
        z: cz,
        yaw: ry,
        occupiedByNpc: false
      });
    });

    this.game._freezeStatic(park);
    this.root.add(park);
  }

  _buildFountainWater() {
    const fx = 17.5;
    const fz = 66.0;
    const fGroup = new THREE.Group();
    fGroup.name = 'ParkFountainWater';

    // Upper bowl glowing water surface & central rising water column
    const bowlWaterMat = new THREE.MeshLambertMaterial({
      color: this._srgbColor('#38bdf8'),
      emissive: this._srgbColor('#0284c7'),
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.88
    });
    const bowlWater = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 1.48, 0.1, 16), bowlWaterMat);
    bowlWater.position.set(fx, 2.88, fz);
    fGroup.add(bowlWater);

    const coreSpoutMat = new THREE.MeshBasicMaterial({
      color: this._srgbColor('#e0f2fe'),
      transparent: true,
      opacity: 0.72,
      depthWrite: false
    });
    const coreSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.20, 1.45, 8), coreSpoutMat);
    coreSpout.position.set(fx, 3.60, fz);
    fGroup.add(coreSpout);

    // 3 concentric expanding foam ripple rings across the lower basin water surface
    const rippleMat = new THREE.MeshBasicMaterial({
      color: this._srgbColor('#e0f2fe'),
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const rippleRings = [];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 0.98, 22), rippleMat.clone());
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(fx, 0.965 + i * 0.004, fz);
      fGroup.add(ring);
      rippleRings.push({ mesh: ring, phase: i / 3 });
    }

    // Parabolic arcing water droplets (top geyser + 8 upper cascade arcs + 12 outer rim jets)
    const drops = [];
    // 1) Central crown geyser droplets (28 drops)
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2 * 3;
      const spread = 0.35 + (i % 4) * 0.14;
      drops.push({
        type: 'crown',
        t: i / 28,
        speed: 1.05 + (i % 3) * 0.12,
        cosA: Math.cos(ang),
        sinA: Math.sin(ang),
        r0: 0.06,
        r1: spread,
        y0: 2.95,
        yPeak: 4.55 + (i % 3) * 0.18,
        y1: 2.90,
        size: 0.11 + (i % 2) * 0.03
      });
    }
    // 2) 8 upper-bowl cascading arcs down into lower basin (8 jets x 7 drops = 56)
    for (let j = 0; j < 8; j++) {
      const ang = (j / 8) * Math.PI * 2;
      for (let k = 0; k < 7; k++) {
        drops.push({
          type: 'cascade',
          t: (k / 7 + j * 0.09) % 1,
          speed: 0.95,
          cosA: Math.cos(ang),
          sinA: Math.sin(ang),
          r0: 1.48,
          r1: 2.95,
          y0: 2.92,
          yPeak: 3.32,
          y1: 0.96,
          size: 0.115
        });
      }
    }
    // 3) 12 lower outer-rim jets arcing inward toward the pedestal (12 jets x 5 drops = 60)
    for (let j = 0; j < 12; j++) {
      const ang = (j / 12) * Math.PI * 2 + 0.14;
      for (let k = 0; k < 5; k++) {
        drops.push({
          type: 'rimJet',
          t: (k / 5 + j * 0.07) % 1,
          speed: 1.12,
          cosA: Math.cos(ang),
          sinA: Math.sin(ang),
          r0: 3.35,
          r1: 1.65,
          y0: 0.98,
          yPeak: 2.38,
          y1: 0.96,
          size: 0.095
        });
      }
    }

    const dropGeo = new THREE.IcosahedronGeometry(1.0, 0);
    const dropMat = new THREE.MeshBasicMaterial({
      color: this._srgbColor('#e0f2fe'),
      transparent: true,
      opacity: 0.84,
      depthWrite: false
    });
    const dropMesh = new THREE.InstancedMesh(dropGeo, dropMat, drops.length);
    dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    dropMesh.frustumCulled = false;
    fGroup.add(dropMesh);

    this.root.add(fGroup);
    this.fountainAnim = {
      group: fGroup,
      fx,
      fz,
      sphere: new THREE.Sphere(new THREE.Vector3(fx, 2.5, fz), 7.5),
      coreSpout,
      bowlWater,
      rippleRings,
      drops,
      dropMesh,
      dummy: new THREE.Object3D()
    };
  }

  _updateFountain(dt, elapsed) {
    const f = this.fountainAnim;
    if (!f) return;

    if (this._hasFrustum) {
      const dx = f.fx - this._camPos.x;
      const dz = f.fz - this._camPos.z;
      const inRange = (dx * dx + dz * dz) <= 95 * 95 && this._frustum.intersectsSphere(f.sphere);
      if (f.group) f.group.visible = inRange;
      if (!inRange) return;
    }

    // Gentle pulse on central spout & bowl shimmer
    const pulse = 1.0 + Math.sin(elapsed * 7.5) * 0.08;
    f.coreSpout.scale.set(0.95 + Math.sin(elapsed * 9.0) * 0.08, pulse, 0.95 + Math.cos(elapsed * 8.2) * 0.08);
    f.bowlWater.position.y = 2.88 + Math.sin(elapsed * 4.5) * 0.015;

    // Expanding basin ripples
    for (let i = 0; i < f.rippleRings.length; i++) {
      const rr = f.rippleRings[i];
      const p = (elapsed * 0.42 + rr.phase) % 1;
      const sc = 0.8 + p * 2.95;
      rr.mesh.scale.set(sc, sc, 1);
      rr.mesh.material.opacity = (1 - p) * 0.52;
    }

    // Parabolic droplet trajectories
    const dObj = f.dummy;
    const drops = f.drops;
    for (let i = 0; i < drops.length; i++) {
      const dr = drops[i];
      dr.t = (dr.t + dt * dr.speed) % 1;
      const t = dr.t;
      const r = dr.r0 + (dr.r1 - dr.r0) * t;
      // Smooth quadratic Bezier arc in Y: y0 -> peak -> y1
      const u = 1 - t;
      const yCtrl = 2 * dr.yPeak - 0.5 * (dr.y0 + dr.y1);
      const y = u * u * dr.y0 + 2 * u * t * yCtrl + t * t * dr.y1;

      dObj.position.set(f.fx + dr.cosA * r, y, f.fz + dr.sinA * r);
      const splashBoost = t > 0.86 ? 1 + (t - 0.86) * 5.2 : (0.85 + Math.sin(t * Math.PI) * 0.35);
      const sc = dr.size * splashBoost;
      dObj.scale.set(sc, sc * (t > 0.86 ? 0.55 : 1.18), sc);
      dObj.updateMatrix();
      f.dropMesh.setMatrixAt(i, dObj.matrix);
    }
    f.dropMesh.instanceMatrix.needsUpdate = true;
  }

  _buildSeatedNPCs() {
    if (!this.seats.length || !this.game || !this.game.resources) return;
    const npcGroup = new THREE.Group();
    npcGroup.name = 'CitySeatedNPCs';

    // Curated seat IDs across Diner patio, Park fountain, Garage sidewalk, Boardwalk & Park nook
    // Always leaves neighboring chairs & opposite bench halves empty for the player to sit!
    const npcSeatIds = [
      'diner_t0_c0', 'diner_t0_c2',
      'diner_t1_c1',
      'diner_t2_c3',
      'diner_t3_c0',
      'bench_0_0', 'bench_1_1', 'bench_2_0',
      'bench_4_1', 'bench_6_0',
      'bench_8_0', 'bench_9_1',
      'chair_0', 'chair_4', 'chair_6'
    ];

    const outfits = [
      { head: '#f5cd30', torso: '#ef4444', arms: '#f5cd30', legs: '#1e293b', face: 'smile' },
      { head: '#fde047', torso: '#3b82f6', arms: '#fde047', legs: '#334155', face: 'shades' },
      { head: '#f5cd30', torso: '#10b981', arms: '#f5cd30', legs: '#0f172a', face: 'excited' },
      { head: '#fcd34d', torso: '#a855f7', arms: '#fcd34d', legs: '#1e293b', face: 'wink' },
      { head: '#f5cd30', torso: '#f97316', arms: '#f5cd30', legs: '#1e3a8a', face: 'smirk' },
      { head: '#fde68a', torso: '#ec4899', arms: '#fde68a', legs: '#334155', face: 'smile' },
      { head: '#f5cd30', torso: '#06b6d4', arms: '#f5cd30', legs: '#0f172a', face: 'shades' },
      { head: '#fcd34d', torso: '#facc15', arms: '#fcd34d', legs: '#1e293b', face: 'excited' }
    ];

    const seatById = new Map();
    for (let i = 0; i < this.seats.length; i++) {
      seatById.set(this.seats[i].id, this.seats[i]);
    }

    const npcScale = 0.62;
    npcSeatIds.forEach((seatId, idx) => {
      const seat = seatById.get(seatId);
      if (!seat) return;
      const model = this.game.resources.cloneGLB('player.glb');
      if (!model) return;

      const style = outfits[idx % outfits.length];
      const rig = this.game._setupNoobCharacterRig(model, style, style.face);
      const holder = new THREE.Group();
      rig.rigRoot.scale.setScalar(npcScale);
      holder.add(rig.rigRoot);

      // Rest thighs cleanly flush on the chair cushion, slightly forward of the backrest
      const sinY = Math.sin(seat.yaw);
      const cosY = Math.cos(seat.yaw);
      const sitX = seat.x + sinY * 0.08;
      const sitY = seat.seatY - 1.07 * npcScale;
      const sitZ = seat.z + cosY * 0.08;
      holder.position.set(sitX, sitY, sitZ);
      holder.rotation.y = seat.yaw;

      // Natural seated limb pose
      rig.leftLegPivot.rotation.x = -1.36;
      rig.rightLegPivot.rotation.x = -1.36;
      rig.leftArmPivot.rotation.x = -0.34;
      rig.rightArmPivot.rotation.x = -0.34;
      rig.leftArmPivot.rotation.z = 0.08;
      rig.rightArmPivot.rotation.z = -0.08;

      const headObj = rig.rigRoot.getObjectByName('Head_Player1Mtl_0') || rig.rigRoot.getObjectByName('Head');

      npcGroup.add(holder);
      seat.occupiedByNpc = true;

      // Light solid collider around seated NPC so player walks cleanly around them
      this.game._addColliderBox(
        sitX - 0.36, sitX + 0.36,
        seat.y, seat.seatY + 1.45,
        sitZ - 0.36, sitZ + 0.36,
        `SeatedNPC_${seatId}`
      );

      this.seatedNpcs.push({
        holder,
        headObj,
        baseHeadRotY: headObj ? headObj.rotation.y : 0,
        leftArm: rig.leftArmPivot,
        rightArm: rig.rightArmPivot,
        phase: idx * 1.17 + Math.random() * 2.5,
        speed: 0.75 + (idx % 4) * 0.18
      });
    });

    this.root.add(npcGroup);
  }

  findOpenSeatForPlayer(pos, velY, grounded) {
    if (!this.seats.length) return null;
    const isAirborneOrLanding = !grounded || velY < -0.5;
    // Jump-over trigger radius is slightly wider (1.05m); close walk-up trigger is tight (0.76m)
    const maxRadius = isAirborneOrLanding ? 1.05 : 0.76;
    const maxRadiusSq = maxRadius * maxRadius;

    let bestSeat = null;
    let bestDistSq = maxRadiusSq;
    for (let i = 0; i < this.seats.length; i++) {
      const s = this.seats[i];
      if (s.occupiedByNpc) continue;
      // Vertical window: jumping over the chair (0.12..1.75) or standing right beside it (<= 0.45)
      if (isAirborneOrLanding) {
        if (pos.y < 0.08 || pos.y > 1.75) continue;
      } else if (Math.abs(pos.y - s.y) > 0.45) {
        continue;
      }
      const dx = pos.x - s.x;
      const dz = pos.z - s.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestSeat = s;
      }
    }
    return bestSeat;
  }

  _updateSeatedNPCs(elapsed) {
    const hasFrust = this._hasFrustum;
    const cx = this._camPos.x;
    const cz = this._camPos.z;
    const sphere = this._tmpSphere;
    for (let i = 0; i < this.seatedNpcs.length; i++) {
      const npc = this.seatedNpcs[i];
      const pos = npc.holder.position;
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const dSq = dx * dx + dz * dz;

      if (hasFrust) {
        if (dSq > 95 * 95) {
          npc.holder.visible = false;
          continue;
        }
        sphere.center.set(pos.x, pos.y + 1.0, pos.z);
        sphere.radius = 2.6;
        const inView = this._frustum.intersectsSphere(sphere);
        // Keep close behind-camera NPCs active for shadow continuity; hide distant off-screen ones
        npc.holder.visible = inView || dSq < 28 * 28;
        if (!inView || dSq > 64 * 64) continue;
      }

      const t = elapsed * npc.speed + npc.phase;
      // Subtle relaxed arm sway & casual look-around head turn
      const armWave = Math.sin(t * 1.4) * 0.06;
      npc.leftArm.rotation.x = -0.34 + armWave;
      npc.rightArm.rotation.x = -0.34 - armWave;
      if (npc.headObj) {
        npc.headObj.rotation.y = npc.baseHeadRotY + Math.sin(t * 0.55) * 0.24;
      }
    }
  }

  /* =========================================================
     8. LUSH CITY TREES (INSTANCED) & STREETLAMPS
     ========================================================= */
  _buildTreesAndStreetlamps() {
    const deco = new THREE.Group();
    deco.name = 'CityTreesAndLamps';

    // Curated tree coordinates lining every boulevard, park, residential lawns & Ferris plaza
    const treeCoords = [
      // Park perimeter & corners
      [7.5, 51], [12.5, 51], [22.5, 51], [27.5, 51],
      [7.5, 59], [27.5, 59], [7.5, 73], [27.5, 73],
      [7.5, 81], [13.0, 81], [22.0, 81], [27.5, 81],
      // Flanking Garage side buffers
      [-32, 10], [-32, -2], [-32, -14], [-32, -25],
      [26, 10], [26, -2], [26, -14], [26, -25],
      // Main Boulevard street trees
      [-60, 27], [-82, 27], [-100, 27],
      [52, 27], [68, 27], [86, 27], [100, 27],
      [-60, 45], [-82, 45], [-100, 45],
      [52, 45], [64, 45], [88, 45], [100, 45],
      // Residential front & side yard trees
      [-58, 66], [-58, 84], [-84, 68], [-84, 84],
      [-58, 2], [-58, -18], [-84, 2], [-84, -18],
      [-58, -54], [-84, -54], [-102, -54],
      // Ferris wheel plaza trees
      [52, 60], [52, 78], [98, 54], [98, 76], [76, 84],
      // North boulevard greenbelt
      [-34, -49], [-12, -49], [12, -49], [32, -49], [54, -49], [80, -49],
      // South waterfront greenbelt
      [-30, 106], [-6, 106], [22, 106], [54, 106], [84, 106]
    ];

    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.48, 3.2, 7);
    const trunkMat = this._makeLambert('#6b4423');
    const canopyGeo1 = new THREE.DodecahedronGeometry(2.15, 0);
    const canopyGeo2 = new THREE.DodecahedronGeometry(1.55, 0);
    const canopyMat1 = this._applyWindSway(this._makeLambert('#228b22'), 0.085, 1.85, -2.2);
    const canopyMat2 = this._applyWindSway(this._makeLambert('#4ade80'), 0.11, 2.0, -1.6);

    const dummy = new THREE.Object3D();
    const shadeCol = new THREE.Color();
    const greens = ['#15803d', '#16a34a', '#22c55e', '#166534', '#4d7c0f'];

    // Split city trees into 4 spatial quadrants so Three.js r128 InstancedMesh culling is accurate & fast
    const quadBuckets = [[], [], [], []];
    treeCoords.forEach(([tx, tz], i) => {
      const qIdx = (tx >= 0 ? 1 : 0) + (tz >= 20 ? 2 : 0);
      quadBuckets[qIdx].push([tx, tz, i]);
      // Register compact trunk collider for trees near playable blocks
      if (Math.abs(tx) < 105 && tz > -88 && tz < 102) {
        this.game._addColliderBox(tx - 0.55, tx + 0.55, 0, 4.5, tz - 0.55, tz + 0.55, `Tree_${i}`);
      }
    });

    quadBuckets.forEach((bucket, qIdx) => {
      if (!bucket.length) return;
      const chunk = new THREE.Group();
      chunk.name = `CityTreesQ${qIdx}`;
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, bucket.length);
      trunks.castShadow = true;
      trunks.receiveShadow = true;
      trunks.frustumCulled = false;

      const canopies1 = new THREE.InstancedMesh(canopyGeo1, canopyMat1, bucket.length);
      const canopies2 = new THREE.InstancedMesh(canopyGeo2, canopyMat2, bucket.length);
      canopies1.castShadow = true;
      canopies1.receiveShadow = true;
      canopies1.frustumCulled = false;
      canopies2.frustumCulled = false;

      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let k = 0; k < bucket.length; k++) {
        const [tx, tz, i] = bucket[k];
        if (tx < minX) minX = tx;
        if (tx > maxX) maxX = tx;
        if (tz < minZ) minZ = tz;
        if (tz > maxZ) maxZ = tz;

        const sc = 0.85 + ((i * 37) % 10) * 0.045;
        const ry = (i * 1.37) % (Math.PI * 2);

        dummy.position.set(tx, 1.55 * sc, tz);
        dummy.rotation.set(0, ry, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        trunks.setMatrixAt(k, dummy.matrix);

        dummy.position.set(tx, 3.85 * sc, tz);
        dummy.scale.set(sc * 1.05, sc * 0.92, sc * 1.05);
        dummy.updateMatrix();
        canopies1.setMatrixAt(k, dummy.matrix);

        dummy.position.set(tx + Math.cos(ry) * 0.45 * sc, 5.15 * sc, tz + Math.sin(ry) * 0.45 * sc);
        dummy.scale.set(sc * 0.95, sc * 0.88, sc * 0.95);
        dummy.updateMatrix();
        canopies2.setMatrixAt(k, dummy.matrix);

        shadeCol.copy(this._srgbColor(greens[i % greens.length]));
        canopies1.setColorAt(k, shadeCol);
      }

      trunks.instanceMatrix.needsUpdate = true;
      canopies1.instanceMatrix.needsUpdate = true;
      if (canopies1.instanceColor) canopies1.instanceColor.needsUpdate = true;
      canopies2.instanceMatrix.needsUpdate = true;
      chunk.add(trunks, canopies1, canopies2);
      deco.add(chunk);

      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const rad = Math.hypot((maxX - minX) * 0.5 + 5, 8, (maxZ - minZ) * 0.5 + 5);
      this._registerCullChunk(chunk, cx, 4.0, cz, rad, 240, true);
    });

    // --- Streetlamps lining every city boulevard (glow warm golden at dusk/night!) ---
    const lampCoords = [
      // Along Main Boulevard (North & South curbs)
      [-34, 28.2, 0], [-14, 28.2, 0], [18, 28.2, 0], [32, 28.2, 0], [54, 28.2, 0], [78, 28.2, 0], [98, 28.2, 0],
      [-34, 43.8, Math.PI], [-14, 43.8, Math.PI], [6, 43.8, Math.PI], [26, 43.8, Math.PI], [54, 43.8, Math.PI], [78, 43.8, Math.PI], [98, 43.8, Math.PI],
      // Along West Avenue
      [-38.2, 12, -Math.PI / 2], [-38.2, -12, -Math.PI / 2], [-53.8, 60, Math.PI / 2], [-53.8, 12, Math.PI / 2],
      // Along East Avenue
      [32.2, 12, Math.PI / 2], [32.2, -12, Math.PI / 2], [47.8, 56, -Math.PI / 2], [47.8, 78, -Math.PI / 2],
      // Park & Boardwalk lamps
      [17.5, 53.5, 0], [17.5, 78.5, Math.PI], [62, 65, Math.PI / 2], [90, 65, -Math.PI / 2]
    ];

    const poleMat = this._makeLambert('#1e293b');
    const lampGlobeMat = new THREE.MeshBasicMaterial({ color: this._srgbColor('#fef3c7') });
    this.nightMaterials.lamps.push(lampGlobeMat);

    // Soft additive warm streetlamp glow halo sprite (fades in at night, hidden during daytime!)
    const lampHaloTex = this._createCanvasTex(64, 64, (ctx, w, h) => {
      const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
      g.addColorStop(0, 'rgba(254,240,138,0.95)');
      g.addColorStop(0.45, 'rgba(245,158,11,0.38)');
      g.addColorStop(1, 'rgba(245,158,11,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    this.lampGlowSpriteMat = new THREE.SpriteMaterial({
      map: lampHaloTex,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 6.2, 7);
    const armGeo = new THREE.BoxGeometry(0.14, 0.14, 1.5);
    const globeGeo = new THREE.SphereGeometry(0.32, 8, 8);

    const haloGroup = new THREE.Group();
    haloGroup.name = 'StreetlampHalos';
    haloGroup.visible = false;
    this._lampHaloGroup = haloGroup;

    lampCoords.forEach(([lx, lz, ry]) => {
      const lp = new THREE.Group();
      lp.position.set(lx, 0, lz);
      lp.rotation.y = ry;

      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = 3.1;
      lp.add(pole);
      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(0, 6.1, 0.72);
      lp.add(arm);
      const globe = new THREE.Mesh(globeGeo, lampGlobeMat);
      globe.position.set(0, 5.88, 1.38);
      lp.add(globe);
      deco.add(lp);

      const halo = new THREE.Sprite(this.lampGlowSpriteMat);
      halo.position.set(lx + Math.sin(ry) * 1.38, 5.88, lz + Math.cos(ry) * 1.38);
      halo.scale.set(4.5, 4.5, 1);
      haloGroup.add(halo);
    });

    deco.add(haloGroup);
    this.game._freezeStatic(deco);
    this.root.add(deco);
  }

  /* =========================================================
     8B. WIND-WAVING GRASS TUFTS & COLORFUL WILDFLOWERS (CHUNKED)
     ========================================================= */
  _buildGrassAndFlowers() {
    const floraGroup = new THREE.Group();
    floraGroup.name = 'CityWavingGrassAndFlowers';

    // Deterministic pseudo-random generator so lush meadow layout is crisp & repeatable
    let seed = 48271;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Build a low-poly 3-blade crossed grass tuft geometry with roots pinned at y = 0
    const buildTuftGeo = () => {
      const pos = [];
      const norms = [];
      const blades = [
        { ang: 0, w: 0.13, h: 0.48, tilt: 0.08 },
        { ang: Math.PI / 3, w: 0.12, h: 0.42, tilt: -0.07 },
        { ang: (Math.PI * 2) / 3, w: 0.13, h: 0.45, tilt: 0.06 }
      ];
      blades.forEach((b) => {
        const c = Math.cos(b.ang);
        const s = Math.sin(b.ang);
        const hw = b.w;
        pos.push(-hw * c, 0, -hw * s);
        pos.push(hw * c, 0, hw * s);
        pos.push(b.tilt * s, b.h, b.tilt * c);
        norms.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
      return geo;
    };

    // Safe green lawn zones grouped into spatial chunks for tight frustum + distance culling
    const grassZones = [
      // Chunk 0: Central Park 4 turf quadrants
      { chunk: 0, x0: 5.8, x1: 15.1, z0: 49.4, z1: 63.4, y: 0.11, n: 105, fn: 45 },
      { chunk: 0, x0: 19.9, x1: 29.2, z0: 49.4, z1: 63.4, y: 0.11, n: 105, fn: 45 },
      { chunk: 0, x0: 5.8, x1: 15.1, z0: 68.6, z1: 82.6, y: 0.11, n: 105, fn: 45 },
      { chunk: 0, x0: 19.9, x1: 29.2, z0: 68.6, z1: 82.6, y: 0.11, n: 105, fn: 45 },
      // Chunk 1: Garage side greenbelts (West & East lawns)
      { chunk: 1, x0: -38.0, x1: -27.5, z0: -28.0, z1: 8.5, y: -0.17, n: 85, fn: 32 },
      { chunk: 1, x0: 21.5, x1: 31.8, z0: -28.0, z1: 8.5, y: -0.17, n: 85, fn: 32 },
      // Chunk 2: Residential front & side lawns
      { chunk: 2, x0: -63.0, x1: -55.0, z0: 46.0, z1: 86.0, y: -0.17, n: 90, fn: 32 },
      { chunk: 2, x0: -63.0, x1: -55.0, z0: -26.0, z1: 24.0, y: -0.17, n: 85, fn: 28 },
      { chunk: 2, x0: -98.0, x1: -82.0, z0: 48.0, z1: 84.0, y: -0.17, n: 65, fn: 20 },
      // Chunk 3: South waterfront greenbelt
      { chunk: 3, x0: -34.0, x1: 30.0, z0: 102.5, z1: 108.0, y: -0.17, n: 75, fn: 24 },
      { chunk: 3, x0: 50.0, x1: 102.0, z0: 102.5, z1: 108.0, y: -0.17, n: 65, fn: 18 },
      // Chunk 4: North greenbelt
      { chunk: 4, x0: -34.0, x1: 30.0, z0: -46.8, z1: -44.8, y: -0.17, n: 45, fn: 16 }
    ];

    const chunkGrass = [[], [], [], [], []];
    const chunkFlowers = [[], [], [], [], []];

    const isClearOfFountain = (x, z) => {
      const dx = x - 17.5;
      const dz = z - 66.0;
      return dx * dx + dz * dz > 26.5;
    };

    grassZones.forEach((z) => {
      for (let i = 0; i < z.n; i++) {
        const px = z.x0 + rand() * (z.x1 - z.x0);
        const pz = z.z0 + rand() * (z.z1 - z.z0);
        if (!isClearOfFountain(px, pz)) continue;
        chunkGrass[z.chunk].push([px, z.y, pz, 0.72 + rand() * 0.65, rand() * Math.PI * 2]);
      }
      for (let i = 0; i < z.fn; i++) {
        const px = z.x0 + rand() * (z.x1 - z.x0);
        const pz = z.z0 + rand() * (z.z1 - z.z0);
        if (!isClearOfFountain(px, pz)) continue;
        chunkFlowers[z.chunk].push([px, z.y, pz, 0.8 + rand() * 0.45, rand() * Math.PI * 2]);
      }
    });

    const dummy = new THREE.Object3D();
    const tmpCol = new THREE.Color();

    // Shared geometries & wind-swaying materials across all flora chunks
    const grassGeo = buildTuftGeo();
    const grassMat = this._applyWindSway(
      new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
      0.28,
      2.55,
      0.0
    );
    const stemGeo = new THREE.BoxGeometry(0.055, 0.42, 0.055);
    stemGeo.translate(0, 0.21, 0);
    const stemMat = this._applyWindSway(this._makeLambert('#15803d'), 0.30, 2.55, 0.0);
    const blossomGeo = new THREE.DodecahedronGeometry(0.125, 0);
    blossomGeo.translate(0, 0.44, 0);
    const blossomMat = this._applyWindSway(
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      0.30,
      2.55,
      0.0
    );

    const grassPalette = ['#22c55e', '#4ade80', '#16a34a', '#84cc16', '#15803d'];
    const flowerColors = ['#facc15', '#fb7185', '#f472b6', '#60a5fa', '#fb923c', '#fef08a', '#c084fc', '#ffffff'];

    for (let cIdx = 0; cIdx < chunkGrass.length; cIdx++) {
      const gSpots = chunkGrass[cIdx];
      const fSpots = chunkFlowers[cIdx];
      if (!gSpots.length && !fSpots.length) continue;

      const cGroup = new THREE.Group();
      cGroup.name = `FloraChunk_${cIdx}`;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

      if (gSpots.length > 0) {
        const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, gSpots.length);
        grassMesh.castShadow = false;
        grassMesh.receiveShadow = false;
        grassMesh.frustumCulled = false;
        for (let i = 0; i < gSpots.length; i++) {
          const [gx, gy, gz, sc, ry] = gSpots[i];
          if (gx < minX) minX = gx;
          if (gx > maxX) maxX = gx;
          if (gz < minZ) minZ = gz;
          if (gz > maxZ) maxZ = gz;
          dummy.position.set(gx, gy, gz);
          dummy.rotation.set(0, ry, 0);
          dummy.scale.set(sc, sc * (0.85 + (i % 4) * 0.12), sc);
          dummy.updateMatrix();
          grassMesh.setMatrixAt(i, dummy.matrix);
          tmpCol.copy(this._srgbColor(grassPalette[i % grassPalette.length]));
          grassMesh.setColorAt(i, tmpCol);
        }
        grassMesh.instanceMatrix.needsUpdate = true;
        if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
        cGroup.add(grassMesh);
      }

      if (fSpots.length > 0) {
        const stemMesh = new THREE.InstancedMesh(stemGeo, stemMat, fSpots.length);
        const blossomMesh = new THREE.InstancedMesh(blossomGeo, blossomMat, fSpots.length);
        stemMesh.castShadow = false;
        stemMesh.receiveShadow = false;
        stemMesh.frustumCulled = false;
        blossomMesh.castShadow = false;
        blossomMesh.receiveShadow = false;
        blossomMesh.frustumCulled = false;
        for (let i = 0; i < fSpots.length; i++) {
          const [fx, fy, fz, sc, ry] = fSpots[i];
          if (fx < minX) minX = fx;
          if (fx > maxX) maxX = fx;
          if (fz < minZ) minZ = fz;
          if (fz > maxZ) maxZ = fz;
          dummy.position.set(fx, fy, fz);
          dummy.rotation.set(0, ry, 0);
          dummy.scale.set(sc, sc, sc);
          dummy.updateMatrix();
          stemMesh.setMatrixAt(i, dummy.matrix);
          blossomMesh.setMatrixAt(i, dummy.matrix);
          tmpCol.copy(this._srgbColor(flowerColors[i % flowerColors.length]));
          blossomMesh.setColorAt(i, tmpCol);
        }
        stemMesh.instanceMatrix.needsUpdate = true;
        blossomMesh.instanceMatrix.needsUpdate = true;
        if (blossomMesh.instanceColor) blossomMesh.instanceColor.needsUpdate = true;
        cGroup.add(stemMesh, blossomMesh);
      }

      floraGroup.add(cGroup);
      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const rad = Math.hypot((maxX - minX) * 0.5 + 2, 2, (maxZ - minZ) * 0.5 + 2);
      this._registerCullChunk(cGroup, cx, 0.3, cz, rad, 130, false);
    }

    this.game._freezeStatic(floraGroup);
    this.root.add(floraGroup);
  }

  /* =========================================================
     8C. LUSH BOUNDARY FOREST (4-BAND FRUSTUM-CULLED WOODLANDS)
     ========================================================= */
  _buildBoundaryForest() {
    const forestGroup = new THREE.Group();
    forestGroup.name = 'CityBoundaryForest';

    let seed = 91823;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Keep clean highway openings where major avenues exit into the surrounding woods
    const isOnHighway = (x, z) => {
      if (Math.abs(z - 36) < 10.5 || Math.abs(z - (-38)) < 10.5 || Math.abs(z - 94) < 10.5) return true;
      if (Math.abs(x - (-46)) < 10.5 || Math.abs(x - 40) < 10.5 || Math.abs(x - 112) < 10.5 || Math.abs(x - (-112)) < 10.5) return true;
      return false;
    };

    // Shared pine & oak geometries/materials across all 4 directional forest bands
    const trunkGeo = new THREE.CylinderGeometry(0.36, 0.56, 3.8, 6);
    const coneLowGeo = new THREE.ConeGeometry(2.85, 5.4, 7);
    const coneTopGeo = new THREE.ConeGeometry(2.05, 4.4, 7);
    const trunkMat = this._makeLambert('#5c3a21');
    const coneLowMat = this._applyWindSway(new THREE.MeshLambertMaterial({ color: 0xffffff }), 0.065, 1.5, -2.8);
    const coneTopMat = this._applyWindSway(new THREE.MeshLambertMaterial({ color: 0xffffff }), 0.095, 1.65, -2.2);

    const oTrunkGeo = new THREE.CylinderGeometry(0.42, 0.62, 4.0, 6);
    const oCrownGeo = new THREE.DodecahedronGeometry(3.1, 0);
    const oTrunkMat = this._makeLambert('#6b4423');
    const oCrownMat = this._applyWindSway(new THREE.MeshLambertMaterial({ color: 0xffffff }), 0.085, 1.7, -3.1);

    const dummy = new THREE.Object3D();
    const tmpCol = new THREE.Color();
    const pineGreens = ['#14532d', '#166534', '#15803d', '#1e4620', '#2d6a4f'];
    const oakGreens = ['#166534', '#15803d', '#3f6212', '#22c55e', '#4d7c0f'];

    // Split into 8 compact directional sub-bands so off-screen woodland edges are 100% frustum-culled!
    const bands = [
      { name: 'WestN', xMin: -172, xMax: -124, zMin: -148, zMax: 5, count: 63 },
      { name: 'WestS', xMin: -172, xMax: -124, zMin: 5, zMax: 158, count: 62 },
      { name: 'EastN', xMin: 124, xMax: 172, zMin: -148, zMax: 5, count: 63 },
      { name: 'EastS', xMin: 124, xMax: 172, zMin: 5, zMax: 158, count: 62 },
      { name: 'NorthW', xMin: -130, xMax: 0, zMin: -150, zMax: -100, count: 55 },
      { name: 'NorthE', xMin: 0, xMax: 130, zMin: -150, zMax: -100, count: 55 },
      { name: 'SouthW', xMin: -130, xMax: 0, zMin: 108, zMax: 158, count: 55 },
      { name: 'SouthE', xMin: 0, xMax: 130, zMin: 108, zMax: 158, count: 55 }
    ];

    bands.forEach((band) => {
      const pines = [];
      const oaks = [];
      for (let i = 0; i < band.count; i++) {
        const x = band.xMin + rand() * (band.xMax - band.xMin);
        const z = band.zMin + rand() * (band.zMax - band.zMin);
        if (isOnHighway(x, z)) continue;
        const sc = 1.05 + rand() * 0.95;
        const ry = rand() * Math.PI * 2;
        if (rand() < 0.72) pines.push([x, z, sc, ry]);
        else oaks.push([x, z, sc, ry]);
      }
      if (!pines.length && !oaks.length) return;

      const bGroup = new THREE.Group();
      bGroup.name = `ForestBand_${band.name}`;

      if (pines.length > 0) {
        const pTrunks = new THREE.InstancedMesh(trunkGeo, trunkMat, pines.length);
        const pLow = new THREE.InstancedMesh(coneLowGeo, coneLowMat, pines.length);
        const pTop = new THREE.InstancedMesh(coneTopGeo, coneTopMat, pines.length);
        pTrunks.frustumCulled = false;
        pLow.frustumCulled = false;
        pTop.frustumCulled = false;

        for (let i = 0; i < pines.length; i++) {
          const [x, z, sc, ry] = pines[i];
          dummy.position.set(x, 1.7 * sc - 0.2, z);
          dummy.rotation.set(0, ry, 0);
          dummy.scale.set(sc, sc, sc);
          dummy.updateMatrix();
          pTrunks.setMatrixAt(i, dummy.matrix);

          dummy.position.set(x, 5.2 * sc - 0.2, z);
          dummy.scale.set(sc, sc, sc);
          dummy.updateMatrix();
          pLow.setMatrixAt(i, dummy.matrix);

          dummy.position.set(x, 8.2 * sc - 0.2, z);
          dummy.scale.set(sc, sc, sc);
          dummy.updateMatrix();
          pTop.setMatrixAt(i, dummy.matrix);

          tmpCol.copy(this._srgbColor(pineGreens[i % pineGreens.length]));
          pLow.setColorAt(i, tmpCol);
          tmpCol.multiplyScalar(1.12);
          pTop.setColorAt(i, tmpCol);
        }
        pTrunks.instanceMatrix.needsUpdate = true;
        pLow.instanceMatrix.needsUpdate = true;
        pTop.instanceMatrix.needsUpdate = true;
        if (pLow.instanceColor) pLow.instanceColor.needsUpdate = true;
        if (pTop.instanceColor) pTop.instanceColor.needsUpdate = true;
        bGroup.add(pTrunks, pLow, pTop);
      }

      if (oaks.length > 0) {
        const oTrunks = new THREE.InstancedMesh(oTrunkGeo, oTrunkMat, oaks.length);
        const oCrowns = new THREE.InstancedMesh(oCrownGeo, oCrownMat, oaks.length);
        oTrunks.frustumCulled = false;
        oCrowns.frustumCulled = false;

        for (let i = 0; i < oaks.length; i++) {
          const [x, z, sc, ry] = oaks[i];
          dummy.position.set(x, 1.8 * sc - 0.2, z);
          dummy.rotation.set(0, ry, 0);
          dummy.scale.set(sc, sc, sc);
          dummy.updateMatrix();
          oTrunks.setMatrixAt(i, dummy.matrix);

          dummy.position.set(x, 5.1 * sc - 0.2, z);
          dummy.scale.set(sc * 1.1, sc * 0.9, sc * 1.1);
          dummy.updateMatrix();
          oCrowns.setMatrixAt(i, dummy.matrix);

          tmpCol.copy(this._srgbColor(oakGreens[i % oakGreens.length]));
          oCrowns.setColorAt(i, tmpCol);
        }
        oTrunks.instanceMatrix.needsUpdate = true;
        oCrowns.instanceMatrix.needsUpdate = true;
        if (oCrowns.instanceColor) oCrowns.instanceColor.needsUpdate = true;
        bGroup.add(oTrunks, oCrowns);
      }

      forestGroup.add(bGroup);
      const cx = (band.xMin + band.xMax) * 0.5;
      const cz = (band.zMin + band.zMax) * 0.5;
      const rad = Math.hypot((band.xMax - band.xMin) * 0.5 + 8, 14, (band.zMax - band.zMin) * 0.5 + 8);
      this._registerCullChunk(bGroup, cx, 7.0, cz, rad, 310, false);
    });

    this.game._freezeStatic(forestGroup);
    this.root.add(forestGroup);
  }

  /* =========================================================
     8C-2. FAKE FOG BOUNDARIES (LAYERED HORIZON FADE-OUT)
     ========================================================= */
  _buildBoundaryFog() {
    if (!this.skyUniforms) return;
    const fogGroup = new THREE.Group();
    fogGroup.name = 'CityBoundaryFakeFog';

    const cx = 0;
    const cz = 10; // Midpoint of playable Z [-86, 106] & ground plane center

    // Helper: closed rounded-rectangle perimeter ribbon facing INWARD (FrontSide)
    // so looking outward reveals layered mist while looking back into the city never clips the camera
    const createInwardRibbon = (halfW, halfD, cornerR, height, baseY, cornerSegs = 8) => {
      const r = Math.min(cornerR, halfW * 0.45, halfD * 0.45);
      const iw = halfW - r;
      const id = halfD - r;

      // Trace CCW perimeter in XZ: East -> North -> West -> South
      // Using (cos(a), -sin(a)) from a = 0 -> 2*PI so inward normals point toward (cx, cz)
      const pts = [];
      const addArc = (acx, acz, a0, a1) => {
        for (let i = 0; i <= cornerSegs; i++) {
          const a = a0 + (a1 - a0) * (i / cornerSegs);
          pts.push([acx + Math.cos(a) * r, acz - Math.sin(a) * r]);
        }
      };
      // NE corner (0 -> PI/2), NW corner (PI/2 -> PI), SW corner (PI -> 3PI/2), SE corner (3PI/2 -> 2PI)
      addArc(cx + iw, cz - id, 0, Math.PI * 0.5);
      addArc(cx - iw, cz - id, Math.PI * 0.5, Math.PI);
      addArc(cx - iw, cz + id, Math.PI, Math.PI * 1.5);
      addArc(cx + iw, cz + id, Math.PI * 1.5, Math.PI * 2);
      // Close loop cleanly back to first vertex
      pts.push([pts[0][0], pts[0][1]]);

      const count = pts.length;
      const positions = new Float32Array(count * 2 * 3);
      const uvs = new Float32Array(count * 2 * 2);
      const indices = [];

      let accumLen = 0;
      for (let i = 0; i < count; i++) {
        if (i > 0) {
          accumLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        }
        const u = accumLen * 0.01;
        const px = pts[i][0];
        const pz = pts[i][1];

        const vi = i * 2;
        positions[vi * 3] = px;
        positions[vi * 3 + 1] = baseY;
        positions[vi * 3 + 2] = pz;
        uvs[vi * 2] = u;
        uvs[vi * 2 + 1] = 0;

        positions[(vi + 1) * 3] = px;
        positions[(vi + 1) * 3 + 1] = baseY + height;
        positions[(vi + 1) * 3 + 2] = pz;
        uvs[(vi + 1) * 2] = u;
        uvs[(vi + 1) * 2 + 1] = 1;

        if (i < count - 1) {
          const a = vi;
          const b = vi + 1;
          const c = vi + 2;
          const d = vi + 3;
          // Inward-facing winding toward city center
          indices.push(a, b, c, c, b, d);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeBoundingSphere();
      return geo;
    };

    const curtainVert = `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;

    const curtainFrag = `
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunGlowColor;
      uniform float uSunGlowStrength;
      uniform float uWindTime;
      uniform float uBaseOpacity;
      uniform float uMistLift;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        vec3 toFrag = vWorldPos - cameraPosition;
        float camDist = length(toFrag);
        vec3 dir = toFrag / max(camDist, 0.0001);

        // Evaluate exact sky-dome gradient along camera ray for seamless horizon blend
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 skyCol = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
        skyCol = mix(skyCol, uZenithColor, smoothstep(0.22, 0.88, h));

        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float halo = pow(sunDot, 7.0) * 0.42 + pow(sunDot, 48.0) * 0.55;
        float horizonBand = exp(-abs(dir.y) * 5.0) * pow(sunDot, 2.5) * 0.45;
        skyCol += uSunGlowColor * (halo + horizonBand) * uSunGlowStrength;

        // Soft luminous atmospheric haze near ground, dissolving cleanly into sky upward
        float lowerMask = 1.0 - smoothstep(0.0, 0.72, vUv.y);
        vec3 mistCol = mix(skyCol, uHorizonColor * 1.06 + vec3(0.025), uMistLift * lowerMask);

        // Gentle animated drifting mist wisps
        float w1 = sin(vWorldPos.x * 0.042 + vWorldPos.z * 0.036 + uWindTime * 0.22 + vUv.y * 4.0);
        float w2 = cos(vWorldPos.x * 0.078 - vWorldPos.z * 0.068 - uWindTime * 0.16 + vUv.y * 7.0);
        float wisp = 0.90 + 0.10 * (w1 * 0.6 + w2 * 0.4) * lowerMask;

        // Smooth top feather + soft camera-proximity fade
        float vFade = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.65);
        float camFade = smoothstep(2.0, 10.0, camDist);
        float alpha = clamp(uBaseOpacity * vFade * wisp * camFade, 0.0, 1.0);
        if (alpha < 0.004) discard;

        gl_FragColor = vec4(mistCol, alpha);
      }
    `;

    // 4 concentric fake-fog bands stepping from the walkable border out past the forest
    const rings = [
      { halfW: 115, halfD: 103, cornerR: 16, height: 24, opacity: 0.24, mistLift: 0.20, order: 6 },
      { halfW: 127, halfD: 115, cornerR: 22, height: 36, opacity: 0.42, mistLift: 0.16, order: 5 },
      { halfW: 143, halfD: 131, cornerR: 28, height: 54, opacity: 0.68, mistLift: 0.10, order: 4 },
      { halfW: 164, halfD: 152, cornerR: 36, height: 84, opacity: 0.98, mistLift: 0.00, order: 3 }
    ];

    rings.forEach((ring) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uZenithColor: this.skyUniforms.uZenithColor,
          uMidColor: this.skyUniforms.uMidColor,
          uHorizonColor: this.skyUniforms.uHorizonColor,
          uSunDir: this.skyUniforms.uSunDir,
          uSunGlowColor: this.skyUniforms.uSunGlowColor,
          uSunGlowStrength: this.skyUniforms.uSunGlowStrength,
          uWindTime: this.windUniform,
          uBaseOpacity: { value: ring.opacity },
          uMistLift: { value: ring.mistLift }
        },
        vertexShader: curtainVert,
        fragmentShader: curtainFrag,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        fog: false,
        side: THREE.FrontSide
      });

      const mesh = new THREE.Mesh(
        createInwardRibbon(ring.halfW, ring.halfD, ring.cornerR, ring.height, -1.5, 8),
        mat
      );
      mesh.renderOrder = ring.order;
      mesh.frustumCulled = false;
      fogGroup.add(mesh);
    });

    // Horizontal ground-edge mist blanket so roads, lane markings & outer grass fade cleanly
    // into horizon fog from both street level and high up on the Ferris wheel
    const groundFadeMat = new THREE.ShaderMaterial({
      uniforms: {
        uHorizonColor: this.skyUniforms.uHorizonColor,
        uSunDir: this.skyUniforms.uSunDir,
        uSunGlowColor: this.skyUniforms.uSunGlowColor,
        uSunGlowStrength: this.skyUniforms.uSunGlowStrength,
        uWindTime: this.windUniform
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uHorizonColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunGlowColor;
        uniform float uSunGlowStrength;
        uniform float uWindTime;
        varying vec3 vWorldPos;

        void main() {
          // Signed distance outside playable rounded rectangle centered at (0, 10)
          vec2 p = vWorldPos.xz - vec2(0.0, 10.0);
          vec2 b = vec2(106.0, 94.0) - vec2(14.0);
          vec2 q = abs(p) - b;
          float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 14.0;

          if (sd <= 0.0) discard;

          // Subtle organic drift on the inner transition edge
          float drift = sin(vWorldPos.x * 0.055 + uWindTime * 0.25) * cos(vWorldPos.z * 0.055 - uWindTime * 0.19) * 3.5;
          float t = smoothstep(0.0, 56.0, sd + drift);
          float alpha = pow(t, 1.15);
          if (alpha < 0.004) discard;

          vec3 dir = normalize(vWorldPos - cameraPosition);
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 7.0) * 0.25 + pow(sunDot, 2.5) * 0.28;
          vec3 col = uHorizonColor + uSunGlowColor * halo * uSunGlowStrength;

          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });

    const groundSkirt = new THREE.Mesh(new THREE.PlaneGeometry(436, 436, 1, 1), groundFadeMat);
    groundSkirt.rotation.x = -Math.PI * 0.5;
    groundSkirt.position.set(cx, 0.04, cz);
    groundSkirt.renderOrder = 2;
    groundSkirt.frustumCulled = false;
    fogGroup.add(groundSkirt);

    this.game._freezeStatic(fogGroup);
    this.root.add(fogGroup);
  }

  /* =========================================================
     8D. WALKING STREET PEDESTRIANS ON CITY SIDEWALKS
     ========================================================= */
  _buildWalkingPedestrians() {
    if (!this.game || !this.game.resources) return;
    const pedGroup = new THREE.Group();
    pedGroup.name = 'CityWalkingPedestrians';

    const compileSidewalkLoop = (pts) => {
      const segs = [];
      let total = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        segs.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], len, yaw: Math.atan2(dx, dz), start: total });
        total += len;
      }
      return { segs, total };
    };

    // 4 clean sidewalk routes strictly along concrete walkways (clockwise & counter-clockwise!)
    const loops = [
      // Loop 0: Sunset Diner & Central Park outer sidewalk (clockwise)
      compileSidewalkLoop([[-35.2, 44.8], [29.6, 44.8], [29.6, 84.8], [-35.2, 84.8]]),
      // Loop 1: Sunset Diner & Central Park outer sidewalk (counter-clockwise)
      compileSidewalkLoop([[29.0, 45.4], [-34.6, 45.4], [-34.6, 84.2], [29.0, 84.2]]),
      // Loop 2: Starlight Ferris Wheel & Boardwalk perimeter
      compileSidewalkLoop([[50.0, 44.8], [101.6, 44.8], [101.6, 84.8], [50.0, 84.8]]),
      // Loop 3: East Downtown Skyline block sidewalk
      compileSidewalkLoop([[50.2, -27.4], [101.4, -27.4], [101.4, 25.8], [50.2, 25.8]]),
      // Loop 4: Residential West Avenue promenade
      compileSidewalkLoop([[-54.0, -24.0], [-54.0, 24.0], [-56.0, 24.0], [-56.0, -24.0]]),
      // Loop 5: Garage East Sidewalk casual strollers (clear of waiting chairs & benches)
      compileSidewalkLoop([[28.8, 27.6], [31.4, 27.6], [31.4, 11.2], [28.8, 11.2]])
    ];

    const outfits = [
      { head: '#f5cd30', torso: '#0ea5e9', arms: '#f5cd30', legs: '#1e293b', face: 'smile' },
      { head: '#fde047', torso: '#e11d48', arms: '#fde047', legs: '#0f172a', face: 'excited' },
      { head: '#f5cd30', torso: '#16a34a', arms: '#f5cd30', legs: '#334155', face: 'smirk' },
      { head: '#fcd34d', torso: '#f97316', arms: '#fcd34d', legs: '#1e3a8a', face: 'shades' },
      { head: '#fde68a', torso: '#8b5cf6', arms: '#fde68a', legs: '#1e293b', face: 'wink' },
      { head: '#f5cd30', torso: '#ec4899', arms: '#f5cd30', legs: '#334155', face: 'smile' },
      { head: '#fcd34d', torso: '#14b8a6', arms: '#fcd34d', legs: '#0f172a', face: 'focused' },
      { head: '#f5cd30', torso: '#eab308', arms: '#f5cd30', legs: '#1e293b', face: 'excited' }
    ];

    // Distribute 16 pedestrians evenly across the city sidewalks
    const pedSpecs = [
      { loopIdx: 0, frac: 0.06, speed: 3.1 },
      { loopIdx: 0, frac: 0.34, speed: 2.7 },
      { loopIdx: 0, frac: 0.68, speed: 3.3 },
      { loopIdx: 1, frac: 0.14, speed: 2.9 },
      { loopIdx: 1, frac: 0.52, speed: 3.2 },
      { loopIdx: 1, frac: 0.85, speed: 2.6 },
      { loopIdx: 2, frac: 0.10, speed: 3.0 },
      { loopIdx: 2, frac: 0.42, speed: 2.8 },
      { loopIdx: 2, frac: 0.76, speed: 3.4 },
      { loopIdx: 3, frac: 0.08, speed: 3.2 },
      { loopIdx: 3, frac: 0.38, speed: 2.9 },
      { loopIdx: 3, frac: 0.72, speed: 3.5 },
      { loopIdx: 4, frac: 0.15, speed: 2.6 },
      { loopIdx: 4, frac: 0.62, speed: 2.9 },
      { loopIdx: 5, frac: 0.08, speed: 2.5 },
      { loopIdx: 5, frac: 0.55, speed: 2.8 }
    ];

    const pedScale = 0.62;
    pedSpecs.forEach((spec, idx) => {
      const model = this.game.resources.cloneGLB('player.glb');
      if (!model) return;
      const style = outfits[idx % outfits.length];
      const rig = this.game._setupNoobCharacterRig(model, style, style.face);

      const holder = new THREE.Group();
      rig.rigRoot.scale.setScalar(pedScale);
      holder.add(rig.rigRoot);
      pedGroup.add(holder);

      const loop = loops[spec.loopIdx];
      this.walkingPeds.push({
        holder,
        leftArm: rig.leftArmPivot,
        rightArm: rig.rightArmPivot,
        leftLeg: rig.leftLegPivot,
        rightLeg: rig.rightLegPivot,
        loop,
        dist: spec.frac * loop.total,
        speed: spec.speed,
        yaw: 0,
        walkCycle: idx * 1.4,
        initialized: false
      });
    });

    this.root.add(pedGroup);
  }

  _updateWalkingPedestrians(dt) {
    const hasFrust = this._hasFrustum;
    const cx = this._camPos.x;
    const cz = this._camPos.z;
    const sphere = this._tmpSphere;
    for (let i = 0; i < this.walkingPeds.length; i++) {
      const p = this.walkingPeds[i];
      p.dist = (p.dist + p.speed * dt) % p.loop.total;
      const segs = p.loop.segs;
      let seg = segs[segs.length - 1];
      for (let s = 0; s < segs.length; s++) {
        if (p.dist >= segs[s].start && p.dist < segs[s].start + segs[s].len) {
          seg = segs[s];
          break;
        }
      }
      const t = (p.dist - seg.start) / Math.max(0.001, seg.len);
      const px = seg.ax + (seg.bx - seg.ax) * t;
      const pz = seg.az + (seg.bz - seg.az) * t;

      if (hasFrust) {
        const dx = px - cx;
        const dz = pz - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq > 105 * 105) {
          p.holder.visible = false;
          continue;
        }
        sphere.center.set(px, 1.1, pz);
        sphere.radius = 2.8;
        const inView = this._frustum.intersectsSphere(sphere);
        const keep = inView || dSq < 30 * 30;
        p.holder.visible = keep;
        if (!keep) continue;
      }

      if (!p.initialized) {
        p.yaw = seg.yaw;
        p.initialized = true;
      } else {
        let dy = seg.yaw - p.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        p.yaw += dy * (1 - Math.exp(-10 * dt));
      }

      p.walkCycle += dt * p.speed * 3.1;
      const swing = Math.sin(p.walkCycle) * 0.68;
      const bob = Math.abs(Math.sin(p.walkCycle)) * 0.045;

      p.holder.position.set(px, 0.0 + bob, pz);
      p.holder.rotation.y = p.yaw;
      p.leftLeg.rotation.x = swing;
      p.rightLeg.rotation.x = -swing;
      p.leftArm.rotation.x = -swing * 0.8;
      p.rightArm.rotation.x = swing * 0.8;
    }
  }

  /* =========================================================
     9. ANIMATED RUNNING TRAFFIC CARS ON LOOPING CITY AVENUES
     ========================================================= */
  _buildTrafficCars() {
    const trafficGroup = new THREE.Group();
    trafficGroup.name = 'CityTrafficCars';

    // Shared traffic headlight & taillight materials (brighten automatically at night!)
    const headLightMat = this._makeBasic('#fffbeb');
    const tailLightMat = this._makeBasic('#ef4444');
    this.nightMaterials.headlights.push(headLightMat);
    this.nightMaterials.taillights.push(tailLightMat);

    const glassMat = this._makeLambert('#1e293b');
    const wheelMat = this._makeLambert('#111827');
    const hubMat = this._makeLambert('#cbd5e1');
    const bumperMat = this._makeLambert('#334155');
    // Shared wheel & hub geometries across all 14 traffic cars
    const sharedWheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.32, 10);
    sharedWheelGeo.rotateZ(Math.PI / 2);
    const sharedHubGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.35, 8);
    sharedHubGeo.rotateZ(Math.PI / 2);

    const buildTrafficCarMesh = (colorHex, style) => {
      const car = new THREE.Group();
      const bodyMat = this._makeLambert(colorHex);
      const isTruck = style === 'truck';
      const isTaxi = style === 'taxi';
      const isSport = style === 'sport';

      const len = isTruck ? 4.8 : (isSport ? 4.4 : 4.2);
      const wid = isTruck ? 2.15 : 1.96;
      const bodyH = isSport ? 0.62 : (isTruck ? 0.86 : 0.72);

      // Lower chassis hull
      this._addBox(car, wid, bodyH, len, bodyMat, 0, 0.42 + bodyH * 0.5, 0, true, true);
      // Front & rear bumpers
      this._addBox(car, wid + 0.08, 0.24, 0.24, bumperMat, 0, 0.48, len * 0.5 + 0.04, false, false);
      this._addBox(car, wid + 0.08, 0.24, 0.24, bumperMat, 0, 0.48, -len * 0.5 - 0.04, false, false);

      // Cabin greenhouse
      const cabLen = isTruck ? 1.85 : (isSport ? 1.8 : 2.15);
      const cabH = isSport ? 0.58 : (isTruck ? 0.85 : 0.72);
      const cabZ = isTruck ? 0.62 : -0.15;
      this._addBox(car, wid - 0.22, cabH, cabLen, bodyMat, 0, 0.42 + bodyH + cabH * 0.5, cabZ, true, true);
      // Tinted wrap-around windshield & side glass
      this._addBox(car, wid - 0.16, cabH * 0.74, cabLen - 0.16, glassMat, 0, 0.42 + bodyH + cabH * 0.48, cabZ, false, false);
      this._addBox(car, wid - 0.34, cabH * 0.74, cabLen + 0.04, glassMat, 0, 0.42 + bodyH + cabH * 0.48, cabZ, false, false);

      // Taxi rooftop beacon sign
      if (isTaxi) {
        this._addBox(car, 0.72, 0.24, 0.32, headLightMat, 0, 0.42 + bodyH + cabH + 0.12, cabZ, false, false);
      }

      // Glowing Headlights (+Z front) & Taillights (-Z rear)
      [-wid * 0.33, wid * 0.33].forEach((lx) => {
        this._addBox(car, 0.36, 0.20, 0.1, headLightMat, lx, 0.68, len * 0.5 + 0.03, false, false);
        this._addBox(car, 0.38, 0.18, 0.1, tailLightMat, lx, 0.68, -len * 0.5 - 0.03, false, false);
      });

      // 4 Rotating Wheels (reusing shared geometries)
      const wheels = [];
      [[-wid * 0.48, len * 0.31], [wid * 0.48, len * 0.31], [-wid * 0.48, -len * 0.31], [wid * 0.48, -len * 0.31]].forEach(([wx, wz]) => {
        const wg = new THREE.Group();
        wg.position.set(wx, 0.42, wz);
        wg.add(new THREE.Mesh(sharedWheelGeo, wheelMat));
        wg.add(new THREE.Mesh(sharedHubGeo, hubMat));
        car.add(wg);
        wheels.push(wg);
      });

      return { mesh: car, wheels };
    };

    // Build two clean closed right-hand city avenue traffic loops!
    // Loop A (Clockwise Inner Downtown Ring: Main Blvd Eastbound Z=39.2 -> East Ave Northbound X=43.2 -> North Ave Westbound Z=-41.2 -> West Ave Southbound X=-49.2)
    // Wait: let's keep right-hand driving!
    // Going +X (East): right lane is Z + 3.2 -> Z = 39.2
    // Going -Z (North): right lane is X + 3.2 -> X = 43.2
    // Going -X (West): right lane is Z - 3.2 -> Z = -41.2
    // Going +Z (South): right lane is X - 3.2 -> X = -49.2
    const innerLoop = [
      [-49.2, 39.2], [43.2, 39.2], [43.2, -41.2], [-49.2, -41.2]
    ];

    // Loop B (Counter-Clockwise Outer City Loop passing Restaurant, Park & Ferris Wheel!)
    // Going -X (West) on Main Blvd: right lane is Z - 3.2 -> Z = 32.8
    // Going +Z (South) on West Ave: right lane is X - 3.2 -> X = -49.2 (use Far West -115.2 for wide outer ring!)
    // Going +X (East) on South Park Ave: right lane is Z + 3.2 -> Z = 97.2
    // Going -Z (North) on Far East Ave: right lane is X + 3.2 -> X = 115.2
    const outerLoop = [
      [115.2, 32.8], [-115.2, 32.8], [-115.2, 97.2], [115.2, 97.2]
    ];

    // Loop C (East-South Ferris Wheel Loop: East Ave Southbound X=36.8 -> South Ave Eastbound Z=97.2 -> Far East Northbound X=115.2 -> North Ave Westbound Z=-41.2)
    const eastLoop = [
      [36.8, -34.8], [36.8, 90.8], [108.8, 90.8], [108.8, -34.8]
    ];

    const compileLoop = (pts) => {
      const segs = [];
      let total = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz);
        segs.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], len, yaw: Math.atan2(dx, dz), start: total });
        total += len;
      }
      return { segs, total };
    };

    const loops = [compileLoop(innerLoop), compileLoop(outerLoop), compileLoop(eastLoop)];

    const carPalette = [
      { color: '#ef4444', style: 'sedan' },
      { color: '#facc15', style: 'taxi' },
      { color: '#2563eb', style: 'sport' },
      { color: '#10b981', style: 'sedan' },
      { color: '#f97316', style: 'truck' },
      { color: '#f8fafc', style: 'sedan' },
      { color: '#a855f7', style: 'sport' },
      { color: '#06b6d4', style: 'sedan' },
      { color: '#facc15', style: 'taxi' },
      { color: '#dc2626', style: 'truck' },
      { color: '#3b82f6', style: 'sedan' },
      { color: '#ec4899', style: 'sport' },
      { color: '#22c55e', style: 'truck' },
      { color: '#e2e8f0', style: 'sedan' }
    ];

    carPalette.forEach((spec, idx) => {
      const loopIdx = idx % loops.length;
      const loop = loops[loopIdx];
      const built = buildTrafficCarMesh(spec.color, spec.style);
      trafficGroup.add(built.mesh);

      const perLoopCount = Math.ceil(carPalette.length / loops.length);
      const slotInLoop = Math.floor(idx / loops.length);
      const startDist = (slotInLoop / perLoopCount) * loop.total;

      this.trafficCars.push({
        mesh: built.mesh,
        wheels: built.wheels,
        loop,
        dist: startDist,
        speed: 13.5 + (idx % 4) * 2.2,
        yaw: 0,
        initialized: false
      });
    });

    this.root.add(trafficGroup);
  }

  /* =========================================================
     10. PUBLIC CONTROLS & PER-FRAME SIMULATION UPDATE
     ========================================================= */
  setCycleMode(mode) {
    const valid = ['AUTO', 'DAWN', 'DAY', 'SUNSET', 'NIGHT'];
    this.cycleMode = valid.includes(mode) ? mode : 'AUTO';
    if (this.cycleMode === 'DAWN') this.timeOfDay = 6.2;
    else if (this.cycleMode === 'DAY') this.timeOfDay = 12.5;
    else if (this.cycleMode === 'SUNSET') this.timeOfDay = 18.25;
    else if (this.cycleMode === 'NIGHT') this.timeOfDay = 23.0;
    this._updateAtmosphere(0);
    this.syncCameraAndShadows();
  }

  getFormattedTime() {
    const totalMins = Math.floor(this.timeOfDay * 60) % (24 * 60);
    const hrs24 = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    const ampm = hrs24 >= 12 ? 'PM' : 'AM';
    const hrs12 = hrs24 % 12 === 0 ? 12 : hrs24 % 12;
    const icon = (this.timeOfDay >= 6.0 && this.timeOfDay < 18.5) ? '☀' : '☾';
    return `${icon} ${hrs12}:${mins < 10 ? '0' : ''}${mins} ${ampm}`;
  }

  _updateAtmosphere(dt) {
    if (this.cycleMode === 'AUTO') {
      this.timeOfDay = (this.timeOfDay + (24 / this.dayDurationSec) * dt) % 24;
    }

    // Sun orbital angle: 6:00 = sunrise (0), 12:00 = zenith (PI/2), 18:00 = sunset (PI), 24:00 = nadir (3PI/2)
    const sunAngle = ((this.timeOfDay - 6) / 24) * Math.PI * 2;
    const sunSin = Math.sin(sunAngle);
    const sunCos = Math.cos(sunAngle);
    this._sunSin = sunSin;

    // Slightly inclined celestial ecliptic for scenic shadows across garage & skyline
    this._sunDir.set(sunCos * 0.88, sunSin, sunCos * 0.42 + 0.22).normalize();
    this._moonDir.copy(this._sunDir).negate();

    if (this.sunMesh) {
      this.sunMesh.position.copy(this._sunDir).multiplyScalar(265);
      this.sunMesh.visible = this._sunDir.y > -0.14;
    }
    if (this.moonMesh) {
      this.moonMesh.position.copy(this._moonDir).multiplyScalar(255);
      this.moonMesh.visible = this._moonDir.y > -0.14;
    }

    // Smooth day / twilight / night blend factors
    const dayFactor = THREE.MathUtils.clamp((sunSin + 0.08) / 0.34, 0, 1);
    const nightFactor = THREE.MathUtils.clamp((-sunSin + 0.08) / 0.28, 0, 1);
    const twilightFactor = Math.exp(-Math.pow((sunSin - 0.02) / 0.19, 2));

    // Zero-GC interpolation using pre-allocated linear-space sky palette
    const pal = this._pal;
    this._cZenith.copy(pal.nightZenith).lerp(pal.dayZenith, dayFactor).lerp(pal.twiZenith, twilightFactor * 0.65);
    this._cMid.copy(pal.nightMid).lerp(pal.dayMid, dayFactor).lerp(pal.twiMid, twilightFactor * 0.72);
    this._cHorizon.copy(pal.nightHorizon).lerp(pal.dayHorizon, dayFactor).lerp(pal.twiHorizon, twilightFactor * 0.85);

    if (this.skyUniforms) {
      this.skyUniforms.uZenithColor.value.copy(this._cZenith);
      this.skyUniforms.uMidColor.value.copy(this._cMid);
      this.skyUniforms.uHorizonColor.value.copy(this._cHorizon);
      this.skyUniforms.uSunDir.value.copy(this._sunDir);
      this.skyUniforms.uSunGlowColor.value.copy(twilightFactor > 0.25 ? pal.sunGlowTwi : pal.sunGlowDay);
      this.skyUniforms.uSunGlowStrength.value = THREE.MathUtils.clamp(dayFactor * 0.5 + twilightFactor * 0.9, 0.05, 1.15);
    }

    // Match scene fog & background seamlessly to horizon
    if (this.scene.fog) this.scene.fog.color.copy(this._cHorizon);
    if (this.scene.background && this.scene.background.isColor) {
      this.scene.background.copy(this._cHorizon);
    }

    // Star visibility & slow celestial rotation
    if (this.starMat) {
      this.starMat.opacity = nightFactor * 0.95;
    }
    if (this.starPoints) {
      this.starPoints.rotation.y += dt * 0.004;
      this.starPoints.visible = nightFactor > 0.02;
    }

    // Cloud tint across day / sunset / night
    if (this.cloudMat) {
      this.cloudMat.color.copy(pal.cloudNight).lerp(pal.cloudDay, dayFactor).lerp(pal.cloudTwi, twilightFactor * 0.7);
      this.cloudMat.opacity = 0.45 + dayFactor * 0.42;
    }

    // Update main directional Sun/Moon light color & intensity (position & target tracked in syncCameraAndShadows)
    const sunLight = this.game.sunLight;
    const hemiLight = this.game.hemiLight;
    const rimLight = this.game.rimLight;

    if (sunLight) {
      if (sunSin >= -0.05) {
        this._cSunColor.copy(pal.sunDay).lerp(pal.sunTwi, twilightFactor * 0.8);
        sunLight.color.copy(this._cSunColor);
        sunLight.intensity = 0.42 + dayFactor * 0.78;
      } else {
        sunLight.color.copy(pal.moonSilver);
        sunLight.intensity = 0.30 + nightFactor * 0.32;
      }
    }

    if (hemiLight) {
      this._cHemiSky.copy(pal.hemiSkyNight).lerp(pal.hemiSkyDay, dayFactor).lerp(pal.hemiSkyTwi, twilightFactor * 0.4);
      this._cHemiGnd.copy(pal.hemiGndNight).lerp(pal.hemiGndDay, dayFactor);
      hemiLight.color.copy(this._cHemiSky);
      hemiLight.groundColor.copy(this._cHemiGnd);
      hemiLight.intensity = 0.42 + dayFactor * 0.48;
    }

    if (rimLight) {
      rimLight.intensity = 0.22 + (1 - dayFactor) * 0.18;
    }

    // Dynamic Night City Lights: building windows & streetlamp halo visibility culling
    this._nightFactor = nightFactor;
    for (let i = 0; i < this.nightMaterials.windows.length; i++) {
      const w = this.nightMaterials.windows[i];
      w.mat.emissiveIntensity = w.dayEmissive + (w.nightEmissive - w.dayEmissive) * nightFactor;
    }
    if (this.lampGlowSpriteMat) {
      this.lampGlowSpriteMat.opacity = nightFactor * 0.85;
    }
    if (this._lampHaloGroup) {
      this._lampHaloGroup.visible = nightFactor > 0.02;
    }
  }

  /**
   * Called right after camera lookAt & updateMatrixWorld() before renderer.render().
   * Keeps sky dome locked to camera, tracks directional shadows around the player/view
   * with light-space texel snapping (zero shadow shimmer or disappearing shadows),
   * and frustum/distance-culls city chunks every frame with zero 1-frame lag.
   */
  syncCameraAndShadows() {
    const cam = this.game.camera;
    if (!cam) return;

    cam.updateMatrixWorld();
    this._camPos.copy(cam.position);
    cam.getWorldDirection(this._camFwd);

    // 1) Center sky dome on exact current-frame camera XZ
    if (this.skyGroup) {
      this.skyGroup.position.set(this._camPos.x, 0, this._camPos.z);
    }

    // 2) Build exact current-frame camera frustum for spatial culling
    this._projScreenMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._projScreenMatrix);
    this._hasFrustum = true;

    // 3) Track directional shadow frustum smoothly around player + forward look bias
    //    with light-space texel snapping so shadows never crawl, shimmer, or disappear
    const sunLight = this.game.sunLight;
    if (sunLight) {
      const useSun = this._sunSin >= -0.05;
      this._lightDir.copy(useSun ? this._sunDir : this._moonDir);
      // Enforce minimum sun/moon elevation >= 0.30 so tall skyscrapers & houses always cast crisp, grounded shadows
      if (this._lightDir.y < 0.30) {
        const horizLen = Math.hypot(this._lightDir.x, this._lightDir.z);
        const targetHoriz = Math.sqrt(1 - 0.30 * 0.30);
        if (horizLen > 0.001) {
          const s = targetHoriz / horizLen;
          this._lightDir.x *= s;
          this._lightDir.z *= s;
        } else {
          this._lightDir.x = targetHoriz;
          this._lightDir.z = 0;
        }
        this._lightDir.y = 0.30;
      } else {
        this._lightDir.normalize();
      }

      // Compute raw anchor near player (nudged gently forward in view so buildings ahead stay shadowed)
      let ax = 0;
      let ay = 0;
      let az = -4;
      if (this.game.screenMode !== 'MENU' && this.game.player && this.game.player.pos) {
        const p = this.game.player.pos;
        const fwdHorizLen = Math.hypot(this._camFwd.x, this._camFwd.z) || 1;
        const leadDist = this.game.isMobile ? 9 : 14;
        ax = p.x + (this._camFwd.x / fwdHorizLen) * leadDist;
        ay = Math.min(Math.max(p.y, 0), 22);
        az = p.z + (this._camFwd.z / fwdHorizLen) * leadDist;
      }

      // Light-space texel snapping eliminates shadow-edge swimming as the player walks
      const halfExtent = this.game._shadowFrustumHalf || 78;
      const mapSize = this.game._shadowMapSize || 2048;
      const texelWorld = (halfExtent * 2) / mapSize;

      this._lsRight.crossVectors(this._lsWorldUp, this._lightDir);
      if (this._lsRight.lengthSq() < 1e-5) {
        this._lsRight.set(1, 0, 0);
      } else {
        this._lsRight.normalize();
      }
      this._lsUp.crossVectors(this._lightDir, this._lsRight).normalize();

      this._shadowTarget.set(ax, ay, az);
      const projR = Math.round(this._shadowTarget.dot(this._lsRight) / texelWorld) * texelWorld;
      const projU = Math.round(this._shadowTarget.dot(this._lsUp) / texelWorld) * texelWorld;
      const projF = this._shadowTarget.dot(this._lightDir);

      this._shadowTarget
        .set(0, 0, 0)
        .addScaledVector(this._lsRight, projR)
        .addScaledVector(this._lsUp, projU)
        .addScaledVector(this._lightDir, projF);

      sunLight.target.position.copy(this._shadowTarget);
      sunLight.target.updateMatrixWorld();
      sunLight.position.copy(this._shadowTarget).addScaledVector(this._lightDir, 135);
    }

    // 4) Frustum + distance cull static spatial chunks (forest bands, flora chunks, houses, towers, trees)
    const cx = this._camPos.x;
    const cz = this._camPos.z;
    const stx = this._shadowTarget.x;
    const stz = this._shadowTarget.z;
    const shadowKeepPad = (this.game._shadowFrustumHalf || 78) + 18;
    const shadowsOn = this.game.settings && this.game.settings.shadows;
    const chunks = this._cullChunks;

    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      const sp = ch.sphere;
      const dx = sp.center.x - cx;
      const dz = sp.center.z - cz;
      const distSq = dx * dx + dz * dz;

      if (distSq > ch.maxDistSq) {
        ch.obj.visible = false;
        continue;
      }

      if (this._frustum.intersectsSphere(sp)) {
        ch.obj.visible = true;
      } else if (ch.keepForShadow && shadowsOn) {
        // Keep shadow-casting buildings/houses/trees just behind the camera active so their shadows still fall in view!
        const sdx = Math.abs(sp.center.x - stx);
        const sdz = Math.abs(sp.center.z - stz);
        const reach = shadowKeepPad + sp.radius;
        ch.obj.visible = sdx <= reach && sdz <= reach;
      } else {
        ch.obj.visible = false;
      }
    }
  }

  _updateTraffic(dt) {
    const hasFrust = this._hasFrustum;
    const cx = this._camPos.x;
    const cz = this._camPos.z;
    const sphere = this._tmpSphere;
    for (let i = 0; i < this.trafficCars.length; i++) {
      const tc = this.trafficCars[i];
      tc.dist = (tc.dist + tc.speed * dt) % tc.loop.total;

      // Locate current road segment along closed loop
      const segs = tc.loop.segs;
      let seg = segs[0];
      for (let s = 0; s < segs.length; s++) {
        if (tc.dist >= segs[s].start && tc.dist < segs[s].start + segs[s].len) {
          seg = segs[s];
          break;
        }
      }
      const t = (tc.dist - seg.start) / Math.max(0.001, seg.len);
      const px = seg.ax + (seg.bx - seg.ax) * t;
      const pz = seg.az + (seg.bz - seg.az) * t;

      if (hasFrust) {
        const dx = px - cx;
        const dz = pz - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq > 175 * 175) {
          tc.mesh.visible = false;
          continue;
        }
        sphere.center.set(px, 1.2, pz);
        sphere.radius = 4.2;
        const inView = this._frustum.intersectsSphere(sphere);
        const keep = inView || dSq < 46 * 46;
        tc.mesh.visible = keep;
        if (!keep) continue;
      }

      tc.mesh.position.set(px, -0.04, pz);

      if (!tc.initialized) {
        tc.yaw = seg.yaw;
        tc.initialized = true;
      } else {
        let dy = seg.yaw - tc.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        tc.yaw += dy * (1 - Math.exp(-9 * dt));
      }
      tc.mesh.rotation.y = tc.yaw;

      // Spin wheels proportional to road speed
      const wSpin = (tc.speed * dt) / 0.42;
      for (let w = 0; w < tc.wheels.length; w++) {
        tc.wheels[w].rotation.x += wSpin;
      }
    }
  }

  _updateFerrisWheel(dt, elapsed) {
    if (!this.ferrisWheel) return;
    this.ferrisWheel.angle = (this.ferrisWheel.angle + this.ferrisWheel.speed * dt) % (Math.PI * 2);

    // Skip rotor/gondola/LED updates when Ferris wheel is completely outside view & far away
    if (this._hasFrustum && this.ferrisWheel.sphere && !this.game.ferrisRide?.active) {
      const sp = this.ferrisWheel.sphere;
      const dx = sp.center.x - this._camPos.x;
      const dz = sp.center.z - this._camPos.z;
      const dSq = dx * dx + dz * dz;
      const inView = this._frustum.intersectsSphere(sp);
      const keep = inView || dSq < 95 * 95;
      this.ferrisWheel.group.visible = keep;
      if (!keep) return;
    } else if (this.ferrisWheel.group) {
      this.ferrisWheel.group.visible = true;
    }

    this.ferrisWheel.rotor.rotation.z = this.ferrisWheel.angle;
    // Counter-rotate every passenger gondola so riders stay perfectly upright!
    const gs = this.ferrisWheel.gondolas;
    for (let i = 0; i < gs.length; i++) {
      gs[i].rotation.z = -this.ferrisWheel.angle;
    }

    // Festive glowing color chase on Ferris wheel LED rim bulbs (strongest at dusk & night)
    const nf = this._nightFactor || 0;
    const baseGain = 0.55 + nf * 0.75;
    for (let i = 0; i < this.nightMaterials.ferrisBulbs.length; i++) {
      const entry = this.nightMaterials.ferrisBulbs[i];
      const wave = 0.75 + Math.sin(elapsed * 3.8 + i * 1.45) * 0.25;
      entry.mat.color.copy(entry.base).multiplyScalar(baseGain * wave);
    }
  }

  _updateClouds(dt) {
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.position.x += c.userData.speed * dt;
      if (c.position.x > 210) c.position.x = -210;
    }
  }

  update(dt, elapsed) {
    this.windUniform.value = elapsed;
    this._cullFrame++;
    this._updateAtmosphere(dt);
    this._updateTraffic(dt);
    this._updateFerrisWheel(dt, elapsed);
    this._updateFountain(dt, elapsed);
    this._updateClouds(dt);
    this._updateSeatedNPCs(elapsed);
    this._updateWalkingPedestrians(dt);

    // Update top-right clock badge (dirty-checked)
    const label = this.getFormattedTime();
    if (label !== this._lastTimeLabel && this.game.dom && this.game.dom['hud-clock']) {
      this.game.dom['hud-clock'].textContent = label;
      this._lastTimeLabel = label;
    }
  }
}

window.CityWorld = CityWorld;
