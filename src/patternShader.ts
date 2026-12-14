import { BAYER_8X8, ditherCellSize } from './bayer';
import { MAX_LEVEL } from './passthrough';
import { MAX_THRESHOLDS, sortedUniqueByFrom } from './thresholds';
import type { PatternRanges } from './passthrough';
import type { DitherSets, PatternSet } from './thresholds';

// One map tile: the passthrough textures of the patterns' layers (see passthrough.ts), 256×256 each,
// and where the model has data.
export interface PatternTile {
    primary: WebGLTexture;
    secondary: WebGLTexture | null;
    coverage: Uint8Array | null; // 256×256, 255 inside the product's bounds; null = fully covered
}

const TILE_SIZE = 256;

// Each texel of a passthrough texture either has data or not, so a pixel is drawn where at least
// half of the interpolation weight has data: the pattern's edge runs halfway between texels.
const MIN_DATA_WEIGHT = 0.5;

const vertexSource = `
attribute vec2 a_position;
uniform mat4 u_matrix;
uniform vec4 u_bounds;
varying vec2 v_tile;
void main() {
    v_tile = a_position;
    gl_Position = u_matrix * vec4(u_bounds.xy + a_position * u_bounds.zw, 0.0, 1.0);
}`;

// The tests can't run GLSL, so densityAt (thresholds.ts) and valueAtLevel (passthrough.ts) are this
// shader's tested specification: keep them in step with it.
const fragmentSource = `
precision highp float;
#define MAX_THRESHOLDS ${MAX_THRESHOLDS}
#define TILE_SIZE ${glslFloat(TILE_SIZE)}
uniform sampler2D u_primaryData;
uniform sampler2D u_secondaryData;
uniform sampler2D u_coverage;
uniform sampler2D u_bayer;
uniform vec2 u_primaryRange;
uniform vec2 u_secondaryRange;
uniform bool u_hasCoverage;
uniform bool u_hasSecondary;
uniform float u_opacity;
uniform float u_cellSize;
uniform float u_primaryFrom[MAX_THRESHOLDS];
uniform float u_primaryDensity[MAX_THRESHOLDS];
uniform int u_primaryCount;
uniform vec3 u_primaryColor;
uniform float u_secondaryFrom[MAX_THRESHOLDS];
uniform float u_secondaryDensity[MAX_THRESHOLDS];
uniform int u_secondaryCount;
uniform vec3 u_secondaryColor;
varying vec2 v_tile;

// (weight, weight * primary, weight * secondary) of one texel, or zero when a layer has no data
// there. A passthrough texel holds the value's level (0…1) in red and 1 in alpha where it has data.
vec3 weightedTap(vec2 texel, float weight) {
    vec2 uv = (texel + 0.5) / TILE_SIZE;
    vec4 primary = texture2D(u_primaryData, uv);
    vec4 secondary = u_hasSecondary ? texture2D(u_secondaryData, uv) : vec4(0.0, 0.0, 0.0, 1.0);
    if (primary.a < 0.5 || secondary.a < 0.5) {
        return vec3(0.0);
    }
    vec2 levels = floor(vec2(primary.r, secondary.r) * ${glslFloat(MAX_LEVEL)} + 0.5);
    vec2 bottoms = vec2(u_primaryRange.x, u_secondaryRange.x);
    vec2 spans = vec2(u_primaryRange.y, u_secondaryRange.y) - bottoms;
    return weight * vec3(1.0, bottoms + levels / ${glslFloat(MAX_LEVEL)} * spans);
}

// Thresholds are sorted ascending, so the last one below the value wins.
float densityAt(float value, float thresholdFrom[MAX_THRESHOLDS],
                float thresholdDensity[MAX_THRESHOLDS], int count) {
    float density = 0.0;
    for (int i = 0; i < MAX_THRESHOLDS; i++) {
        if (i >= count || value <= thresholdFrom[i]) {
            break;
        }
        density = thresholdDensity[i];
    }
    return density;
}

void main() {
    vec2 tilePixel = floor(clamp(v_tile, 0.0, 0.999999) * 256.0);
    if (u_hasCoverage && texture2D(u_coverage, (tilePixel + 0.5) / 256.0).r < 0.5) {
        discard;
    }

    // Texel i holds the value at the tile fraction (i + 0.5) / TILE_SIZE.
    vec2 position = clamp(v_tile * TILE_SIZE - 0.5, 0.0, TILE_SIZE - 1.0);
    vec2 base = floor(position);
    vec2 next = min(base + 1.0, TILE_SIZE - 1.0);
    vec2 w = position - base;
    vec3 sum = weightedTap(base, (1.0 - w.x) * (1.0 - w.y))
        + weightedTap(vec2(next.x, base.y), w.x * (1.0 - w.y))
        + weightedTap(vec2(base.x, next.y), (1.0 - w.x) * w.y)
        + weightedTap(next, w.x * w.y);
    if (sum.x < ${glslFloat(MIN_DATA_WEIGHT)}) {
        discard;
    }
    vec2 values = sum.yz / sum.x;
    float secondary = densityAt(values.y, u_secondaryFrom, u_secondaryDensity, u_secondaryCount);
    // The patterns never share an area: interleaving both would hide too much of the base overlay.
    float primary = secondary > 0.0 ? 0.0 :
        densityAt(values.x, u_primaryFrom, u_primaryDensity, u_primaryCount);

    // MapLibre sizes the framebuffer at devicePixelRatio, so its pixels are device pixels. Cells
    // taken from the screen rather than the tile also stay put as map tiles scale during zoom.
    vec2 screenPixel = floor(gl_FragCoord.xy / u_cellSize);
    vec4 bayerTexel = texture2D(u_bayer, (mod(screenPixel, 8.0) + 0.5) / 8.0);
    float bayer = floor(bayerTexel.r * 255.0 + 0.5) / 64.0;

    if (bayer < secondary) {
        gl_FragColor = vec4(u_secondaryColor * u_opacity, u_opacity);
    } else if (bayer < primary) {
        gl_FragColor = vec4(u_primaryColor * u_opacity, u_opacity);
    } else {
        discard;
    }
}`;

