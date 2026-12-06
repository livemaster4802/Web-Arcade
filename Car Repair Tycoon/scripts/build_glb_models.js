#!/usr/bin/env node
/**
 * Binary glTF 2.0 (.glb) Asset Builder for Car Repair Tycoon
 * Generates spec-compliant .glb files for every 3D model in the garage & surrounding city.
 * Zero external dependencies — outputs directly into ../assets/models/*.glb
 */
const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, '..', 'assets', 'models');
fs.mkdirSync(OUT_DIR, { recursive: true });

/* =========================================================
   1. COLOR & MATH HELPERS (sRGB -> Linear for glTF 2.0)
   ========================================================= */
function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexToRGBA(hex, alpha = 1.0) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  const r = srgbToLinear(((n >> 16) & 255) / 255);
  const g = srgbToLinear(((n >> 8) & 255) / 255);
  const b = srgbToLinear((n & 255) / 255);
  return [r, g, b, alpha];
}

function eulerToQuat(rx = 0, ry = 0, rz = 0) {
  // XYZ Euler order matching Three.js default
  const c1 = Math.cos(rx * 0.5), s1 = Math.sin(rx * 0.5);
  const c2 = Math.cos(ry * 0.5), s2 = Math.sin(ry * 0.5);
  const c3 = Math.cos(rz * 0.5), s3 = Math.sin(rz * 0.5);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3
  ];
}

/* =========================================================
   2. PRIMITIVE GEOMETRY BUILDERS (POS + NORM + UV + INDICES)
   ========================================================= */
function makeBox(w, h, d) {
  const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
  const faces = [
    // +X
    { n: [1, 0, 0], v: [[hw, -hh, hd], [hw, -hh, -hd], [hw, hh, -hd], [hw, hh, hd]] },
    // -X
    { n: [-1, 0, 0], v: [[-hw, -hh, -hd], [-hw, -hh, hd], [-hw, hh, hd], [-hw, hh, -hd]] },
    // +Y
    { n: [0, 1, 0], v: [[-hw, hh, hd], [hw, hh, hd], [hw, hh, -hd], [-hw, hh, -hd]] },
    // -Y
    { n: [0, -1, 0], v: [[-hw, -hh, -hd], [hw, -hh, -hd], [hw, -hh, hd], [-hw, -hh, hd]] },
    // +Z
    { n: [0, 0, 1], v: [[-hw, -hh, hd], [hw, -hh, hd], [hw, hh, hd], [-hw, hh, hd]] },
    // -Z
    { n: [0, 0, -1], v: [[hw, -hh, -hd], [-hw, -hh, -hd], [-hw, hh, -hd], [hw, hh, -hd]] }
  ];
  const pos = [], norm = [], uv = [], idx = [];
  let base = 0;
  for (const f of faces) {
    const fuv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (let i = 0; i < 4; i++) {
      pos.push(f.v[i][0], f.v[i][1], f.v[i][2]);
      norm.push(f.n[0], f.n[1], f.n[2]);
      uv.push(fuv[i][0], fuv[i][1]);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }
  return { pos, norm, uv, idx };
}

function makePlane(w, h) {
  const hw = w * 0.5, hh = h * 0.5;
  return {
    pos: [-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0],
    norm: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    uv: [0, 0, 1, 0, 1, 1, 0, 1],
    idx: [0, 1, 2, 0, 2, 3]
  };
}

function makeCylinder(rTop, rBot, h, segs = 12, openEnded = false) {
  const pos = [], norm = [], uv = [], idx = [];
  const hh = h * 0.5;
  const slope = (rBot - rTop) / h;

  // Side surface
  for (let y = 0; y <= 1; y++) {
    const py = y === 0 ? hh : -hh;
    const r = y === 0 ? rTop : rBot;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const theta = u * Math.PI * 2;
      const sinT = Math.sin(theta), cosT = Math.cos(theta);
      pos.push(r * sinT, py, r * cosT);
      const nl = Math.hypot(sinT, slope, cosT) || 1;
      norm.push(sinT / nl, slope / nl, cosT / nl);
      uv.push(u, y);
    }
  }
  const stride = segs + 1;
  for (let i = 0; i < segs; i++) {
    const a = i, b = i + stride, c = i + stride + 1, d = i + 1;
    idx.push(a, b, d, b, c, d);
  }

  if (!openEnded) {
    // Top cap
    if (rTop > 1e-5) {
      const centerIdx = pos.length / 3;
      pos.push(0, hh, 0);
      norm.push(0, 1, 0);
      uv.push(0.5, 0.5);
      const start = pos.length / 3;
      for (let i = 0; i <= segs; i++) {
        const theta = (i / segs) * Math.PI * 2;
        const sinT = Math.sin(theta), cosT = Math.cos(theta);
        pos.push(rTop * sinT, hh, rTop * cosT);
        norm.push(0, 1, 0);
        uv.push(sinT * 0.5 + 0.5, cosT * 0.5 + 0.5);
      }
      for (let i = 0; i < segs; i++) {
        idx.push(centerIdx, start + i, start + i + 1);
      }
    }
    // Bottom cap
    if (rBot > 1e-5) {
      const centerIdx = pos.length / 3;
      pos.push(0, -hh, 0);
      norm.push(0, -1, 0);
      uv.push(0.5, 0.5);
      const start = pos.length / 3;
      for (let i = 0; i <= segs; i++) {
        const theta = (i / segs) * Math.PI * 2;
        const sinT = Math.sin(theta), cosT = Math.cos(theta);
        pos.push(rBot * sinT, -hh, rBot * cosT);
        norm.push(0, -1, 0);
        uv.push(sinT * 0.5 + 0.5, -cosT * 0.5 + 0.5);
      }
      for (let i = 0; i < segs; i++) {
        idx.push(centerIdx, start + i + 1, start + i);
      }
    }
  }
  return { pos, norm, uv, idx };
}

function makeCone(r, h, segs = 8) {
  return makeCylinder(0, r, h, segs, false);
}

function makeSphere(r, wSegs = 16, hSegs = 12) {
  const pos = [], norm = [], uv = [], idx = [];
  for (let y = 0; y <= hSegs; y++) {
    const v = y / hSegs;
    const phi = v * Math.PI;
    const sinP = Math.sin(phi), cosP = Math.cos(phi);
    for (let x = 0; x <= wSegs; x++) {
      const u = x / wSegs;
      const theta = u * Math.PI * 2;
      const nx = -Math.cos(theta) * sinP;
      const ny = cosP;
      const nz = Math.sin(theta) * sinP;
      pos.push(r * nx, r * ny, r * nz);
      norm.push(nx, ny, nz);
      uv.push(u, v);
    }
  }
  const stride = wSegs + 1;
  for (let y = 0; y < hSegs; y++) {
    for (let x = 0; x < wSegs; x++) {
      const a = y * stride + x + 1;
      const b = y * stride + x;
      const c = (y + 1) * stride + x;
      const d = (y + 1) * stride + x + 1;
      if (y !== 0) idx.push(a, b, d);
      if (y !== hSegs - 1) idx.push(b, c, d);
    }
  }
  return { pos, norm, uv, idx };
}

function makeTorus(radius, tube, rSegs = 8, tSegs = 28) {
  const pos = [], norm = [], uv = [], idx = [];
  for (let j = 0; j <= rSegs; j++) {
    const v = (j / rSegs) * Math.PI * 2;
    const cosV = Math.cos(v), sinV = Math.sin(v);
    for (let i = 0; i <= tSegs; i++) {
      const u = (i / tSegs) * Math.PI * 2;
      const cosU = Math.cos(u), sinU = Math.sin(u);
      const px = (radius + tube * cosV) * cosU;
      const py = (radius + tube * cosV) * sinU;
      const pz = tube * sinV;
      pos.push(px, py, pz);
      const cx = radius * cosU, cy = radius * sinU;
      const nx = px - cx, ny = py - cy, nz = pz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      norm.push(nx / nl, ny / nl, nz / nl);
      uv.push(i / tSegs, j / rSegs);
    }
  }
  const stride = tSegs + 1;
  for (let j = 1; j <= rSegs; j++) {
    for (let i = 1; i <= tSegs; i++) {
      const a = stride * j + i - 1;
      const b = stride * (j - 1) + i - 1;
      const c = stride * (j - 1) + i;
      const d = stride * j + i;
      idx.push(a, b, d, b, c, d);
    }
  }
  return { pos, norm, uv, idx };
}

function makeFlatPolyhedron(verts, faces, radius) {
  const pos = [], norm = [], uv = [], idx = [];
  const normVert = (v) => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [(v[0] / l) * radius, (v[1] / l) * radius, (v[2] / l) * radius];
  };
  let base = 0;
  for (let i = 0; i < faces.length; i += 3) {
    const a = normVert(verts[faces[i]]);
    const b = normVert(verts[faces[i + 1]]);
    const c = normVert(verts[faces[i + 2]]);
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uv.push(0, 0, 1, 0, 0.5, 1);
    idx.push(base, base + 1, base + 2);
    base += 3;
  }
  return { pos, norm, uv, idx };
}

