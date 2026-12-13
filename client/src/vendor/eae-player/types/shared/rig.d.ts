/** Canonical joint names in binary and flat-pose order. */
export declare const JOINT_NAMES: readonly ["pelvis", "spine", "chest", "neck", "head", "shoulderL", "elbowL", "wristL", "shoulderR", "elbowR", "wristR", "hipL", "kneeL", "ankleL", "toeL", "hipR", "kneeR", "ankleR", "toeR"];
/** Number of joints in the v1 rig. */
export declare const JOINT_COUNT: 19;
/** Stable rig/codec index of each joint. */
export declare const JointIndex: {
    readonly pelvis: 0;
    readonly spine: 1;
    readonly chest: 2;
    readonly neck: 3;
    readonly head: 4;
    readonly shoulderL: 5;
    readonly elbowL: 6;
    readonly wristL: 7;
    readonly shoulderR: 8;
    readonly elbowR: 9;
    readonly wristR: 10;
    readonly hipL: 11;
    readonly kneeL: 12;
    readonly ankleL: 13;
    readonly toeL: 14;
    readonly hipR: 15;
    readonly kneeR: 16;
    readonly ankleR: 17;
    readonly toeR: 18;
};
/** Index of a joint in the canonical rig. */
export type JointIndex = (typeof JointIndex)[keyof typeof JointIndex];
/** Bone shading group relative to the lifter. */
export type BoneSide = "center" | "L" | "R";
/** Canonical parent-child rig link; dimensions are in meters. */
export interface RigBone {
    readonly parent: JointIndex;
    readonly child: JointIndex;
    readonly length: number;
    readonly radius: number;
    readonly side: BoneSide;
}
/** Radius of the sphere centered at the head joint, in meters. */
export declare const HEAD_RADIUS = 0.11;
/** Upper torso capsule radius (chest end), in meters. */
export declare const TORSO_TOP_RADIUS = 0.155;
/** Lower torso capsule radius (pelvis end), in meters. */
export declare const TORSO_BOTTOM_RADIUS = 0.12;
/** The standing ankle and toe centers are 60 and 30 mm off the ground. */
export declare const HEEL_RADIUS = 0.06;
export declare const HAND_RADIUS = 0.043;
/** Articulated body capsule radii in meters; feet extend one foot radius below the toe joint. */
export declare const LIMB_RADII: {
    readonly neck: 0.045;
    readonly upperArm: 0.048;
    readonly forearm: 0.037;
    readonly thigh: 0.069;
    readonly shin: 0.047;
    readonly foot: 0.03;
};
/** Rooted rig topology. Spatial lengths are exact expressions over rest-pose deltas. */
export declare const RIG_BONES: readonly RigBone[];
/** Reference XYZ pose (meters): +Y up, +Z forward, +X lifter's left. Copy before modifying. */
export declare const CANONICAL_REST_POSE: Float32Array<ArrayBuffer>;
