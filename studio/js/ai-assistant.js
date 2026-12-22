// Motion 3D Studio — AI assistant. Claude operates the studio through tool calls that use the SAME functions
// as the buttons: scene commands, sculpt brushes, camera, workspaces, undo. Safe steps run automatically;
// destructive steps ask first. Every action is listed with an Undo button.
export function init(ctx) {
  const { $, S, esc, M } = ctx, P = $('r-ai');
  const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
  let history = [], busy = false;

  const assetNames = () => Object.values(ctx.G.ASSETS).flatMap(o => Object.keys(o));
  const SYSTEM = () => `You are Claude, working inside Motion 3D Studio, a browser 3D animation app, for a beginner-friendly creator in Nigeria.
You operate the app ONLY through the tools. Work step by step: inspect with get_scene or look, act, then look again to check the result before you say it is done.
World: Y is up, units are metres, the ground is y=0, characters face +Z, a person is about 1.75 m tall. Time is in seconds (fps ${S.fps}).
Built-in assets for run_commands "add": ${assetNames().join(', ')}.
Character moves for "animate": ${Object.keys(ctx.A.CHAR_PRESETS).join(', ')}. Object moves: ${Object.keys(ctx.A.OBJ_PRESETS).join(', ')}.
Character joints: hips, spine, chest, neck, head, jaw, upperarm.L/R, forearm.L/R, hand.L/R, thigh.L/R, shin.L/R, foot.L/R.
Sculpting: use the sculpt tool. First "target" a mesh (or "new_base"), use "probe" rays to find features (e.g. the nose tip of a head is the first hit of a ray from 1 m in front of the head centre travelling in -Z), then "stroke" with world points on the surface. Use "subtract": true to dig/shrink, brush "smooth" to blend, small radius (0.01–0.05 m) for faces.
Lighting: run_commands env keys sunAngle, sunHeight (degrees), sunPower, sunColor, sky, ground, ambient, background. Night: low sunPower, dark blue sky/background, add Street lamp assets.
Keep replies short and plain. Never claim something worked unless a tool result shows it.`;

  const TOOLS = [
    { name: 'get_scene', description: 'List every object (name, kind, position, rotation in degrees, scale, whether it is a rigged character), the selection, cameras, time and clip length.', input_schema: { type: 'object', properties: {} } },
    { name: 'run_commands', description: 'Run Motion 3D scene commands in order. Each command is an object, e.g. {"add":"House","at":[x,y,z],"r":[0,90,0],"scale":1.5,"color":"#hex","name":"My house"}, {"character":{"name":"Tunde","shirt":"#hex","trousers":"#hex","skin":"#hex","hair":"#hex"},"at":[x,0,z]}, {"set":{"name":"Tunde","t":[x,y,z],"r":[x,y,z],"s":1,"time":2}} (time adds a keyframe), {"pose":{"character":"Tunde","bone":"upperarm.L","r":[x,y,z],"time":1}}, {"animate":{"character":"Tunde","move":"Walk","steps":4,"time":0,"speed":1}}, {"camera":{"target":[x,y,z],"dist":6,"yaw":20,"pitch":10,"key":0}}, {"env":{...}}, {"duration":8}, {"select":"Tunde"}.', input_schema: { type: 'object', properties: { commands: { type: 'array', items: { type: 'object' } } }, required: ['commands'] } },
    { name: 'sculpt', description: 'Use the sculpting engine (same brushes as the user). action: "target" (name), "new_base" (base: head|sphere|cube|plane), "info", "probe" (origin [x,y,z], direction [x,y,z]) returns surface point+normal, "stroke" (points: [[x,y,z],...] world points on the surface, brush: draw|clay|strips|smooth|grab|inflate|crease|pinch|flatten|scrape|mask, radius metres, strength 0-1, subtract bool, symmetry bool), "smooth" (iterations), "subdivide", "undo".', input_schema: { type: 'object', properties: { action: { type: 'string' }, name: { type: 'string' }, base: { type: 'string' }, origin: { type: 'array', items: { type: 'number' } }, direction: { type: 'array', items: { type: 'number' } }, points: { type: 'array', items: { type: 'array', items: { type: 'number' } } }, brush: { type: 'string' }, radius: { type: 'number' }, strength: { type: 'number' }, subtract: { type: 'boolean' }, symmetry: { type: 'boolean' }, iterations: { type: 'number' } }, required: ['action'] } },
    { name: 'look', description: 'See the viewport as an image to check your work. view: "current", "camera", "front", "back", "left", "right", "top". focus: optional object name to frame.', input_schema: { type: 'object', properties: { view: { type: 'string' }, focus: { type: 'string' } } } },
    { name: 'set_workspace', description: 'Switch workspace: layout, modeling, sculpt, img3d, rigging, animation, camera, render.', input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
    { name: 'delete_object', description: 'Delete an object by name. The user is asked to confirm.', input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
    { name: 'undo', description: 'Undo the last scene change (or the last sculpt stroke while sculpting).', input_schema: { type: 'object', properties: {} } },
  ];

  // ---- tools ----
  const r3 = v => v.map(x => +(+x).toFixed(3));
  function sceneInfo() {
    ctx.updateWorld();
    return { objects: ctx.roots().map(n => ({ name: n.name, kind: n.kind, position: r3(n.t), rotationDeg: r3(M.qtoEuler(n.q)), scale: r3(n.s), character: !!n.rig, visible: n.visible })),
      selected: ctx.node(S.sel)?.name || null, activeCamera: ctx.camNode()?.name, time: +S.time.toFixed(2), duration: ctx.clip().dur, mode: S.mode, workspace: S.ws };
  }
  async function look(view = 'current', focus) {
    const keep = { cam: JSON.parse(JSON.stringify(S.cam)), camView: S.camView, sel: S.sel };
    if (focus) { const n = [...S.nodes.values()].find(k => k.name === focus); if (n) { S.sel = n.id; ctx.focusSel(); } }
    if (view === 'camera') { if (!S.camView) ctx.setCamView(true); } else if (view !== 'current') ctx.setView(view);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const d = ctx.buildDraw(true), m = ctx.matrices(), env = { ...ctx.envForRender(), grid: false };
    ctx.R.render({ ...m, items: d.items, overlay: [], env });
    const c = document.createElement('canvas'), k = Math.min(1, 768 / ctx.canvas.width); c.width = Math.round(ctx.canvas.width * k); c.height = Math.round(ctx.canvas.height * k);
    c.getContext('2d').drawImage(ctx.canvas, 0, 0, c.width, c.height); const url = c.toDataURL('image/jpeg', 0.82);
    S.cam = keep.cam; if (S.camView !== keep.camView) ctx.setCamView(keep.camView); S.sel = keep.sel;
    return url.split(',')[1];
  }
  function ask(text) {
    return new Promise(res => {
      const el = bubble('ask', ''); el.innerHTML = `<b>Claude wants to:</b> ${esc(text)}<div class="btns"><button class="pri">Allow</button><button>Don't allow</button></div>`;
      const [yes, no] = el.querySelectorAll('button'); yes.onclick = () => { el.querySelector('.btns').remove(); el.append(' — allowed'); res(true); }; no.onclick = () => { el.querySelector('.btns').remove(); el.append(' — not allowed'); res(false); };
    });
  }
  async function runTool(name, inp) {
    if (name === 'get_scene') return JSON.stringify(sceneInfo());
    if (name === 'run_commands') {
      const cmds = Array.isArray(inp.commands) ? inp.commands : [];
      if (cmds.some(c => c.clear) && !(await ask('clear the whole scene and start fresh'))) return 'The user did not allow clearing the scene.';
      const log = ctx.run(cmds); action('Scene: ' + log.join(', '), () => $('bUndo').click()); return log.join('\n');
    }
    if (name === 'sculpt') {
      const s = ctx.sculpt, a = inp.action;
      if (a === 'target') return 'Sculpting ' + s.target(inp.name);
      if (a === 'new_base') { const n = s.newBase(inp.base || 'head'); action('New sculpt base ' + n, () => $('bUndo').click()); return 'Created ' + n; }
      if (a === 'info') return JSON.stringify(s.info());
      if (a === 'probe') return JSON.stringify(s.probe(inp.origin, inp.direction));
      if (a === 'stroke') { if (S.mode !== 'sculpt') ctx.setMode('sculpt'); const r = s.strokeWorld(inp.points || [], inp); action(`Sculpt ${inp.brush || ''} stroke on ${r.object}`, () => s.undo()); return JSON.stringify(r); }
      if (a === 'smooth') { s.smooth(inp.iterations || 1); action('Smoothed surface', () => s.undo()); return 'smoothed'; }
      if (a === 'subdivide') return JSON.stringify(s.subdivide());
      if (a === 'undo') return s.undo() ? 'undone' : 'nothing to undo';
      throw new Error('unknown sculpt action ' + a);
    }
    if (name === 'look') return [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await look(inp.view, inp.focus) } }, { type: 'text', text: 'Viewport image' }];
    if (name === 'set_workspace') { ctx.setWorkspace(inp.name); return 'Workspace: ' + inp.name; }
    if (name === 'delete_object') {
      const n = [...S.nodes.values()].find(k => k.name === inp.name); if (!n) return 'No object called ' + inp.name;
      if (!(await ask('delete "' + inp.name + '"'))) return 'The user did not allow deleting it.';
      ctx.pushUndo(); ctx.deleteNode(n); ctx.select(null); action('Deleted ' + inp.name, () => $('bUndo').click()); return 'Deleted ' + inp.name;
    }
    if (name === 'undo') { $('bUndo').click(); return 'undone'; }
    throw new Error('Unknown tool ' + name);
  }

  // ---- Claude API (the user's own key, stored only in this browser) ----
  async function callClaude() {
    // keep only the two most recent pictures so the conversation stays small
    let imgs = 0; for (let i = history.length - 1; i >= 0; i--) { const c = history[i].content; if (!Array.isArray(c)) continue; for (const b of c) if (b.type === 'tool_result' && Array.isArray(b.content)) { if (b.content.some(x => x.type === 'image') && ++imgs > 2) b.content = [{ type: 'text', text: '[older picture removed]' }]; } }
    const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': store.get('m3d.key'), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: store.get('m3d.model') || 'claude-sonnet-5-5', max_tokens: 2048, system: SYSTEM(), tools: TOOLS, messages: history }) });
    if (!r.ok) { const t = await r.text(); throw new Error(r.status === 401 ? 'The API key was not accepted.' : 'Claude API error ' + r.status + ': ' + t.slice(0, 200)); }
    return r.json();
  }
  async function send(text) {
    if (busy || !text.trim()) return; if (!store.get('m3d.key')) return build(true);
    busy = true; bubble('me', text); const len0 = history.length; history.push({ role: 'user', content: text });
    let wait = bubble('ai', 'Working…');
    try {
      for (let step = 0; step < 14; step++) {
        const res = await callClaude(); history.push({ role: 'assistant', content: res.content });
        const said = res.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
        if (said) wait.textContent = said;
        const uses = res.content.filter(b => b.type === 'tool_use');
        if (!uses.length || res.stop_reason !== 'tool_use') { if (!said) wait.textContent = 'Done.'; break; }
        const results = [];
        for (const u of uses) {
          let content, is_error = false;
          try { content = await runTool(u.name, u.input || {}); } catch (e) { content = 'Error: ' + e.message; is_error = true; }
          results.push({ type: 'tool_result', tool_use_id: u.id, content, ...(is_error ? { is_error } : {}) });
        }
        history.push({ role: 'user', content: results });
        if (said) wait = bubble('ai', 'Working…');
      }
    } catch (e) { wait.textContent = e.message; history.length = len0; }
    busy = false;
  }

  // ---- chat UI ----
  function bubble(kind, text) { const d = document.createElement('div'); d.className = 'msg ' + kind; d.textContent = text; $('aiChat').append(d); $('aiChat').scrollTop = 1e9; return d; }
  function action(text, undo) { const d = bubble('act', ''); d.innerHTML = `<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg><span>${esc(text)}</span>`; const b = document.createElement('button'); b.textContent = 'Undo'; b.onclick = () => { undo(); b.disabled = true; b.textContent = 'Undone'; }; d.append(b); }
  function build(showKey) {
    const has = !!store.get('m3d.key');
    P.innerHTML = `<div class="ai"><div class="ai-head"><b>Claude · AI assistant</b><span class="sp"></span><button class="ib" id="aiSet" title="Settings" aria-label="Settings"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z"/></svg></button></div>
      <div class="ai-chat" id="aiChat"></div>
      ${!has || showKey ? `<div class="card" style="margin:8px"><b>Connect Claude</b><p class="note">The assistant uses your own Claude API key from console.anthropic.com (paid per use). It is saved only in this browser on this device.</p>
        <input type="password" id="aiKey" placeholder="sk-ant-…" autocomplete="off"><div class="row"><label>Model</label><select id="aiModel"><option value="claude-sonnet-5-5">Claude Sonnet 5.5 (fast)</option><option value="claude-opus-5-5">Claude Opus 5.5 (best)</option><option value="claude-haiku-5-5">Claude Haiku 5.5 (cheapest)</option></select></div>
        <div class="btns"><button class="pri" id="aiSave">Save</button>${has ? '<button id="aiForget">Remove key</button>' : ''}</div>
        <p class="note">No key? You can still ask Claude in your chat app to write a script, then paste it into the Script tab.</p></div>` : ''}
      <div class="ai-in"><div class="chips"><button>Create a night-time Nigerian village with street lights and cinematic light</button><button>Make Tunde walk to the house and wave</button><button>Make the nose of the head smaller</button></div>
      <textarea id="aiIn" placeholder="Tell Claude what to build, animate or change…"></textarea><div class="btns"><button class="pri" id="aiSend">Send</button><button id="aiClear">New chat</button></div></div></div>`;
    if ($('aiModel')) $('aiModel').value = store.get('m3d.model') || 'claude-sonnet-5-5';
  }
  P.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'aiSend') { const t = $('aiIn').value; $('aiIn').value = ''; send(t); }
    else if (b.id === 'aiSet') build(true);
    else if (b.id === 'aiSave') { const k = $('aiKey').value.trim(); if (k) store.set('m3d.key', k); store.set('m3d.model', $('aiModel').value); build(); ctx.toast('Claude is connected'); }
    else if (b.id === 'aiForget') { try { localStorage.removeItem('m3d.key'); } catch (x) {} build(true); }
    else if (b.id === 'aiClear') { history = []; $('aiChat').innerHTML = ''; }
    else if (b.closest('.chips')) { $('aiIn').value = b.textContent; $('aiIn').focus(); }
  });
  P.addEventListener('keydown', e => { if (e.target.id === 'aiIn' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('aiSend').click(); } });
  build();
  ctx.ai = { tools: TOOLS, runTool, sceneInfo, look };
}