function makeDodecahedron(radius = 1) {
  const t = (1 + Math.sqrt(5)) / 2;
  const r = 1 / t;
  const verts = [
    [-1, -1, -1], [-1, -1, 1], [-1, 1, -1], [-1, 1, 1],
    [1, -1, -1], [1, -1, 1], [1, 1, -1], [1, 1, 1],
    [0, -r, -t], [0, -r, t], [0, r, -t], [0, r, t],
    [-r, -t, 0], [-r, t, 0], [r, -t, 0], [r, t, 0],
    [-t, 0, -r], [t, 0, -r], [-t, 0, r], [t, 0, r]
  ];
  const faces = [
    3, 11, 7, 3, 7, 15, 3, 15, 13,
    7, 19, 17, 7, 17, 6, 7, 6, 15,
    17, 4, 8, 17, 8, 10, 17, 10, 6,
    8, 0, 16, 8, 16, 2, 8, 2, 10,
    0, 12, 1, 0, 1, 18, 0, 18, 16,
    6, 10, 2, 6, 2, 13, 6, 13, 15,
    2, 16, 18, 2, 18, 3, 2, 3, 13,
    18, 1, 9, 18, 9, 11, 18, 11, 3,
    4, 14, 12, 4, 12, 0, 4, 0, 8,
    11, 9, 5, 11, 5, 19, 11, 19, 7,
    19, 5, 14, 19, 14, 4, 19, 4, 17,
    1, 12, 14, 1, 14, 5, 1, 5, 9
  ];
  return makeFlatPolyhedron(verts, faces, radius);
}

function makeIcosahedron(radius = 1, detail = 0) {
  const t = (1 + Math.sqrt(5)) / 2;
  const verts = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
  ];
  let faces = [
    0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11,
    1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9,
    4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1
  ];
  if (detail > 0) {
    const midCache = new Map();
    const getMid = (i1, i2) => {
      const k = i1 < i2 ? `${i1}_${i2}` : `${i2}_${i1}`;
      if (midCache.has(k)) return midCache.get(k);
      const a = verts[i1], b = verts[i2];
      const idx = verts.length;
      verts.push([(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5]);
      midCache.set(k, idx);
      return idx;
    };
    const next = [];
    for (let i = 0; i < faces.length; i += 3) {
      const v0 = faces[i], v1 = faces[i + 1], v2 = faces[i + 2];
      const a = getMid(v0, v1), b = getMid(v1, v2), c = getMid(v2, v0);
      next.push(v0, a, c, v1, b, a, v2, c, b, a, b, c);
    }
    faces = next;
  }
  return makeFlatPolyhedron(verts, faces, radius);
}

function makeGrassTuft() {
  const pos = [], norm = [], uv = [], idx = [];
  const blades = [
    { ang: 0, w: 0.13, h: 0.48, tilt: 0.08 },
    { ang: Math.PI / 3, w: 0.12, h: 0.42, tilt: -0.07 },
    { ang: (Math.PI * 2) / 3, w: 0.13, h: 0.45, tilt: 0.06 }
  ];
  let base = 0;
  for (const b of blades) {
    const c = Math.cos(b.ang), s = Math.sin(b.ang), hw = b.w;
    pos.push(-hw * c, 0, -hw * s, hw * c, 0, hw * s, b.tilt * s, b.h, b.tilt * c);
    norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    uv.push(0, 1, 1, 1, 0.5, 0);
    idx.push(base, base + 1, base + 2);
    base += 3;
  }
  return { pos, norm, uv, idx };
}

/* =========================================================
   3. GEOMETRY TRANSFORMS & MERGING
   ========================================================= */
function transformGeo(geo, tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const pos = new Array(geo.pos.length);
  const norm = new Array(geo.norm.length);
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);

  const rotVec = (x, y, z) => {
    // XYZ Euler matching Three.js
    const y1 = y * cx - z * sxr;
    const z1 = y * sxr + z * cx;
    const x2 = x * cy + z1 * syr;
    const z2 = -x * syr + z1 * cy;
    const x3 = x2 * cz - y1 * szr;
    const y3 = x2 * szr + y1 * cz;
    return [x3, y3, z2];
  };

  for (let i = 0; i < geo.pos.length; i += 3) {
    const [rxp, ryp, rzp] = rotVec(geo.pos[i] * sx, geo.pos[i + 1] * sy, geo.pos[i + 2] * sz);
    pos[i] = rxp + tx;
    pos[i + 1] = ryp + ty;
    pos[i + 2] = rzp + tz;

    const [rxn, ryn, rzn] = rotVec(geo.norm[i] / (sx || 1), geo.norm[i + 1] / (sy || 1), geo.norm[i + 2] / (sz || 1));
    const nl = Math.hypot(rxn, ryn, rzn) || 1;
    norm[i] = rxn / nl;
    norm[i + 1] = ryn / nl;
    norm[i + 2] = rzn / nl;
  }
  return { pos, norm, uv: geo.uv.slice(), idx: geo.idx.slice() };
}

function mergeGeos(geos) {
  const pos = [], norm = [], uv = [], idx = [];
  let vertOffset = 0;
  for (const g of geos) {
    for (let i = 0; i < g.pos.length; i++) pos.push(g.pos[i]);
    for (let i = 0; i < g.norm.length; i++) norm.push(g.norm[i]);
    for (let i = 0; i < g.uv.length; i++) uv.push(g.uv[i]);
    for (let i = 0; i < g.idx.length; i++) idx.push(g.idx[i] + vertOffset);
    vertOffset += g.pos.length / 3;
  }
  return { pos, norm, uv, idx };
}

/* =========================================================
   4. SPEC-COMPLIANT BINARY glTF 2.0 (.GLB) WRITER
   ========================================================= */
class GLBBuilder {
  constructor(rootName = 'Root') {
    this.rootName = rootName;
    this.materials = [];
    this.matIndexByName = new Map();
    this.meshes = [];
    this.nodes = [];
    this.rootChildren = [];
    this.binParts = [];
    this.binByteLen = 0;
    this.bufferViews = [];
    this.accessors = [];
  }

  addMaterial(name, hex = '#ffffff', opts = {}) {
    if (this.matIndexByName.has(name)) return this.matIndexByName.get(name);
    const alpha = opts.opacity !== undefined ? opts.opacity : 1.0;
    const mat = {
      name,
      pbrMetallicRoughness: {
        baseColorFactor: hexToRGBA(hex, alpha),
        metallicFactor: opts.metallic !== undefined ? opts.metallic : 0.0,
        roughnessFactor: opts.roughness !== undefined ? opts.roughness : 0.85
      }
    };
    if (opts.transparent || alpha < 0.999) mat.alphaMode = 'BLEND';
    if (opts.doubleSided) mat.doubleSided = true;
    if (opts.emissive) {
      const e = hexToRGBA(opts.emissive, 1.0);
      mat.emissiveFactor = [e[0], e[1], e[2]];
    }
    const idx = this.materials.length;
    this.materials.push(mat);
    this.matIndexByName.set(name, idx);
    return idx;
  }

  _appendBin(typedArray, target) {
    const pad = (4 - (this.binByteLen % 4)) % 4;
    if (pad > 0) {
      this.binParts.push(Buffer.alloc(pad));
      this.binByteLen += pad;
    }
    const byteOffset = this.binByteLen;
    const buf = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    this.binParts.push(buf);
    this.binByteLen += buf.byteLength;

    const bvIdx = this.bufferViews.length;
    const bv = { buffer: 0, byteOffset, byteLength: buf.byteLength };
    if (target) bv.target = target;
    this.bufferViews.push(bv);
    return bvIdx;
  }

  _addMeshGeometry(name, geo, matIdx) {
    const posArr = new Float32Array(geo.pos);
    const normArr = new Float32Array(geo.norm);
    const uvArr = new Float32Array(geo.uv);
    const vertCount = posArr.length / 3;
    const useUint32 = vertCount > 65535;
    const idxArr = useUint32 ? new Uint32Array(geo.idx) : new Uint16Array(geo.idx);

    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < posArr.length; i += 3) {
      if (posArr[i] < min[0]) min[0] = posArr[i];
      if (posArr[i + 1] < min[1]) min[1] = posArr[i + 1];
      if (posArr[i + 2] < min[2]) min[2] = posArr[i + 2];
      if (posArr[i] > max[0]) max[0] = posArr[i];
      if (posArr[i + 1] > max[1]) max[1] = posArr[i + 1];
      if (posArr[i + 2] > max[2]) max[2] = posArr[i + 2];
    }

    const posBV = this._appendBin(posArr, 34962);
    const normBV = this._appendBin(normArr, 34962);
    const uvBV = this._appendBin(uvArr, 34962);
    const idxBV = this._appendBin(idxArr, 34963);

    const posAcc = this.accessors.length;
    this.accessors.push({ bufferView: posBV, componentType: 5126, count: vertCount, type: 'VEC3', min, max });
    const normAcc = this.accessors.length;
    this.accessors.push({ bufferView: normBV, componentType: 5126, count: vertCount, type: 'VEC3' });
    const uvAcc = this.accessors.length;
    this.accessors.push({ bufferView: uvBV, componentType: 5126, count: vertCount, type: 'VEC2' });
    const idxAcc = this.accessors.length;
    this.accessors.push({ bufferView: idxBV, componentType: useUint32 ? 5125 : 5123, count: idxArr.length, type: 'SCALAR' });

