// Motion 3D Studio — script editor. JavaScript drives the same studio API that the buttons and Claude use;
// JSON command lists run as scene commands; Python runs inside real Blender through the Motion 3D bridge.
export function init(ctx) {
  const { $, esc } = ctx, P = $('r-script');
  const EX = {
    'Build a night village (JS)': `// Builds a small night-time village scene, then frames the camera
scene([
  { clear: true },
  { add: 'Grass ground' },
  { add: 'Road', at: [0, 0, 0] },
  { add: 'Bungalow block', at: [-8, 0, -4], r: [0, 90, 0] },
  { add: 'House', at: [8, 0, -6], r: [0, -90, 0] },
  { add: 'Street lamp', at: [-3.2, 0, 4] },
  { add: 'Street lamp', at: [3.2, 0, -4], r: [0, 180, 0] },
  { add: 'Palm tree', at: [6, 0, 5] },
  { add: 'Tree', at: [-7, 0, 6] },
  { character: { name: 'Tunde', shirt: '#b3141a' }, at: [0, 0, 6] },
  { env: { background: '#070b16', sky: '#2a3a66', ground: '#0d0d12', sunColor: '#9fb6ff', sunPower: 0.8, sunHeight: 35, ambient: 0.4 } },
  { camera: { target: [0, 1.2, 2], dist: 11, yaw: 25, pitch: 12, key: 0 } },
]);
log('Village ready');`,
    'Make a nose smaller (sculpt)': `// Uses the same sculpt brushes as your finger: find the nose tip, then dig it in gently
sculpt.newBase('head');
const info = sculpt.info();
const c = info.boundsMin.map((v, i) => (v + info.boundsMax[i]) / 2);
// pull a nose out first (so there is one to shrink in this demo)
const tip = sculpt.probe([c[0], c[1], c[2] + 2], [0, 0, -1]);
sculpt.strokeWorld([tip.point], { brush: 'draw', radius: 0.05, strength: 1 });
sculpt.strokeWorld([tip.point], { brush: 'draw', radius: 0.04, strength: 1 });
// now make it smaller: subtract + smooth around the tip
const tip2 = sculpt.probe([c[0], c[1], c[2] + 2], [0, 0, -1]);
sculpt.strokeWorld([tip2.point], { brush: 'draw', radius: 0.045, strength: 0.8, subtract: true });
sculpt.strokeWorld([tip2.point], { brush: 'smooth', radius: 0.06, strength: 0.6 });
log('Nose done', sculpt.info());`,
    'Walk, wave and camera move (JS)': `// Tunde walks forward, waves, and the camera follows
scene([
  { animate: { character: 'Tunde', move: 'Walk', steps: 4, time: 0 } },
  { animate: { character: 'Tunde', move: 'Wave', time: 2.8 } },
  { camera: { target: [0, 1.1, 0], dist: 7, yaw: 35, pitch: 10, key: 0 } },
  { camera: { target: [0, 1.3, 2.8], dist: 4, yaw: 10, pitch: 6, key: 3.5 } },
]);
log('Press play to watch');`,
    'JSON commands': `[
 {"add":"House","at":[-5,0,-7]},
 {"add":"Car","at":[3,0,-2],"r":[0,45,0],"color":"#1f6fd1"}
]`,
    'Blender Python (bridge)': `# Runs inside real Blender through the Motion 3D bridge on your computer.
# Whatever is in the Blender scene at the end comes back into Motion 3D.
import bpy
bpy.ops.mesh.primitive_monkey_add(location=(0, 1, 0))
obj = bpy.context.active_object
mod = obj.modifiers.new("Smooth", "SUBSURF"); mod.levels = 2
bpy.ops.object.shade_smooth()`,
  };
  const saved = (() => { try { return localStorage.getItem('m3d.script'); } catch (e) { return null; } })();
  P.innerHTML = `<div class="se"><div class="se-bar"><select id="seEx" aria-label="Examples"><option value="">Examples…</option>${Object.keys(EX).map(k => `<option>${esc(k)}</option>`).join('')}</select>
    <span class="sp"></span><button id="seClear">Clear output</button><button class="pri" id="seRun">▶ Run</button></div>
    <div class="se-code"><div class="se-gut" id="seGut">1</div><textarea id="seCode" spellcheck="false" aria-label="Script">${esc(saved || EX['Walk, wave and camera move (JS)'])}</textarea></div>
    <div class="se-out" id="seOut"><span class="ok">JavaScript: use scene([...]), sculpt.*, studio.ctx. Python (import bpy) runs in Blender through the bridge.</span></div></div>`;
  const code = $('seCode'), gut = $('seGut');
  const lines = () => { gut.textContent = Array.from({ length: code.value.split('\n').length }, (_, i) => i + 1).join('\n'); };
  code.addEventListener('input', () => { lines(); try { localStorage.setItem('m3d.script', code.value); } catch (e) {} });
  code.addEventListener('scroll', () => { gut.scrollTop = code.scrollTop; });
  code.addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); const s = code.selectionStart; code.setRangeText('  ', s, code.selectionEnd, 'end'); lines(); } if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') run(); });
  lines();
  const out = (t, cls = '') => { const d = document.createElement('div'); if (cls) d.className = cls; d.textContent = t; $('seOut').append(d); $('seOut').scrollTop = 1e9; };
  $('seEx').onchange = e => { if (EX[e.target.value]) { code.value = EX[e.target.value]; lines(); } e.target.value = ''; };
  $('seClear').onclick = () => { $('seOut').innerHTML = ''; };
  $('seRun').onclick = run;
  async function run() {
    const src = code.value.trim(); if (!src) return;
    if (/^\s*(import|from)\s+bpy|^\s*#.*\n\s*import bpy/m.test(src) && /bpy\./.test(src)) {
      if (!ctx.bridgeRun) return out('The Blender bridge is not available.', 'err');
      out('Sending to Blender…'); try { await ctx.bridgeRun(src); out('Blender finished. The result was imported.', 'ok'); } catch (e) { out(e.message, 'err'); } return;
    }
    if (src[0] === '[' || src[0] === '{') { try { out(ctx.run(JSON.parse(src)).join('\n'), 'ok'); } catch (e) { out('Not valid JSON: ' + e.message, 'err'); } return; }
    const log = (...a) => out(a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' '));
    const scene = cmds => { const r = ctx.run(cmds); r.forEach(l => out(l, l.startsWith('error') ? 'err' : '')); return r; };
    try {
      const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
      await new AsyncFn('studio', 'ctx', 'sculpt', 'scene', 'log', src)(window.studio, ctx, ctx.sculpt, scene, log);
      ctx.refreshAll(); out('✓ Finished', 'ok');
    } catch (e) { out('Error: ' + e.message, 'err'); }
  }
}
