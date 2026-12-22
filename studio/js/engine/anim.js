// Motion 3D — animation library (own code): easing, one-tap character & object animations,
// idle "life" motion. Character poses are Euler degrees per joint, measured from a T-pose.
// Every preset adds small random differences each beat so nothing repeats like a robot.

export const EASES = {
  smooth: f => f * f * (3 - 2 * f),
  linear: f => f,
  in: f => f * f * f,
  out: f => 1 - Math.pow(1 - f, 3),
  bounce: f => { const c = 1.70158 * 1.2; return 1 + (c + 1) * Math.pow(f - 1, 3) + c * Math.pow(f - 1, 2); },
  step: f => (f < 1 ? 0 : 1),
};
export const EASE_NAMES = { smooth: 'Smooth', linear: 'Constant speed', in: 'Speed up', out: 'Slow down', bounce: 'Overshoot', step: 'Snap (hold)' };

function rng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 10000) / 10000; }; }

const DOWN = 74;          // arms relaxed at the sides (degrees down from T-pose)
const rest = (R, k = 1) => ({
  'upperarm.L': [R(-4, 4) * k, 0, -DOWN + R(-3, 3) * k], 'upperarm.R': [R(-4, 4) * k, 0, DOWN + R(-3, 3) * k],
  'forearm.L': [0, -8 - R(0, 8) * k, 0], 'forearm.R': [0, 8 + R(0, 8) * k, 0],
  'hand.L': [0, 0, R(-6, 6) * k], 'hand.R': [0, 0, R(-6, 6) * k],
  spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], hips: [0, 0, 0],
  'thigh.L': [0, 0, 0], 'thigh.R': [0, 0, 0], 'shin.L': [0, 0, 0], 'shin.R': [0, 0, 0], 'foot.L': [0, 0, 0], 'foot.R': [0, 0, 0],
});

