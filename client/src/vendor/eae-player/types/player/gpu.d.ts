import type { Mesh } from "./primitives.js";
/** VAO owns the attribute layout; keep the three backing buffers for explicit teardown. */
export declare class Geometry {
    private readonly gl;
    private readonly vao;
    private readonly buffers;
    private readonly count;
    constructor(gl: WebGL2RenderingContext, mesh: Mesh, slots?: Uint8Array);
    draw(): void;
    dispose(): void;
}
export declare class Program {
    private readonly gl;
    readonly id: WebGLProgram;
    readonly model: WebGLUniformLocation | null;
    readonly view: WebGLUniformLocation | null;
    readonly projection: WebGLUniformLocation | null;
    readonly color: WebGLUniformLocation | null;
    readonly tint: WebGLUniformLocation | null;
    readonly stroke: WebGLUniformLocation | null;
    readonly shadow: WebGLUniformLocation | null;
    constructor(gl: WebGL2RenderingContext, vs: string, fs: string);
    dispose(): void;
}
