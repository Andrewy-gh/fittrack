import { type CameraPreset, type RenderOptions, type ThemeMode } from "./renderer.js";
export interface PlayerOptions extends RenderOptions {
    autoplay?: boolean;
    speed?: number;
    onFrame?: (phase: number) => void;
}
/** Owns a dedicated canvas inside a sized host. The host remains owned by the caller. */
export declare class ExercisePlayer {
    readonly canvas: HTMLCanvasElement;
    private readonly renderer;
    private clip;
    private readonly resize;
    private readonly visibility;
    private readonly events;
    private readonly onError;
    private readonly onFrame;
    private rate;
    private running;
    private visible;
    private disposed;
    private lost;
    private frame;
    private previous;
    private position;
    constructor(host: HTMLElement, bytes: Uint8Array, options?: PlayerOptions);
    private fail;
    private assertAlive;
    private request;
    private reschedule;
    private draw;
    get phase(): number;
    get playing(): boolean;
    play(): void;
    pause(): void;
    seek(phase: number): void;
    load(bytes: Uint8Array): void;
    setSpeed(speed: number): void;
    setCamera(preset: CameraPreset): void;
    /** Zoom without requiring multi-touch or a scroll wheel. Values above one zoom in. */
    zoomBy(factor: number): void;
    setTheme(theme: ThemeMode): void;
    dispose(): void;
}