// Each preset returns {dur, keys:[{t, pose:{bone:[x,y,z]}, root:[x,y,z]?, ease?}]} (root = offset in the character's facing frame)
export const CHAR_PRESETS = {
  'Stand relaxed': { desc: 'Arms down, natural stance', make: (R) => ({ dur: 0.8, keys: [{ t: 0.8, pose: rest(R, 0.3), root: [0, 0, 0] }] }) },
  'Idle breathing': {
    desc: 'Alive while waiting: breathes, shifts weight, looks around', make: (R, o) => {
      const keys = [], n = Math.max(2, Math.round((o.seconds || 6) / 1.6));
      for (let i = 0; i <= n; i++) {
        const p = rest(R, 1); p.chest = [R(0, 3), R(-3, 3), 0]; p.spine = [R(-1, 2), R(-3, 3), R(-2, 2)];
        p.head = [R(-6, 5), R(-14, 14), R(-4, 4)]; p.hips = [0, R(-3, 3), R(-2, 2)];
        const w = R(-1, 1); p['thigh.L'] = [0, 0, w * 3]; p['thigh.R'] = [0, 0, w * 3];
        keys.push({ t: i * 1.6 * R(0.85, 1.15), pose: p, root: [w * 0.015, R(-0.008, 0), 0] });
      }
      keys.sort((a, b) => a.t - b.t); keys[0].t = 0; return { dur: keys[keys.length - 1].t, keys };
    },
  },
  Walk: { desc: 'Walks forward', make: (R, o) => gait(R, o.steps || 4, 0.56, 0.68, 1) },
  Run: { desc: 'Runs forward', make: (R, o) => gait(R, o.steps || 6, 0.34, 1.3, 2) },
  Wave: {
    desc: 'Waves hello with the right hand', make: (R) => {
      const keys = [{ t: 0, pose: rest(R, 0.3) }];
      let t = 0.45;
      const up = (z) => { const p = rest(R, 0.5); p['upperarm.R'] = [R(-10, 0), R(-15, -5), -52 + R(-6, 6)]; p['forearm.R'] = [0, R(10, 20), z]; p.head = [R(-4, 2), R(-12, -4), R(-6, 2)]; p.chest = [0, R(-6, -2), R(1, 4)]; return p; };
      keys.push({ t, pose: up(-55), ease: 'out' });
      for (let i = 0; i < 4; i++) { t += 0.32 + R(-0.04, 0.05); keys.push({ t, pose: up(i % 2 ? -55 + R(-5, 5) : -20 + R(-8, 8)) }); }
      t += 0.5; keys.push({ t, pose: rest(R, 0.4), ease: 'smooth' });
      return { dur: t, keys };
    },
  },
  Talk: {
    desc: 'Talks with hand gestures and head moves', make: (R, o) => {
      const keys = [], secs = o.seconds || 4; let t = 0;
      while (t < secs) {
        const p = rest(R, 0.6), big = R(0, 1) > 0.5;
        p['upperarm.L'] = [R(-35, -10), R(-25, 0), -60 + R(-8, 8)]; p['upperarm.R'] = [R(-35, -10), R(0, 25), 60 + R(-8, 8)];
        p['forearm.L'] = [0, -R(35, big ? 85 : 60), R(-10, 10)]; p['forearm.R'] = [0, R(35, big ? 85 : 60), R(-10, 10)];
        p['hand.L'] = [R(-20, 20), 0, R(-20, 10)]; p['hand.R'] = [R(-20, 20), 0, R(-10, 20)];
        p.head = [R(-6, 8), R(-15, 15), R(-5, 5)]; p.chest = [R(0, 4), R(-6, 6), 0]; p.jaw = [R(4, 14), 0, 0];
        keys.push({ t, pose: p }); t += R(0.45, 0.8);
      }
      keys.push({ t, pose: { ...rest(R, 0.4), jaw: [0, 0, 0] } }); return { dur: t, keys };
    },
  },
  Clap: {
    desc: 'Claps hands in front', make: (R) => {
      const keys = [{ t: 0, pose: rest(R, 0.2) }]; let t = 0.4;
      const pose = (open) => { const p = rest(R, 0.3); p['upperarm.L'] = [0, -62, -28]; p['upperarm.R'] = [0, 62, 28]; p['forearm.L'] = [0, open ? -25 : -55, 0]; p['forearm.R'] = [0, open ? 25 : 55, 0]; p.head = [R(2, 8), R(-5, 5), 0]; return p; };
      for (let i = 0; i < 7; i++) { keys.push({ t, pose: pose(i % 2 === 0), ease: i % 2 ? 'in' : 'out' }); t += 0.17 + R(-0.02, 0.03); }
      keys.push({ t: t + 0.35, pose: rest(R, 0.3) }); return { dur: t + 0.35, keys };
    },
  },
  Jump: {
    desc: 'Crouches, jumps and lands with a bounce', make: (R) => {
      const crouch = (d) => { const p = rest(R, 0.2); p['thigh.L'] = p['thigh.R'] = [-45 * d, 0, 0]; p['shin.L'] = p['shin.R'] = [85 * d, 0, 0]; p['foot.L'] = p['foot.R'] = [-30 * d, 0, 0]; p.spine = [20 * d, 0, 0]; p['upperarm.L'] = [45 * d, 0, -DOWN + 10]; p['upperarm.R'] = [45 * d, 0, DOWN - 10]; return p; };
      const air = () => { const p = rest(R, 0.2); p['upperarm.L'] = [-10, 0, 55]; p['upperarm.R'] = [-10, 0, -55]; p['thigh.L'] = [-25, 0, 0]; p['thigh.R'] = [-10, 0, 0]; p['shin.L'] = [45, 0, 0]; p['shin.R'] = [30, 0, 0]; return p; };
      return { dur: 1.75, keys: [
        { t: 0, pose: rest(R, 0.2), root: [0, 0, 0] },
        { t: 0.4, pose: crouch(1), root: [0, -0.2, 0], ease: 'out' },
        { t: 0.62, pose: rest(R, 0.2), root: [0, 0.15, 0.1], ease: 'in' },
        { t: 0.9, pose: air(), root: [0, 0.55, 0.25], ease: 'out' },
        { t: 1.15, pose: crouch(0.75), root: [0, -0.14, 0.4], ease: 'in' },
        { t: 1.4, pose: crouch(0.25), root: [0, -0.03, 0.4], ease: 'out' },
        { t: 1.75, pose: rest(R, 0.2), root: [0, 0, 0.4] }] };
    },
  },
  'Sit down': {
    desc: 'Sits down (place a chair behind)', make: (R) => {
      const s = rest(R, 0.2); s['thigh.L'] = s['thigh.R'] = [-88, 0, 0]; s['shin.L'] = s['shin.R'] = [88, 0, 0];
      s['upperarm.L'] = [-25, 0, -70]; s['upperarm.R'] = [-25, 0, 70]; s['forearm.L'] = [0, -45, 0]; s['forearm.R'] = [0, 45, 0]; s.spine = [6, 0, 0];
      const mid = rest(R, 0.2); mid['thigh.L'] = mid['thigh.R'] = [-55, 0, 0]; mid['shin.L'] = mid['shin.R'] = [60, 0, 0]; mid.spine = [28, 0, 0]; mid['upperarm.L'] = [-35, 0, -65]; mid['upperarm.R'] = [-35, 0, 65];
      return { dur: 1.6, keys: [{ t: 0, pose: rest(R, 0.2), root: [0, 0, 0] }, { t: 0.7, pose: mid, root: [0, -0.22, -0.12], ease: 'in' }, { t: 1.6, pose: s, root: [0, -0.43, -0.22], ease: 'out' }] };
    },
  },
  'Kneel and pray': {
    desc: 'Kneels down with hands together, head bowed', make: (R) => {
      const k = rest(R, 0.2); k['thigh.L'] = k['thigh.R'] = [-4, 0, 0]; k['shin.L'] = k['shin.R'] = [92, 0, 0]; k['foot.L'] = k['foot.R'] = [40, 0, 0];
      k['upperarm.L'] = [0, -40, -58]; k['upperarm.R'] = [0, 40, 58]; k['forearm.L'] = [0, -100, 18]; k['forearm.R'] = [0, 100, -18]; k.head = [22, 0, 0]; k.neck = [8, 0, 0]; k.chest = [6, 0, 0];
      const mid = rest(R, 0.2); mid['thigh.L'] = [-70, 0, 0]; mid['shin.L'] = [80, 0, 0]; mid['thigh.R'] = [-5, 0, 0]; mid['shin.R'] = [80, 0, 0]; mid.spine = [12, 0, 0];
      return { dur: 2.2, keys: [{ t: 0, pose: rest(R, 0.2), root: [0, 0, 0] }, { t: 0.9, pose: mid, root: [0, -0.25, 0], ease: 'in' }, { t: 1.6, pose: k, root: [0, -0.42, -0.05], ease: 'out' }, { t: 2.2, pose: { ...k, head: [25, R(-3, 3), 0] }, root: [0, -0.42, -0.05] }] };
    },
  },
  Point: {
    desc: 'Points forward with the right hand', make: (R) => {
      const p = rest(R, 0.3); p['upperarm.R'] = [0, 78, 8]; p['forearm.R'] = [0, 6, 0]; p.head = [0, -8, 0]; p.chest = [0, -10, 0];
      return { dur: 1.6, keys: [{ t: 0, pose: rest(R, 0.3) }, { t: 0.45, pose: p, ease: 'out' }, { t: 1.2, pose: { ...p, 'upperarm.R': [R(-3, 3), 76, 10] } }, { t: 1.6, pose: rest(R, 0.3) }] };
    },
  },
  'Nod yes': { desc: 'Nods the head', make: (R) => { const k = [{ t: 0, pose: { head: [0, 0, 0] } }]; let t = 0; for (let i = 0; i < 3; i++) { t += 0.22; k.push({ t, pose: { head: [14 + R(-3, 3), 0, 0] } }); t += 0.22; k.push({ t, pose: { head: [-3, 0, 0] } }); } k.push({ t: t + 0.25, pose: { head: [0, 0, 0] } }); return { dur: t + 0.25, keys: k }; } },
  'Shake no': { desc: 'Shakes the head', make: (R) => { const k = [{ t: 0, pose: { head: [0, 0, 0] } }]; let t = 0; for (let i = 0; i < 3; i++) { t += 0.2; k.push({ t, pose: { head: [3, 22 + R(-4, 4), 0] } }); t += 0.2; k.push({ t, pose: { head: [3, -22 + R(-4, 4), 0] } }); } k.push({ t: t + 0.25, pose: { head: [0, 0, 0] } }); return { dur: t + 0.25, keys: k }; } },
  'Look around': { desc: 'Turns the head and chest to look', make: (R) => ({ dur: 3, keys: [{ t: 0, pose: { head: [0, 0, 0], chest: [0, 0, 0] } }, { t: 0.8, pose: { head: [R(-5, 5), -40, 0], chest: [0, -12, 0] } }, { t: 1.6, pose: { head: [R(-3, 3), 8, 0], chest: [0, 0, 0] } }, { t: 2.4, pose: { head: [R(-5, 5), 38, 0], chest: [0, 10, 0] } }, { t: 3, pose: { head: [0, 0, 0], chest: [0, 0, 0] } }] }) },
  'Afro dance': {
    desc: 'Bounces and grooves to a beat', make: (R, o) => {
      const keys = [], beats = Math.round((o.seconds || 4) / 0.5); let t = 0;
      for (let b = 0; b <= beats; b++) {
        const s = b % 2 ? 1 : -1, p = rest(R, 0.4), g = R(0.7, 1.2);
        p.hips = [0, 12 * s * g, 4 * s]; p.spine = [6, -8 * s * g, -6 * s]; p.chest = [4, -6 * s, 4 * s]; p.head = [R(-6, 6), 10 * s, -4 * s];
        p['thigh.L'] = [-(b % 2 ? 25 : 8) * g, 0, 0]; p['thigh.R'] = [-(b % 2 ? 8 : 25) * g, 0, 0]; p['shin.L'] = [(b % 2 ? 40 : 15) * g, 0, 0]; p['shin.R'] = [(b % 2 ? 15 : 40) * g, 0, 0];
        p['upperarm.L'] = [(s > 0 ? -45 : 20) * g, R(-15, 0), -55]; p['upperarm.R'] = [(s > 0 ? 20 : -45) * g, R(0, 15), 55];
        p['forearm.L'] = [0, -R(40, 90), 0]; p['forearm.R'] = [0, R(40, 90), 0];
        keys.push({ t, pose: p, root: [0.05 * s * R(0.5, 1), b % 2 ? -0.06 : -0.01, 0] }); t += 0.5 * R(0.95, 1.05);
      }
      return { dur: keys[keys.length - 1].t, keys };
    },
  },
  'T-pose': { desc: 'Arms straight out (for checking the rig)', make: () => ({ dur: 0.6, keys: [{ t: 0.6, pose: Object.fromEntries(Object.keys(rest(() => 0)).map(k => [k, [0, 0, 0]])) }] }) },
};