    const meshIdx = this.meshes.length;
    this.meshes.push({
      name,
      primitives: [{
        attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
        indices: idxAcc,
        material: matIdx
      }]
    });
    return meshIdx;
  }

  addGroup(name, opts = {}, parentNodeIdx = null) {
    const node = { name };
    if (opts.pos) node.translation = opts.pos;
    if (opts.rot) node.rotation = eulerToQuat(opts.rot[0], opts.rot[1], opts.rot[2]);
    if (opts.scale) node.scale = opts.scale;
    const idx = this.nodes.length;
    this.nodes.push(node);
    if (parentNodeIdx === null) {
      this.rootChildren.push(idx);
    } else {
      if (!this.nodes[parentNodeIdx].children) this.nodes[parentNodeIdx].children = [];
      this.nodes[parentNodeIdx].children.push(idx);
    }
    return idx;
  }

  addMeshNode(name, geo, matIdx, opts = {}, parentNodeIdx = null) {
    const meshIdx = this._addMeshGeometry(name, geo, matIdx);
    const node = { name, mesh: meshIdx };
    if (opts.pos) node.translation = opts.pos;
    if (opts.rot) node.rotation = eulerToQuat(opts.rot[0], opts.rot[1], opts.rot[2]);
    if (opts.scale) node.scale = opts.scale;
    const idx = this.nodes.length;
    this.nodes.push(node);
    if (parentNodeIdx === null) {
      this.rootChildren.push(idx);
    } else {
      if (!this.nodes[parentNodeIdx].children) this.nodes[parentNodeIdx].children = [];
      this.nodes[parentNodeIdx].children.push(idx);
    }
    return idx;
  }

  write(filename) {
    const rootIdx = this.nodes.length;
    this.nodes.push({ name: this.rootName, children: this.rootChildren });

    const binPad = (4 - (this.binByteLen % 4)) % 4;
    if (binPad > 0) {
      this.binParts.push(Buffer.alloc(binPad));
      this.binByteLen += binPad;
    }
    const binBuf = Buffer.concat(this.binParts);

    const gltf = {
      asset: { version: '2.0', generator: 'CarRepairTycoon GLB Builder' },
      scene: 0,
      scenes: [{ nodes: [rootIdx] }],
      nodes: this.nodes,
      meshes: this.meshes,
      materials: this.materials,
      accessors: this.accessors,
      bufferViews: this.bufferViews,
      buffers: [{ byteLength: binBuf.byteLength }]
    };

    let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
    const jsonPad = (4 - (jsonBuf.byteLength % 4)) % 4;
    if (jsonPad > 0) {
      jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
    }

    const totalLen = 12 + 8 + jsonBuf.byteLength + 8 + binBuf.byteLength;
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546C67, 0); // 'glTF'
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(totalLen, 8);

    const jsonHeader = Buffer.alloc(8);
    jsonHeader.writeUInt32LE(jsonBuf.byteLength, 0);
    jsonHeader.writeUInt32LE(0x4E4F534A, 4); // 'JSON'

    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(binBuf.byteLength, 0);
    binHeader.writeUInt32LE(0x004E4942, 4); // 'BIN\0'

    const out = Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]);
    const outPath = path.join(OUT_DIR, filename);
    fs.writeFileSync(outPath, out);
    console.log(`  [GLB] ${filename.padEnd(28)} ${(out.byteLength / 1024).toFixed(1).padStart(6)} KB  (${this.meshes.length} meshes)`);
  }
}

/* Helper to batch static geometry parts by bucket name inside a single GLB */
function createBatcher() {
  const buckets = new Map();
  return {
    add(bucket, geo, tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
      if (!buckets.has(bucket)) buckets.set(bucket, []);
      buckets.get(bucket).push(transformGeo(geo, tx, ty, tz, rx, ry, rz, sx, sy, sz));
    },
    addBox(bucket, w, h, d, tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0) {
      this.add(bucket, makeBox(w, h, d), tx, ty, tz, rx, ry, rz);
    },
    flush(builder, matMap, parentNodeIdx = null) {
      for (const [name, geos] of buckets.entries()) {
        if (!geos.length) continue;
        const merged = geos.length === 1 ? geos[0] : mergeGeos(geos);
        const matIdx = matMap[name] !== undefined ? matMap[name] : 0;
        builder.addMeshNode(name, merged, matIdx, {}, parentNodeIdx);
      }
    }
  };
}

/* =========================================================
   5. BUILD ALL GARAGE & WORKSHOP .GLB MODELS
   ========================================================= */
