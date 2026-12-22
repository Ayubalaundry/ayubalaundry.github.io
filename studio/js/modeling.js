// Motion 3D Studio — modeling: the Add library (characters, buildings, props, my assets) and mesh tools.
export function init(ctx) {
  const { $, S, G, M, esc } = ctx;
  const ICON = {
    person: '<svg viewBox="0 0 24 24"><circle cx="12" cy="4.5" r="2"/><path d="M12 7v7M12 14l-4 6M12 14l4 6M6 10l6-1 6 1"/></svg>',
    Shapes: '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/></svg>',
    Buildings: '<svg viewBox="0 0 24 24"><path d="M3 21h18M5 21V10l7-5 7 5v11M10 21v-6h4v6"/></svg>',
    Street: '<svg viewBox="0 0 24 24"><path d="M7 21L10 3M17 21L14 3M12 6v2M12 11v2M12 16v2"/></svg>',
    Nature: '<svg viewBox="0 0 24 24"><path d="M12 21v-6M12 15c-4 0-6-3-6-6a6 6 0 0112 0c0 3-2 6-6 6z"/></svg>',
    Furniture: '<svg viewBox="0 0 24 24"><path d="M6 3v9h12V3M4 12h16v3H4zM6 15v6M18 15v6"/></svg>',
    asset: '<svg viewBox="0 0 24 24"><path d="M4 7l8-4 8 4v10l-8 4-8-4z"/><path d="M12 11l8-4M12 11L4 7M12 11v10"/></svg>',
    cam: '<svg viewBox="0 0 24 24"><path d="M3 8h12v10H3zM15 11l6-3v10l-6-3"/></svg>',
  };
  const CHARS = { man: { name: 'Man' }, woman: { shirt: '#7a1d6b', trousers: '#2a2a4a', hair: '#1a0f0a', name: 'Woman' }, elder: { shirt: '#e8e2d0', trousers: '#e8e2d0', hair: '#bdbdbd', name: 'Elder' }, child: { shirt: '#1f6fd1', trousers: '#2a2a33', name: 'Child', scale: 0.68 } };

  async function build() {
    let assets = []; try { assets = await ctx.listAssets?.() || []; } catch (e) {}
    let h = `<div class="sec">Characters (rigged, with jaw for lip sync)</div><div class="grid">${Object.entries(CHARS).map(([k, v]) => `<button class="tile" data-char="${k}">${ICON.person}${v.name}</button>`).join('')}</div>
      <div class="sec">From your files</div><div class="big"><button class="pri" data-go="img3d">${ICON.asset}Image → 3D</button><button data-go="import"><svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M4 20h16"/></svg>Import model</button></div>`;
    if (assets.length) h += `<div class="sec">My assets</div><div class="grid">${assets.map(a => `<button class="tile" data-myasset="${esc(a.id)}">${ICON.asset}${esc(a.name)}</button>`).join('')}</div>`;
    for (const [cat, items] of Object.entries(G.ASSETS)) h += `<div class="sec">${esc(cat)}</div><div class="grid">${Object.keys(items).map(k => `<button class="tile" data-cat="${esc(cat)}" data-asset="${esc(k)}">${ICON[cat]}${esc(k)}</button>`).join('')}</div>`;
    h += `<div class="sec">Other</div><div class="grid"><button class="tile" data-extra="camera">${ICON.cam}Camera</button><button class="tile" data-extra="sculpt">${ICON.Shapes}Sculpt head</button></div>
      <div class="sec">Edit the selected mesh</div><div class="btns"><button data-op="subdiv">More detail</button><button data-op="smoothn">Smooth shading</button><button data-op="flip">Flip inside-out</button><button data-op="apply">Apply size</button><button data-op="mirror">Mirror copy</button></div>
      <p class="note">Built-in pieces are quick blocks to lay out a scene. For realistic people and props, import free GLB models (rig and animations come with them) or save your own to My assets.</p>`;
    $('p-add').innerHTML = h;
  }
  $('p-add').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.asset) { ctx.pushUndo(); const n = ctx.addAsset(b.dataset.cat, b.dataset.asset, ctx.spawnPoint()); ctx.select(n.id, true); ctx.toast(n.name + ' added. Drag the arrows to place it'); if (innerWidth < 1100) $('addDrawer').classList.remove('open'); }
    else if (b.dataset.char) { ctx.pushUndo(); const n = ctx.addCharacter({ ...CHARS[b.dataset.char], at: ctx.spawnPoint() }); ctx.select(n.id, true); ctx.showTab('animate'); ctx.toast(n.name + ' added. Pick a move in the Animate panel'); $('addDrawer').classList.remove('open'); }
    else if (b.dataset.go === 'img3d') ctx.setWorkspace('img3d');
    else if (b.dataset.go === 'import') $('fImport').click();
    else if (b.dataset.myasset) { try { const n = await ctx.loadAsset(b.dataset.myasset); if (n) { ctx.select(n.id, true); ctx.toast(n.name + ' added from My assets'); } } catch (err) { ctx.toast('Could not load that asset'); } }
    else if (b.dataset.extra === 'camera') { ctx.pushUndo(); const n = ctx.addNode({ name: ctx.uniqueName('Camera'), kind: 'camera' }); const keep = S.camNode; S.camNode = n.id; ctx.camFromFree(); S.camNode = keep ?? n.id; ctx.refreshAll(); ctx.select(n.id, true); ctx.toast('Camera added at your view. Make it active in the Camera panel'); }
    else if (b.dataset.extra === 'sculpt') { ctx.setWorkspace('sculpt'); ctx.sculpt?.newBase('head'); }
    else if (b.dataset.op) meshOp(b.dataset.op);
  };
  ctx.onRefresh.push(build);
  ctx.refreshAdd = build;

  // ---- mesh tools (real operations on the selected mesh) ----
  function meshes() { const n = ctx.node(S.sel); if (!n) return []; return [n, ...ctx.descendants(n)].filter(k => k.geo && !k.skin); }
  function own(n) { const g = S.geos.get(n.geo); if ([...S.nodes.values()].some(k => k !== n && k.geo === n.geo)) { const c = { ...g, gpu: null, sc: undefined, positions: g.positions.slice(), normals: g.normals?.slice(), indices: g.indices.slice(), uvs: g.uvs?.slice(), colors: g.colors?.slice() }; n.geo = ctx.regGeo(c); return c; } return g; }
  function meshOp(op) {
    const list = meshes(); if (!list.length) return ctx.toast('Select a mesh first (rigged characters are edited with Pose and Animate)');
    if (op === 'subdiv') { if (ctx.sculpt) { ctx.setMode('sculpt'); ctx.sculpt.target(list[0].id); ctx.sculpt.subdivide(); ctx.toast('Detail doubled. You are now in Sculpt'); } return; }
    if (op === 'mirror') { ctx.pushUndo(); const n = list[0], top = ctx.topOf(n), c = ctx.duplicate(top, top.parent); if (c) { c.s[0] *= -1; c.t[0] = -c.t[0] || c.t[0] + 1.5; ctx.select(c.id, true); ctx.toast('Mirrored copy added'); } return; }
    ctx.pushUndo();
    for (const n of list) {
      const g = own(n); ctx.R.release(g); g.sc = undefined;
      if (op === 'smoothn') { weldIdx(g); g.normals = g._smoothN; delete g._smoothN; }
      if (op === 'flip') { for (let k = 0; k < g.indices.length; k += 3) { const t = g.indices[k + 1]; g.indices[k + 1] = g.indices[k + 2]; g.indices[k + 2] = t; } if (g.normals) for (let i = 0; i < g.normals.length; i++) g.normals[i] = -g.normals[i]; }
      if (op === 'apply') { const s = n.s; for (let v = 0; v < g.positions.length; v += 3) { g.positions[v] *= s[0]; g.positions[v + 1] *= s[1]; g.positions[v + 2] *= s[2]; } n.s = [1, 1, 1]; g.normals = ctx.computeNormals(g.positions, g.indices); }
    }
    ctx.refreshProps(); ctx.dirty(); ctx.toast({ smoothn: 'Smooth shading applied', flip: 'Faces flipped', apply: 'Size applied to the mesh' }[op]);
  }
  // smooth shading across split edges: share normals between vertices at the same spot
  function weldIdx(g) {
    const P = g.positions, map = new Map(), first = new Int32Array(P.length / 3);
    for (let v = 0; v < P.length / 3; v++) { const k = Math.round(P[v * 3] * 1e4) + ',' + Math.round(P[v * 3 + 1] * 1e4) + ',' + Math.round(P[v * 3 + 2] * 1e4); if (!map.has(k)) map.set(k, v); first[v] = map.get(k); }
    const welded = Uint32Array.from(g.indices, i => first[i]), N = ctx.computeNormals(P, welded);
    for (let v = 0; v < first.length; v++) { N[v * 3] = N[first[v] * 3]; N[v * 3 + 1] = N[first[v] * 3 + 1]; N[v * 3 + 2] = N[first[v] * 3 + 2]; }
    g._smoothN = N; return welded;
  }
  build();
}
