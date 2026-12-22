// Motion 3D — WebGL2 renderer (own code): lit materials, vertex colours, textures,
// soft sun shadows, GPU skinning (bone matrices in a float texture), ID picking, grid.
import * as M from './math.js';

const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUV;
layout(location=3) in vec4 aCol; layout(location=4) in vec4 aJ; layout(location=5) in vec4 aW;
uniform mat4 uModel, uVP, uLightVP; uniform mat3 uNM; uniform bool uSkin; uniform highp sampler2D uBones;
out vec3 vN; out vec3 vW; out vec2 vUV; out vec4 vC; out vec4 vL;
mat4 bone(float i){ int b=int(i+0.5)*4; return mat4(texelFetch(uBones,ivec2(b,0),0),texelFetch(uBones,ivec2(b+1,0),0),texelFetch(uBones,ivec2(b+2,0),0),texelFetch(uBones,ivec2(b+3,0),0)); }
void main(){
  vec4 p=vec4(aPos,1.0); vec3 n=aNrm;
  if(uSkin){ mat4 s=bone(aJ.x)*aW.x+bone(aJ.y)*aW.y+bone(aJ.z)*aW.z+bone(aJ.w)*aW.w; p=s*p; n=mat3(s)*n; }
  vec4 w=uModel*p; vW=w.xyz; vN=uNM*n; vUV=aUV; vC=aCol; vL=uLightVP*w; gl_Position=uVP*w;
}`;

const FS = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 vN; in vec3 vW; in vec2 vUV; in vec4 vC; in vec4 vL;
uniform vec4 uColor; uniform float uRough, uMetal, uCut; uniform bool uTex, uFlat; uniform sampler2D uMap;
uniform vec3 uSunDir, uSunCol, uSky, uGround, uCam, uEmit; uniform sampler2DShadow uShadow; uniform bool uShadows;
out vec4 o;
float shadow(){
  if(!uShadows) return 1.0;
  vec3 p=vL.xyz/vL.w*0.5+0.5;
  if(p.x<0.0||p.x>1.0||p.y<0.0||p.y>1.0||p.z>1.0) return 1.0;
  vec2 t=1.0/vec2(textureSize(uShadow,0)); float s=0.0;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) s+=texture(uShadow,vec3(p.xy+vec2(x,y)*t*1.5,p.z-0.0012));
  return s/9.0;
}
void main(){
  vec4 base=vec4(pow(uColor.rgb,vec3(2.2)),uColor.a)*vec4(pow(vC.rgb,vec3(2.2)),vC.a);
  if(uTex){ vec4 t=texture(uMap,vUV); base*=vec4(pow(t.rgb,vec3(2.2)),t.a); }
  if(base.a<uCut) discard;
  if(uFlat){ o=vec4(uColor.rgb,1.0); return; }
  vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
  vec3 V=normalize(uCam-vW), L=normalize(uSunDir), H=normalize(L+V);
  float d=max(dot(N,L),0.0);
  float sh=exp2(11.0*(1.0-uRough)+1.0);
  float spec=pow(max(dot(N,H),0.0),sh)*(sh+8.0)/(8.0*3.14159)*0.6;
  vec3 albedo=base.rgb*(1.0-uMetal); vec3 F0=mix(vec3(0.04),base.rgb,uMetal);
  float fres=pow(1.0-max(dot(N,V),0.0),5.0);
  vec3 F=F0+(1.0-F0)*fres*(1.0-uRough)*0.5;
  vec3 amb=mix(uGround,uSky,N.y*0.5+0.5);
  vec3 c=amb*(albedo+F*0.25*(1.0-uRough*0.8))+(albedo*d+F*spec*d)*uSunCol*shadow()+uEmit*pow(1.0-max(dot(N,V),0.0),2.0)*3.0;
  c=(c*(2.51*c+0.03))/(c*(2.43*c+0.59)+0.14);
  o=vec4(pow(clamp(c,0.0,1.0),vec3(1.0/2.2)),uCut<0.5?base.a:1.0);
}`;

const FS_DEPTH = `#version 300 es
precision highp float; in vec2 vUV; uniform bool uTex; uniform sampler2D uMap; uniform vec4 uColor;
in vec3 vN; in vec3 vW; in vec4 vC; in vec4 vL; out vec4 o;
void main(){ float a=uColor.a*vC.a; if(uTex) a*=texture(uMap,vUV).a; if(a<0.5) discard; o=vec4(1.0); }`;

const FS_ID = `#version 300 es
precision highp float; in vec2 vUV; uniform bool uTex; uniform sampler2D uMap; uniform vec4 uColor; uniform vec4 uId;
in vec3 vN; in vec3 vW; in vec4 vC; in vec4 vL; out vec4 o;
void main(){ float a=uColor.a*vC.a; if(uTex) a*=texture(uMap,vUV).a; if(a<0.5) discard; o=uId; }`;