function buildGarageGLB() {
  const b = new GLBBuilder('GarageStructureRoot');
  const batch = createBatcher();

  // Exterior tarmac, curbs, approach lanes & protective bollards
  batch.addBox('Garage_Asphalt', 47.2, 0.8, 14.2, -3, -0.52, 22);
  batch.addBox('Garage_CurbFlat', 47.2, 0.24, 1.2, -3, -0.08, 15.4);
  batch.addBox('Garage_CurbCast', 1.1, 0.28, 14.0, -26.4, 0.02, 22);
  batch.addBox('Garage_CurbCast', 1.1, 0.28, 14.0, 20.4, 0.02, 22);

  [-7.5, 0.5, 8.5, 16.5].forEach((lx) => {
    for (let dz = 17.5; dz <= 27.5; dz += 4.0) {
      batch.addBox('Garage_LanePaint', 0.22, 0.02, 2.1, lx, -0.1, dz);
    }
  });

  const bollardGeo = makeCylinder(0.18, 0.2, 1.15, 10);
  [-24.6, -15.9, 0.5, 8.5, 18.6].forEach((bx) => {
    batch.add('Garage_SafetyAmberCast', bollardGeo, bx, 0.58, 15.25);
  });

  // Main floor slab + safety corridor lines
  batch.addBox('Garage_Floor', 46, 1.0, 34, -3, -0.5, -2);
  batch.addBox('Garage_LanePaint', 36, 0.015, 0.14, -0.5, 0.008, 1.65);
  batch.addBox('Garage_LanePaint', 0.14, 0.015, 6.2, -10.2, 0.008, 3.0);

  // 3 Bay service borders, drainage grates & floor stencil pads
  const bayPositions = [-3.5, 4.5, 12.5];
  bayPositions.forEach((bx, idx) => {
    batch.addBox('Garage_SafetyAmberFlat', 4.9, 0.02, 0.18, bx, 0.01, -8.1);
    batch.addBox('Garage_SafetyAmberFlat', 4.9, 0.02, 0.18, bx, 0.01, -1.9);
    batch.addBox('Garage_SafetyAmberFlat', 0.18, 0.02, 6.38, bx - 2.36, 0.01, -5.0);
    batch.addBox('Garage_SafetyAmberFlat', 0.18, 0.02, 6.38, bx + 2.36, 0.01, -5.0);
    batch.addBox('Garage_Grate', 1.75, 0.025, 4.8, bx, 0.012, -5.0);
    batch.addBox(`Garage_BayStencil_${idx}`, 2.6, 0.018, 0.95, bx, 0.009, -0.75);
  });

  // Back, Left & Right Architectural Walls
  batch.addBox('Garage_LowerWall', 46, 3.5, 1.0, -3, 1.75, -18.5);
  batch.addBox('Garage_HazardStrip', 45.2, 0.42, 1.08, -3, 3.65, -18.48);
  batch.addBox('Garage_UpperCladding', 46, 5.2, 0.95, -3, 6.4, -18.52);

  batch.addBox('Garage_LowerWall', 1.0, 3.5, 34, -25.5, 1.75, -2);
  batch.addBox('Garage_HazardStrip', 1.08, 0.42, 33.4, -25.48, 3.65, -2);
  batch.addBox('Garage_UpperCladding', 0.95, 5.2, 34, -25.52, 6.4, -2);

  batch.addBox('Garage_LowerWall', 1.0, 3.5, 34, 19.5, 1.75, -2);
  batch.addBox('Garage_HazardStrip', 1.08, 0.42, 33.4, 19.48, 3.65, -2);
  batch.addBox('Garage_UpperCladding', 0.95, 5.2, 34, 19.52, 6.4, -2);

  // Structural H-Columns
  [-24.6, -16.0, -7.5, 0.5, 8.5, 18.6].forEach((cx) => {
    batch.addBox('Garage_DarkSteelCast', 0.55, 9.0, 0.65, cx, 4.5, -17.95);
  });
  [-14.5, -7.0, 0.5, 8.0].forEach((cz) => {
    batch.addBox('Garage_DarkSteelCast', 0.65, 9.0, 0.55, -24.92, 4.5, cz);
    batch.addBox('Garage_DarkSteelCast', 0.65, 9.0, 0.55, 18.92, 4.5, cz);
  });

  // Clerestory Windows on East & Back walls
  [-10.8, -3.2, 4.2].forEach((wz) => {
    batch.addBox('Garage_DarkSteelFlat', 0.28, 2.2, 5.2, 18.96, 6.5, wz);
    batch.addBox('Garage_WindowGlow', 0.14, 1.85, 4.8, 18.88, 6.5, wz);
    batch.addBox('Garage_DarkSteelFlat', 0.22, 1.9, 0.12, 18.85, 6.5, wz - 1.2);
    batch.addBox('Garage_DarkSteelFlat', 0.22, 1.9, 0.12, 18.85, 6.5, wz + 1.2);
  });
  [-20.3, -11.7, 13.5].forEach((wx) => {
    batch.addBox('Garage_DarkSteelFlat', 5.6, 1.95, 0.28, wx, 6.7, -17.98);
    batch.addBox('Garage_WindowGlow', 5.2, 1.6, 0.14, wx, 6.7, -17.9);
  });

  // Front Structural Piers, Showroom Glass Wall, Fascia Header, Rolled Bay Doors & Canopy
  [
    { x: -24.6, w: 1.6 },
    { x: -15.9, w: 1.2 },
    { x: 0.5, w: 0.72 },
    { x: 8.5, w: 0.72 },
    { x: 18.6, w: 1.6 }
  ].forEach((p) => {
    batch.addBox('Garage_DarkSteelCast', p.w, 9.0, 0.85, p.x, 4.5, 14.55);
    batch.addBox('Garage_SafetyAmberFlat', p.w + 0.08, 1.1, 0.92, p.x, 0.55, 14.55);
  });

  batch.addBox('Garage_LowerWall', 7.3, 1.1, 0.75, -20.25, 0.55, 14.55);
  batch.addBox('Garage_Skylight', 7.1, 3.8, 0.18, -20.25, 3.0, 14.55);
  batch.addBox('Garage_DarkSteelFlat', 0.16, 3.8, 0.28, -20.25, 3.0, 14.55);

  batch.addBox('Garage_UpperCladding', 46, 3.7, 0.95, -3, 7.15, 14.55);
  batch.addBox('Garage_SafetyAmberFlat', 46.2, 0.36, 1.15, -3, 5.3, 14.55);

  bayPositions.forEach((bx) => {
    batch.addBox('Garage_BrushedSteelCast', 6.6, 0.85, 0.75, bx, 5.55, 14.05);
    batch.addBox('Garage_HazardStrip', 6.5, 0.22, 0.82, bx, 5.12, 14.05);
  });

  batch.addBox('Garage_DarkSteelCast', 36, 0.32, 2.2, 1.5, 5.45, 15.9);

  // Roof Slabs, Skylights, Trusses, High-Bay LEDs & HVAC Duct
  batch.addBox('Garage_DarkSteelCast', 46.4, 0.45, 7.5, -3, 9.0, -15.25);
  batch.addBox('Garage_Skylight', 46.4, 0.32, 4.8, -3, 9.05, -9.1);
  batch.addBox('Garage_DarkSteelCast', 46.4, 0.45, 8.2, -3, 9.0, -2.6);
  batch.addBox('Garage_Skylight', 46.4, 0.32, 4.8, -3, 9.05, 3.9);
  batch.addBox('Garage_DarkSteelCast', 46.4, 0.45, 8.8, -3, 9.0, 10.7);

  [-14.5, -7.8, -1.0, 5.8, 12.4].forEach((tz) => {
    batch.addBox('Garage_MidSteelCast', 45.0, 0.28, 0.38, -3, 7.95, tz);
    batch.addBox('Garage_DarkSteelFlat', 45.0, 0.24, 0.38, -3, 8.72, tz);
    for (let sx = -21; sx <= 15; sx += 6) {
      batch.addBox('Garage_MidSteelFlat', 0.22, 0.76, 0.28, sx, 8.34, tz);
    }
    [-19.5, -3.5, 4.5, 12.5].forEach((lx) => {
      batch.addBox('Garage_DarkSteelFlat', 2.4, 0.14, 0.52, lx, 7.76, tz);
      batch.addBox('Garage_LedLight', 2.2, 0.06, 0.38, lx, 7.68, tz);
    });
  });

  const hvacGeo = transformGeo(makeCylinder(0.48, 0.48, 43.5, 14), 0, 0, 0, 0, 0, Math.PI / 2);
  batch.add('Garage_BrushedSteelFlat', hvacGeo, -3, 8.25, -11.5);

  // 2-Post Hydraulic Lift Gantries (3 Bays)
  bayPositions.forEach((bx) => {
    [-2.1, 2.1].forEach((offset, sideIdx) => {
      const px = bx + offset, pz = -5.0, sign = sideIdx === 0 ? -1 : 1;
      batch.addBox('Garage_DarkSteelCast', 0.76, 0.14, 0.76, px, 0.07, pz);
      batch.addBox('Garage_HazardPostCast', 0.48, 4.75, 0.48, px, 2.38, pz);
      batch.addBox('Garage_DarkSteelFlat', 0.14, 4.5, 0.24, px - sign * 0.22, 2.35, pz);
      if (sideIdx === 0) {
        batch.addBox('Garage_CrimsonMetal', 0.28, 0.72, 0.34, px - 0.34, 1.55, pz);
        batch.addBox('Garage_BrushedSteelFlat', 0.12, 1.8, 0.12, px - 0.3, 2.75, pz);
      } else {
        batch.addBox('Garage_SafetyAmberCast', 0.24, 0.48, 0.36, px + 0.32, 1.65, pz);
      }
    });
    batch.addBox('Garage_DarkSteelCast', 4.85, 0.32, 0.44, bx, 4.68, -5.0);
    batch.addBox('Garage_SafetyAmberFlat', 4.7, 0.12, 0.48, bx, 4.88, -5.0);
  });

  // West Wing Mezzanine Deck, Columns, Handrails, Desk, 12-Step Staircase, Under-Mezz Rack & VIP Showroom
  batch.addBox('Garage_MidSteelCast', 8.2, 0.34, 10.8, -20.9, 3.43, -12.6);
  batch.addBox('Garage_HazardStrip', 8.24, 0.18, 10.84, -20.9, 3.52, -12.6);
  [[-17.1, -17.5], [-17.1, -12.5], [-17.1, -7.5], [-21.5, -7.5]].forEach(([mcx, mcz]) => {
    batch.addBox('Garage_DarkSteelCast', 0.45, 3.5, 0.45, mcx, 1.75, mcz);
    batch.addBox('Garage_HazardPostFlat', 0.54, 0.8, 0.54, mcx, 0.4, mcz);
  });
  batch.addBox('Garage_SafetyAmberCast', 0.14, 1.05, 10.6, -16.95, 4.12, -12.6);
  batch.addBox('Garage_SafetyAmberCast', 5.1, 1.05, 0.14, -19.45, 4.12, -7.32);
  batch.addBox('Garage_CobaltMetal', 3.2, 0.85, 1.2, -20.5, 4.02, -15.8);
  batch.addBox('Garage_WindowGlow', 1.1, 0.72, 0.16, -20.5, 4.82, -16.1);

  for (let s = 0; s < 12; s++) {
    const stepTopY = (s + 1) * 0.30;
    const stepCenterZ = -0.6 - (s + 0.5) * 0.55;
    batch.addBox('Garage_BrushedSteelCast', 2.5, stepTopY, 0.55, -23.5, stepTopY * 0.5, stepCenterZ);
  }
  batch.addBox('Garage_SafetyAmberCast', 0.16, 1.1, 6.6, -22.15, 2.2, -3.9);

  // Under-mezzanine rack
  batch.addBox('Garage_DarkSteelCast', 5.6, 2.5, 1.5, -21.2, 1.25, -16.8);
  batch.addBox('Garage_SafetyAmberFlat', 5.4, 0.14, 1.4, -21.2, 1.3, -16.8);
  batch.addBox('Garage_SafetyAmberFlat', 5.4, 0.14, 1.4, -21.2, 2.4, -16.8);
  batch.addBox('Garage_CrimsonMetal', 1.4, 0.9, 1.1, -22.6, 0.45, -16.8);
  batch.addBox('Garage_CobaltMetal', 1.4, 0.9, 1.1, -19.8, 0.45, -16.8);

  // VIP Showroom checkered platform & counter
  batch.addBox('Garage_Checker', 6.8, 0.22, 8.4, -20.9, 0.11, 8.5);
  batch.addBox('Garage_SafetyAmberFlat', 7.0, 0.24, 0.22, -20.9, 0.12, 4.2);
  batch.addBox('Garage_SafetyAmberFlat', 0.22, 0.24, 8.6, -17.4, 0.12, 8.5);
  batch.addBox('Garage_CrimsonMetal', 1.6, 1.15, 5.4, -23.7, 0.58, 8.5);
  batch.addBox('Garage_BrushedSteelCast', 1.75, 0.14, 5.6, -23.65, 1.2, 8.5);

  const matMap = {
    Garage_Asphalt: b.addMaterial('asphalt', '#1b2028'),
    Garage_CurbFlat: b.addMaterial('curb', '#64748b'),
    Garage_CurbCast: b.addMaterial('curb', '#64748b'),
    Garage_LanePaint: b.addMaterial('lanePaint', '#facc15'),
    Garage_Floor: b.addMaterial('floor', '#2d3542'),
    Garage_SafetyAmberCast: b.addMaterial('safetyAmber', '#f59e0b'),
    Garage_SafetyAmberFlat: b.addMaterial('safetyAmber', '#f59e0b'),
    Garage_Grate: b.addMaterial('grate', '#334155'),
    Garage_BayStencil_0: b.addMaterial('bayStencil0', '#1e293b'),
    Garage_BayStencil_1: b.addMaterial('bayStencil1', '#1e293b'),
    Garage_BayStencil_2: b.addMaterial('bayStencil2', '#1e293b'),
    Garage_LowerWall: b.addMaterial('lowerWall', '#94a3b8'),
    Garage_HazardStrip: b.addMaterial('hazardStrip', '#f59e0b'),
    Garage_UpperCladding: b.addMaterial('upperCladding', '#334155'),
    Garage_DarkSteelCast: b.addMaterial('darkSteel', '#1e293b'),
    Garage_DarkSteelFlat: b.addMaterial('darkSteel', '#1e293b'),
    Garage_MidSteelCast: b.addMaterial('midSteel', '#475569'),
    Garage_MidSteelFlat: b.addMaterial('midSteel', '#475569'),
    Garage_BrushedSteelCast: b.addMaterial('brushedSteel', '#94a3b8'),
    Garage_BrushedSteelFlat: b.addMaterial('brushedSteel', '#94a3b8'),
    Garage_WindowGlow: b.addMaterial('windowGlow', '#93c5fd'),
    Garage_Skylight: b.addMaterial('skylight', '#bae6fd', { transparent: true, opacity: 0.52 }),
    Garage_LedLight: b.addMaterial('ledLight', '#fffbeb'),
    Garage_HazardPostCast: b.addMaterial('hazardPost', '#f59e0b'),
    Garage_HazardPostFlat: b.addMaterial('hazardPost', '#f59e0b'),
    Garage_CrimsonMetal: b.addMaterial('crimsonMetal', '#dc2626'),
    Garage_CobaltMetal: b.addMaterial('cobaltMetal', '#0284c7'),
    Garage_Checker: b.addMaterial('checker', '#cbd5e1')
  };

  batch.flush(b, matMap);
  b.write('garage.glb');
}

