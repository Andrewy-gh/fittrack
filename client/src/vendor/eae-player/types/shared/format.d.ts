import type { Quat, Vec3 } from "./math.js";
import { JOINT_COUNT } from "./rig.js";
/** Equipment type codes stored in a descriptor. */
export declare const EquipmentType: {
    readonly none: 0;
    readonly barbell: 1;
    readonly dumbbell: 2;
    readonly bench: 3;
    readonly pullupBar: 4;
    readonly rings: 5;
    readonly ring: 6;
};
/** Strap rotation about the ring's local X. Legacy pairs remain rigid. */
export declare function strapPitch(type: EquipmentType, params: ArrayLike<number>): number;
/** A known equipment type. */
export type EquipmentType = (typeof EquipmentType)[keyof typeof EquipmentType];
/** Descriptor transform modes as stored on the wire. */
export declare const Attachment: {
    readonly fixed: 0;
    readonly animated: 1;
    readonly bothWrists: 2;
    readonly wristL: 3;
    readonly wristR: 4;
};
export type EquipmentFlags = (typeof Attachment)[keyof typeof Attachment];
export type ClipVersion = 1 | 2;
/** Equipment pose in meters and XYZW quaternion order. */
export interface EquipmentTransform {
    readonly position: Readonly<Vec3>;
    readonly rotation: Readonly<Quat>;
}
/** Descriptor data plus one static transform or one dynamic transform per keyframe. */
export interface EquipmentInput {
    readonly type: EquipmentType;
    readonly flags: EquipmentFlags;
    readonly params: ArrayLike<number>;
    readonly transforms: readonly EquipmentTransform[];
}
/** One keyframe time and canonical flattened XYZ joint positions in meters. */
export interface KeyframeInput {
    readonly phase: number;
    readonly joints: ArrayLike<number>;
}
/** Values needed to write a clip; equipment and quantization scale have defaults. */
export interface AnimationClipInput {
    readonly version?: ClipVersion;
    readonly loop: boolean;
    readonly durationMs: number;
    readonly unitsPerMeter?: number;
    readonly keyframes: readonly KeyframeInput[];
    readonly equipment?: readonly EquipmentInput[];
}
/** Parsed equipment, with transform components packed XYZ then XYZW in each row. */
export interface DecodedEquipment {
    readonly type: EquipmentType;
    readonly flags: EquipmentFlags;
    readonly params: Int16Array;
    readonly transforms: Float32Array;
}
/** Parsed clip. Treat its typed arrays as immutable and keep them separate from sample buffers. */
export interface DecodedClip {
    readonly version: ClipVersion;
    readonly loop: boolean;
    readonly durationMs: number;
    readonly unitsPerMeter: number;
    readonly jointCount: typeof JOINT_COUNT;
    readonly keyframeCount: number;
    readonly keyframeTimes: Float64Array;
    readonly jointPositions: Float32Array;
    readonly equipment: readonly DecodedEquipment[];
}
/** Caller-owned output: joint XYZ triples and one packed XYZ+XYZW transform per descriptor. */
export interface SampledPose {
    readonly joints: Float32Array;
    readonly equipment: Float32Array;
}
/** Invalid or unsupported clip data. */
export declare class ClipFormatError extends Error {
    constructor(message: string);
}
/** Default position quantization scale; one integer unit is one millimeter. */
export declare const DEFAULT_UNITS_PER_METER = 1000;
/** Encode with nearest-integer quantization. Invalid input raises ClipFormatError. */
export declare function encodeClip(clip: AnimationClipInput): Uint8Array;
/** Decode one complete clip from a byte view. Malformed or unsupported clips raise ClipFormatError. */
export declare function decodeClip(bytes: Uint8Array): DecodedClip;
/** Allocate reusable sample buffers. Pass clip.equipment.length for clips with equipment. */
export declare function createSampledPose(jointCount?: number, equipmentCount?: number): SampledPose;
/** Sample into an existing pose without allocations. Loop phases wrap; non-loop phases clamp. */
export declare function sampleClip(clip: DecodedClip, phase: number, outPose: SampledPose): SampledPose;
