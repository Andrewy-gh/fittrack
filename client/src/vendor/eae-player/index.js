function qt(r) {
  return Math.hypot(r[0], r[1], r[2]);
}
function zt() {
  return [0, 0, 0, 1];
}
function Ut(r, t, s, n, e, i, o) {
  const a = s[n] ?? NaN, c = s[n + 1] ?? NaN, l = s[n + 2] ?? NaN, m = s[n + 3] ?? NaN, h = e[i] ?? NaN, d = e[i + 1] ?? NaN, p = e[i + 2] ?? NaN, u = e[i + 3] ?? NaN, f = a * h + c * d + l * p + m * u, w = f < 0 ? -1 : 1, g = Math.min(1, Math.abs(f));
  let M = 1 - o, b = o * w;
  if (g < 0.9995) {
    const S = Math.acos(g), k = 1 / Math.sin(S);
    M = Math.sin((1 - o) * S) * k, b = Math.sin(o * S) * k * w;
  }
  const y = a * M + h * b, A = c * M + d * b, z = l * M + p * b, U = m * M + u * b, F = Math.hypot(y, A, z, U);
  r[t] = y / F, r[t + 1] = A / F, r[t + 2] = z / F, r[t + 3] = U / F;
}
function ct(r, t) {
  const s = qt(r);
  if (s === 0) return zt();
  const n = Math.sin(t * 0.5) / s;
  return [r[0] * n, r[1] * n, r[2] * n, Math.cos(t * 0.5)];
}
function H() {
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
  const [n, e, i, o] = t, [a, c, l] = s, m = 2 * n * n, h = 2 * e * e, d = 2 * i * i, p = 2 * n * e, u = 2 * n * i, f = 2 * e * i, w = 2 * o * n, g = 2 * o * e, M = 2 * o * i;
  return new Float32Array([
    (1 - h - d) * a,
    (p + M) * a,
    (u - g) * a,
    0,
    (p - M) * c,
    (1 - m - d) * c,
    (f + w) * c,
    0,
    (u + g) * l,
    (f - w) * l,
    (1 - m - h) * l,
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
  const i = s / n, o = e / n;
  return new Float32Array([1, 0, 0, 0, -i, 0, -o, 0, 0, 0, 1, 0, t * i, t, t * o, 1]);
}
function Bt(r, t, s, n, e, i, o) {
  const a = s - t, c = (s - r) * i, l = (n - t) * o;
  return t + e * (c + e * (3 * a - 2 * c - l + e * (c + l - 2 * a)));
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
}, Vt = 0.11, St = 0.155, gt = 0.12, Yt = 0.06, At = 0.043, Ht = {
  neck: 0.045,
  upperArm: 0.048,
  forearm: 0.037,
  thigh: 0.069,
  shin: 0.047,
  foot: 0.03
}, v = E, R = Ht, Xt = [
  { parent: v.pelvis, child: v.spine, length: 0.16, radius: gt, side: "center" },
  { parent: v.spine, child: v.chest, length: 0.2, radius: St, side: "center" },
  { parent: v.chest, child: v.neck, length: 0.16, radius: R.neck, side: "center" },
  { parent: v.neck, child: v.head, length: 0.17, radius: R.neck, side: "center" },
  { parent: v.chest, child: v.shoulderL, length: Math.hypot(0.195, 0.08), radius: R.upperArm, side: "L" },
  { parent: v.shoulderL, child: v.elbowL, length: Math.hypot(0.03, 0.285, 0.015), radius: R.upperArm, side: "L" },
  { parent: v.elbowL, child: v.wristL, length: Math.hypot(0.013, 0.245, 0.017), radius: R.forearm, side: "L" },
  { parent: v.chest, child: v.shoulderR, length: Math.hypot(0.195, 0.08), radius: R.upperArm, side: "R" },
  { parent: v.shoulderR, child: v.elbowR, length: Math.hypot(0.03, 0.285, 0.015), radius: R.upperArm, side: "R" },
  { parent: v.elbowR, child: v.wristR, length: Math.hypot(0.013, 0.245, 0.017), radius: R.forearm, side: "R" },
  { parent: v.pelvis, child: v.hipL, length: Math.hypot(0.095, 0.02), radius: R.thigh, side: "L" },
  { parent: v.hipL, child: v.kneeL, length: Math.hypot(0.44, 0.025), radius: R.thigh, side: "L" },
  { parent: v.kneeL, child: v.ankleL, length: Math.hypot(0.43, 0.025), radius: R.shin, side: "L" },
  { parent: v.ankleL, child: v.toeL, length: Math.hypot(0.03, 0.15), radius: R.foot, side: "L" },
  { parent: v.pelvis, child: v.hipR, length: Math.hypot(0.095, 0.02), radius: R.thigh, side: "R" },
  { parent: v.hipR, child: v.kneeR, length: Math.hypot(0.44, 0.025), radius: R.thigh, side: "R" },
  { parent: v.kneeR, child: v.ankleR, length: Math.hypot(0.43, 0.025), radius: R.shin, side: "R" },
  { parent: v.ankleR, child: v.toeR, length: Math.hypot(0.03, 0.15), radius: R.foot, side: "R" }
], L = {
  none: 0,
  barbell: 1,
  dumbbell: 2,
  bench: 3,
  pullupBar: 4,
  rings: 5,
  ring: 6
};
function Gt(r, t) {
  return r === L.ring ? t[5] * Math.PI / 180 : 0;
}
const j = { bothWrists: 2, wristL: 3, wristR: 4 };
class tt extends Error {
  constructor(t) {
    super(t), this.name = "ClipFormatError";
  }
}
const Wt = [69, 65, 69], X = 16, nt = 16, Rt = 7, I = 7, Y = I * 2, P = it * 3, et = P * 2, Ft = 65535, x = !0;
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
function Pt(r, t) {
  return r === 0 ? 1 : r === 1 ? t : 0;
}
function kt(r, t) {
  return X + r * nt + t * 2;
}
function $t(r, t, s) {
  if ((r.getUint8(5) & 1) === 0 || t === 1) return;
  const n = X + s * nt;
  if (r.getUint16(n, x) !== 0 || r.getUint16(n + (t - 1) * 2, x) !== Ft) return;
  const e = kt(s, t), i = e + (t - 1) * et;
  for (let a = 0; a < et; a += 2)
    T(
      r.getInt16(e + a, x) === r.getInt16(i + a, x),
      "Loop endpoint joint positions must repeat phase 0"
    );
  let o = e + t * et;
  for (let a = 0; a < s; a++) {
    const c = r.getUint8(X + a * nt + 1);
    if (c === 1) {
      const l = o + (t - 1) * Y;
      for (let d = 0; d < 6; d += 2)
        T(
          r.getInt16(o + d, x) === r.getInt16(l + d, x),
          "Loop endpoint equipment positions must repeat phase 0"
        );
      let m = !0, h = !0;
      for (let d = 6; d < Y; d += 2) {
        const p = r.getInt16(o + d, x), u = r.getInt16(l + d, x);
        m = m && p === u, h = h && p === -u;
      }
      T(m || h, "Loop endpoint equipment rotations must repeat phase 0 up to sign");
    }
    o += Pt(c, t) * Y;
  }
}
function Lt(r) {
  T(r.byteLength >= X, "Truncated clip header"), T(Wt.every((u, f) => r[f] === u), "Bad clip magic; expected EAE");
  const t = new DataView(r.buffer, r.byteOffset, r.byteLength), s = t.getUint8(4);
  if (s !== 1 && s !== 2 || r[3] !== 48 + s)
    throw new tt("Unsupported clip version or mismatched magic");
  const n = t.getUint8(5);
  T((n & -2) === 0, "Unknown clip flags"), T(t.getUint8(6) === it, "Unsupported joint count; expected 19");
  const e = t.getUint8(7);
  T(e > 0, "Clip must have at least one keyframe");
  const i = t.getUint8(10);
  T(t.getUint8(11) === 0 && t.getUint16(14, x) === 0, "Reserved header fields must be zero");
  const o = t.getUint16(12, x);
  T(o !== 0, "Units per meter must be nonzero");
  const a = kt(i, e);
  let c = a + e * et;
  T(r.byteLength >= c, "Truncated descriptors, times, or joint positions");
  const l = [];
  let m = X;
  for (let u = 0; u < i; u++) {
    const f = t.getUint8(m), w = t.getUint8(m + 1);
    if (!Kt(f, s)) throw new tt("Unknown equipment type");
    if (!Zt(w, f, s)) throw new tt("Invalid equipment flags");
    const g = Pt(w, e);
    T(r.byteLength >= c + g * Y, "Truncated equipment transforms");
    const M = new Int16Array(Rt);
    for (let y = 0; y < Rt; y++) M[y] = t.getInt16(m + 2 + y * 2, x);
    const b = new Float32Array(g * I);
    for (let y = 0; y < b.length; y += I) {
      for (let k = 0; k < 3; k++) b[y + k] = t.getInt16(c + k * 2, x) / o;
      const A = t.getInt16(c + 6, x), z = t.getInt16(c + 8, x), U = t.getInt16(c + 10, x), F = t.getInt16(c + 12, x), S = Math.hypot(A, z, U, F);
      T(S > 0 && Math.min(A, z, U, F) >= -32767, "Invalid equipment quaternion"), b[y + 3] = A / S, b[y + 4] = z / S, b[y + 5] = U / S, b[y + 6] = F / S, c += Y;
    }
    l.push({ type: f, flags: w, params: M, transforms: b }), m += nt;
  }
  T(r.byteLength === c, "Clip byte length does not match its header and descriptors");
  const h = new Float64Array(e);
  let d = -1;
  for (let u = 0; u < e; u++) {
    const f = t.getUint16(m + u * 2, x);
    T(f > d, "Keyframe times must be strictly increasing"), d = f, h[u] = f / Ft;
  }
  const p = new Float32Array(e * P);
  for (let u = 0; u < p.length; u++) p[u] = t.getInt16(a + u * 2, x) / o;
  return $t(t, e, i), {
    version: s,
    loop: (n & 1) !== 0,
    durationMs: t.getUint16(8, x),
    unitsPerMeter: o,
    jointCount: it,
    keyframeCount: e,
    keyframeTimes: h,
    jointPositions: p,
    equipment: l
  };
}
function Nt(r = it, t = 0) {
  if (!Number.isSafeInteger(r) || r < 0 || !Number.isSafeInteger(t) || t < 0)
    throw new RangeError("Sample buffer counts must be nonnegative integers");
  return { joints: new Float32Array(r * 3), equipment: new Float32Array(t * I) };
}
function Ct({ flags: r, params: t }, s, n) {
  const e = s.equipment, i = s.joints, o = (r === j.wristL ? E.wristL : E.wristR) * 3, a = (r === j.wristR ? E.wristR : E.wristL) * 3;
  for (let p = 0; p < 3; p++) e[n + p] = (i[o + p] + i[a + p]) * 0.5;
  if (r !== j.bothWrists) {
    const p = t[4] * Math.PI / 360;
    if (t[5] === 1) {
      const u = (r === j.wristL ? E.elbowL : E.elbowR) * 3, f = Math.atan2(i[u + 2] - i[o + 2], i[u + 1] - i[o + 1]) / 2, w = Math.sin(f), g = Math.cos(f);
      e[n + 3] = w * Math.cos(p), e[n + 4] = g * Math.sin(p), e[n + 5] = w * Math.sin(p), e[n + 6] = g * Math.cos(p);
      return;
    }
    e[n + 3] = e[n + 5] = 0, e[n + 4] = Math.sin(p), e[n + 6] = Math.cos(p);
    return;
  }
  const c = i[a] - i[o], l = i[a + 1] - i[o + 1], m = i[a + 2] - i[o + 2], h = Math.hypot(c, l, m) + c, d = Math.hypot(h, l, m);
  e[n + 3] = 0, e[n + 4] = d ? -m / d : c < 0 ? 1 : 0, e[n + 5] = d ? l / d : 0, e[n + 6] = d ? h / d : c < 0 ? 0 : 1;
}
function lt(r, t, s) {
  const n = t * P;
  for (let i = 0; i < P; i++) s.joints[i] = r.jointPositions[n + i] ?? NaN;
  let e = 0;
  for (let i = 0; i < r.equipment.length; i++) {
    const o = r.equipment[i];
    if (o === void 0) throw new TypeError("Missing decoded equipment descriptor");
    if (o.flags >= 2) Ct(o, s, e);
    else {
      const a = o.flags === 1 ? t * I : 0;
      for (let c = 0; c < I; c++) s.equipment[e + c] = o.transforms[a + c];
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
  if (s.joints.length !== P || s.equipment.length !== r.equipment.length * I)
    throw new RangeError("Sample buffer dimensions do not match the clip");
  const n = r.keyframeTimes, e = n[0] ?? NaN, i = n[r.keyframeCount - 1] ?? NaN, o = r.keyframeCount - (r.loop && e === 0 && i === 1 ? 1 : 0);
  if (o === 1) return lt(r, 0, s);
  const a = r.loop ? Ot(t) : t;
  if (!r.loop && a <= e) return lt(r, 0, s);
  if (!r.loop && a >= i) return lt(r, o - 1, s);
  let c = 0, l = o;
  for (; c < l; ) {
    const N = c + l >>> 1;
    (n[N] ?? NaN) <= a ? c = N + 1 : l = N;
  }
  const m = c - 1, h = m < 0 ? o - 1 : m, d = c === o ? 0 : c, p = h > 0 ? h - 1 : r.loop ? o - 1 : h, u = d < o - 1 ? d + 1 : r.loop ? 0 : d, f = r.loop ? K(n, m, o) : n[h] ?? NaN, w = r.loop ? K(n, m + 1, o) : n[d] ?? NaN, g = w - f, M = r.loop ? K(n, m - 1, o) : p === h ? f - g : n[p] ?? NaN, b = r.loop ? K(n, m + 2, o) : u === d ? w + g : n[u] ?? NaN, y = (a - f) / g, A = g / (w - M), z = g / (b - f), U = p * P, F = h * P, S = d * P, k = u * P, W = r.jointPositions;
  for (let N = 0; N < P; N++) {
    const C = W[F + N], _ = W[S + N], q = Bt(W[U + N], C, _, W[k + N], y, A, z);
    s.joints[N] = Math.min(Math.max(C, _), Math.max(Math.min(C, _), q));
  }
  let D = 0;
  for (let N = 0; N < r.equipment.length; N++) {
    const C = r.equipment[N];
    if (C === void 0) throw new TypeError("Missing decoded equipment descriptor");
    const _ = C.transforms;
    if (C.flags >= 2) Ct(C, s, D);
    else if (C.flags === 0)
      for (let q = 0; q < I; q++) s.equipment[D + q] = _[q] ?? NaN;
    else {
      const q = h * I, Et = d * I;
      for (let V = 0; V < 3; V++) {
        const xt = _[q + V] ?? NaN;
        s.equipment[D + V] = xt + ((_[Et + V] ?? NaN) - xt) * y;
      }
      Ut(s.equipment, D + 3, _, q + 3, _, Et + 3, y);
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
      for (const [o, a] of [s.positions, s.normals, s.indices].entries()) {
        const c = t.createBuffer();
        if (!c) throw new Error("Cannot allocate vertex buffer");
        this.buffers.push(c);
        const l = o === 2 ? t.ELEMENT_ARRAY_BUFFER : t.ARRAY_BUFFER;
        t.bindBuffer(l, c), t.bufferData(l, a, t.STATIC_DRAW), o < 2 && (t.enableVertexAttribArray(o), t.vertexAttribPointer(o, 3, t.FLOAT, !1, 0, 0));
      }
      if (n) {
        const o = t.createBuffer();
        if (!o) throw new Error("Cannot allocate part slots");
        this.buffers.push(o), t.bindBuffer(t.ARRAY_BUFFER, o), t.bufferData(t.ARRAY_BUFFER, n, t.STATIC_DRAW), t.enableVertexAttribArray(2), t.vertexAttribIPointer(2, 1, t.UNSIGNED_BYTE, 0, 0);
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
      for (const [a, c] of [
        [t.VERTEX_SHADER, s],
        [t.FRAGMENT_SHADER, n]
      ]) {
        const l = t.createShader(a);
        if (!l) throw new Error("Cannot allocate shader");
        if (i.push(l), t.shaderSource(l, c), t.compileShader(l), !t.getShaderParameter(l, t.COMPILE_STATUS))
          throw new Error(t.getShaderInfoLog(l) || "Shader compilation failed");
        t.attachShader(e, l);
      }
      if (t.linkProgram(e), !t.getProgramParameter(e, t.LINK_STATUS))
        throw new Error(t.getProgramInfoLog(e) || "Shader link failed");
    } catch (a) {
      throw t.deleteProgram(e), a;
    } finally {
      for (const a of i) t.deleteShader(a);
    }
    const o = (a) => t.getUniformLocation(e, a);
    this.model = o("uModels[0]"), this.view = o("uView"), this.projection = o("uProjection"), this.color = o("uColor[0]"), this.tint = o("uTint"), this.stroke = o("uStroke"), this.shadow = o("uShadow");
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
      let e = n, i = 0, o = 0;
      for (; e < s.length && e - n < yt; ) {
        const u = s[e].mesh, f = u.positions.length / 3;
        if (i + f > 65536) break;
        i += f, o += u.indices.length, e++;
      }
      if (e === n) throw new RangeError("Part exceeds index capacity");
      const a = new Float32Array(i * 3), c = new Float32Array(i * 3), l = new Uint8Array(i), m = new Uint16Array(o), h = new Float32Array((e - n) * 3);
      let d = 0, p = 0;
      for (let u = n; u < e; u++) {
        const { mesh: f, color: w } = s[u], g = f.positions.length / 3, M = u - n;
        a.set(f.positions, d * 3), c.set(f.normals, d * 3), l.fill(M, d, d + g), h.set(w, M * 3);
        for (let b = 0; b < f.indices.length; b++) m[p++] = d + f.indices[b];
        d += g;
      }
      this.chunks.push({
        geometry: new _t(t, { positions: a, normals: c, indices: m }, l),
        colors: h,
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
class G {
  p = [];
  n = [];
  i = [];
  vertex(t, s, n, e, i, o) {
    const a = this.p.length / 3;
    if (a > 65535) throw new RangeError("Mesh exceeds Uint16 index capacity");
    return this.p.push(t, s, n), this.n.push(e, i, o), a;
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
  const s = new G();
  let n = 0, e = 0;
  for (const [i, o, a, c] of r) {
    const l = i < 1e-12 ? 1 : t, m = s.p.length / 3;
    for (let h = 0; h < l; h++) {
      const d = rt * h / t, p = Math.cos(d), u = Math.sin(d);
      s.vertex(i * p, o, i * u, a * p, c, a * u);
    }
    if (e)
      for (let h = 0; h < t; h++) {
        const d = (h + 1) % t, p = n + h % e, u = m + h % l, f = n + d % e, w = m + d % l;
        p !== f && s.i.push(p, u, f), u !== w && s.i.push(f, u, w);
      }
    n = m, e = l;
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
  ), n = new G();
  n.p = Array.from(s.positions), n.n = Array.from(s.normals), n.i = Array.from(s.indices);
  for (const e of [-1, 1]) {
    const i = n.vertex(0, e * 0.5, 0, 0, e, 0), o = i + 1;
    for (let a = 0; a < r; a++) {
      const c = rt * a / r;
      n.vertex(Math.cos(c), e * 0.5, Math.sin(c), 0, e, 0);
      const l = o + a, m = o + (a + 1) % r;
      n.i.push(i, e < 0 ? l : m, e < 0 ? m : l);
    }
  }
  return n.mesh();
}
function ae(r, t, s, n, e) {
  if (B(r, 3), B(t, 1), ht(s, n, e), Math.abs(n - s) >= e)
    throw new RangeError("One capsule end would enclose the other");
  const i = Math.asin((s - n) / e), o = [];
  for (let a = 0; a <= t; a++)
    o.push(vt(s, -e / 2, -Math.PI / 2 + (i + Math.PI / 2) * a / t));
  for (let a = 0; a <= t; a++)
    o.push(vt(n, e / 2, i + (Math.PI / 2 - i) * a / t));
  return bt(o, r);
}
function he(r, t, s, n) {
  ht(r, t), B(s, 3), B(n, 3);
  const e = new G();
  for (let i = 0; i < n; i++)
    for (let o = 0; o < s; o++) {
      const a = rt * i / n, c = rt * o / s, l = Math.cos(a), m = Math.sin(a), h = Math.cos(c), d = Math.sin(c);
      e.vertex(
        (r + t * h) * l,
        (r + t * h) * m,
        t * d,
        h * l,
        h * m,
        d
      );
      const p = (i + 1) % n * s, u = (o + 1) % s, f = i * s + o, w = i * s + u;
      e.i.push(f, p + o, w, w, p + o, p + u);
    }
  return e.mesh();
}
function ce(r, t, s, n) {
  ht(r, t, s, n);
  const e = [r / 2, t / 2, s / 2], i = Math.min(n, ...e) * 0.99999, o = new G(), a = (c, l) => l < 4 ? -e[c] + i * l / 3 : e[c] - i * (7 - l) / 3;
  for (let c = 0; c < 3; c++)
    for (const l of [-1, 1]) {
      const m = o.p.length / 3;
      for (let h = 0; h < 8; h++)
        for (let d = 0; d < 8; d++) {
          const p = [0, 0, 0];
          p[c] = l * e[c], p[(c + 1) % 3] = a((c + 1) % 3, d), p[(c + 2) % 3] = l * a((c + 2) % 3, h);
          const u = p.map((y, A) => Math.max(-e[A] + i, Math.min(e[A] - i, y))), f = p.map((y, A) => y - u[A]), w = Math.hypot(...f), g = f[0] / w, M = f[1] / w, b = f[2] / w;
          if (o.vertex(u[0] + i * g, u[1] + i * M, u[2] + i * b, g, M, b), d < 7 && h < 7) {
            const y = m + h * 8 + d;
            o.i.push(y, y + 1, y + 8, y + 8, y + 1, y + 9);
          }
        }
    }
  return o.mesh();
}
function le(r) {
  ht(r);
  const t = r, s = new G();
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
  const [t, s, n, e] = [0, 1, 2, 3].map((c) => r[c] / 1e3), i = r[4] * Math.PI / 180, o = n - e / 2, a = [
    { name: "pad", center: [0, o, 0], size: [s, e, t], angle: -i }
  ];
  for (const c of [-1, 1]) {
    const l = c * 0.32 * t * Math.cos(i), m = o + c * 0.32 * t * Math.sin(i) - e * 0.35;
    a.push(
      { name: "post", center: [0, m / 2, l], size: [s * 0.26, m, 0.07], angle: 0 },
      { name: "base", center: [0, 0.0225, l], size: [s * 0.95, 0.045, 0.09], angle: 0 }
    );
  }
  if (a.some((c) => c.size.some((l) => !(l > 0)))) throw new RangeError("Invalid bench dimensions");
  return a;
}
const $ = [0.74, 0.77, 0.79], pt = [0.84, 0.88, 0.91], ft = [0.48, 0.55, 0.62], Q = [46 / 255, 134 / 255, 1], O = [0.48, 0.53, 0.58], ue = [0.23, 0.27, 0.33], ot = [0, 0, 0, 1], pe = [1, 1, 1];
class fe {
  parts = [];
  constructor(t = !1) {
    const s = (e, i, o, a, c, l) => this.parts.push({
      start: e * 3,
      end: i * 3,
      height: c,
      color: l,
      model: H(),
      mesh: ae(t ? 12 : 20, t ? 4 : 7, o, a, c)
    });
    s(E.pelvis, E.chest, gt, St, 0.36, $);
    for (const e of Xt) {
      if (e.child === E.spine || e.child === E.chest) continue;
      const i = e.child === E.toeL || e.child === E.toeR, o = e.child === E.wristL || e.child === E.wristR ? 0.76 : e.child === E.kneeL || e.child === E.kneeR ? 0.81 : e.child === E.ankleL || e.child === E.ankleR ? 0.72 : 1;
      if (s(
        e.parent,
        e.child,
        i ? Yt : e.radius,
        e.radius * o,
        e.length,
        e.side === "L" ? pt : e.side === "R" ? ft : $
      ), i) {
        const { positions: a, normals: c } = this.parts.at(-1).mesh;
        for (let l = 0; l < a.length; l += 3) {
          const m = a[l + 1] > 0 ? 1.48 : 0.89;
          a[l] = a[l] * m, c[l] = c[l] / m;
        }
      }
    }
    const n = t ? ut(10, 16) : ut(16, 24);
    for (const [e, i, o] of [
      [E.head, Vt, $],
      [E.spine, gt, $],
      [E.wristL, At, pt],
      [E.wristR, At, ft]
    ])
      this.parts.push({
        start: e * 3,
        end: e * 3,
        height: 0,
        color: o,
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
      const e = this.parts[n], i = e.start, o = e.end, a = e.model, c = s[i], l = s[i + 1], m = s[i + 2], h = s[o] - c, d = s[o + 1] - l, p = s[o + 2] - m;
      if (a[12] = c + h * 0.5, a[13] = l + d * 0.5, a[14] = m + p * 0.5, e.height === 0) {
        e.thumb && (a[12] = c + (i === E.wristL * 3 ? -0.029 : 0.029), a[14] = m + 0.018);
        continue;
      }
      const u = Math.hypot(h, d, p), f = u ? h / u : 0, w = u ? d / u : 1, g = u ? p / u : 0, M = Math.hypot(w, g), b = M ? -w / M : 1, y = M ? g / M : 0;
      a[0] = w * b - g * y, a[1] = -f * b, a[2] = f * y;
      const A = Math.max(1e-4, u / e.height);
      a[4] = f * A, a[5] = w * A, a[6] = g * A, a[8] = 0, a[9] = y, a[10] = b;
    }
  }
}
class mt {
  parts = [];
  parents;
  constructor(t, s = !1) {
    this.parents = t.map(() => H());
    const n = oe(32), e = ct([0, 0, 1], -Math.PI / 2);
    t.forEach(({ type: i, params: o }, a) => {
      const c = (d, p, u, f = ot, w = pe) => {
        this.parts.push({
          mesh: d,
          color: p,
          equipment: a,
          local: wt(u, f, w),
          model: H()
        });
      }, l = (d, p, u, f) => {
        p > 0 && u > 0 && c(n, f, [d, 0, 0], e, [u, p, u]);
      }, m = (d, p, u, f, w, g, M, b = ot) => {
        d > 0 && p > 0 && u > 0 && c(
          ce(d, p, u, Math.min(0.025, d / 5, p / 5, u / 5)),
          f,
          [w, g, M],
          b
        );
      }, h = (d) => o[d] / 1e3;
      switch (i) {
        case L.none:
          break;
        case L.pullupBar:
          l(0, h(0), h(1), O);
          break;
        case L.dumbbell:
          l(0, h(0), h(1), O);
          for (const d of [-1, 1]) l(d * (h(0) + h(3)) / 2, h(3), h(2), Q);
          break;
        case L.barbell: {
          const d = h(0), p = h(1), u = h(5), f = h(3);
          if (l(0, d, p, s ? Q : O), s) break;
          for (const w of [-1, 1]) {
            const g = d / 2 - u;
            l(w * (u + g / 2), g, p * 1.65, O);
            for (let M = 0; M < o[4]; M++)
              l(w * (u + (M + 0.5) * f), f, h(2), Q);
          }
          break;
        }
        case L.bench: {
          for (const d of de(o))
            m(
              ...d.size,
              d.name === "post" ? O : ue,
              ...d.center,
              ct([1, 0, 0], d.angle)
            );
          break;
        }
        case L.ring:
        case L.rings: {
          const d = h(1), p = h(0) + d;
          if (d <= 0 || h(0) <= 0) break;
          const u = he(p, d, 14, 40);
          for (const f of i === L.ring ? [0] : [-1, 1]) {
            const w = f * h(2) / 2;
            c(u, Q, [w, 0, 0]);
            const g = Gt(i, o);
            m(
              h(4),
              h(3),
              Math.min(9e-3, h(4)),
              O,
              w,
              p + d + Math.cos(g) * h(3) / 2,
              Math.sin(g) * h(3) / 2,
              ct([1, 0, 0], g)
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
      const e = n * 7, i = this.parents[n], o = s[e + 3], a = s[e + 4], c = s[e + 5], l = s[e + 6];
      i[0] = 1 - 2 * (a * a + c * c), i[1] = 2 * (o * a + l * c), i[2] = 2 * (o * c - l * a), i[4] = 2 * (o * a - l * c), i[5] = 1 - 2 * (o * o + c * c), i[6] = 2 * (a * c + l * o), i[8] = 2 * (o * c + l * a), i[9] = 2 * (a * c - l * o), i[10] = 1 - 2 * (o * o + a * a), i[12] = s[e], i[13] = s[e + 1], i[14] = s[e + 2];
    }
    for (let n = 0; n < this.parts.length; n++) {
      const e = this.parts[n], i = this.parents[e.equipment], o = e.local, a = e.model;
      for (let c = 0; c < 16; c += 4)
        for (let l = 0; l < 3; l++)
          a[c + l] = i[l] * o[c] + i[4 + l] * o[c + 1] + i[8 + l] * o[c + 2] + (c === 12 ? i[12 + l] : 0);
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
  view = H();
  projection = H();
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
        const o = s.get(i.pointerId);
        if (o) {
          if (s.size === 2) {
            const a = [...s.values()].find((m) => m !== o), c = Math.hypot(o.x - a.x, o.y - a.y), l = Math.hypot(i.clientX - a.x, i.clientY - a.y);
            c > 4 && l > 4 && this.setCameraState({ ...this.camera, distance: this.camera.distance * c / l });
          } else
            this.setCameraState({
              yaw: this.camera.yaw - (i.clientX - o.x) * 0.011,
              pitch: this.camera.pitch + (i.clientY - o.y) * 9e-3,
              distance: this.camera.distance
            });
          o.x = i.clientX, o.y = i.clientY, t?.(this.getCameraState());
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
    if (![t, s, n].every((a) => Number.isFinite(a) && a > 0))
      throw new RangeError("Invalid viewport size");
    n = Math.min(n, 2, 2048 / Math.max(t, s));
    const e = Math.max(1, Math.round(t * n)), i = Math.max(1, Math.round(s * n));
    this.dpr = n, this.canvas.width !== e && (this.canvas.width = e), this.canvas.height !== i && (this.canvas.height = i), this.canvas.style.width = `${t}px`, this.canvas.style.height = `${s}px`, this.lost || this.gl.viewport(0, 0, e, i);
    const o = 2 * Math.atan(Math.tan(0.33) * Math.max(1, i / e));
    this.projection = jt(o, e / i, 0.05, 30);
  }
  activate(t) {
    const s = this.gl;
    s.useProgram(t.id), s.uniformMatrix4fv(t.view, !1, this.view), s.uniformMatrix4fv(t.projection, !1, this.projection);
  }
  draw(t) {
    this.body.draw(this.gl, t), this.equipment.draw(this.gl, t);
  }
  render(t, s) {
    if (this.disposed) throw new Error("Renderer was disposed");
    if (this.lost) {
      this.clip = t, this.phase = s;
      return;
    }
    if (this.phase = s, this.clip !== t || this.barPath !== this.builtForBarPath) {
      this.equipment.dispose(), this.pose = Nt(t.jointCount, t.equipment.length);
      let f = 0;
      for (let g = 1; g < t.jointPositions.length; g += 3) f = Math.max(f, t.jointPositions[g]);
      const w = t.equipment.some((g) => g.type === L.ring || g.type === L.rings);
      this.targetY = w ? 0.72 : Math.max(0.35, (f + 0.1) * 0.5), this.props = new mt(t.equipment, this.barPath), this.builtForBarPath = this.barPath, this.equipment = new dt(this.gl, this.props.parts), this.clip = t;
    }
    Qt(t, s, this.pose), this.figure.update(this.pose), this.props.update(this.pose), this.body.update(), this.equipment.update();
    const { yaw: n, pitch: e, distance: i } = this.camera, o = this.view, a = Math.cos(n), c = Math.sin(n), l = Math.cos(e), m = Math.sin(e);
    o[0] = a, o[1] = -c * m, o[2] = c * l, o[4] = 0, o[5] = l, o[6] = m, o[8] = -c, o[9] = -a * m, o[10] = a * l, o[13] = -this.targetY * l, o[14] = -i - this.targetY * m;
    const h = this.gl, d = this.theme === "dark";
    d ? h.clearColor(0.155, 0.185, 0.225, 1) : h.clearColor(0.951, 0.96, 0.968, 1), h.clear(h.COLOR_BUFFER_BIT | h.DEPTH_BUFFER_BIT | h.STENCIL_BUFFER_BIT), h.disable(h.CULL_FACE), h.disable(h.DEPTH_TEST), h.enable(h.BLEND), h.blendFuncSeparate(h.SRC_ALPHA, h.ONE_MINUS_SRC_ALPHA, h.ONE, h.ONE_MINUS_SRC_ALPHA), this.activate(this.grid), h.uniform4f(
      this.grid.tint,
      d ? 0.66 : 0.34,
      d ? 0.74 : 0.42,
      d ? 0.85 : 0.5,
      d ? 0.19 : 0.22
    ), this.floor.draw(), h.enable(h.STENCIL_TEST), h.stencilOp(h.KEEP, h.KEEP, h.REPLACE), this.activate(this.shadow);
    const p = this.shadowSamples.length === 1;
    d ? h.uniform4f(this.shadow.tint, 0.015, 0.025, 0.045, p ? 0.47 : 0.16) : h.uniform4f(this.shadow.tint, 0.05, 0.09, 0.15, p ? 0.12 : 0.035);
    for (let f = 0; f < this.shadowSamples.length; f++) {
      const w = 1 << f;
      h.stencilMask(w), h.stencilFunc(h.NOTEQUAL, w, w), h.uniformMatrix4fv(this.shadow.shadow, !1, this.shadowSamples[f]), this.draw(this.shadow);
    }
    h.stencilMask(16), h.stencilFunc(h.ALWAYS, 16, 16), h.disable(h.BLEND), h.enable(h.DEPTH_TEST), h.enable(h.CULL_FACE), h.cullFace(h.BACK), this.activate(this.cel), this.draw(this.cel), h.stencilMask(0), h.stencilFunc(h.EQUAL, 0, 16), h.cullFace(h.FRONT), this.activate(this.outline), h.uniform4f(
      this.outline.tint,
      (d ? 11 : 20) / 255,
      (d ? 13 : 22) / 255,
      (d ? 16 : 26) / 255,
      1
    );
    const u = this.dpr * Math.min(1.65, Math.max(0.75, this.canvas.height / this.dpr * 5e-3));
    h.uniform2f(this.outline.stroke, 2 * u / this.canvas.width, 2 * u / this.canvas.height), this.draw(this.outline), h.stencilMask(255), h.disable(h.STENCIL_TEST), h.bindVertexArray(null);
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
        onError: (a) => this.fail(a),
        quality: n.quality ?? "compact",
        onCameraChange: (a) => {
          this.request(), n.onCameraChange?.(a);
        }
      });
      const i = (a, c) => {
        this.disposed || a <= 0 || c <= 0 || (this.renderer.resize(a, c), this.request());
      };
      this.resize = new ResizeObserver((a) => {
        const c = a[0].contentRect;
        i(c.width, c.height);
      }), this.visibility = new IntersectionObserver((a) => {
        this.visible = a.at(-1).isIntersecting, this.reschedule();
      });
      const o = { signal: this.events.signal };
      document.addEventListener("visibilitychange", () => this.reschedule(), o), e.addEventListener(
        "change",
        () => {
          e.matches && this.pause();
        },
        o
      ), this.canvas.addEventListener(
        "webglcontextlost",
        () => {
          this.lost = !0, this.reschedule();
        },
        o
      ), this.canvas.addEventListener(
        "webglcontextrestored",
        () => {
          this.lost = !1, this.reschedule();
        },
        o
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
      this.renderer.render(this.clip, this.position);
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
    t && !t.isContextLost() && t.getExtension("WEBGL_lose_context")?.loseContext(), this.canvas.remove();
  }
}
export {
  ge as ExercisePlayer,
  we as ExerciseRenderer,
  Nt as createSampledPose,
  Lt as decodeClip,
  Qt as sampleClip
};
