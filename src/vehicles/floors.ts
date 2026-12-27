/**
 * Built floors vehicles stand on where they are higher than the ground (a barn's floor, a bridge's deck). Each
 * returns the floor height at a point, or null where it has none.
 */
export const Floors = {
    create: () => [] as ((x: number, z: number) => number | null)[],
};