function buildWorkshopPropsGLBs() {
  // 1) Rolling Tool Chest + Pegboard
  {
    const b = new GLBBuilder('ToolChestRoot');
    const batch = createBatcher();
    batch.addBox('Prop_CrimsonMetal', 3.4, 1.85, 1.45, 0, 0.95, 0);
    batch.addBox('Prop_BrushedSteelCast', 3.5, 0.14, 1.55, 0, 1.92, 0);
    for (let dy = 0.45; dy <= 1.55; dy += 0.36) {
      batch.addBox('Prop_BrushedSteelFlat', 3.1, 0.08, 0.08, 0, dy, 0.75);
    }
    batch.addBox('Prop_DarkSteelFlat', 3.4, 1.6, 0.16, 0, 2.85, -0.93);
    batch.flush(b, {
      Prop_CrimsonMetal: b.addMaterial('crimsonMetal', '#dc2626'),
      Prop_BrushedSteelCast: b.addMaterial('brushedSteel', '#94a3b8'),
      Prop_BrushedSteelFlat: b.addMaterial('brushedSteel', '#94a3b8'),
      Prop_DarkSteelFlat: b.addMaterial('darkSteel', '#1e293b')
    });
    b.write('prop_tool_chest.glb');
  }

  // 2) Air Compressor Station
  {
    const b = new GLBBuilder('AirCompressorRoot');
    const batch = createBatcher();
    const tank = transformGeo(makeCylinder(0.62, 0.62, 2.6, 14), 0, 0, 0, 0, 0, Math.PI / 2);
    batch.add('Prop_CobaltMetal', tank, 0, 0.92, 0);
    batch.addBox('Prop_DarkSteelCast', 2.2, 0.32, 1.1, 0, 0.16, 0);
    batch.addBox('Prop_BrushedSteelCast', 0.95, 0.72, 0.75, -0.35, 1.82, 0);
    batch.addBox('Prop_SafetyAmberCast', 0.55, 0.55, 0.65, 0.45, 1.72, 0);
    batch.flush(b, {
      Prop_CobaltMetal: b.addMaterial('cobaltMetal', '#0284c7'),
      Prop_DarkSteelCast: b.addMaterial('darkSteel', '#1e293b'),
      Prop_BrushedSteelCast: b.addMaterial('brushedSteel', '#94a3b8'),
      Prop_SafetyAmberCast: b.addMaterial('safetyAmber', '#f59e0b')
    });
    b.write('prop_air_compressor.glb');
  }

  // 3) Tire Rack
  {
    const b = new GLBBuilder('TireRackRoot');
    const batch = createBatcher();
    batch.addBox('Prop_DarkSteelCast', 1.5, 3.1, 5.2, 0.1, 1.55, 0);
    batch.addBox('Prop_SafetyAmberFlat', 1.55, 0.14, 5.1, 0.1, 1.25, 0);
    batch.addBox('Prop_SafetyAmberFlat', 1.55, 0.14, 5.1, 0.1, 2.45, 0);
    const tire = transformGeo(makeCylinder(0.46, 0.46, 0.36, 14), 0, 0, 0, Math.PI / 2, 0, 0);
    for (let tz = -1.9; tz <= 1.91; tz += 0.95) {
      batch.add('Prop_RubberTire', tire, 0, 0.68, tz);
      batch.add('Prop_RubberTire', tire, 0, 1.85, tz);
    }
    batch.flush(b, {
      Prop_DarkSteelCast: b.addMaterial('darkSteel', '#1e293b'),
      Prop_SafetyAmberFlat: b.addMaterial('safetyAmber', '#f59e0b'),
      Prop_RubberTire: b.addMaterial('rubberTire', '#18181b')
    });
    b.write('prop_tire_rack.glb');
  }

  // 4) Oil Drum Spill Pallet
  {
    const b = new GLBBuilder('OilDrumsRoot');
    const batch = createBatcher();
    batch.addBox('Prop_SafetyAmberCast', 1.75, 0.28, 3.4, 0, 0.14, 0);
    const drum = makeCylinder(0.44, 0.44, 1.32, 14);
    batch.add('Prop_CobaltMetal', drum, 0, 0.94, -1.05);
    batch.add('Prop_CrimsonMetal', drum, 0, 0.94, 0);
    batch.add('Prop_EmeraldMetal', drum, 0, 0.94, 1.05);
    batch.flush(b, {
      Prop_SafetyAmberCast: b.addMaterial('safetyAmber', '#f59e0b'),
      Prop_CobaltMetal: b.addMaterial('cobaltMetal', '#0284c7'),
      Prop_CrimsonMetal: b.addMaterial('crimsonMetal', '#dc2626'),
      Prop_EmeraldMetal: b.addMaterial('emeraldMetal', '#16a34a')
    });
    b.write('prop_oil_drums.glb');
  }

  // 5) Smoke Puff Particle
  {
    const b = new GLBBuilder('SmokePuffRoot');
    const mat = b.addMaterial('smoke', '#cbd5e1', { transparent: true, opacity: 0.44 });
    b.addMeshNode('SmokePuff', makeIcosahedron(0.28, 1), mat);
    b.write('smoke_puff.glb');
  }
}

/* =========================================================
   6. BUILD ALL CITY WORLD .GLB MODELS
   ========================================================= */
