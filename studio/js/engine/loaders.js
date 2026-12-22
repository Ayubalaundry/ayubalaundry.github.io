// Motion 3D — model importers (own code): GLB, glTF (embedded or with its files), OBJ.
// Output: { nodes:[{name,t,q,s,children,meshes:[{geo,mat}],skin}], roots, skins:[{joints,ibm}], clips, images }
import * as M from './math.js';
import { computeNormals } from './geo.js';

const COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const READ = { 5126: ['getFloat32', 4, 1], 5125: ['getUint32', 4, 1], 5123: ['getUint16', 2, 65535], 5121: ['getUint8', 1, 255], 5122: ['getInt16', 2, 32767], 5120: ['getInt8', 1, 127] };
const lin2srgb = v => Math.pow(Math.max(0, v), 1 / 2.2);

export async function loadGLTF(file, extraFiles = []) {
  const buf = await file.arrayBuffer(); let J, bin = null;
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) === 0x46546C67) { // 'glTF' binary
    let off = 12;
    while (off < buf.byteLength) {
      const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
      const chunk = buf.slice(off + 8, off + 8 + len);
      if (type === 0x4E4F534A) J = JSON.parse(new TextDecoder().decode(chunk)); else if (type === 0x004E4942) bin = chunk;
      off += 8 + len;
    }
  } else J = JSON.parse(new TextDecoder().decode(buf));
  const req = J.extensionsRequired || [];
  if (req.some(e => /draco|meshopt/i.test(e))) throw new Error('This file is compressed (Draco/meshopt). Export it again without mesh compression.');
  if ((J.accessors || []).some(a => a.sparse)) throw new Error('This file uses sparse data, which is not supported yet. Re-export it as a plain GLB.');
  const byName = n => extraFiles.find(f => f.name === decodeURIComponent(n).split('/').pop());
  const fetchUri = async uri => {
    if (uri.startsWith('data:')) { const b64 = uri.split(',')[1]; const s = atob(b64); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a.buffer; }
    const f = byName(uri); if (!f) throw new Error('Missing file "' + uri + '". Select the .gltf together with its .bin and texture files.');
    return f.arrayBuffer();
  };
  const buffers = [];
  for (const [i, b] of (J.buffers || []).entries()) buffers[i] = b.uri ? await fetchUri(b.uri) : bin;

  const accCache = {};
  const acc = i => {
    if (accCache[i]) return accCache[i];
    const a = J.accessors[i], n = COMPS[a.type], out = new Float32Array(a.count * n);
    if (a.bufferView === undefined) return (accCache[i] = { data: out, n });
    const bv = J.bufferViews[a.bufferView], d = new DataView(buffers[bv.buffer]);
    const [fn, size, norm] = READ[a.componentType], stride = bv.byteStride || n * size, base = (bv.byteOffset || 0) + (a.byteOffset || 0);
    for (let e = 0; e < a.count; e++) for (let c = 0; c < n; c++) {
      let v = d[fn](base + e * stride + c * size, true); if (a.normalized) v = Math.max(v / norm, -1); out[e * n + c] = v;
    }
    return (accCache[i] = { data: out, n });
  };

  const images = [];
  for (const [i, im] of (J.images || []).entries()) {
    try {
      let blob;
      if (im.bufferView !== undefined) { const bv = J.bufferViews[im.bufferView]; blob = new Blob([buffers[bv.buffer].slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength)], { type: im.mimeType || 'image/png' }); }
      else if (im.uri) blob = new Blob([await fetchUri(im.uri)]);
      const bm = await createImageBitmap(blob), lim = 2048, k = Math.min(1, lim / Math.max(bm.width, bm.height));
      const c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
      c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height); bm.close?.(); images[i] = c;
    } catch (e) { images[i] = null; }
  }
  const texImage = t => t === undefined ? null : (J.textures[t].source ?? null);
  const mats = (J.materials || []).map(m => {
    const p = m.pbrMetallicRoughness || {}, f = p.baseColorFactor || [1, 1, 1, 1];
    return {
      color: [lin2srgb(f[0]), lin2srgb(f[1]), lin2srgb(f[2]), m.alphaMode === 'BLEND' || m.alphaMode === 'MASK' ? f[3] : 1], blend: m.alphaMode === 'BLEND',
      rough: p.roughnessFactor ?? 1, metal: p.metallicFactor ?? 1,
      tex: p.baseColorTexture ? texImage(p.baseColorTexture.index) : null,
    };
  });
  const meshes = (J.meshes || []).map((m, mi) => m.primitives.filter(pr => [4, 5, 6].includes(pr.mode ?? 4)).map((pr, pi) => {
    const A = pr.attributes, pos = acc(A.POSITION).data;
    const geo = { name: (m.name || 'Mesh ' + mi) + (m.primitives.length > 1 ? ' ' + pi : ''), positions: pos };
    geo.indices = pr.indices !== undefined ? Uint32Array.from(acc(pr.indices).data) : Uint32Array.from({ length: pos.length / 3 }, (_, k) => k);
    const mode = pr.mode ?? 4;
    if (mode !== 4) { const src = geo.indices, out = []; for (let k = 2; k < src.length; k++) { if (mode === 6) out.push(src[0], src[k - 1], src[k]); else if (k % 2) out.push(src[k - 1], src[k - 2], src[k]); else out.push(src[k - 2], src[k - 1], src[k]); } geo.indices = Uint32Array.from(out); }
    geo.normals = A.NORMAL !== undefined ? acc(A.NORMAL).data : computeNormals(pos, geo.indices);
    if (A.TEXCOORD_0 !== undefined) geo.uvs = acc(A.TEXCOORD_0).data;
    if (A.COLOR_0 !== undefined) {
      const c = acc(A.COLOR_0); if (c.n === 4) geo.colors = c.data.map(lin2srgb);
      else { geo.colors = new Float32Array(pos.length / 3 * 4); for (let k = 0; k < pos.length / 3; k++) { geo.colors.set([lin2srgb(c.data[k * 3]), lin2srgb(c.data[k * 3 + 1]), lin2srgb(c.data[k * 3 + 2]), 1], k * 4); } }
    }
    if (A.JOINTS_0 !== undefined && A.WEIGHTS_0 !== undefined) {
      geo.joints = acc(A.JOINTS_0).data; const w = acc(A.WEIGHTS_0).data.slice();
      for (let k = 0; k < w.length; k += 4) { const s = w[k] + w[k + 1] + w[k + 2] + w[k + 3] || 1; w[k] /= s; w[k + 1] /= s; w[k + 2] /= s; w[k + 3] /= s; }
      geo.weights = w;
    }
    return { geo, mat: pr.material !== undefined ? mats[pr.material] : { color: [0.85, 0.85, 0.85, 1], rough: 0.6, metal: 0, tex: null } };
  }));
  const nodes = (J.nodes || []).map((n, i) => {
    let t = n.translation || [0, 0, 0], q = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
    if (n.matrix) ({ t, q, s } = M.decompose(Float32Array.from(n.matrix)));
    return { name: n.name || 'Node ' + i, t: [...t], q: [...q], s: [...s], children: n.children || [], meshes: n.mesh !== undefined ? meshes[n.mesh] : [], skin: n.skin };
  });
  const skins = (J.skins || []).map(s => ({ joints: s.joints, ibm: s.inverseBindMatrices !== undefined ? acc(s.inverseBindMatrices).data : (() => { const a = new Float32Array(16 * s.joints.length); for (let k = 0; k < s.joints.length; k++) a.set(M.ident(), k * 16); return a; })() }));
  const clips = (J.animations || []).map((a, ai) => {
    const tracks = []; let dur = 0;
    for (const ch of a.channels) {
      const path = { translation: 't', rotation: 'q', scale: 's' }[ch.target.path]; if (!path || ch.target.node === undefined) continue;
      const smp = a.samplers[ch.sampler], times = Array.from(acc(smp.input).data), out = acc(smp.output), n = path === 'q' ? 4 : 3;
      let values = Array.from(out.data);
      if (smp.interpolation === 'CUBICSPLINE') { const v = []; for (let k = 0; k < times.length; k++) for (let c = 0; c < n; c++) v.push(values[(k * 3 + 1) * n + c]); values = v; }
      tracks.push({ node: ch.target.node, path, times, values, step: smp.interpolation === 'STEP' });
      dur = Math.max(dur, times[times.length - 1] || 0);
    }
    return { name: a.name || 'Animation ' + (ai + 1), tracks, dur: Math.max(dur, 0.1) };
  });
  const scene = J.scenes ? J.scenes[J.scene || 0] : null;
  let roots = scene ? scene.nodes : null;
  if (!roots) { const kids = new Set(nodes.flatMap(n => n.children)); roots = nodes.map((_, i) => i).filter(i => !kids.has(i)); }
  return { nodes, roots, skins, clips, images };
}