function gait(R, steps, stepTime, stride, power) {
  const keys = []; let z = 0;
  const pose = (lead, phase) => {
    const p = rest(R, 0.3), A = lead === 'L' ? 'L' : 'R', B = lead === 'L' ? 'R' : 'L', k = power;
    if (phase === 'contact') {
      p['thigh.' + A] = [-24 * k + R(-3, 3), 0, 0]; p['shin.' + A] = [6, 0, 0]; p['foot.' + A] = [-12, 0, 0];
      p['thigh.' + B] = [16 * k, 0, 0]; p['shin.' + B] = [18 * k, 0, 0]; p['foot.' + B] = [18, 0, 0];
      p['upperarm.' + B] = [-20 * k + R(-3, 3), 0, (B === 'L' ? -DOWN : DOWN)]; p['upperarm.' + A] = [22 * k, 0, (A === 'L' ? -DOWN : DOWN)];
      p['forearm.' + B] = [0, (B === 'L' ? -1 : 1) * (18 + 30 * (k - 1)), 0]; p['forearm.' + A] = [0, (A === 'L' ? -1 : 1) * (10 + 25 * (k - 1)), 0];
      p.spine = [3 * k + 6 * (k - 1), (A === 'L' ? 4 : -4) * k, 0]; p.hips = [0, (A === 'L' ? -5 : 5) * k, 0]; p.head = [R(-2, 2), (A === 'L' ? -2 : 2), 0];
    } else {
      p['thigh.' + A] = [2, 0, 0]; p['shin.' + A] = [4, 0, 0];
      p['thigh.' + B] = [-14 * k, 0, 0]; p['shin.' + B] = [42 * k, 0, 0]; p['foot.' + B] = [-8, 0, 0];
      p.spine = [3 * k + 6 * (k - 1), 0, (A === 'L' ? -2 : 2)]; p.head = [R(-2, 2), 0, 0];
    }
    return p;
  };
  keys.push({ t: 0, pose: rest(R, 0.2), root: [0, 0, 0] });
  for (let i = 0; i < steps; i++) {
    const lead = i % 2 ? 'R' : 'L', t0 = 0.25 + i * stepTime;
    z += stride * (i === 0 ? 0.5 : 1);
    keys.push({ t: t0, pose: pose(lead, 'contact'), root: [0, -0.03 * power, z - stride * 0.5], ease: 'linear' });
    keys.push({ t: t0 + stepTime / 2, pose: pose(lead, 'pass'), root: [0, 0.015 * power, z], ease: 'linear' });
  }
  const end = 0.25 + steps * stepTime;
  keys.push({ t: end + 0.25, pose: rest(R, 0.2), root: [0, 0, z + stride * 0.3] });
  return { dur: end + 0.25, keys };
}