function buildCityBuildingsAndLandmarks() {
  // 1) Sunset Diner Building
  {
    const b = new GLBBuilder('CityDinerRoot');
    const batch = createBatcher();
    batch.addBox('Diner_Brick', 22, 2.2, 14, 0, 1.1, 0);
    batch.addBox('Diner_Wall', 22.2, 4.4, 14.2, 0, 4.4, 0);
    batch.addBox('Diner_TrimCast', 23.0, 0.75, 15.0, 0, 6.95, 0);
    batch.addBox('Diner_Roof', 21.4, 0.4, 13.4, 0, 7.45, 0);
    batch.addBox('Diner_ChromeCast', 3.2, 1.4, 2.6, -5.5, 8.2, 2.2);
    batch.addBox('Diner_TrimCast', 2.4, 1.0, 2.2, 6.0, 8.0, 1.8);

    [-6.6, 6.6].forEach((wx) => {
      batch.addBox('Diner_TrimFlat', 6.2, 3.2, 0.25, wx, 3.5, -7.08);
      batch.addBox('Diner_Windows', 5.7, 2.75, 0.3, wx, 3.5, -7.12);
    });
    [-11.1, 11.1].forEach((sx) => {
      batch.addBox('Diner_TrimFlat', 0.26, 2.9, 6.8, sx, 3.5, -1.0);
      batch.addBox('Diner_Windows', 0.3, 2.5, 6.3, sx, 3.5, -1.0);
    });
    batch.addBox('Diner_TrimFlat', 3.8, 3.6, 0.45, 0, 1.8, -7.15);
    batch.addBox('Diner_Windows', 3.2, 3.1, 0.5, 0, 1.65, -7.18);
    batch.addBox('Diner_ChromeFlat', 0.14, 3.1, 0.56, 0, 1.65, -7.2);

    for (let i = 0; i < 11; i++) {
      const ax = -10.0 + i * 2.0;
      batch.addBox(i % 2 === 0 ? 'Diner_AwningRed' : 'Diner_AwningWhite', 2.02, 0.28, 3.1, ax, 5.25, -8.45, -0.24, 0, 0);
    }

    batch.addBox('Diner_TrimCast', 13.8, 3.1, 0.55, 0, 8.95, -6.5);
    batch.add('Diner_SignFace', makePlane(13.2, 2.7), 0, 8.95, -6.82, 0, Math.PI, 0);

    batch.addBox('Diner_PatioFloor', 23.0, 0.14, 7.6, 0, 0.07, -11.2);
    for (let rx = -11; rx <= 11; rx += 3.66) {
      if (Math.abs(rx) < 2.2) continue;
      batch.addBox('Diner_TrimFlat', 0.14, 0.95, 0.14, rx, 0.55, -14.8);
    }
    batch.addBox('Diner_TrimFlat', 8.8, 0.1, 0.12, -6.6, 0.96, -14.8);
    batch.addBox('Diner_TrimFlat', 8.8, 0.1, 0.12, 6.6, 0.96, -14.8);

    batch.flush(b, {
      Diner_Brick: b.addMaterial('dinerBrick', '#9a3412'),
      Diner_Wall: b.addMaterial('dinerWall', '#f1e6d2'),
      Diner_TrimCast: b.addMaterial('dinerTrim', '#1e293b'),
      Diner_TrimFlat: b.addMaterial('dinerTrim', '#1e293b'),
      Diner_Roof: b.addMaterial('dinerRoof', '#334155'),
      Diner_ChromeCast: b.addMaterial('dinerChrome', '#cbd5e1'),
      Diner_ChromeFlat: b.addMaterial('dinerChrome', '#cbd5e1'),
      Diner_Windows: b.addMaterial('dinerWindows', '#7dd3fc', { emissive: '#fbbf24' }),
      Diner_AwningRed: b.addMaterial('dinerAwningRed', '#dc2626'),
      Diner_AwningWhite: b.addMaterial('dinerAwningWhite', '#f8fafc'),
      Diner_SignFace: b.addMaterial('dinerSignFace', '#140b18'),
      Diner_PatioFloor: b.addMaterial('dinerPatioFloor', '#b45309')
    });
    b.write('city_diner.glb');
  }

  // 2) Patio Dining Set (Table + Umbrella)
  {
    const b = new GLBBuilder('PatioSetRoot');
    b.addMeshNode('Patio_Pole', transformGeo(makeCylinder(0.08, 0.12, 1.05, 8), 0, 0.62, 0), b.addMaterial('trimDark', '#1e293b'));
    b.addMeshNode('Patio_TableTop', transformGeo(makeCylinder(0.85, 0.85, 0.08, 12), 0, 1.15, 0), b.addMaterial('tableTop', '#f8fafc'));
    b.addMeshNode('Patio_UmbPole', transformGeo(makeCylinder(0.04, 0.04, 2.3, 6), 0, 2.25, 0), b.addMaterial('chrome', '#cbd5e1'));
    b.addMeshNode('Patio_UmbTop', transformGeo(makeCone(1.55, 0.65, 8), 0, 3.45, 0), b.addMaterial('umbrella', '#ef4444'));
    b.write('city_patio_set.glb');
  }

  // 3) Cafe Chair
  {
    const b = new GLBBuilder('CafeChairRoot');
    const batch = createBatcher();
    batch.addBox('Chair_Wood', 0.56, 0.07, 0.54, 0, 0.56, 0);
    batch.addBox('Chair_Wood', 0.54, 0.48, 0.06, 0, 0.86, -0.24);
    [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]].forEach(([lx, lz]) => {
      batch.addBox('Chair_Frame', 0.055, 0.56, 0.055, lx, 0.28, lz);
    });
    batch.flush(b, {
      Chair_Wood: b.addMaterial('chairWood', '#d97706'),
      Chair_Frame: b.addMaterial('chairFrame', '#1e293b')
    });
    b.write('city_cafe_chair.glb');
  }

  // 4) Park Bench
  {
    const b = new GLBBuilder('ParkBenchRoot');
    const batch = createBatcher();
    batch.addBox('Bench_Wood', 2.3, 0.07, 0.24, 0, 0.58, 0.14);
    batch.addBox('Bench_Wood', 2.3, 0.07, 0.24, 0, 0.58, -0.14);
    batch.addBox('Bench_Wood', 2.3, 0.18, 0.06, 0, 0.92, -0.32, -0.18, 0, 0);
    batch.addBox('Bench_Wood', 2.3, 0.18, 0.06, 0, 1.15, -0.36, -0.18, 0, 0);
    [-0.98, 0.98].forEach((fx) => {
      batch.addBox('Bench_Iron', 0.08, 0.58, 0.08, fx, 0.29, 0.22);
      batch.addBox('Bench_Iron', 0.08, 1.12, 0.08, fx, 0.56, -0.28);
      batch.addBox('Bench_Iron', 0.09, 0.07, 0.62, fx, 0.78, -0.02);
    });
    batch.flush(b, {
      Bench_Wood: b.addMaterial('benchWood', '#b45309'),
      Bench_Iron: b.addMaterial('benchIron', '#1e293b')
    });
    b.write('city_park_bench.glb');
  }

  // 5) Residential Gabled House (base footprint 13 x 6.2 x 11 — scaled & tinted per lot)
  {
    const b = new GLBBuilder('ResidentialHouseRoot');
    const batch = createBatcher();
    const w = 13.0, h = 6.2, d = 11.0, roofH = 3.6;
    const slopeLen = Math.hypot(d * 0.5 + 0.85, roofH);
    const slopeAng = Math.atan2(roofH, d * 0.5 + 0.85);
    const fz = d * 0.5;

    batch.addBox('House_PorchCast', w + 0.5, 0.55, d + 0.5, 0, 0.275, 0);
    batch.addBox('House_PorchFlat', 5.2, 0.45, 2.4, 0, 0.225, fz + 1.2);

    batch.addBox('House_Wall', w, h, d, 0, 0.55 + h * 0.5, 0);
    const gable = transformGeo(
      makeCone(d * 0.52, roofH, 4),
      0, 0.55 + h + roofH * 0.44, 0,
      0, Math.PI / 4, 0,
      w / (d * 0.72), 0.96, 1.0
    );
    batch.add('House_Wall', gable);

    batch.addBox('House_Roof', w + 1.1, 0.36, slopeLen, 0, 0.55 + h + roofH * 0.5 - 0.1, d * 0.25 + 0.15, slopeAng, 0, 0);
    batch.addBox('House_Roof', w + 1.1, 0.36, slopeLen, 0, 0.55 + h + roofH * 0.5 - 0.1, -(d * 0.25 + 0.15), -slopeAng, 0, 0);
    batch.addBox('House_Roof', 5.4, 0.24, 2.5, 0, 3.65, fz + 1.2);

    batch.addBox('House_Chimney', 1.35, 3.4, 1.35, w * 0.28, 0.55 + h + 2.2, -1.5);
    batch.addBox('House_TrimCast', 0.26, 3.2, 0.26, -2.2, 2.0, fz + 2.1);
    batch.addBox('House_TrimCast', 0.26, 3.2, 0.26, 2.2, 2.0, fz + 2.1);
    batch.addBox('House_Door', 1.65, 2.85, 0.22, 0, 1.85, fz + 0.08);

    [[-3.8, 2.4], [3.8, 2.4], [-3.8, 5.1], [0, 5.1], [3.8, 5.1]].forEach(([wx, wy]) => {
      batch.addBox('House_TrimFlat', 2.1, 1.65, 0.16, wx, wy, fz + 0.05);
      batch.addBox('House_Windows', 1.75, 1.32, 0.20, wx, wy, fz + 0.08);
    });

    batch.addBox('House_Path', 2.4, 0.08, 6.5, 0, 0.04, fz + 5.5);
    batch.addBox('House_Hedge', 3.6, 1.1, 1.1, -4.2, 0.55, fz + 1.3);
    batch.addBox('House_Hedge', 3.6, 1.1, 1.1, 4.2, 0.55, fz + 1.3);

    batch.flush(b, {
      House_PorchCast: b.addMaterial('housePorch', '#cbd5e1'),
      House_PorchFlat: b.addMaterial('housePorch', '#cbd5e1'),
      House_Wall: b.addMaterial('houseWall', '#fef3c7'),
      House_Roof: b.addMaterial('houseRoof', '#b91c1c'),
      House_Chimney: b.addMaterial('houseChimney', '#7f1d1d'),
      House_TrimCast: b.addMaterial('houseTrim', '#ffffff'),
      House_TrimFlat: b.addMaterial('houseTrim', '#ffffff'),
      House_Door: b.addMaterial('houseDoor', '#7c2d12'),
      House_Windows: b.addMaterial('houseWindows', '#93c5fd', { emissive: '#fde047' }),
      House_Path: b.addMaterial('housePath', '#94a3b8'),
      House_Hedge: b.addMaterial('houseHedge', '#15803d')
    });
    b.write('city_house.glb');
  }

  // 6) Modular Downtown Skyscraper Tower (unit parts positioned per building spec)
  {
    const b = new GLBBuilder('CityTowerRoot');
    b.addMeshNode('Tower_Lobby', makeBox(1, 1, 1), b.addMaterial('towerLobby', '#0f172a'));
    b.addMeshNode('Tower_Shaft', makeBox(1, 1, 1), b.addMaterial('towerFacade', '#334155'));
    b.addMeshNode('Tower_Crown', makeBox(1, 1, 1), b.addMaterial('towerRoof', '#1e293b'));
    b.addMeshNode('Tower_Penthouse', makeBox(1, 1, 1), b.addMaterial('towerRoof', '#1e293b'));
    b.addMeshNode('Tower_Spire', makeCylinder(0.14, 0.36, 1.0, 8), b.addMaterial('towerChrome', '#94a3b8'));
    b.addMeshNode('Tower_Beacon', makeSphere(0.45, 8, 8), b.addMaterial('towerBeacon', '#ef4444'));
    b.write('city_tower.glb');
  }

  // 7) Giant Animated Starlight Ferris Wheel (full hierarchy with rotor & 12 counter-rotating gondolas)
  {
    const b = new GLBBuilder('FerrisWheelRoot');
    const mWhite = b.addMaterial('steelWhite', '#e2e8f0');
    const mNavy = b.addMaterial('steelNavy', '#1e3a5f');
    const mWood = b.addMaterial('deckWood', '#78350f');
    const mGold = b.addMaterial('gold', '#f59e0b');
    const mBoothWall = b.addMaterial('boothWall', '#dc2626');
    const mBoothCream = b.addMaterial('boothCream', '#fef3c7');
    const mSign = b.addMaterial('boothSign', '#0f172a');
    const mHubCap = b.addMaterial('hubCap', '#fef08a');
    const mGlass = b.addMaterial('gondolaGlass', '#bae6fd', { transparent: true, opacity: 0.30 });
    const mSeat = b.addMaterial('seatBench', '#1e293b');

    const radius = 19.5;
    const hubY = 23.5;

    // Static Base, Piers, Cross-bracing, Axle & Ticket Booth
    b.addMeshNode('FW_DeckTop', transformGeo(makeBox(30, 0.65, 22), 0, 0.325, 0), mWood);
    b.addMeshNode('FW_DeckTrim', transformGeo(makeBox(31, 0.25, 23), 0, 0.125, 0), mNavy);

    const legLen = Math.hypot(9.5, hubY - 0.5);
    const legAng = Math.atan2(9.5, hubY - 0.5);
    const legs = [];
    [[-3.8, -1], [-3.8, 1], [3.8, -1], [3.8, 1]].forEach(([zOff, side]) => {
      legs.push(transformGeo(makeCylinder(0.52, 0.72, legLen, 10), side * 4.75, hubY * 0.5 + 0.25, zOff, 0, 0, side * legAng));
    });
    b.addMeshNode('FW_SupportLegs', mergeGeos(legs), mNavy);

    const braces = [];
    [-3.8, 3.8].forEach((zOff) => {
      braces.push(transformGeo(makeBox(13.5, 0.6, 0.6), 0, 8.5, zOff));
      braces.push(transformGeo(makeBox(8.2, 0.55, 0.55), 0, 15.5, zOff));
    });
    b.addMeshNode('FW_CrossBraces', mergeGeos(braces), mWhite);
    b.addMeshNode('FW_Axle', transformGeo(makeCylinder(0.95, 0.95, 9.2, 14), 0, hubY, 0, Math.PI / 2, 0, 0), mGold);

    b.addMeshNode('FW_BoothWall', transformGeo(makeBox(4.6, 3.2, 3.6), -11.5, 2.25, 6.5), mBoothWall);
    b.addMeshNode('FW_BoothRoof', transformGeo(makeBox(5.1, 0.55, 4.1), -11.5, 4.05, 6.5), mBoothCream);
    b.addMeshNode('FW_BoothSign', transformGeo(makePlane(4.5, 1.35), -11.5, 5.05, 8.58), mSign);

    // Rotating Wheel Rotor Node at y = hubY
    const rotorIdx = b.addGroup('FW_Rotor', { pos: [0, hubY, 0] });

    const outerRims = [], innerRims = [], hubCaps = [], spokes = [], bars = [];
    [-2.1, 2.1].forEach((zOff) => {
      outerRims.push(transformGeo(makeTorus(radius, 0.42, 8, 36), 0, 0, zOff));
      innerRims.push(transformGeo(makeTorus(radius * 0.72, 0.28, 8, 28), 0, 0, zOff));
    });
    [-2.4, 2.4].forEach((zOff) => {
      hubCaps.push(transformGeo(makeCylinder(2.4, 2.4, 0.35, 16), 0, 0, zOff, Math.PI / 2, 0, 0));
    });
    const gondolaCount = 12;
    for (let i = 0; i < gondolaCount / 2; i++) {
      const ang = (i / (gondolaCount / 2)) * Math.PI;
      [-2.1, 2.1].forEach((zOff) => {
        spokes.push(transformGeo(makeCylinder(0.16, 0.16, radius * 2, 6), 0, 0, zOff, 0, 0, ang));
      });
    }

    const bulbPalette = ['#fde047', '#38bdf8', '#fb7185', '#4ade80'];
    const bulbGroups = [[], [], [], []];
    const gondolaColors = ['#ef4444', '#f59e0b', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7'];
    const cabMats = gondolaColors.map((hex, i) => b.addMaterial(`gondolaHull_${i}`, hex));

    for (let i = 0; i < gondolaCount; i++) {
      const ang = (i / gondolaCount) * Math.PI * 2;
      const gx = Math.cos(ang) * radius;
      const gy = Math.sin(ang) * radius;

      bars.push(transformGeo(makeCylinder(0.14, 0.14, 4.4, 6), gx, gy, 0, Math.PI / 2, 0, 0));
      [-2.55, 2.55].forEach((bz) => {
        bulbGroups[i % bulbPalette.length].push(transformGeo(makeSphere(0.42, 8, 8), gx, gy, bz));
      });

      // Individual Counter-Rotating Gondola Cabin Group
      const cabNode = b.addGroup(`FW_Gondola_${i}`, { pos: [gx, gy, 0] }, rotorIdx);
      b.addMeshNode(`FW_GondolaHanger_${i}`, transformGeo(makeBox(0.14, 0.75, 0.14), 0, -0.38, 0), mNavy, {}, cabNode);
      const frameGeos = [transformGeo(makeBox(2.5, 0.24, 2.3), 0, -0.78, 0)];
      [[-1.12, -1.02], [1.12, -1.02], [-1.12, 1.02], [1.12, 1.02]].forEach(([mx, mz]) => {
        frameGeos.push(transformGeo(makeBox(0.10, 1.48, 0.10), mx, -1.62, mz));
      });
      b.addMeshNode(`FW_GondolaFrame_${i}`, mergeGeos(frameGeos), mWhite, {}, cabNode);
      b.addMeshNode(`FW_GondolaGlass_${i}`, transformGeo(makeBox(2.22, 1.42, 2.02), 0, -1.62, 0), mGlass, {}, cabNode);
      b.addMeshNode(`FW_GondolaHull_${i}`, transformGeo(makeBox(2.45, 0.95, 2.22), 0, -2.82, 0), cabMats[i % cabMats.length], {}, cabNode);
      b.addMeshNode(`FW_GondolaSeat_${i}`, transformGeo(makeBox(1.85, 0.16, 0.85), 0, -2.30, -0.35), mSeat, {}, cabNode);
    }

    b.addMeshNode('FW_OuterRims', mergeGeos(outerRims), mWhite, {}, rotorIdx);
    b.addMeshNode('FW_InnerRims', mergeGeos(innerRims), mGold, {}, rotorIdx);
    b.addMeshNode('FW_HubCaps', mergeGeos(hubCaps), mHubCap, {}, rotorIdx);
    b.addMeshNode('FW_Spokes', mergeGeos(spokes), mWhite, {}, rotorIdx);
    b.addMeshNode('FW_Bars', mergeGeos(bars), mGold, {}, rotorIdx);
    bulbGroups.forEach((geos, idx) => {
      b.addMeshNode(`FW_BulbGroup_${idx}`, mergeGeos(geos), b.addMaterial(`ferrisBulb_${idx}`, bulbPalette[idx]), {}, rotorIdx);
    });

    b.write('city_ferris_wheel.glb');
  }

  // 8) Central Park Tiered Fountain + Water Elements
  {
    const b = new GLBBuilder('ParkFountainRoot');
    const stone = mergeGeos([
      transformGeo(makeCylinder(4.2, 4.5, 0.9, 18), 0, 0.48, 0),
      transformGeo(makeCylinder(0.55, 0.85, 2.3, 12), 0, 1.55, 0),
      transformGeo(makeCylinder(1.75, 0.7, 0.55, 14), 0, 2.65, 0)
    ]);
    b.addMeshNode('Fountain_Stone', stone, b.addMaterial('fountainStone', '#cbd5e1'));
    b.addMeshNode('Fountain_BasinWater', transformGeo(makeCylinder(3.65, 3.65, 0.18, 18), 0, 0.86, 0), b.addMaterial('basinWater', '#0ea5e9'));
    b.addMeshNode('Fountain_BowlWater', makeCylinder(1.48, 1.48, 0.1, 16), b.addMaterial('bowlWater', '#38bdf8', { transparent: true, opacity: 0.88 }), { pos: [0, 2.88, 0] });
    b.addMeshNode('Fountain_CoreSpout', makeCylinder(0.11, 0.20, 1.45, 8), b.addMaterial('coreSpout', '#e0f2fe', { transparent: true, opacity: 0.72 }), { pos: [0, 3.60, 0] });
    b.addMeshNode('Fountain_Droplet', makeIcosahedron(1.0, 0), b.addMaterial('droplet', '#e0f2fe', { transparent: true, opacity: 0.84 }));
    b.write('city_fountain.glb');
  }
}

