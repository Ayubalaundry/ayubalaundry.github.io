// Motion 3D Studio — viewport controls: navigation gizmo, view presets, shading, grid, shadows, big view, status bar.
export function init(ctx) {
  const { $, S, M } = ctx;
  const VIEWS = { front: [0, 0.05], back: [Math.PI, 0.05], left: [-Math.PI / 2, 0.05], right: [Math.PI / 2, 0.05], top: [0, 1.5] };
  function setView(v) {
    if (v === 'cam') return ctx.setCamView(true);
    if (ctx.S.camView) ctx.setCamView(false);
    if (v === 'sel') return ctx.focusSel();
    if (v === 'all') {
      let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
      for (const r of ctx.roots()) { if (r.kind === 'camera' || /ground/i.test(r.name)) continue; const b = ctx.bounds(r); for (let i = 0; i < 3; i++) { mn[i] = Math.min(mn[i], b.mn[i]); mx[i] = Math.max(mx[i], b.mx[i]); } }
      if (mn[0] > mx[0]) return; S.cam.target = M.scl(M.add(mn, mx), 0.5); S.cam.dist = Math.max(3, M.len(M.sub(mx, mn)) * 1.1); return;
    }
    const [yaw, pitch] = VIEWS[v]; S.cam.yaw = yaw; S.cam.pitch = pitch;
  }
  ctx.setView = setView;
  document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));

  // navigation gizmo (shows which way X / Y / Z point; tap an axis to look down it)
  const svg = $('navSvg'), AX = [['X', [1, 0, 0], '#ff4a42', 'right'], ['Y', [0, 1, 0], '#5ad466', 'top'], ['Z', [0, 0, 1], '#3b8bff', 'front']];
  let lastKey = '';
  ctx.afterRender.push(() => {
    const m = ctx.matrices().view, key = Array.from(m.slice(0, 11)).map(v => v.toFixed(2)).join();
    if (key === lastKey) return; lastKey = key;
    const parts = [];
    for (const [l, a, c, v] of AX) for (const sg of [1, -1]) {
      const x = (m[0] * a[0] + m[4] * a[1] + m[8] * a[2]) * sg, y = (m[1] * a[0] + m[5] * a[1] + m[9] * a[2]) * sg, z = (m[2] * a[0] + m[6] * a[1] + m[10] * a[2]) * sg;
      parts.push({ z, html: sg > 0 ? `<line x1="0" y1="0" x2="${x * 32}" y2="${-y * 32}" stroke="${c}"/><circle cx="${x * 32}" cy="${-y * 32}" r="9" fill="${c}" data-v="${v}"/><text x="${x * 32}" y="${-y * 32}">${l}</text>`
        : `<circle cx="${x * 32}" cy="${-y * 32}" r="6" fill="${c}" fill-opacity=".35" stroke="${c}" stroke-width="1.2" data-v="${{ right: 'left', top: 'bottom', front: 'back' }[v]}"/>` });
    }
    svg.innerHTML = parts.sort((a, b) => a.z - b.z).map(p => p.html).join('');
  });
  svg.addEventListener('click', e => { const v = e.target.dataset?.v; if (!v) return; if (v === 'bottom') { if (S.camView) ctx.setCamView(false); S.cam.pitch = -1.45; } else setView(v); });

  // shading, grid, shadows
  document.querySelectorAll('[data-shade]').forEach(b => b.onclick = () => { S.shading = b.dataset.shade; document.querySelectorAll('[data-shade]').forEach(x => x.classList.toggle('on', x === b)); });
  const syncToggles = () => { $('vhGrid').classList.toggle('on', !!S.env.grid); $('vhShadow').classList.toggle('on', !!S.env.shadows); };
  $('vhGrid').onclick = () => { S.env.grid = !S.env.grid; syncToggles(); ctx.dirty(); };
  $('vhShadow').onclick = () => { S.env.shadows = !S.env.shadows; syncToggles(); ctx.dirty(); };
  ctx.onRefresh.push(syncToggles);
  $('vbFull').onclick = () => { document.body.classList.toggle('full'); $('vbFull').classList.toggle('on', document.body.classList.contains('full')); setTimeout(() => { ctx.resize(); ctx.renderTimeline(); }, 320); };
  $('vbCam').onclick = () => ctx.setCamView(!S.camView);

  // status bar
  ctx.onStats = (fps, items) => {
    let v = 0, t = 0; const seen = new Set();
    for (const it of items) { if (seen.has(it.geo)) continue; seen.add(it.geo); v += it.geo.positions.length / 3; t += it.geo.indices.length / 3; }
    $('stVerts').textContent = 'Verts ' + v.toLocaleString(); $('stTris').textContent = 'Tris ' + t.toLocaleString();
    $('stObjs').textContent = 'Objects ' + ctx.roots().filter(r => r.kind !== 'camera').length; $('stFps').textContent = Math.round(fps) + ' fps';
  };
}
