import { type DecodedClip } from "../shared/format.js";
export type ThemeMode = "light" | "dark";
export type CameraPreset = "reset" | "front" | "right" | "back" | "left";
/** Orbit angles in radians and distance in meters from the clip's view center. */
export interface CameraState {
    yaw: number;
    pitch: number;
    distance: number;
}
export interface RenderOptions {
    /** Compact meshes and one shadow pass for small embedded previews. */
    quality?: "compact" | "full";
    theme?: ThemeMode;
    interactive?: boolean;
    /** Fatal asynchronous errors. The embedded player releases its canvas before notifying. */
    onError?: (error: unknown) => void;
    onCameraChange?: (state: CameraState) => void;
}
export declare class ExerciseRenderer {
    private readonly canvas;
    private readonly gl;
    private readonly figure;
    private body;
    private props;
    private equipment;
    private cel;
    private outline;
    private shadow;
    private grid;
    private floor;
    private readonly shadowSamples;
    private readonly view;
    private projection;
    private readonly camera;
    private theme;
    private dpr;
    private pose;
    private clip;
    private readonly listeners;
    private disposed;
    private lost;
    private phase;
    private targetY;
    private barPath;
    private builtForBarPath;
    private lastDrawCheck;
    constructor(canvas: HTMLCanvasElement, options?: RenderOptions);
    private initialize;
    private attachOrbit;
    getCameraState(): CameraState;
    setCameraState(state: CameraState): void;
    setCameraPreset(preset: CameraPreset): void;
    /** Inspect a shaft without the occluding sleeves and plates. No change to clip data. */
    setBarPathView(enabled: boolean): void;
    setTheme(theme: ThemeMode): void;
    resize(cssWidth: number, cssHeight: number, dpr?: number): void;
    private activate;
    private draw;
    render(clip: DecodedClip, phase: number, continuous?: boolean): void;
    capturePngDataUrl(): string;
    dispose(): void;
}
