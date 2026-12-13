export interface Mesh {
    positions: Float32Array;
    normals: Float32Array;
    indices: Uint16Array;
}
export declare function createSphereMesh(latSegments: number, lonSegments: number): Mesh;
export declare function createCylinderMesh(radialSegments: number, capped: boolean): Mesh;
/** Height is the distance between spherical cap centers (not pole-to-pole). */
export declare function createTaperedCapsuleMesh(radialSegments: number, capRings: number, bottomRadius: number, topRadius: number, height: number): Mesh;
export declare function createTorusMesh(majorRadius: number, minorRadius: number, radialSegments: number, tubularSegments: number): Mesh;
export declare function createRoundedBoxMesh(sx: number, sy: number, sz: number, radius: number): Mesh;
export declare function createFloorQuadMesh(halfExtent: number): Mesh;