export async function loadOBJ(file) {
  const text = await file.text(), V = [], T = [], N = [], p = [], uv = [], n = [];
  let hasN = false, hasT = false;
  for (const raw of text.split('\n')) {
    const l = raw.trim().split(/\s+/); const k = l[0];
    if (k === 'v') V.push([+l[1], +l[2], +l[3]]);
    else if (k === 'vt') T.push([+l[1], 1 - (+l[2] || 0)]);
    else if (k === 'vn') N.push([+l[1], +l[2], +l[3]]);
    else if (k === 'f') {
      const f = l.slice(1).map(s => s.split('/').map(x => x === '' ? NaN : parseInt(x)));
      const ix = (a, len) => a < 0 ? len + a : a - 1;
      for (let i = 1; i < f.length - 1; i++) for (const v of [f[0], f[i], f[i + 1]]) {
        p.push(...V[ix(v[0], V.length)]);
        if (!isNaN(v[1]) && T.length) { uv.push(...T[ix(v[1], T.length)]); hasT = true; } else uv.push(0, 0);
        if (!isNaN(v[2]) && N.length) { n.push(...N[ix(v[2], N.length)]); hasN = true; } else n.push(0, 1, 0);
      }
    }
  }
  if (!p.length) throw new Error('No faces found in this OBJ file.');
  const positions = new Float32Array(p), indices = Uint32Array.from({ length: p.length / 3 }, (_, i) => i);
  const geo = { name: file.name.replace(/\.obj$/i, ''), positions, indices, normals: hasN ? new Float32Array(n) : computeNormals(positions, indices) };
  if (hasT) geo.uvs = new Float32Array(uv);
  return { nodes: [{ name: geo.name, t: [0, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1], children: [], meshes: [{ geo, mat: { color: [0.82, 0.82, 0.84, 1], rough: 0.6, metal: 0, tex: null } }] }], roots: [0], skins: [], clips: [], images: [] };
}