const UNIFORM_NAMES = [
    'u_matrix',
    'u_bounds',
    'u_primaryData',
    'u_secondaryData',
    'u_coverage',
    'u_bayer',
    'u_primaryRange',
    'u_secondaryRange',
    'u_hasCoverage',
    'u_hasSecondary',
    'u_opacity',
    'u_cellSize',
] as const;

// Texture units of the samplers.
const PRIMARY_UNIT = 0;
const COVERAGE_UNIT = 1;
const BAYER_UNIT = 2;
const SECONDARY_UNIT = 3;

export class PatternShader {
    private readonly program: WebGLProgram;
    private readonly position: number;
    private readonly uniforms: Record<UniformName, WebGLUniformLocation | null>;
    private readonly primaryLocations: PatternLocations;
    private readonly secondaryLocations: PatternLocations;
    private readonly buffer: WebGLBuffer;
    private readonly bayerTexture: WebGLTexture;
    // Keyed by PatternTile.coverage, which map tiles share while they're cached.
    private readonly coverageTextures = new Map<Uint8Array, WebGLTexture>();
    private primary = patternUniforms(undefined);
    private secondary = patternUniforms(undefined);

    constructor(
        private readonly gl: WebGLRenderingContext,
        private readonly ranges: PatternRanges,
    ) {
        this.program = createProgram(gl);
        this.position = gl.getAttribLocation(this.program, 'a_position');
        this.uniforms = Object.fromEntries(
            UNIFORM_NAMES.map(name => [name, gl.getUniformLocation(this.program, name)]),
        ) as Record<UniformName, WebGLUniformLocation | null>;
        this.primaryLocations = patternLocations(gl, this.program, 'u_primary');
        this.secondaryLocations = patternLocations(gl, this.program, 'u_secondary');
        const buffer = gl.createBuffer();
        if (!buffer) {
            throw new Error('Unable to create pattern geometry');
        }
        this.buffer = buffer;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
            gl.STATIC_DRAW,
        );
        // Bytes n = 0…63, so the shader recovers exactly n/64 and `bayer < density` matches the
        // legend at densities that are multiples of 1/64.
        this.bayerTexture = createTexture(
            gl,
            8,
            8,
            gl.LUMINANCE,
            Uint8Array.from(BAYER_8X8, value => Math.round(value * 64)),
        );
    }

    setSets(sets: DitherSets): void {
        this.primary = patternUniforms(sets.primary);
        this.secondary = patternUniforms(sets.kind === 'cloudRain' ? sets.secondary : undefined);
    }

    render(
        matrix: Float32Array | number[],
        tiles: ReadonlyArray<{ coords: L.Coords; data: PatternTile }>,
        opacity: number,
        mapZoom: number,
    ): void {
        const gl = this.gl;
        this.releaseCoverageTexturesExcept(tiles);
        if (opacity <= 0 || tiles.length === 0) {
            return;
        }

        const uniforms = this.uniforms;
        gl.useProgram(this.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.enableVertexAttribArray(this.position);
        gl.vertexAttribPointer(this.position, 2, gl.FLOAT, false, 0, 0);
        gl.uniformMatrix4fv(uniforms.u_matrix, false, matrix);
        gl.uniform1f(uniforms.u_opacity, opacity);
        gl.uniform1f(uniforms.u_cellSize, ditherCellSize());
        gl.uniform1i(uniforms.u_primaryData, PRIMARY_UNIT);
        gl.uniform1i(uniforms.u_secondaryData, SECONDARY_UNIT);
        gl.uniform1i(uniforms.u_coverage, COVERAGE_UNIT);
        gl.uniform1i(uniforms.u_bayer, BAYER_UNIT);
        gl.uniform2f(uniforms.u_primaryRange, ...this.ranges.primary);
        gl.uniform2f(uniforms.u_secondaryRange, ...this.ranges.secondary);
        setPatternUniforms(gl, this.primaryLocations, this.primary);
        setPatternUniforms(gl, this.secondaryLocations, this.secondary);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.STENCIL_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        bindTexture(gl, BAYER_UNIT, this.bayerTexture);

        for (const { coords, data } of tiles) {
            bindTexture(gl, PRIMARY_UNIT, data.primary);
            // Every sampler's unit needs a texture bound; the Bayer texture stands in when unused.
            bindTexture(gl, SECONDARY_UNIT, data.secondary ?? this.bayerTexture);
            bindTexture(
                gl,
                COVERAGE_UNIT,
                data.coverage ? this.coverageTexture(data.coverage) : this.bayerTexture,
            );
            gl.uniform1i(uniforms.u_hasCoverage, data.coverage ? 1 : 0);
            gl.uniform1i(uniforms.u_hasSecondary, data.secondary ? 1 : 0);
            // The custom-layer matrix projects world pixels at the current map zoom.
            const scale = TILE_SIZE * Math.pow(2, mapZoom - coords.z);
            gl.uniform4f(uniforms.u_bounds, coords.x * scale, coords.y * scale, scale, scale);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
        }
        gl.disableVertexAttribArray(this.position);
        gl.activeTexture(gl.TEXTURE0);
    }

    destroy(): void {
        const gl = this.gl;
        for (const texture of this.coverageTextures.values()) {
            gl.deleteTexture(texture);
        }
        this.coverageTextures.clear();
        gl.deleteTexture(this.bayerTexture);
        gl.deleteBuffer(this.buffer);
        gl.deleteProgram(this.program);
    }

    private coverageTexture(coverage: Uint8Array): WebGLTexture {
        let texture = this.coverageTextures.get(coverage);
        if (!texture) {
            texture = createTexture(this.gl, TILE_SIZE, TILE_SIZE, this.gl.LUMINANCE, coverage);
            this.coverageTextures.set(coverage, texture);
        }
        return texture;
    }

    private releaseCoverageTexturesExcept(tiles: ReadonlyArray<{ data: PatternTile }>): void {
        const active = new Set(tiles.flatMap(({ data }) => (data.coverage ? [data.coverage] : [])));
        for (const [coverage, texture] of this.coverageTextures) {
            if (!active.has(coverage)) {
                this.gl.deleteTexture(texture);
                this.coverageTextures.delete(coverage);
            }
        }
    }
}

