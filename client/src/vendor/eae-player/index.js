function qt(r) {
  return Math.hypot(r[0], r[1], r[2]);
}
function zt() {
  return [0, 0, 0, 1];
}
function Ut(r, t, s, n, e, i, a) {
  const o = s[n] ?? NaN, c = s[n + 1] ?? NaN, l = s[n + 2] ?? NaN, f = s[n + 3] ?? NaN, u = e[i] ?? NaN, h = e[i + 1] ?? NaN, p = e[i + 2] ?? NaN, d = e[i + 3] ?? NaN, m = o * u + c * h + l * p + f * d, g = m < 0 ? -1 : 1, w = Math.min(1, Math.abs(m));
  let v = 1 - a, M = a * g;
  if (w < 0.9995) {
    const S = Math.acos(w), F = 1 / Math.sin(S);
    v = Math.sin((1 - a) * S) * F, M = Math.sin(a * S) * F * g;
  }
  const b = o * v + u * M, A = c * v + h * M, z = l * v + p * M, U = f * v + d * M, C = Math.hypot(b, A, z, U);
  r[t] = b / C, r[t + 1] = A / C, r[t + 2] = z / C, r[t + 3] = U / C;
}
function ct(r, t) {
  const s = qt(r);
  if (s === 0) return zt();
  const n = Math.sin(t * 0.5) / s;
  return [r[0] * n, r[1] * n, r[2] * n, Math.cos(t * 0.5)];
}
function G() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}
function jt(r, t, s, n) {
  const e = 1 / Math.tan(r * 0.5), i = 1 / (s - n);
  return new Float32Array([
    e / t,
    0,
    0,
    0,
    0,
    e,
    0,
    0,
    0,
    0,
    (n + s) * i,
    -1,
    0,
    0,
    2 * n * s * i,
    0
  ]);
}
function wt(r, t, s) {
  const [n, e, i, a] = t, [o, c, l] = s, f = 2 * n * n, u = 2 * e * e, h = 2 * i * i, p = 2 * n * e, d = 2 * n * i, m = 2 * e * i, g = 2 * a * n, w = 2 * a * e, v = 2 * a * i;
  return new Float32Array([
    (1 - u - h) * o,
    (p + v) * o,
    (d - w) * o,
    0,
    (p - v) * c,
    (1 - f - h) * c,
    (m + g) * c,
    0,
    (d + w) * l,
    (m - g) * l,
    (1 - f - u) * l,
    0,
    r[0],
    r[1],
    r[2],
    1
  ]);
}
function J(r, t) {
  const [s, n, e] = r;
  if (n === 0) throw new RangeError("Planar shadow requires a non-horizontal light direction");
  const i = s / n, a = e / n;
  return new Float32Array([1, 0, 0, 0, -i, 0, -a, 0, 0, 0, 1, 0, t * i, t, t * a, 1]);
}
function Bt(r, t, s, n, e, i, a) {
  const o = s - t, c = (s - r) * i, l = (n - t) * a;
  return t + e * (c + e * (3 * o - 2 * c - l + e * (c + l - 2 * o)));
}
function Ot(r) {
  const t = r % 1, s = t < 0 ? t + 1 : t;
  return s === 1 ? 0 : s + 0;
}
const Dt = [
  "pelvis",
  "spine",
  "chest",
  "neck",
  "head",
  "shoulderL",
  "elbowL",
  "wristL",
  "shoulderR",
  "elbowR",
  "wristR",
  "hipL",
  "kneeL",
  "ankleL",
  "toeL",
  "hipR",
  "kneeR",
  "ankleR",
  "toeR"
], it = Dt.length, E = {
  pelvis: 0,
  spine: 1,
  chest: 2,
  neck: 3,
  head: 4,
  shoulderL: 5,
  elbowL: 6,
  wristL: 7,
  shoulderR: 8,
  elbowR: 9,
  wristR: 10,
  hipL: 11,
  kneeL: 12,
  ankleL: 13,
  toeL: 14,
  hipR: 15,
  kneeR: 16,
  ankleR: 17,
  toeR: 18
}, Vt = 0.11, St = 0.155, gt = 0.12, Yt = 0.06, At = 0.043, Gt = {
  neck: 0.045,
  upperArm: 0.048,
  forearm: 0.037,
  thigh: 0.069,
  shin: 0.047,
  foot: 0.03
}, y = E, R = Gt, Xt = [
  { parent: y.pelvis, child: y.spine, length: 0.16, radius: gt, side: "center" },
  { parent: y.spine, child: y.chest, length: 0.2, radius: St, side: "center" },
  { parent: y.chest, child: y.neck, length: 0.16, radius: R.neck, side: "center" },
  { parent: y.neck, child: y.head, length: 0.17, radius: R.neck, side: "center" },
  { parent: y.chest, child: y.shoulderL, length: Math.hypot(0.195, 0.08), radius: R.upperArm, side: "L" },
  { parent: y.shoulderL, child: y.elbowL, length: Math.hypot(0.03, 0.285, 0.015), radius: R.upperArm, side: "L" },
  { parent: y.elbowL, child: y.wristL, length: Math.hypot(0.013, 0.245, 0.017), radius: R.forearm, side: "L" },
  { parent: y.chest, child: y.shoulderR, length: Math.hypot(0.195, 0.08), radius: R.upperArm, side: "R" },
  { parent: y.shoulderR, child: y.elbowR, length: Math.hypot(0.03, 0.285, 0.015), radius: R.upperArm, side: "R" },
  { parent: y.elbowR, child: y.wristR, length: Math.hypot(0.013, 0.245, 0.017), radius: R.forearm, side: "R" },
  { parent: y.pelvis, child: y.hipL, length: Math.hypot(0.095, 0.02), radius: R.thigh, side: "L" },
  { parent: y.hipL, child: y.kneeL, length: Math.hypot(0.44, 0.025), radius: R.thigh, side: "L" },
  { parent: y.kneeL, child: y.ankleL, length: Math.hypot(0.43, 0.025), radius: R.shin, side: "L" },
  { parent: y.ankleL, child: y.toeL, length: Math.hypot(0.03, 0.15), radius: R.foot, side: "L" },
  { parent: y.pelvis, child: y.hipR, length: Math.hypot(0.095, 0.02), radius: R.thigh, side: "R" },
  { parent: y.hipR, child: y.kneeR, length: Math.hypot(0.44, 0.025), radius: R.thigh, side: "R" },
  { parent: y.kneeR, child: y.ankleR, length: Math.hypot(0.43, 0.025), radius: R.shin, side: "R" },
  { parent: y.ankleR, child: y.toeR, length: Math.hypot(0.03, 0.15), radius: R.foot, side: "R" }
], L = {
  none: 0,
  barbell: 1,
  dumbbell: 2,
  bench: 3,
  pullupBar: 4,
  rings: 5,
  ring: 6
};
function Ht(r, t) {
  return r === L.ring ? t[5] * Math.PI / 180 : 0;
}
const j = { bothWrists: 2, wristL: 3, wristR: 4 };
class tt extends Error {
  constructor(t) {
    super(t), this.name = "ClipFormatError";
  }
}
const Wt = [69, 65, 69], X = 16, nt = 16, Rt = 7, I = 7, Y = I * 2, k = it * 3, et = k * 2, Ct = 65535, x = !0;
function T(r, t) {
  if (!r) throw new tt(t);
}
function Jt(r, t, s) {
  return Number.isInteger(r) && r >= t && r <= s;
}
function Kt(r, t) {
  return Jt(r, L.none, t === 1 ? L.rings : L.ring);
}
function Zt(r, t, s) {
  return r === 0 || r === 1 ? !0 : s === 1 ? !1 : t === L.barbell ? r === j.bothWrists : t === L.dumbbell && (r === j.wristL || r === j.wristR);
}
function kt(r, t) {
  return r === 0 ? 1 : r === 1 ? t : 0;
}
function Ft(r, t) {
  return X + r * nt + t * 2;
}
function $t(r, t, s) {
  if ((r.getUint8(5) & 1) === 0 || t === 1) return;
  const n = X + s * nt;
  if (r.getUint16(n, x) !== 0 || r.getUint16(n + (t - 1) * 2, x) !== Ct) return;
  const e = Ft(s, t), i = e + (t - 1) * et;
  for (let o = 0; o < et; o += 2)
    T(
      r.getInt16(e + o, x) === r.getInt16(i + o, x),
      "Loop endpoint joint positions must repeat phase 0"
    );
  let a = e + t * et;
  for (let o = 0; o < s; o++) {
    const c = r.getUint8(X + o * nt + 1);
    if (c === 1) {
      const l = a + (t - 1) * Y;
      for (let h = 0; h < 6; h += 2)
        T(
          r.getInt16(a + h, x) === r.getInt16(l + h, x),
          "Loop endpoint equipment positions must repeat phase 0"
        );
      let f = !0, u = !0;
      for (let h = 6; h < Y; h += 2) {
        const p = r.getInt16(a + h, x), d = r.getInt16(l + h, x);
        f = f && p === d, u = u && p === -d;
      }
      T(f || u, "Loop endpoint equipment rotations must repeat phase 0 up to sign");
    }
    a += kt(c, t) * Y;
  }
}
function Lt(r) {
  T(r.byteLength >= X, "Truncated clip header"), T(Wt.every((d, m) => r[m] === d), "Bad clip magic; expected EAE");
  const t = new DataView(r.buffer, r.byteOffset, r.byteLength), s = t.getUint8(4);
  if (s !== 1 && s !== 2 || r[3] !== 48 + s)
    throw new tt("Unsupported clip version or mismatched magic");
  const n = t.getUint8(5);
  T((n & -2) === 0, "Unknown clip flags"), T(t.getUint8(6) === it, "Unsupported joint count; expected 19");
  const e = t.getUint8(7);
  T(e > 0, "Clip must have at least one keyframe");
  const i = t.getUint8(10);
  T(t.getUint8(11) === 0 && t.getUint16(14, x) === 0, "Reserved header fields must be zero");
  const a = t.getUint16(12, x);
  T(a !== 0, "Units per meter must be nonzero");
  const o = Ft(i, e);
  let c = o + e * et;
  T(r.byteLength >= c, "Truncated descriptors, times, or joint positions");
  const l = [];
  let f = X;
  for (let d = 0; d < i; d++) {
    const m = t.getUint8(f), g = t.getUint8(f + 1);
    if (!Kt(m, s)) throw new tt("Unknown equipment type");
    if (!Zt(g, m, s)) throw new tt("Invalid equipment flags");
    const w = kt(g, e);
    T(r.byteLength >= c + w * Y, "Truncated equipment transforms");
    const v = new Int16Array(Rt);
    for (let b = 0; b < Rt; b++) v[b] = t.getInt16(f + 2 + b * 2, x);
    const M = new Float32Array(w * I);
    for (let b = 0; b < M.length; b += I) {
      for (let F = 0; F < 3; F++) M[b + F] = t.getInt16(c + F * 2, x) / a;
      const A = t.getInt16(c + 6, x), z = t.getInt16(c + 8, x), U = t.getInt16(c + 10, x), C = t.getInt16(c + 12, x), S = Math.hypot(A, z, U, C);
      T(S > 0 && Math.min(A, z, U, C) >= -32767, "Invalid equipment quaternion"), M[b + 3] = A / S, M[b + 4] = z / S, M[b + 5] = U / S, M[b + 6] = C / S, c += Y;
    }
    l.push({ type: m, flags: g, params: v, transforms: M }), f += nt;
  }
  T(r.byteLength === c, "Clip byte length does not match its header and descriptors");
  const u = new Float64Array(e);
  let h = -1;
  for (let d = 0; d < e; d++) {
    const m = t.getUint16(f + d * 2, x);
    T(m > h, "Keyframe times must be strictly increasing"), h = m, u[d] = m / Ct;
  }
  const p = new Float32Array(e * k);
  for (let d = 0; d < p.length; d++) p[d] = t.getInt16(o + d * 2, x) / a;
  return $t(t, e, i), {
    version: s,
    loop: (n & 1) !== 0,
    durationMs: t.getUint16(8, x),
    unitsPerMeter: a,
    jointCount: it,
    keyframeCount: e,
    keyframeTimes: u,
    jointPositions: p,
    equipment: l
  };
}
function Nt(r = it, t = 0) {
  if (!Number.isSafeInteger(r) || r < 0 || !Number.isSafeInteger(t) || t < 0)
    throw new RangeError("Sample buffer counts must be nonnegative integers");
  return { joints: new Float32Array(r * 3), equipment: new Float32Array(t * I) };
}
function Pt({ flags: r, params: t }, s, n) {
  const e = s.equipment, i = s.joints, a = (r === j.wristL ? E.wristL : E.wristR) * 3, o = (r === j.wristR ? E.wristR : E.wristL) * 3;
  for (let p = 0; p < 3; p++) e[n + p] = (i[a + p] + i[o + p]) * 0.5;
  if (r !== j.bothWrists) {
    const p = t[4] * Math.PI / 360;
    if (t[5] === 1) {
      const d = (r === j.wristL ? E.elbowL : E.elbowR) * 3, m = Math.atan2(i[d + 2] - i[a + 2], i[d + 1] - i[a + 1]) / 2, g = Math.sin(m), w = Math.cos(m);
      e[n + 3] = g * Math.cos(p), e[n + 4] = w * Math.sin(p), e[n + 5] = g * Math.sin(p), e[n + 6] = w * Math.cos(p);
      return;
    }
    e[n + 3] = e[n + 5] = 0, e[n + 4] = Math.sin(p), e[n + 6] = Math.cos(p);
    return;
  }
  const c = i[o] - i[a], l = i[o + 1] - i[a + 1], f = i[o + 2] - i[a + 2], u = Math.hypot(c, l, f) + c, h = Math.hypot(u, l, f);
  e[n + 3] = 0, e[n + 4] = h ? -f / h : c < 0 ? 1 : 0, e[n + 5] = h ? l / h : 0, e[n + 6] = h ? u / h : c < 0 ? 0 : 1;
}
function lt(r, t, s) {
  const n = t * k;
  for (let i = 0; i < k; i++) s.joints[i] = r.jointPositions[n + i] ?? NaN;
  let e = 0;
  for (let i = 0; i < r.equipment.length; i++) {
    const a = r.equipment[i];
    if (a === void 0) throw new TypeError("Missing decoded equipment descriptor");
    if (a.flags >= 2) Pt(a, s, e);
    else {
      const o = a.flags === 1 ? t * I : 0;
      for (let c = 0; c < I; c++) s.equipment[e + c] = a.transforms[o + c];
    }
    e += I;
  }
  return s;
}
function K(r, t, s) {
  const n = Math.floor(t / s);
  return (r[t - n * s] ?? NaN) + n;
}
function Qt(r, t, s) {
  if (!Number.isFinite(t)) throw new RangeError("Sample phase must be finite");
  if (s.joints.length !== k || s.equipment.length !== r.equipment.length * I)
    throw new RangeError("Sample buffer dimensions do not match the clip");
  const n = r.keyframeTimes, e = n[0] ?? NaN, i = n[r.keyframeCount - 1] ?? NaN, a = r.keyframeCount - (r.loop && e === 0 && i === 1 ? 1 : 0);
  if (a === 1) return lt(r, 0, s);
  const o = r.loop ? Ot(t) : t;
  if (!r.loop && o <= e) return lt(r, 0, s);
  if (!r.loop && o >= i) return lt(r, a - 1, s);
  let c = 0, l = a;
  for (; c < l; ) {
    const N = c + l >>> 1;
    (n[N] ?? NaN) <= o ? c = N + 1 : l = N;
  }
  const f = c - 1, u = f < 0 ? a - 1 : f, h = c === a ? 0 : c, p = u > 0 ? u - 1 : r.loop ? a - 1 : u, d = h < a - 1 ? h + 1 : r.loop ? 0 : h, m = r.loop ? K(n, f, a) : n[u] ?? NaN, g = r.loop ? K(n, f + 1, a) : n[h] ?? NaN, w = g - m, v = r.loop ? K(n, f - 1, a) : p === u ? m - w : n[p] ?? NaN, M = r.loop ? K(n, f + 2, a) : d === h ? g + w : n[d] ?? NaN, b = (o - m) / w, A = w / (g - v), z = w / (M - m), U = p * k, C = u * k, S = h * k, F = d * k, W = r.jointPositions;
  for (let N = 0; N < k; N++) {
    const P = W[C + N], _ = W[S + N], q = Bt(W[U + N], P, _, W[F + N], b, A, z);
    s.joints[N] = Math.min(Math.max(P, _), Math.max(Math.min(P, _), q));
  }
  let D = 0;
  for (let N = 0; N < r.equipment.length; N++) {
    const P = r.equipment[N];
    if (P === void 0) throw new TypeError("Missing decoded equipment descriptor");
    const _ = P.transforms;
    if (P.flags >= 2) Pt(P, s, D);
    else if (P.flags === 0)
      for (let q = 0; q < I; q++) s.equipment[D + q] = _[q] ?? NaN;
    else {
      const q = u * I, Et = h * I;
      for (let V = 0; V < 3; V++) {
        const xt = _[q + V] ?? NaN;
        s.equipment[D + V] = xt + ((_[Et + V] ?? NaN) - xt) * b;
      }
      Ut(s.equipment, D + 3, _, q + 3, _, Et + 3, b);
    }
    D += I;
  }
  return s;
}
class _t {
  constructor(t, s, n) {
    this.gl = t;
    const e = t.createVertexArray();
    if (!e) throw new Error("Cannot allocate vertex array");
    this.vao = e, this.count = s.indices.length, t.bindVertexArray(e);
    try {
      for (const [a, o] of [s.positions, s.normals, s.indices].entries()) {
        const c = t.createBuffer();
        if (!c) throw new Error("Cannot allocate vertex buffer");
        this.buffers.push(c);
        const l = a === 2 ? t.ELEMENT_ARRAY_BUFFER : t.ARRAY_BUFFER;
        t.bindBuffer(l, c), t.bufferData(l, o, t.STATIC_DRAW), a < 2 && (t.enableVertexAttribArray(a), t.vertexAttribPointer(a, 3, t.FLOAT, !1, 0, 0));
      }
      if (n) {
        const a = t.createBuffer();
        if (!a) throw new Error("Cannot allocate part slots");
        this.buffers.push(a), t.bindBuffer(t.ARRAY_BUFFER, a), t.bufferData(t.ARRAY_BUFFER, n, t.STATIC_DRAW), t.enableVertexAttribArray(2), t.vertexAttribIPointer(2, 1, t.UNSIGNED_BYTE, 0, 0);
      }
      const i = t.getError();
      if (i !== t.NO_ERROR && i !== t.CONTEXT_LOST_WEBGL)
        throw new Error("WebGL geometry upload failed (" + i + ")");
    } catch (i) {
      throw this.dispose(), i;
    } finally {
      t.bindVertexArray(null);
    }
  }
  gl;
  vao;
  buffers = [];
  count;
  draw() {
    this.gl.bindVertexArray(this.vao), this.gl.drawElements(this.gl.TRIANGLES, this.count, this.gl.UNSIGNED_SHORT, 0);
  }
  dispose() {
    this.gl.deleteVertexArray(this.vao);
    for (const t of this.buffers) this.gl.deleteBuffer(t);
  }
}
class Z {
  constructor(t, s, n) {
    this.gl = t;
    const e = t.createProgram();
    if (!e) throw new Error("Cannot allocate WebGL program");
    this.id = e;
    const i = [];
    try {
      for (const [o, c] of [
        [t.VERTEX_SHADER, s],
        [t.FRAGMENT_SHADER, n]
      ]) {
        const l = t.createShader(o);
        if (!l) throw new Error("Cannot allocate shader");
        if (i.push(l), t.shaderSource(l, c), t.compileShader(l), !t.getShaderParameter(l, t.COMPILE_STATUS))
          throw new Error(t.getShaderInfoLog(l) || "Shader compilation failed");
        t.attachShader(e, l);
      }
      if (t.linkProgram(e), !t.getProgramParameter(e, t.LINK_STATUS))
        throw new Error(t.getProgramInfoLog(e) || "Shader link failed");
    } catch (o) {
      throw t.deleteProgram(e), o;
    } finally {
      for (const o of i) t.deleteShader(o);
    }
    const a = (o) => t.getUniformLocation(e, o);
    this.model = a("uModels[0]"), this.view = a("uView"), this.projection = a("uProjection"), this.color = a("uColor[0]"), this.tint = a("uTint"), this.stroke = a("uStroke"), this.shadow = a("uShadow");
  }
  gl;
  id;
  model;
  view;
  projection;
  color;
  tint;
  stroke;
  shadow;
  dispose() {
    this.gl.deleteProgram(this.id);
  }
}
const yt = 32, at = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in uint slot;
uniform mat4 uModels[${yt}], uView, uProjection;
#define uModel uModels[slot]
`, Mt = `#version 300 es
precision highp float;
out vec4 pixel;
`, te = at + `uniform vec2 uStroke;
void main() {
  mat4 mv = uView * uModel;
  vec4 clip = uProjection * mv * vec4(position,1.);
  vec3 n = transpose(inverse(mat3(mv))) * normal;
  // Pixel-space stroke, independent of clip W and drawing-buffer resolution.
  vec2 dir = n.xy + (clip.xy / clip.w) * n.z / vec2(uProjection[0][0],uProjection[1][1]);
  clip.xy += dir / max(length(dir), 0.0001) * uStroke * clip.w;
  gl_Position = clip;
}`, Tt = Mt + `uniform vec4 uTint;
void main() { pixel = uTint; }`, ee = at + `uniform vec3 uColor[${yt}];
flat out vec3 color;
out vec3 N, V;
void main() {
  color = uColor[slot];
  vec4 world = uModel * vec4(position,1.);
  N = transpose(inverse(mat3(uModel))) * normal;
  V = transpose(mat3(uView)) * -(uView * world).xyz;
  gl_Position = uProjection * uView * world;
}`, se = Mt + `in vec3 N, V;
flat in vec3 color;
void main() {
  vec3 n=normalize(N);
  float key=dot(n,normalize(vec3(-0.45,1.,0.65)));
  float ramp=.12*smoothstep(-.32,-.1,key)+.14*smoothstep(.38,.61,key);
  vec3 hemi=mix(vec3(.022,.043,.076),vec3(.102,.098,.082),n.y*.5+.5);
  float rim=pow(1.-max(dot(n,normalize(V)),0.),3.5);
  pixel=vec4(color*(.652+hemi+ramp+.075*key)+vec3(.055,.066,.085)*rim,1.);
}`, ie = at + `uniform mat4 uShadow;
void main() { gl_Position=uProjection*uView*uShadow*uModel*vec4(position,1.); }`, ne = at + `out vec2 floorXZ;
void main() { floorXZ=position.xz; gl_Position=uProjection*uView*vec4(position,1.); }`, re = Mt + `in vec2 floorXZ;
uniform vec4 uTint;
void main() {
  vec2 uv=floorXZ*4., fw=max(fwidth(uv),vec2(.0001));
  vec2 dist=abs(fract(uv-.5)-.5)/fw;
  vec2 line=(1.-smoothstep(vec2(.12),vec2(1.),dist))*(1.-smoothstep(vec2(.25),vec2(1.),fw));
  float fade=1.-smoothstep(.4,2.5,length(floorXZ));
  pixel=vec4(uTint.rgb,uTint.a*max(line.x,line.y)*fade);
}`;
class dt {
  constructor(t, s) {
    this.parts = s;
    for (let n = 0; n < s.length; ) {
      let e = n, i = 0, a = 0;
      for (; e < s.length && e - n < yt; ) {
        const d = s[e].mesh, m = d.positions.length / 3;
        if (i + m > 65536) break;
        i += m, a += d.indices.length, e++;
      }
      if (e === n) throw new RangeError("Part exceeds index capacity");
      const o = new Float32Array(i * 3), c = new Float32Array(i * 3), l = new Uint8Array(i), f = new Uint16Array(a), u = new Float32Array((e - n) * 3);
      let h = 0, p = 0;
      for (let d = n; d < e; d++) {
        const { mesh: m, color: g } = s[d], w = m.positions.length / 3, v = d - n;
        o.set(m.positions, h * 3), c.set(m.normals, h * 3), l.fill(v, h, h + w), u.set(g, v * 3);
        for (let M = 0; M < m.indices.length; M++) f[p++] = h + m.indices[M];
        h += w;
      }
      this.chunks.push({
        geometry: new _t(t, { positions: o, normals: c, indices: f }, l),
        colors: u,
        models: new Float32Array((e - n) * 16),
        start: n,
        end: e
      }), n = e;
    }
  }
  parts;
  chunks = [];
  update() {
    for (let t = 0; t < this.chunks.length; t++) {
      const s = this.chunks[t];
      for (let n = s.start; n < s.end; n++) s.models.set(this.parts[n].model, (n - s.start) * 16);
    }
  }
  draw(t, s) {
    for (let n = 0; n < this.chunks.length; n++) {
      const e = this.chunks[n];
      t.uniformMatrix4fv(s.model, !1, e.models), s.color && t.uniform3fv(s.color, e.colors), e.geometry.draw();
    }
  }
  dispose() {
    for (const t of this.chunks) t.geometry.dispose();
  }
}
const rt = Math.PI * 2;
function B(r, t) {
  if (!Number.isInteger(r) || r < t || r > 65535) throw new RangeError("Invalid mesh resolution");
}
function ht(...r) {
  if (!r.every((t) => Number.isFinite(t) && t > 0)) throw new RangeError("Expected positive dimensions");
}
class H {
  p = [];
  n = [];
  i = [];
  vertex(t, s, n, e, i, a) {
    const o = this.p.length / 3;
    if (o > 65535) throw new RangeError("Mesh exceeds Uint16 index capacity");
    return this.p.push(t, s, n), this.n.push(e, i, a), o;
  }
  mesh() {
    return {
      positions: new Float32Array(this.p),
      normals: new Float32Array(this.n),
      indices: new Uint16Array(this.i)
    };
  }
}
function bt(r, t) {
  const s = new H();
  let n = 0, e = 0;
  for (const [i, a, o, c] of r) {
    const l = i < 1e-12 ? 1 : t, f = s.p.length / 3;
    for (let u = 0; u < l; u++) {
      const h = rt * u / t, p = Math.cos(h), d = Math.sin(h);
      s.vertex(i * p, a, i * d, o * p, c, o * d);
    }
    if (e)
      for (let u = 0; u < t; u++) {
        const h = (u + 1) % t, p = n + u % e, d = f + u % l, m = n + h % e, g = f + h % l;
        p !== m && s.i.push(p, d, m), d !== g && s.i.push(m, d, g);
      }
    n = f, e = l;
  }
  return s.mesh();
}
function vt(r, t, s) {
  return [r * Math.cos(s), t + r * Math.sin(s), Math.cos(s), Math.sin(s)];
}
function ut(r, t) {
  return B(r, 2), B(t, 3), bt(
    Array.from({ length: r + 1 }, (s, n) => vt(1, 0, Math.PI * (n / r - 0.5))),
    t
  );
}
function oe(r, t) {
  B(r, 3);
  const s = bt(
    [
      [1, -0.5, 1, 0],
      [1, 0.5, 1, 0]
    ],
    r
  ), n = new H();
  n.p = Array.from(s.positions), n.n = Array.from(s.normals), n.i = Array.from(s.indices);
  for (const e of [-1, 1]) {
    const i = n.vertex(0, e * 0.5, 0, 0, e, 0), a = i + 1;
    for (let o = 0; o < r; o++) {
      const c = rt * o / r;
      n.vertex(Math.cos(c), e * 0.5, Math.sin(c), 0, e, 0);
      const l = a + o, f = a + (o + 1) % r;
      n.i.push(i, e < 0 ? l : f, e < 0 ? f : l);
    }
  }
  return n.mesh();
}
function ae(r, t, s, n, e) {
  if (B(r, 3), B(t, 1), ht(s, n, e), Math.abs(n - s) >= e)
    throw new RangeError("One capsule end would enclose the other");
  const i = Math.asin((s - n) / e), a = [];
  for (let o = 0; o <= t; o++)
    a.push(vt(s, -e / 2, -Math.PI / 2 + (i + Math.PI / 2) * o / t));
  for (let o = 0; o <= t; o++)
    a.push(vt(n, e / 2, i + (Math.PI / 2 - i) * o / t));
  return bt(a, r);
}
function he(r, t, s, n) {
  ht(r, t), B(s, 3), B(n, 3);
  const e = new H();
  for (let i = 0; i < n; i++)
    for (let a = 0; a < s; a++) {
      const o = rt * i / n, c = rt * a / s, l = Math.cos(o), f = Math.sin(o), u = Math.cos(c), h = Math.sin(c);
      e.vertex(
        (r + t * u) * l,
        (r + t * u) * f,
        t * h,
        u * l,
        u * f,
        h
      );
      const p = (i + 1) % n * s, d = (a + 1) % s, m = i * s + a, g = i * s + d;
      e.i.push(m, p + a, g, g, p + a, p + d);
    }
  return e.mesh();
}
function ce(r, t, s, n) {
  ht(r, t, s, n);
  const e = [r / 2, t / 2, s / 2], i = Math.min(n, ...e) * 0.99999, a = new H(), o = (c, l) => l < 4 ? -e[c] + i * l / 3 : e[c] - i * (7 - l) / 3;
  for (let c = 0; c < 3; c++)
    for (const l of [-1, 1]) {
      const f = a.p.length / 3;
      for (let u = 0; u < 8; u++)
        for (let h = 0; h < 8; h++) {
          const p = [0, 0, 0];
          p[c] = l * e[c], p[(c + 1) % 3] = o((c + 1) % 3, h), p[(c + 2) % 3] = l * o((c + 2) % 3, u);
          const d = p.map((b, A) => Math.max(-e[A] + i, Math.min(e[A] - i, b))), m = p.map((b, A) => b - d[A]), g = Math.hypot(...m), w = m[0] / g, v = m[1] / g, M = m[2] / g;
          if (a.vertex(d[0] + i * w, d[1] + i * v, d[2] + i * M, w, v, M), h < 7 && u < 7) {
            const b = f + u * 8 + h;
            a.i.push(b, b + 1, b + 8, b + 8, b + 1, b + 9);
          }
        }
    }
  return a.mesh();
}
function le(r) {
  ht(r);
  const t = r, s = new H();
  for (const [n, e] of [
    [-t, -t],
    [-t, t],
    [t, t],
    [t, -t]
  ])
    s.vertex(n, 0, e, 0, 1, 0);
  return s.i.push(0, 1, 2, 0, 2, 3), s.mesh();
}
function de(r) {
  const [t, s, n, e] = [0, 1, 2, 3].map((c) => r[c] / 1e3), i = r[4] * Math.PI / 180, a = n - e / 2, o = [
    { name: "pad", center: [0, a, 0], size: [s, e, t], angle: -i }
  ];
  for (const c of [-1, 1]) {
    const l = c * 0.32 * t * Math.cos(i), f = a + c * 0.32 * t * Math.sin(i) - e * 0.35;
    o.push(
      { name: "post", center: [0, f / 2, l], size: [s * 0.26, f, 0.07], angle: 0 },
      { name: "base", center: [0, 0.0225, l], size: [s * 0.95, 0.045, 0.09], angle: 0 }
    );
  }
  if (o.some((c) => c.size.some((l) => !(l > 0)))) throw new RangeError("Invalid bench dimensions");
  return o;
}
const $ = [0.74, 0.77, 0.79], pt = [0.84, 0.88, 0.91], ft = [0.48, 0.55, 0.62], Q = [46 / 255, 134 / 255, 1], O = [0.48, 0.53, 0.58], ue = [0.23, 0.27, 0.33], ot = [0, 0, 0, 1], pe = [1, 1, 1];
class fe {
  parts = [];
  constructor(t = !1) {
    const s = (e, i, a, o, c, l) => this.parts.push({
      start: e * 3,
      end: i * 3,
      height: c,
      color: l,
      model: G(),
      mesh: ae(t ? 12 : 20, t ? 4 : 7, a, o, c)
    });
    s(E.pelvis, E.chest, gt, St, 0.36, $);
    for (const e of Xt) {
      if (e.child === E.spine || e.child === E.chest) continue;
      const i = e.child === E.toeL || e.child === E.toeR, a = e.child === E.wristL || e.child === E.wristR ? 0.76 : e.child === E.kneeL || e.child === E.kneeR ? 0.81 : e.child === E.ankleL || e.child === E.ankleR ? 0.72 : 1;
      if (s(
        e.parent,
        e.child,
        i ? Yt : e.radius,
        e.radius * a,
        e.length,
        e.side === "L" ? pt : e.side === "R" ? ft : $
      ), i) {
        const { positions: o, normals: c } = this.parts.at(-1).mesh;
        for (let l = 0; l < o.length; l += 3) {
          const f = o[l + 1] > 0 ? 1.48 : 0.89;
          o[l] = o[l] * f, c[l] = c[l] / f;
        }
      }
    }
    const n = t ? ut(10, 16) : ut(16, 24);
    for (const [e, i, a] of [
      [E.head, Vt, $],
      [E.spine, gt, $],
      [E.wristL, At, pt],
      [E.wristR, At, ft]
    ])
      this.parts.push({
        start: e * 3,
        end: e * 3,
        height: 0,
        color: a,
        mesh: n,
        model: wt(
          [0, 0, 0],
          ot,
          e === E.head ? [i * 0.85, i, i] : e === E.spine ? [i, i, i] : [i * 0.86, i, i]
        )
      });
    for (const [e, i] of [
      [E.wristL, pt],
      [E.wristR, ft]
    ])
      this.parts.push({
        start: e * 3,
        end: e * 3,
        height: 0,
        thumb: !0,
        color: i,
        mesh: ut(8, 12),
        model: wt([0, 0, 0], ot, [0.016, 0.022, 0.021])
      });
  }
  update(t) {
    const s = t.joints;
    for (let n = 0; n < this.parts.length; n++) {
      const e = this.parts[n], i = e.start, a = e.end, o = e.model, c = s[i], l = s[i + 1], f = s[i + 2], u = s[a] - c, h = s[a + 1] - l, p = s[a + 2] - f;
      if (o[12] = c + u * 0.5, o[13] = l + h * 0.5, o[14] = f + p * 0.5, e.height === 0) {
        e.thumb && (o[12] = c + (i === E.wristL * 3 ? -0.029 : 0.029), o[14] = f + 0.018);
        continue;
      }
      const d = Math.hypot(u, h, p), m = d ? u / d : 0, g = d ? h / d : 1, w = d ? p / d : 0, v = Math.hypot(g, w), M = v ? -g / v : 1, b = v ? w / v : 0;
      o[0] = g * M - w * b, o[1] = -m * M, o[2] = m * b;
      const A = Math.max(1e-4, d / e.height);
      o[4] = m * A, o[5] = g * A, o[6] = w * A, o[8] = 0, o[9] = b, o[10] = M;
    }
  }
}
class mt {
  parts = [];
  parents;
  constructor(t, s = !1) {
    this.parents = t.map(() => G());
    const n = oe(32), e = ct([0, 0, 1], -Math.PI / 2);
    t.forEach(({ type: i, params: a }, o) => {
      const c = (h, p, d, m = ot, g = pe) => {
        this.parts.push({
          mesh: h,
          color: p,
          equipment: o,
          local: wt(d, m, g),
          model: G()
        });
      }, l = (h, p, d, m) => {
        p > 0 && d > 0 && c(n, m, [h, 0, 0], e, [d, p, d]);
      }, f = (h, p, d, m, g, w, v, M = ot) => {
        h > 0 && p > 0 && d > 0 && c(
          ce(h, p, d, Math.min(0.025, h / 5, p / 5, d / 5)),
          m,
          [g, w, v],
          M
        );
      }, u = (h) => a[h] / 1e3;
      switch (i) {
        case L.none:
          break;
        case L.pullupBar:
          l(0, u(0), u(1), O);
          break;
        case L.dumbbell:
          l(0, u(0), u(1), O);
          for (const h of [-1, 1]) l(h * (u(0) + u(3)) / 2, u(3), u(2), Q);
          break;
        case L.barbell: {
          const h = u(0), p = u(1), d = u(5), m = u(3);
          if (l(0, h, p, s ? Q : O), s) break;
          for (const g of [-1, 1]) {
            const w = h / 2 - d;
            l(g * (d + w / 2), w, p * 1.65, O);
            for (let v = 0; v < a[4]; v++)
              l(g * (d + (v + 0.5) * m), m, u(2), Q);
          }
          break;
        }
        case L.bench: {
          for (const h of de(a))
            f(
              ...h.size,
              h.name === "post" ? O : ue,
              ...h.center,
              ct([1, 0, 0], h.angle)
            );
          break;
        }
        case L.ring:
        case L.rings: {
          const h = u(1), p = u(0) + h;
          if (h <= 0 || u(0) <= 0) break;
          const d = he(p, h, 14, 40);
          for (const m of i === L.ring ? [0] : [-1, 1]) {
            const g = m * u(2) / 2;
            c(d, Q, [g, 0, 0]);
            const w = Ht(i, a);
            f(
              u(4),
              u(3),
              Math.min(9e-3, u(4)),
              O,
              g,
              p + h + Math.cos(w) * u(3) / 2,
              Math.sin(w) * u(3) / 2,
              ct([1, 0, 0], w)
            );
          }
          break;
        }
      }
    });
  }
  update(t) {
    const s = t.equipment;
    for (let n = 0; n < this.parents.length; n++) {
      const e = n * 7, i = this.parents[n], a = s[e + 3], o = s[e + 4], c = s[e + 5], l = s[e + 6];
      i[0] = 1 - 2 * (o * o + c * c), i[1] = 2 * (a * o + l * c), i[2] = 2 * (a * c - l * o), i[4] = 2 * (a * o - l * c), i[5] = 1 - 2 * (a * a + c * c), i[6] = 2 * (o * c + l * a), i[8] = 2 * (a * c + l * o), i[9] = 2 * (o * c - l * a), i[10] = 1 - 2 * (a * a + o * o), i[12] = s[e], i[13] = s[e + 1], i[14] = s[e + 2];
    }
    for (let n = 0; n < this.parts.length; n++) {
      const e = this.parts[n], i = this.parents[e.equipment], a = e.local, o = e.model;
      for (let c = 0; c < 16; c += 4)
        for (let l = 0; l < 3; l++)
          o[c + l] = i[l] * a[c] + i[4 + l] * a[c + 1] + i[8 + l] * a[c + 2] + (c === 12 ? i[12 + l] : 0);
    }
  }
}
const st = { yaw: 0.72, pitch: 0.16, distance: 3.8 }, me = { reset: st.yaw, front: 0, right: -Math.PI / 2, back: Math.PI, left: Math.PI / 2 };
class we {
  constructor(t, s = {}) {
    this.canvas = t;
    const n = t.getContext("webgl2", {
      antialias: !0,
      alpha: !0,
      stencil: !0,
      preserveDrawingBuffer: !1
    });
    if (!n || !n.getContextAttributes()?.stencil)
      throw new Error(
        "This preview needs WebGL2 with a stencil buffer. Enable hardware acceleration and reload."
      );
    this.gl = n, this.figure = new fe(s.quality === "compact"), s.quality === "compact" && (this.shadowSamples.length = 1), this.theme = s.theme ?? "light", this.initialize();
    const e = { signal: this.listeners.signal };
    t.addEventListener(
      "webglcontextlost",
      (i) => {
        i.preventDefault(), this.lost = !0;
      },
      e
    ), t.addEventListener(
      "webglcontextrestored",
      () => {
        try {
          const i = this.clip;
          this.clip = null, this.props = new mt([]), this.initialize(), this.lost = !1, n.viewport(0, 0, t.width, t.height), i && this.render(i, this.phase);
        } catch (i) {
          if (this.dispose(), !s.onError) throw i;
          s.onError(i);
        }
      },
      e
    ), this.resize(t.clientWidth || 220, t.clientHeight || 220), s.interactive !== !1 && this.attachOrbit(s.onCameraChange);
  }
  canvas;
  gl;
  figure;
  body;
  props = new mt([]);
  equipment;
  cel;
  outline;
  shadow;
  grid;
  floor;
  // Four nearby samples of a small area light. The penumbra grows with caster height.
  shadowSamples = [
    J([-0.47, 1, 0.64], 2e-3),
    J([-0.44, 1, 0.63], 2e-3),
    J([-0.43, 1, 0.66], 2e-3),
    J([-0.46, 1, 0.67], 2e-3)
  ];
  view = G();
  projection = G();
  camera = { ...st };
  theme;
  dpr = 1;
  pose = Nt();
  clip = null;
  listeners = new AbortController();
  disposed = !1;
  lost = !1;
  phase = 0;
  targetY = 0.87;
  barPath = !1;
  builtForBarPath = !1;
  lastDrawCheck = -1 / 0;
  initialize() {
    const t = this.gl;
    try {
      this.cel = new Z(t, ee, se), this.outline = new Z(t, te, Tt), this.shadow = new Z(t, ie, Tt), this.grid = new Z(t, ne, re), this.floor = new _t(t, le(3)), this.body = new dt(t, this.figure.parts), this.equipment = new dt(t, this.props.parts);
    } catch (s) {
      throw this.dispose(), s;
    }
  }
  attachOrbit(t) {
    const s = /* @__PURE__ */ new Map(), n = this.canvas, e = { signal: this.listeners.signal };
    n.addEventListener(
      "pointerdown",
      (i) => {
        s.size >= 2 || i.button !== 0 || (s.set(i.pointerId, { x: i.clientX, y: i.clientY }), n.setPointerCapture(i.pointerId));
      },
      e
    ), n.addEventListener(
      "pointermove",
      (i) => {
        const a = s.get(i.pointerId);
        if (a) {
          if (s.size === 2) {
            const o = [...s.values()].find((f) => f !== a), c = Math.hypot(a.x - o.x, a.y - o.y), l = Math.hypot(i.clientX - o.x, i.clientY - o.y);
            c > 4 && l > 4 && this.setCameraState({ ...this.camera, distance: this.camera.distance * c / l });
          } else
            this.setCameraState({
              yaw: this.camera.yaw - (i.clientX - a.x) * 0.011,
              pitch: this.camera.pitch + (i.clientY - a.y) * 9e-3,
              distance: this.camera.distance
            });
          a.x = i.clientX, a.y = i.clientY, t?.(this.getCameraState());
        }
      },
      e
    ), n.addEventListener("lostpointercapture", (i) => s.delete(i.pointerId), e), n.addEventListener(
      "wheel",
      (i) => {
        i.ctrlKey || i.metaKey || (i.preventDefault(), this.setCameraState({
          ...this.camera,
          distance: this.camera.distance * Math.exp(Math.max(-1, Math.min(1, i.deltaY * 14e-4)))
        }), t?.(this.getCameraState()));
      },
      { ...e, passive: !1 }
    );
  }
  getCameraState() {
    return { ...this.camera };
  }
  setCameraState(t) {
    if (!Number.isFinite(t.yaw) || !Number.isFinite(t.pitch) || !Number.isFinite(t.distance))
      throw new RangeError("Invalid camera");
    this.camera.yaw = t.yaw, this.camera.pitch = Math.min(1.4, Math.max(0.012, t.pitch)), this.camera.distance = Math.max(1.35, Math.min(8, t.distance));
  }
  setCameraPreset(t) {
    this.setCameraState({
      yaw: me[t],
      pitch: t === "reset" ? st.pitch : 0.065,
      distance: st.distance
    });
  }
  /** Inspect a shaft without the occluding sleeves and plates. No change to clip data. */
  setBarPathView(t) {
    this.barPath = t;
  }
  setTheme(t) {
    this.theme = t;
  }
  resize(t, s, n = window.devicePixelRatio || 1) {
    if (![t, s, n].every((o) => Number.isFinite(o) && o > 0))
      throw new RangeError("Invalid viewport size");
    n = Math.min(n, 2, 2048 / Math.max(t, s));
    const e = Math.max(1, Math.round(t * n)), i = Math.max(1, Math.round(s * n));
    this.dpr = n, this.canvas.width !== e && (this.canvas.width = e), this.canvas.height !== i && (this.canvas.height = i), this.canvas.style.width = `${t}px`, this.canvas.style.height = `${s}px`, this.lost || this.gl.viewport(0, 0, e, i);
    const a = 2 * Math.atan(Math.tan(0.33) * Math.max(1, i / e));
    this.projection = jt(a, e / i, 0.05, 30);
  }
  activate(t) {
    const s = this.gl;
    s.useProgram(t.id), s.uniformMatrix4fv(t.view, !1, this.view), s.uniformMatrix4fv(t.projection, !1, this.projection);
  }
  draw(t) {
    this.body.draw(this.gl, t), this.equipment.draw(this.gl, t);
  }
  render(t, s, n = !1) {
    if (this.disposed) throw new Error("Renderer was disposed");
    if (this.lost) {
      this.clip = t, this.phase = s;
      return;
    }
    if (this.phase = s, this.clip !== t || this.barPath !== this.builtForBarPath) {
      this.lastDrawCheck = -1 / 0, this.equipment.dispose(), this.pose = Nt(t.jointCount, t.equipment.length);
      let w = 0;
      for (let M = 1; M < t.jointPositions.length; M += 3) w = Math.max(w, t.jointPositions[M]);
      const v = t.equipment.some((M) => M.type === L.ring || M.type === L.rings);
      this.targetY = v ? 0.72 : Math.max(0.35, (w + 0.1) * 0.5), this.props = new mt(t.equipment, this.barPath), this.builtForBarPath = this.barPath, this.equipment = new dt(this.gl, this.props.parts), this.clip = t;
    }
    Qt(t, s, this.pose), this.figure.update(this.pose), this.props.update(this.pose), this.body.update(), this.equipment.update();
    const { yaw: e, pitch: i, distance: a } = this.camera, o = this.view, c = Math.cos(e), l = Math.sin(e), f = Math.cos(i), u = Math.sin(i);
    o[0] = c, o[1] = -l * u, o[2] = l * f, o[4] = 0, o[5] = f, o[6] = u, o[8] = -l, o[9] = -c * u, o[10] = c * f, o[13] = -this.targetY * f, o[14] = -a - this.targetY * u;
    const h = this.gl, p = this.theme === "dark";
    p ? h.clearColor(0.155, 0.185, 0.225, 1) : h.clearColor(0.951, 0.96, 0.968, 1), h.clear(h.COLOR_BUFFER_BIT | h.DEPTH_BUFFER_BIT | h.STENCIL_BUFFER_BIT), h.disable(h.CULL_FACE), h.disable(h.DEPTH_TEST), h.enable(h.BLEND), h.blendFuncSeparate(h.SRC_ALPHA, h.ONE_MINUS_SRC_ALPHA, h.ONE, h.ONE_MINUS_SRC_ALPHA), this.activate(this.grid), h.uniform4f(
      this.grid.tint,
      p ? 0.66 : 0.34,
      p ? 0.74 : 0.42,
      p ? 0.85 : 0.5,
      p ? 0.19 : 0.22
    ), this.floor.draw(), h.enable(h.STENCIL_TEST), h.stencilOp(h.KEEP, h.KEEP, h.REPLACE), this.activate(this.shadow);
    const d = this.shadowSamples.length === 1;
    p ? h.uniform4f(this.shadow.tint, 0.015, 0.025, 0.045, d ? 0.47 : 0.16) : h.uniform4f(this.shadow.tint, 0.05, 0.09, 0.15, d ? 0.12 : 0.035);
    for (let w = 0; w < this.shadowSamples.length; w++) {
      const v = 1 << w;
      h.stencilMask(v), h.stencilFunc(h.NOTEQUAL, v, v), h.uniformMatrix4fv(this.shadow.shadow, !1, this.shadowSamples[w]), this.draw(this.shadow);
    }
    h.stencilMask(16), h.stencilFunc(h.ALWAYS, 16, 16), h.disable(h.BLEND), h.enable(h.DEPTH_TEST), h.enable(h.CULL_FACE), h.cullFace(h.BACK), this.activate(this.cel), this.draw(this.cel), h.stencilMask(0), h.stencilFunc(h.EQUAL, 0, 16), h.cullFace(h.FRONT), this.activate(this.outline), h.uniform4f(
      this.outline.tint,
      (p ? 11 : 20) / 255,
      (p ? 13 : 22) / 255,
      (p ? 16 : 26) / 255,
      1
    );
    const m = this.dpr * Math.min(1.65, Math.max(0.75, this.canvas.height / this.dpr * 5e-3));
    h.uniform2f(this.outline.stroke, 2 * m / this.canvas.width, 2 * m / this.canvas.height), this.draw(this.outline), h.stencilMask(255), h.disable(h.STENCIL_TEST), h.bindVertexArray(null);
    const g = performance.now();
    if (!n || g - this.lastDrawCheck >= 1e3) {
      this.lastDrawCheck = g;
      const w = h.getError();
      if (w !== h.NO_ERROR && w !== h.CONTEXT_LOST_WEBGL)
        throw new Error("WebGL drawing failed (" + w + ")");
    }
  }
  capturePngDataUrl() {
    if (!this.clip || this.lost || this.disposed) throw new Error("Preview unavailable");
    return this.render(this.clip, this.phase), this.canvas.toDataURL("image/png");
  }
  dispose() {
    this.disposed || (this.disposed = !0, this.listeners.abort(), this.body?.dispose(), this.equipment?.dispose(), this.floor?.dispose(), this.grid?.dispose(), this.shadow?.dispose(), this.outline?.dispose(), this.cel?.dispose());
  }
}
function It(r) {
  if (!(Number.isFinite(r) && r > 0)) throw new RangeError("Expected positive playback speed");
  return r;
}
class ge {
  canvas;
  renderer;
  clip;
  resize;
  visibility;
  events = new AbortController();
  onError;
  onFrame;
  rate;
  running;
  visible = !0;
  disposed = !1;
  lost = !1;
  frame = 0;
  previous = null;
  position = 0;
  constructor(t, s, n = {}) {
    this.clip = Lt(s), this.rate = It(n.speed ?? 1), this.onFrame = n.onFrame, this.onError = n.onError;
    const e = matchMedia("(prefers-reduced-motion: reduce)");
    this.running = !!this.clip.durationMs && (n.autoplay ?? !e.matches), this.canvas = document.createElement("canvas"), this.canvas.style.display = "block", this.canvas.style.touchAction = n.interactive === !1 ? "auto" : "none";
    try {
      this.renderer = new we(this.canvas, {
        ...n,
        onError: (o) => this.fail(o),
        quality: n.quality ?? "compact",
        onCameraChange: (o) => {
          this.request(), n.onCameraChange?.(o);
        }
      });
      const i = (o, c) => {
        this.disposed || o <= 0 || c <= 0 || (this.renderer.resize(o, c), this.request());
      };
      this.resize = new ResizeObserver((o) => {
        const c = o[0].contentRect;
        i(c.width, c.height);
      }), this.visibility = new IntersectionObserver((o) => {
        this.visible = o.at(-1).isIntersecting, this.reschedule();
      });
      const a = { signal: this.events.signal };
      document.addEventListener("visibilitychange", () => this.reschedule(), a), e.addEventListener(
        "change",
        () => {
          e.matches && this.pause();
        },
        a
      ), this.canvas.addEventListener(
        "webglcontextlost",
        () => {
          this.lost = !0, this.reschedule();
        },
        a
      ), this.canvas.addEventListener(
        "webglcontextrestored",
        () => {
          this.lost = !1, this.reschedule();
        },
        a
      ), t.append(this.canvas), this.resize.observe(t), this.visibility.observe(t), i(t.clientWidth, t.clientHeight);
    } catch (i) {
      throw this.dispose(), i;
    }
  }
  fail(t) {
    if (this.dispose(), !this.onError) throw t;
    this.onError(t);
  }
  assertAlive() {
    if (this.disposed) throw new Error("Player was disposed");
  }
  request() {
    !this.disposed && !this.frame && this.visible && !document.hidden && !this.lost && (this.frame = requestAnimationFrame(this.draw));
  }
  reschedule() {
    cancelAnimationFrame(this.frame), this.frame = 0, this.previous = null, this.request();
  }
  draw = (t) => {
    if (this.frame = 0, this.running && this.previous !== null) {
      const s = this.position + (t - this.previous) * this.rate / this.clip.durationMs;
      this.position = this.clip.loop ? s % 1 : Math.min(1, s), !this.clip.loop && s >= 1 && (this.running = !1);
    }
    this.previous = this.running ? t : null;
    try {
      this.renderer.render(this.clip, this.position, this.running);
    } catch (s) {
      this.fail(s);
      return;
    }
    this.onFrame?.(this.position), this.running && this.request();
  };
  get phase() {
    return this.position;
  }
  get playing() {
    return this.running;
  }
  play() {
    this.assertAlive(), !(!this.clip.durationMs || this.running) && (this.position === 1 && (this.position = 0), this.running = !0, this.reschedule());
  }
  pause() {
    this.assertAlive(), this.running = !1, this.reschedule();
  }
  seek(t) {
    if (this.assertAlive(), !(t >= 0 && t <= 1)) throw new RangeError("Expected phase from 0 to 1");
    this.position = t, this.reschedule();
  }
  load(t) {
    this.assertAlive(), this.clip = Lt(t), this.clip.durationMs || (this.running = !1), this.seek(0);
  }
  setSpeed(t) {
    this.assertAlive(), this.rate = It(t);
  }
  setCamera(t) {
    this.assertAlive(), this.renderer.setCameraPreset(t), this.request();
  }
  /** Zoom without requiring multi-touch or a scroll wheel. Values above one zoom in. */
  zoomBy(t) {
    if (this.assertAlive(), !Number.isFinite(t) || t <= 0) throw new RangeError("Expected a positive zoom factor");
    const s = this.renderer.getCameraState();
    this.renderer.setCameraState({ ...s, distance: s.distance / t }), this.request();
  }
  setTheme(t) {
    this.assertAlive(), this.renderer.setTheme(t), this.request();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = !0, this.running = !1, cancelAnimationFrame(this.frame), this.events.abort(), this.visibility?.disconnect(), this.resize?.disconnect(), this.renderer?.dispose();
    const t = this.canvas.getContext("webgl2");
    if (t) {
      const s = () => t.getExtension("WEBGL_lose_context")?.loseContext();
      t.isContextLost() ? this.canvas.addEventListener("webglcontextrestored", s, { once: !0 }) : s();
    }
    this.canvas.remove();
  }
}
export {
  ge as ExercisePlayer,
  we as ExerciseRenderer,
  Nt as createSampledPose,
  Lt as decodeClip,
  Qt as sampleClip
};
