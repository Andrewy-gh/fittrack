import { type DecodedEquipment, type SampledPose } from "../shared/format.js";
import { type Mat4, type Vec3 } from "../shared/math.js";
import { type Mesh } from "./primitives.js";
export interface Part {
    mesh: Mesh;
    color: Vec3;
    model: Mat4;
}
interface Bone extends Part {
    thumb?: boolean;
    start: number;
    end: number;
    height: number;
}
interface Prop extends Part {
    local: Mat4;
    equipment: number;
}
/** Build geometry once; each pose update changes only model matrices. Caps are integral to the limbs. */
export declare class Figure {
    readonly parts: Bone[];
    constructor(compact?: boolean);
    update(pose: SampledPose): void;
}
export declare class EquipmentScene {
    readonly parts: Prop[];
    private readonly parents;
    constructor(descriptors: readonly DecodedEquipment[], barPath?: boolean);
    update(pose: SampledPose): void;
}
export {};