function bindTexture(gl: WebGLRenderingContext, unit: number, texture: WebGLTexture): void {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
}

interface PatternLocations {
    from: WebGLUniformLocation | null;
    density: WebGLUniformLocation | null;
    count: WebGLUniformLocation | null;
    color: WebGLUniformLocation | null;
}

interface PatternUniforms {
    from: Float32Array;
    density: Float32Array;
    count: number;
    color: Float32Array;
}

type UniformName = (typeof UNIFORM_NAMES)[number];

// An absent pattern has no thresholds, so it never draws.
function patternUniforms(set: PatternSet | undefined): PatternUniforms {
    const thresholds = sortedUniqueByFrom(set?.thresholds ?? []).slice(0, MAX_THRESHOLDS);
    // uniform1fv rejects empty arrays, so both always hold MAX_THRESHOLDS values.
    const from = new Float32Array(MAX_THRESHOLDS);
    const density = new Float32Array(MAX_THRESHOLDS);
    thresholds.forEach((threshold, index) => {
        from[index] = threshold.from;
        density[index] = threshold.density;
    });
    return { from, density, count: thresholds.length, color: parseColor(set?.color ?? '#000000') };
}

function setPatternUniforms(
    gl: WebGLRenderingContext,
    locations: PatternLocations,
    values: PatternUniforms,
): void {
    gl.uniform1fv(locations.from, values.from);
    gl.uniform1fv(locations.density, values.density);
    gl.uniform1i(locations.count, values.count);
    gl.uniform3fv(locations.color, values.color);
}

