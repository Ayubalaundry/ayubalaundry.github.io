// Motion 3D — on-screen transform handles (own code): arrows to move, rings to rotate, cubes to scale.
import * as M from './math.js';
import * as G from './geo.js';

export const GBASE = 0xF00000;
export const H = { MX: 1, MY: 2, MZ: 3, MPLANE: 4, RX: 5, RY: 6, RZ: 7, SX: 9, SY: 10, SZ: 11, SALL: 12 };
const COL = { x: [1, 0.25, 0.22], y: [0.3, 0.85, 0.35], z: [0.25, 0.55, 1] };
const AX = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

function arrow() { return new G.Builder().add(G.cylinder(0.022, 0.022, 0.78, 12), { t: [0, 0.47, 0] }).add(G.cone(0.075, 0.24, 18), { t: [0, 0.98, 0] }).build('arrow'); }
function ring() { return new G.Builder().add(G.torus(0.92, 0.028, 72, 8)).build('ring'); }
function stick() { return new G.Builder().add(G.cylinder(0.02, 0.02, 0.8, 10), { t: [0, 0.48, 0] }).add(G.box(0.13, 0.13, 0.13), { t: [0, 0.95, 0] }).build('scalestick'); }
const GEO = { arrow: arrow(), ring: ring(), stick: stick(), plane: G.single(G.box(0.26, 0.02, 0.26), 'plane'), ball: G.single(G.sphere(0.11, 16, 10), 'ball'), cube: G.single(G.box(0.16, 0.16, 0.16), 'cube') };
// rotation that turns +Y (or the ring's Y normal) onto each axis
const TURN = { x: M.qaxis([0, 0, 1], -Math.PI / 2), y: [0, 0, 0, 1], z: M.qaxis([1, 0, 0], Math.PI / 2) };

// returns overlay draw items for the gizmo at world point P with size s
export function gizmoItems(mode, P, s, hover, frameQ = [0, 0, 0, 1]) {
  const out = [];
  const item = (id, geo, q, col, extraScale = 1) => {
    const hl = hover === id, c = hl ? [1, 0.85, 0.2] : col;
    out.push({ id: GBASE + id, geo, model: M.compose(P, q, [s * extraScale, s * extraScale, s * extraScale]), color: [...c, 1], rough: 1, metal: 0, flat: true, cast: false });
  };
  if (mode === 'move') {
    item(H.MX, GEO.arrow, TURN.x, COL.x); item(H.MY, GEO.arrow, TURN.y, COL.y); item(H.MZ, GEO.arrow, TURN.z, COL.z);
    item(H.MPLANE, GEO.plane, [0, 0, 0, 1], [0.95, 0.95, 0.95]);
  } else if (mode === 'rotate') {
    item(H.RX, GEO.ring, TURN.x, COL.x); item(H.RY, GEO.ring, TURN.y, COL.y); item(H.RZ, GEO.ring, TURN.z, COL.z);
    item(H.SALL + 100, GEO.ball, [0, 0, 0, 1], [0.95, 0.95, 0.95], 0.6);
  } else if (mode === 'scale') {
    item(H.SX, GEO.stick, M.qmul(frameQ, TURN.x), COL.x); item(H.SY, GEO.stick, M.qmul(frameQ, TURN.y), COL.y); item(H.SZ, GEO.stick, M.qmul(frameQ, TURN.z), COL.z);
    item(H.SALL, GEO.cube, frameQ, [0.95, 0.95, 0.95], 1.3);
  }
  return out;
}
export const handleAxis = h => ({ [H.MX]: 'x', [H.MY]: 'y', [H.MZ]: 'z', [H.RX]: 'x', [H.RY]: 'y', [H.RZ]: 'z', [H.SX]: 'x', [H.SY]: 'y', [H.SZ]: 'z' }[h]);
export const axisVec = a => AX[a];