function buildNatureAndPropsGLBs() {
  // 1) Streetlamp
  {
    const b = new GLBBuilder('StreetlampRoot');
    const pole = mergeGeos([
      transformGeo(makeCylinder(0.11, 0.16, 6.2, 7), 0, 3.1, 0),
      transformGeo(makeBox(0.14, 0.14, 1.5), 0, 6.1, 0.72)
    ]);
    b.addMeshNode('Lamp_Pole', pole, b.addMaterial('lampPole', '#1e293b'));
    b.addMeshNode('Lamp_Globe', transformGeo(makeSphere(0.32, 8, 8), 0, 5.88, 1.38), b.addMaterial('lampGlobe', '#fef3c7'));
    b.write('city_streetlamp.glb');
  }

  // 2) City Tree (Trunk + Dual Dodecahedron Canopy for GPU-instanced wind sway)
  {
    const b = new GLBBuilder('CityTreeRoot');
    b.addMeshNode('Tree_Trunk', makeCylinder(0.32, 0.48, 3.2, 7), b.addMaterial('treeTrunk', '#6b4423'));
    b.addMeshNode('Tree_CanopyLow', makeDodecahedron(2.15), b.addMaterial('treeCanopy1', '#228b22'));
    b.addMeshNode('Tree_CanopyTop', makeDodecahedron(1.55), b.addMaterial('treeCanopy2', '#4ade80'));
    b.write('city_tree.glb');
  }

  // 3) Grass Tuft
  {
    const b = new GLBBuilder('GrassTuftRoot');
    b.addMeshNode('Grass_Tuft', makeGrassTuft(), b.addMaterial('grass', '#22c55e', { doubleSided: true }));
    b.write('city_grass_tuft.glb');
  }

  // 4) Wildflower (Stem + Blossom)
  {
    const b = new GLBBuilder('WildflowerRoot');
    b.addMeshNode('Flower_Stem', transformGeo(makeBox(0.055, 0.42, 0.055), 0, 0.21, 0), b.addMaterial('flowerStem', '#15803d'));
    b.addMeshNode('Flower_Blossom', transformGeo(makeDodecahedron(0.125), 0, 0.44, 0), b.addMaterial('flowerBlossom', '#ffffff'));
    b.write('city_flower.glb');
  }

  // 5) Boundary Forest Pine
  {
    const b = new GLBBuilder('ForestPineRoot');
    b.addMeshNode('Pine_Trunk', makeCylinder(0.36, 0.56, 3.8, 6), b.addMaterial('pineTrunk', '#5c3a21'));
    b.addMeshNode('Pine_ConeLow', makeCone(2.85, 5.4, 7), b.addMaterial('pineLow', '#166534'));
    b.addMeshNode('Pine_ConeTop', makeCone(2.05, 4.4, 7), b.addMaterial('pineTop', '#15803d'));
    b.write('city_forest_pine.glb');
  }

  // 6) Boundary Forest Oak
  {
    const b = new GLBBuilder('ForestOakRoot');
    b.addMeshNode('Oak_Trunk', makeCylinder(0.42, 0.62, 4.0, 6), b.addMaterial('oakTrunk', '#6b4423'));
    b.addMeshNode('Oak_Crown', makeDodecahedron(3.1), b.addMaterial('oakCrown', '#15803d'));
    b.write('city_forest_oak.glb');
  }

  // 7) Stylized Sky Cloud
  {
    const b = new GLBBuilder('SkyCloudRoot');
    const puffs = mergeGeos([
      transformGeo(makeBox(12, 3.2, 7.5), -7.5, 0, -1.75),
      transformGeo(makeBox(18, 4.6, 8.5), 0, 1.4, 1.75),
      transformGeo(makeBox(12, 3.2, 7.5), 7.5, 0, -1.75)
    ]);
    b.addMeshNode('Cloud_Puffs', puffs, b.addMaterial('cloud', '#ffffff', { transparent: true, opacity: 0.88 }));
    b.write('city_cloud.glb');
  }

  // 8) Celestial Models (Sky Dome + Sun + Moon)
  {
    const b = new GLBBuilder('CelestialRoot');
    b.addMeshNode('Sky_Dome', makeSphere(320, 28, 18), b.addMaterial('skyDome', '#38bdf8', { doubleSided: true }));
    b.addMeshNode('Sun_Core', makeSphere(9.5, 16, 12), b.addMaterial('sunCore', '#fffbeb'));
    b.addMeshNode('Moon_Core', makeSphere(8.2, 18, 14), b.addMaterial('moonCore', '#f8fafc'));
    b.write('city_celestial.glb');
  }
}