const VS_LINE = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=3) in vec4 aCol; uniform mat4 uVP; out vec4 vC;
void main(){ vC=aCol; gl_Position=uVP*vec4(aPos,1.0); }`;
const FS_LINE = `#version 300 es
precision highp float; in vec4 vC; out vec4 o; void main(){ o=vC; }`;

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true, alpha: false });
    if (!gl) throw new Error('This device does not support WebGL2.');
    this.gl = gl; this.canvas = canvas;
    this.main = this.prog(VS, FS); this.depth = this.prog(VS, FS_DEPTH); this.idp = this.prog(VS, FS_ID);
    this.line = this.prog(VS_LINE, FS_LINE);
    this.shadowSize = 2048; this.makeShadow();
    this.white = this.tex1([255, 255, 255, 255]);
    this.boneTex = gl.createTexture();
    this.bindTexParams(this.boneTex, gl.NEAREST);
    this.emptyBones = new Float32Array(16); this.emptyBones.set(M.ident());
    this.grid = this.makeGrid(40, 1);
    gl.enable(gl.DEPTH_TEST);
  }
  prog(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  bindTexParams(t, filter) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  tex1(px) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px)); return t;
  }
  get maxTex() { return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE); }
  makeTexture(img) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return t;
  }
  makeShadow() {
    const gl = this.gl, s = this.shadowSize;
    this.shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, s, s);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.shadowFB = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  // geometry: {positions, normals, uvs, colors, joints, weights, indices}
  upload(g) {
    if (g.gpu) return g.gpu;
    const gl = this.gl, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const bufs = [], named = {};
    const attr = (loc, data, size, key) => {
      if (!data) { gl.disableVertexAttribArray(loc); return; }
      const b = gl.createBuffer(); bufs.push(b); named[key] = b; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, g.dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    attr(0, g.positions, 3, 'positions'); attr(1, g.normals, 3, 'normals'); attr(2, g.uvs, 2, 'uvs'); attr(3, g.colors, 4, 'colors'); attr(4, g.joints, 4, 'joints'); attr(5, g.weights, 4, 'weights');
    const ib = gl.createBuffer(); bufs.push(ib); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    g.gpu = { vao, count: g.indices.length, bufs, named, hasCol: !!g.colors, hasUV: !!g.uvs, skinned: !!g.joints };
    return g.gpu;
  }
  // push changed vertex data (sculpting) without rebuilding the mesh
  updateGeo(g, keys = ['positions', 'normals']) {
    if (!g.gpu) return; const gl = this.gl;
    for (const k of keys) { const b = g.gpu.named[k]; if (!b || !g[k]) continue; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferSubData(gl.ARRAY_BUFFER, 0, g[k]); }
  }
  release(g) {
    if (!g.gpu) return; const gl = this.gl;
    for (const b of g.gpu.bufs) gl.deleteBuffer(b); gl.deleteVertexArray(g.gpu.vao); g.gpu = null;
  }
  makeGrid(n, step) {
    const p = [], c = [];
    for (let i = -n; i <= n; i += step) {
      const major = i % 5 === 0, a = i === 0 ? 0.0 : major ? 0.35 : 0.18;
      const col = [1, 1, 1, a];
      p.push(i, 0.004, -n, i, 0.004, n, -n, 0.004, i, n, 0.004, i); for (let k = 0; k < 4; k++) c.push(...col);
    }
    p.push(-n, 0.006, 0, n, 0.006, 0, 0, 0.006, -n, 0, 0.006, n);
    c.push(0.9, 0.2, 0.2, 0.9, 0.9, 0.2, 0.2, 0.9, 0.25, 0.45, 0.95, 0.9, 0.25, 0.45, 0.95, 0.9);
    const gl = this.gl, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const b1 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b1); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(p), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const b2 = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b2); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(c), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return { vao, count: p.length / 3 };
  }
  setBones(mats) {
    const gl = this.gl, n = mats.length / 16;
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.boneTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, n * 4, 1, 0, gl.RGBA, gl.FLOAT, mats);
  }
  // items: [{geo, model, color[4], rough, metal, tex, emit[3], bones(Float32Array|null), id}]
  drawItems(pr, items, vp, extra = {}) {
    const gl = this.gl, u = pr.u; gl.useProgram(pr.p);
    gl.uniformMatrix4fv(u.uVP, false, vp);
    if (u.uLightVP) gl.uniformMatrix4fv(u.uLightVP, false, extra.lightVP || M.ident());
    if (u.uBones) gl.uniform1i(u.uBones, 2);
    if (u.uMap) gl.uniform1i(u.uMap, 0);
    if (u.uShadow) { gl.uniform1i(u.uShadow, 1); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex); }
    for (const k of ['uSunDir', 'uSunCol', 'uSky', 'uGround', 'uCam']) if (u[k] && extra[k]) gl.uniform3fv(u[k], extra[k]);
    if (u.uShadows) gl.uniform1i(u.uShadows, extra.shadows ? 1 : 0);
    for (const it of items) {
      const g = this.upload(it.geo);
      gl.uniformMatrix4fv(u.uModel, false, it.model);
      if (u.uNM) gl.uniformMatrix3fv(u.uNM, false, M.normalMat(it.model));
      gl.uniform4fv(u.uColor, it.color);
      if (u.uRough) gl.uniform1f(u.uRough, it.rough); if (u.uMetal) gl.uniform1f(u.uMetal, it.metal);
      if (u.uEmit) gl.uniform3fv(u.uEmit, it.emit || [0, 0, 0]);
      if (u.uCut) gl.uniform1f(u.uCut, it.blend ? 0.01 : 0.5);
      if (u.uFlat) gl.uniform1i(u.uFlat, it.flat ? 1 : 0);
      if (u.uId) gl.uniform4fv(u.uId, it.idColor);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, it.tex || this.white);
      gl.uniform1i(u.uTex, it.tex && g.hasUV ? 1 : 0);
      const skin = !!(it.bones && g.skinned);
      gl.uniform1i(u.uSkin, skin ? 1 : 0);
      if (skin) this.setBones(it.bones); else this.setBones(this.emptyBones);
      gl.bindVertexArray(g.vao);
      const vcOff = !g.hasCol || it.noVC;
      if (g.hasCol && it.noVC) gl.disableVertexAttribArray(3);
      if (vcOff) gl.vertexAttrib4f(3, 1, 1, 1, 1);
      if (!g.skinned) { gl.vertexAttrib4f(4, 0, 0, 0, 0); gl.vertexAttrib4f(5, 1, 0, 0, 0); }
      if (!g.hasUV) gl.vertexAttrib2f(2, 0, 0);
      gl.drawElements(gl.TRIANGLES, g.count, gl.UNSIGNED_INT, 0);
      if (g.hasCol && it.noVC) gl.enableVertexAttribArray(3);
    }
    gl.bindVertexArray(null);
  }
  render(scene) {
    const gl = this.gl, { items, view, proj, cam, env } = scene;
    const vp = M.mul(proj, view);
    // sun shadow camera fitted around the focus point
    const sd = M.norm(env.sunDir), R = env.shadowRadius || 18, c = env.focus || [0, 0, 0];
    const lview = M.lookAt(M.add(c, M.scl(sd, R * 2)), c, Math.abs(sd[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0]);
    const lightVP = M.mul(M.ortho(-R, R, -R, R, 0.1, R * 4), lview);
    if (env.shadows && !scene.skipShadow) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFB); gl.viewport(0, 0, this.shadowSize, this.shadowSize);
      gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2, 4);
      this.drawItems(this.depth, items.filter(i => i.cast !== false), lightVP);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const rc = scene.rect;
    if (rc) { gl.viewport(rc.x, rc.y, rc.w, rc.h); gl.enable(gl.SCISSOR_TEST); gl.scissor(rc.x, rc.y, rc.w, rc.h); }
    else gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const bg = env.background; gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.CULL_FACE);
    const lit = { lightVP, uSunDir: sd, uSunCol: env.sunCol, uSky: env.sky, uGround: env.ground, uCam: cam, shadows: env.shadows };
    this.drawItems(this.main, items.filter(i => !i.blend), vp, lit);
    const glass = items.filter(i => i.blend);
    if (glass.length) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); this.drawItems(this.main, glass, vp, lit); gl.depthMask(true); gl.disable(gl.BLEND); }
    if (env.grid) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      gl.useProgram(this.line.p); gl.uniformMatrix4fv(this.line.u.uVP, false, vp);
      gl.bindVertexArray(this.grid.vao); gl.drawArrays(gl.LINES, 0, this.grid.count); gl.bindVertexArray(null);
      gl.depthMask(true); gl.disable(gl.BLEND);
    }
    if (scene.overlay && scene.overlay.length) {
      gl.disable(gl.DEPTH_TEST);
      this.drawItems(this.main, scene.overlay, vp, { lightVP, uSunDir: sd, uSunCol: env.sunCol, uSky: [1, 1, 1], uGround: [1, 1, 1], uCam: cam, shadows: false });
      gl.enable(gl.DEPTH_TEST);
    }
    if (rc) gl.disable(gl.SCISSOR_TEST);
  }
  // returns id under pixel (x,y in canvas pixels) or 0
  pick(scene, x, y) {
    const gl = this.gl, w = this.canvas.width, h = this.canvas.height;
    if (!this.pickFB || this.pickW !== w || this.pickH !== h) {
      if (this.pickFB) { gl.deleteFramebuffer(this.pickFB); gl.deleteTexture(this.pickTex); gl.deleteRenderbuffer(this.pickRB); }
      this.pickFB = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFB);
      const t = this.pickTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const rb = this.pickRB = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
      this.pickW = w; this.pickH = h;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFB); gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const vp = M.mul(scene.proj, scene.view);
    const enc = id => [(id & 255) / 255, (id >> 8 & 255) / 255, (id >> 16 & 255) / 255, 1];
    this.drawItems(this.idp, scene.items.map(i => ({ ...i, idColor: enc(i.id) })), vp);
    if (scene.overlay && scene.overlay.length) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      this.drawItems(this.idp, scene.overlay.map(i => ({ ...i, idColor: enc(i.id) })), vp);
    }
    const px = new Uint8Array(4); gl.readPixels(Math.floor(x), Math.floor(h - y - 1), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px[3] ? px[0] | px[1] << 8 | px[2] << 16 : 0;
  }
}
