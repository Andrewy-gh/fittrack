/** Mutable XYZ vector; input parameters accept read-only tuples. */
export type Vec3 = [number, number, number];
/** Mutable XYZW quaternion; input parameters accept read-only tuples. */
export type Quat = [number, number, number, number];
/** Column-major 4×4 matrix (16 Float32 entries). */
export type Mat4 = Float32Array;
type Vec3Input = Readonly<Vec3>;
type QuatInput = Readonly<Quat>;
type FlatOutput = number[] | Float32Array | Float64Array;
/** Read a vector at a scalar offset; supply a tuple to reuse it. */
export declare function vec3Read(source: ArrayLike<number>, offset: number, out?: Vec3): Vec3;
/** Write a vector at a scalar offset into caller-owned storage. */
export declare function vec3Write(out: FlatOutput, offset: number, value: Vec3Input): void;
/** Add two vectors. */
export declare function vec3Add(a: Vec3Input, b: Vec3Input): Vec3;
/** Subtract b from a. */
export declare function vec3Sub(a: Vec3Input, b: Vec3Input): Vec3;
/** Multiply each component by a scalar. */
export declare function vec3Scale(a: Vec3Input, scale: number): Vec3;
/** Inner product. */
export declare function vec3Dot(a: Vec3Input, b: Vec3Input): number;
/** Right-handed cross product a × b. */
export declare function vec3Cross(a: Vec3Input, b: Vec3Input): Vec3;
/** Euclidean magnitude. */
export declare function vec3Length(a: Vec3Input): number;
/** Unit direction, or zero for a zero vector. */
export declare function vec3Normalize(a: Vec3Input): Vec3;
/** Linear interpolation (or extrapolation) from a to b. */
export declare function vec3Lerp(a: Vec3Input, b: Vec3Input, t: number): Vec3;
/** Euclidean distance between two points. */
export declare function vec3Dist(a: Vec3Input, b: Vec3Input): number;
/** Identity rotation. */
export declare function quatIdentity(): Quat;
/** Unit quaternion, or identity for an all-zero quaternion. */
export declare function quatNormalize(q: QuatInput): Quat;
/** Shortest-path spherical interpolation between unit quaternions. */
export declare function quatSlerp(a: QuatInput, b: QuatInput, t: number): Quat;
/** Allocation-free shortest-path slerp for unit XYZW quaternions in flat arrays. */
export declare function quatSlerpInto(out: FlatOutput, offset: number, a: ArrayLike<number>, aOffset: number, b: ArrayLike<number>, bOffset: number, t: number): void;
/** Right-handed rotation around an axis (angle in radians); a zero axis yields identity. */
export declare function quatFromAxisAngle(axis: Vec3Input, angle: number): Quat;
/** Shortest rotation taking one unit direction to another, including exact opposites. */
export declare function quatFromTo(from: Vec3Input, to: Vec3Input): Quat;
/** A unit quaternion's rotation matrix. */
export declare function quatToMat4(q: QuatInput): Mat4;
/** Identity transform. */
export declare function mat4Identity(): Mat4;
/** Right-handed perspective with vertical FOV in radians and the WebGL clip range [-1, 1]. */
export declare function mat4Perspective(fovY: number, aspect: number, near: number, far: number): Mat4;
/** World-to-view transform. Coincident eye and target use a default backward direction of +Z. */
export declare function mat4LookAt(eye: Vec3Input, target: Vec3Input, up: Vec3Input): Mat4;
/** Compose a × b (b acts on points first). */
export declare function mat4Multiply(a: Mat4, b: Mat4): Mat4;
/** Compose translation × rotation × nonuniform scale for column vectors. */
export declare function mat4FromTRS(position: Vec3Input, rotation: QuatInput, scale: Vec3Input): Mat4;
/** Map a centered unit-height, unit-radius Y primitive (Y = ±0.5) onto endpoints a and b. */
export declare function mat4FromSegment(a: Vec3Input, b: Vec3Input, radiusX: number, radiusZ: number): Mat4;
/** Affinely project along a directional light onto y = planeY. Horizontal light has no finite projection. */
export declare function mat4PlanarShadow(lightDir: Vec3Input, planeY: number): Mat4;
/** Inverse transpose of the upper-left 3×3, in column-major order; zero if singular. */
export declare function mat4NormalMatrix(m: Mat4): Float32Array;
/** Scalar Catmull-Rom segment with tangent weights derived from surrounding time spans. */
export declare function catmullRomTimed(a: number, b: number, c: number, d: number, t: number, tangentBScale: number, tangentCScale: number): number;
/** Uniform Catmull-Rom from scalar b to c, using a/d as tangent neighbors. */
export declare function catmullRom(a: number, b: number, c: number, d: number, t: number): number;
/** Component-wise uniform Catmull-Rom from vector b to c. */
export declare function catmullRom(a: Vec3Input, b: Vec3Input, c: Vec3Input, d: Vec3Input, t: number): Vec3;
/** Normalize a finite phase by wrapping it into [0, 1). */
export declare function wrapPhase(phase: number): number;
/** Sample a nonempty, uniformly spaced scalar loop without a repeated end point. */
export declare function catmullRomLoop(points: readonly number[], phase: number): number;
/** Sample a nonempty, uniformly spaced vector loop without a repeated end point. */
export declare function catmullRomLoop(points: readonly Vec3Input[], phase: number): Vec3;
export {};
