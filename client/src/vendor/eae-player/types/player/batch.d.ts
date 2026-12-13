import { type Program } from "./gpu.js";
import type { Part } from "./scene.js";
/** Static vertex buffers carry a matrix-palette index. A whole figure is one draw per pass,
 * not one WebGL state change per joint. The portable WebGL2 vertex-uniform minimum is 256 vec4s. */
export declare class Batch {
    private readonly parts;
    private readonly chunks;
    constructor(gl: WebGL2RenderingContext, parts: readonly Part[]);
    update(): void;
    draw(gl: WebGL2RenderingContext, program: Program): void;
    dispose(): void;
}