function buildTrafficCarGLB(filename, style) {
  const b = new GLBBuilder(`Traffic_${style}_Root`);
  const isTruck = style === 'truck';
  const isTaxi = style === 'taxi';
  const isSport = style === 'sport';

  const len = isTruck ? 4.8 : (isSport ? 4.4 : 4.2);
  const wid = isTruck ? 2.15 : 1.96;
  const bodyH = isSport ? 0.62 : (isTruck ? 0.86 : 0.72);
  const cabLen = isTruck ? 1.85 : (isSport ? 1.8 : 2.15);
  const cabH = isSport ? 0.58 : (isTruck ? 0.85 : 0.72);
  const cabZ = isTruck ? 0.62 : -0.15;

  const mBody = b.addMaterial('carBody', isTaxi ? '#facc15' : '#ef4444');
  const mBumper = b.addMaterial('carBumper', '#334155');
  const mGlass = b.addMaterial('carGlass', '#1e293b');
  const mHead = b.addMaterial('carHeadlight', '#fffbeb');
  const mTail = b.addMaterial('carTaillight', '#ef4444');
  const mWheel = b.addMaterial('carWheel', '#111827');
  const mHub = b.addMaterial('carHub', '#cbd5e1');

  const body = mergeGeos([
    transformGeo(makeBox(wid, bodyH, len), 0, 0.42 + bodyH * 0.5, 0),
    transformGeo(makeBox(wid - 0.22, cabH, cabLen), 0, 0.42 + bodyH + cabH * 0.5, cabZ)
  ]);
  b.addMeshNode('Car_Body', body, mBody);

  const bumpers = mergeGeos([
    transformGeo(makeBox(wid + 0.08, 0.24, 0.24), 0, 0.48, len * 0.5 + 0.04),
    transformGeo(makeBox(wid + 0.08, 0.24, 0.24), 0, 0.48, -len * 0.5 - 0.04)
  ]);
  b.addMeshNode('Car_Bumpers', bumpers, mBumper);

  const glass = mergeGeos([
    transformGeo(makeBox(wid - 0.16, cabH * 0.74, cabLen - 0.16), 0, 0.42 + bodyH + cabH * 0.48, cabZ),
    transformGeo(makeBox(wid - 0.34, cabH * 0.74, cabLen + 0.04), 0, 0.42 + bodyH + cabH * 0.48, cabZ)
  ]);
  b.addMeshNode('Car_Glass', glass, mGlass);

  const heads = [], tails = [];
  [-wid * 0.33, wid * 0.33].forEach((lx) => {
    heads.push(transformGeo(makeBox(0.36, 0.20, 0.1), lx, 0.68, len * 0.5 + 0.03));
    tails.push(transformGeo(makeBox(0.38, 0.18, 0.1), lx, 0.68, -len * 0.5 - 0.03));
  });
  if (isTaxi) {
    heads.push(transformGeo(makeBox(0.72, 0.24, 0.32), 0, 0.42 + bodyH + cabH + 0.12, cabZ));
  }
  b.addMeshNode('Car_Headlights', mergeGeos(heads), mHead);
  b.addMeshNode('Car_Taillights', mergeGeos(tails), mTail);

  // 4 Separate Wheel Pivots for smooth road-speed wheel rotation
  const wheelGeo = transformGeo(makeCylinder(0.42, 0.42, 0.32, 10), 0, 0, 0, 0, 0, Math.PI / 2);
  const hubGeo = transformGeo(makeCylinder(0.22, 0.22, 0.35, 8), 0, 0, 0, 0, 0, Math.PI / 2);
  const wheelDefs = [
    ['Wheel_FL', -wid * 0.48, len * 0.31],
    ['Wheel_FR', wid * 0.48, len * 0.31],
    ['Wheel_RL', -wid * 0.48, -len * 0.31],
    ['Wheel_RR', wid * 0.48, -len * 0.31]
  ];
  wheelDefs.forEach(([wName, wx, wz]) => {
    const wNode = b.addGroup(wName, { pos: [wx, 0.42, wz] });
    b.addMeshNode(`${wName}_Tire`, wheelGeo, mWheel, {}, wNode);
    b.addMeshNode(`${wName}_Hub`, hubGeo, mHub, {}, wNode);
  });

  b.write(filename);
}

console.log('Generating binary glTF 2.0 (.glb) models for Car Repair Tycoon...');
buildGarageGLB();
buildWorkshopPropsGLBs();
buildCityBuildingsAndLandmarks();
buildNatureAndPropsGLBs();
buildTrafficCarGLB('traffic_sedan.glb', 'sedan');
buildTrafficCarGLB('traffic_taxi.glb', 'taxi');
buildTrafficCarGLB('traffic_sport.glb', 'sport');
buildTrafficCarGLB('traffic_truck.glb', 'truck');
console.log('Done! All .glb models written to:', OUT_DIR);