function patternLocations(
    gl: WebGLRenderingContext,
    program: WebGLProgram,
    prefix: string,
): PatternLocations {
    return {
        from: gl.getUniformLocation(program, `${prefix}From`),
        density: gl.getUniformLocation(program, `${prefix}Density`),
        count: gl.getUniformLocation(program, `${prefix}Count`),
        color: gl.getUniformLocation(program, `${prefix}Color`),
    };
}

// '#rrggbb' → RGB channels in 0…1.
function parseColor(color: string): Float32Array {
    const value = parseInt(color.slice(1), 16);
    return Float32Array.of((value >> 16) & 255, (value >> 8) & 255, value & 255).map(
        channel => channel / 255,
    );
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) {
        throw new Error('Unable to create pattern shader');
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const error = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(`Pattern shader compilation failed: ${error}`);
    }
    return shader;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    if (!program) {
        throw new Error('Unable to create pattern program');
    }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const error = gl.getProgramInfoLog(program);
        gl.deleteProgram(program);
        throw new Error(`Pattern program linking failed: ${error}`);
    }
    return program;
}

function createTexture(
    gl: WebGLRenderingContext,
    width: number,
    height: number,
    format: number,
    pixels: Uint8Array,
): WebGLTexture {
    const texture = gl.createTexture();
    if (!texture) {
        throw new Error('Unable to create pattern texture');
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, format, gl.UNSIGNED_BYTE, pixels);
    return texture;
}

// GLSL ES 1.00 has no implicit int → float conversion, so whole numbers need a decimal point.
function glslFloat(value: number): string {
    return Number.isInteger(value) ? value.toFixed(1) : String(value);
}
