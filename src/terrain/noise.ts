/** Small deterministic PRNG (mulberry32). Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// 8 unit-ish gradient directions in 2D.
const GX = [1, -1, 1, -1, Math.SQRT1_2 * 2, -Math.SQRT1_2 * 2, 0, 0];
const GY = [1, 1, -1, -1, 0, 0, Math.SQRT1_2 * 2, -Math.SQRT1_2 * 2];

/** Classic 2D Perlin gradient noise with a seeded permutation table. Output is roughly in [-1, 1]. */
export class Perlin {
    private readonly perm = new Uint8Array(512);

    constructor(seed: number) {
        const random = mulberry32(seed);
        const p = new Uint8Array(256);
        for (let i = 0; i < 256; i++) p[i] = i;
        for (let i = 255; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            const tmp = p[i]!;
            p[i] = p[j]!;
            p[j] = tmp;
        }
        for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255]!;
    }

    private grad(hash: number, x: number, y: number): number {
        const h = hash & 7;
        return (GX[h]! * x + GY[h]! * y) * 0.5;
    }

    noise(x: number, y: number): number {
        const xi = Math.floor(x);
        const yi = Math.floor(y);
        const xf = x - xi;
        const yf = y - yi;
        const X = xi & 255;
        const Y = yi & 255;
        const p = this.perm;
        const aa = p[p[X]! + Y]!;
        const ab = p[p[X]! + Y + 1]!;
        const ba = p[p[X + 1]! + Y]!;
        const bb = p[p[X + 1]! + Y + 1]!;
        const u = fade(xf);
        const v = fade(yf);
        return lerp(
            lerp(this.grad(aa, xf, yf), this.grad(ba, xf - 1, yf), u),
            lerp(this.grad(ab, xf, yf - 1), this.grad(bb, xf - 1, yf - 1), u),
            v,
        );
    }

    /** Fractal Brownian motion: `octaves` layers of noise, normalized to roughly [-1, 1]. */
    fbm(x: number, y: number, octaves = 6, lacunarity = 2, gain = 0.5): number {
        let sum = 0;
        let amplitude = 1;
        let frequency = 1;
        let norm = 0;
        for (let i = 0; i < octaves; i++) {
            sum += amplitude * this.noise(x * frequency, y * frequency);
            norm += amplitude;
            amplitude *= gain;
            frequency *= lacunarity;
        }
        return sum / norm;
    }
}