// object animations: keys on the object itself. offsets relative to its start transform.
export const OBJ_PRESETS = {
  Spin: { desc: 'Turns once around', make: () => ({ dur: 2, keys: [{ t: 0, r: [0, 0, 0], ease: 'linear' }, { t: 1, r: [0, 180, 0], ease: 'linear' }, { t: 2, r: [0, 359.9, 0] }] }) },
  Bounce: { desc: 'Jumps up and lands with a squash', make: () => ({ dur: 1.4, keys: [{ t: 0, p: [0, 0, 0], s: [1, 1, 1] }, { t: 0.12, p: [0, 0, 0], s: [1.12, 0.85, 1.12], ease: 'out' }, { t: 0.55, p: [0, 1.2, 0], s: [0.92, 1.1, 0.92], ease: 'out' }, { t: 0.95, p: [0, 0, 0], s: [1, 1, 1], ease: 'in' }, { t: 1.08, p: [0, 0, 0], s: [1.15, 0.82, 1.15], ease: 'out' }, { t: 1.4, p: [0, 0, 0], s: [1, 1, 1] }] }) },
  'Pop in': { desc: 'Grows from nothing with a bounce', make: () => ({ dur: 0.8, keys: [{ t: 0, s: [0.01, 0.01, 0.01], ease: 'bounce' }, { t: 0.8, s: [1, 1, 1] }] }) },
  Float: { desc: 'Floats gently up and down', make: (R) => { const k = []; for (let i = 0; i <= 4; i++) k.push({ t: i * 1.2, p: [0, i % 2 ? 0.25 + R(-0.05, 0.05) : 0, 0], r: [0, R(-6, 6), R(-3, 3)] }); return { dur: 4.8, keys: k }; } },
  'Drive forward': { desc: 'Moves forward, speeding up then slowing', make: () => ({ dur: 4, keys: [{ t: 0, p: [0, 0, 0], ease: 'smooth' }, { t: 4, p: [0, 0, 18] }] }) },
};

// slow, never-repeating "alive" motion (sum of unrelated waves). returns euler offsets per bone.
export function lifeOffsets(time, seed = 0) {
  const w = (a, f, ph) => a * Math.sin(time * f + ph + seed);
  return {
    chest: [w(1.4, 1.7, 0) + w(0.5, 0.63, 2), w(0.8, 0.31, 1), 0],
    spine: [w(0.6, 1.7, 0.4), w(0.6, 0.23, 3), w(0.5, 0.41, 1)],
    neck: [w(1.2, 0.37, 5) + w(0.6, 0.91, 2), w(2.2, 0.27, 4) + w(1.2, 0.53, 1), w(0.8, 0.33, 2)],
    'upperarm.L': [w(1.2, 0.5, 1), 0, w(1.0, 1.7, 0.2)], 'upperarm.R': [w(1.2, 0.47, 2), 0, -w(1.0, 1.7, 0.2)],
  };
}
export const makeRng = (seed) => { const r = rng(seed); return (a, b) => a + (b - a) * r(); };
