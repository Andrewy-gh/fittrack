import type { Vec3 } from "./math.js";
/** Local centers and full box dimensions in meters. Rotation about X is in radians. */
export declare function benchBoxes(params: ArrayLike<number>): {
    name: string;
    center: Vec3;
    size: Vec3;
    angle: number;
}[];
