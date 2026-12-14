import { BAYER_8X8, ditherCellSize } from './bayer';
import { MAX_LEVEL } from './passthrough';
import { MAX_THRESHOLDS, sortedUniqueByFrom } from './thresholds';
import type { ValueRange } from './passthrough';
import type { PatternSet } from './thresholds';

export interface PatternTile {
    coords: L.Coords;
    textureCoords: L.Coords;
    texture: WebGLTexture;
    coverage: Uint8Array | null;
}

export interface PatternDrawLayer {
    pattern: PatternSet;
    valueRange: ValueRange;
    tiles: PatternTile[];
}

const TILE_SIZE = 256;
const MIN_DATA_WEIGHT = 0.5;
const DATA_UNIT = 0;
const COVERAGE_UNIT = 1;
const BAYER_UNIT = 2;

const vertexSource = `
attribute vec2 a_position;
uniform mat4 u_matrix;
uniform vec4 u_bounds;
uniform vec3 u_tileRegion;
varying vec2 v_tile;
void main() {
    v_tile = u_tileRegion.xy + a_position * u_tileRegion.z;
    gl_Position = u_matrix * vec4(u_bounds.xy + a_position * u_bounds.zw, 0.0, 1.0);
}`;

// densityAt and valueAtLevel are the tested specifications for the threshold and decoding math.
const fragmentSource = `
precision highp float;
#define MAX_THRESHOLDS ${MAX_THRESHOLDS}
#define TILE_SIZE ${glslFloat(TILE_SIZE)}
uniform sampler2D u_data;
uniform sampler2D u_coverage;
uniform sampler2D u_bayer;
uniform vec2 u_range;
uniform bool u_hasCoverage;
uniform float u_cellSize;
uniform float u_patternFrom[MAX_THRESHOLDS];
uniform float u_patternDensity[MAX_THRESHOLDS];
uniform int u_patternCount;
uniform vec3 u_patternColor;
varying vec2 v_tile;

// A passthrough texel holds the value's level in red and whether it has data in alpha.
vec2 weightedTap(vec2 texel, float weight) {
    vec4 data = texture2D(u_data, (texel + 0.5) / TILE_SIZE);
    if (data.a < 0.5) {
        return vec2(0.0);
    }
    float level = floor(data.r * ${glslFloat(MAX_LEVEL)} + 0.5);
    float value = mix(u_range.x, u_range.y, level / ${glslFloat(MAX_LEVEL)});
    return weight * vec2(1.0, value);
}

float densityAt(float value) {
    float density = 0.0;
    for (int i = 0; i < MAX_THRESHOLDS; i++) {
        if (i >= u_patternCount || value <= u_patternFrom[i]) {
            break;
        }
        density = u_patternDensity[i];
    }
    return density;
}

void main() {
    if (u_hasCoverage && texture2D(u_coverage, v_tile).r < 0.5) {
        discard;
    }
    vec2 position = clamp(v_tile * TILE_SIZE - 0.5, 0.0, TILE_SIZE - 1.0);
    vec2 base = floor(position);
    vec2 next = min(base + 1.0, TILE_SIZE - 1.0);
    vec2 w = position - base;
    vec2 sum = weightedTap(base, (1.0 - w.x) * (1.0 - w.y))
        + weightedTap(vec2(next.x, base.y), w.x * (1.0 - w.y))
        + weightedTap(vec2(base.x, next.y), (1.0 - w.x) * w.y)
        + weightedTap(next, w.x * w.y);
    if (sum.x < ${glslFloat(MIN_DATA_WEIGHT)}) {
        discard;
    }
    float density = densityAt(sum.y / sum.x);
    if (density <= 0.0) {
        discard;
    }

    // Screen-space cells stay put while the map zooms. A matching layer also overwrites
    // lower-priority patterns in the gaps of its dither, leaving those gaps for the base map.
    vec2 screenPixel = floor(gl_FragCoord.xy / u_cellSize);
    vec4 bayerTexel = texture2D(u_bayer, (mod(screenPixel, 8.0) + 0.5) / 8.0);
    float bayer = floor(bayerTexel.r * 255.0 + 0.5) / 64.0;
    gl_FragColor = bayer < density ? vec4(u_patternColor, 1.0) : vec4(0.0);
}`;

const compositeVertexSource = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
    v_uv = a_position;
    gl_Position = vec4(a_position * 2.0 - 1.0, 0.0, 1.0);
}`;

const compositeFragmentSource = `
precision highp float;
uniform sampler2D u_stack;
varying vec2 v_uv;
void main() {
    gl_FragColor = texture2D(u_stack, v_uv);
}`;

const UNIFORM_NAMES = [
    'u_matrix',
    'u_bounds',
    'u_tileRegion',
    'u_data',
    'u_coverage',
    'u_bayer',
    'u_range',
    'u_hasCoverage',
    'u_cellSize',
] as const;

export class PatternShader {
    private readonly tileProgram: WebGLProgram;
    private readonly compositeProgram: WebGLProgram;
    private readonly tilePosition: number;
    private readonly compositePosition: number;
    private readonly uniforms: Record<UniformName, WebGLUniformLocation | null>;
    private readonly patternLocations: PatternLocations;
    private readonly compositeSampler: WebGLUniformLocation | null;
    private readonly buffer: WebGLBuffer;
    private readonly bayerTexture: WebGLTexture;
    private readonly stackTexture: WebGLTexture;
    private readonly framebuffer: WebGLFramebuffer;
    private readonly coverageTextures = new Map<Uint8Array, WebGLTexture>();
    private readonly patternValues = new WeakMap<PatternSet, PatternUniforms>();
    private width = 0;
    private height = 0;
    private hasContent = false;

    constructor(private readonly gl: WebGLRenderingContext) {
        this.tileProgram = createProgram(gl, vertexSource, fragmentSource);
        this.compositeProgram = createProgram(gl, compositeVertexSource, compositeFragmentSource);
        this.tilePosition = gl.getAttribLocation(this.tileProgram, 'a_position');
        this.compositePosition = gl.getAttribLocation(this.compositeProgram, 'a_position');
        this.compositeSampler = gl.getUniformLocation(this.compositeProgram, 'u_stack');
        this.uniforms = Object.fromEntries(
            UNIFORM_NAMES.map(name => [name, gl.getUniformLocation(this.tileProgram, name)]),
        ) as Record<UniformName, WebGLUniformLocation | null>;
        this.patternLocations = patternLocations(gl, this.tileProgram, 'u_pattern');
        const buffer = gl.createBuffer();
        const framebuffer = gl.createFramebuffer();
        if (!buffer || !framebuffer) {
            throw new Error('Unable to allocate dither rendering resources');
        }
        this.buffer = buffer;
        this.framebuffer = framebuffer;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(
            gl.ARRAY_BUFFER,
            new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
            gl.STATIC_DRAW,
        );
        this.stackTexture = createTexture(gl);
        // Bytes 0…63 recover exactly n/64, matching the legend's cell counts.
        this.bayerTexture = this.maskTexture(
            8,
            Uint8Array.from(BAYER_8X8, value => Math.round(value * 64)),
        );
    }

    // Draw back to front into a transparent texture. Blending is disabled there so a winning
    // pattern can erase the lower-priority color in its gaps without touching Windy's base map.
    prepare(
        matrix: Float32Array | number[],
        layers: ReadonlyArray<PatternDrawLayer>,
        mapZoom: number,
    ): void {
        const gl = this.gl;
        this.releaseCoverageTexturesExcept(layers);
        this.hasContent =
            layers.some(({ tiles }) => tiles.length > 0) &&
            gl.drawingBufferWidth > 0 &&
            gl.drawingBufferHeight > 0;
        if (!this.hasContent) {
            return;
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
        try {
            this.resizeTarget(gl.drawingBufferWidth, gl.drawingBufferHeight);
            gl.viewport(0, 0, this.width, this.height);
            gl.disable(gl.SCISSOR_TEST);
            gl.disable(gl.CULL_FACE);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.STENCIL_TEST);
            gl.disable(gl.BLEND);
            gl.colorMask(true, true, true, true);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);

            this.bindGeometry(this.tileProgram, this.tilePosition);
            const uniforms = this.uniforms;
            gl.uniformMatrix4fv(uniforms.u_matrix, false, matrix);
            gl.uniform1f(uniforms.u_cellSize, ditherCellSize());
            gl.uniform1i(uniforms.u_data, DATA_UNIT);
            gl.uniform1i(uniforms.u_coverage, COVERAGE_UNIT);
            gl.uniform1i(uniforms.u_bayer, BAYER_UNIT);
            bindTexture(gl, BAYER_UNIT, this.bayerTexture);

            for (let index = layers.length - 1; index >= 0; index--) {
                const { pattern, valueRange, tiles } = layers[index];
                let values = this.patternValues.get(pattern);
                if (!values) {
                    values = patternUniforms(pattern);
                    this.patternValues.set(pattern, values);
                }
                setPatternUniforms(gl, this.patternLocations, values);
                gl.uniform2f(uniforms.u_range, ...valueRange);
                for (const tile of tiles) {
                    this.drawTile(tile, mapZoom);
                }
            }
        } finally {
            gl.disableVertexAttribArray(this.tilePosition);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }
    }

    render(): void {
        if (!this.hasContent) {
            return;
        }
        const gl = this.gl;
        this.bindGeometry(this.compositeProgram, this.compositePosition);
        gl.uniform1i(this.compositeSampler, DATA_UNIT);
        bindTexture(gl, DATA_UNIT, this.stackTexture);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.STENCIL_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.disableVertexAttribArray(this.compositePosition);
    }

    destroy(): void {
        const gl = this.gl;
        this.releaseCoverageTexturesExcept([]);
        gl.deleteTexture(this.bayerTexture);
        gl.deleteTexture(this.stackTexture);
        gl.deleteFramebuffer(this.framebuffer);
        gl.deleteBuffer(this.buffer);
        gl.deleteProgram(this.tileProgram);
        gl.deleteProgram(this.compositeProgram);
    }

    private drawTile(
        { coords, textureCoords, texture, coverage }: PatternTile,
        mapZoom: number,
    ): void {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE0 + COVERAGE_UNIT);
        bindTexture(
            gl,
            COVERAGE_UNIT,
            coverage ? this.coverageTexture(coverage) : this.bayerTexture,
        );
        bindTexture(gl, DATA_UNIT, texture);
        gl.uniform1i(this.uniforms.u_hasCoverage, coverage ? 1 : 0);

        // The custom-layer matrix projects world pixels at the current, animated map zoom.
        const scale = TILE_SIZE * Math.pow(2, mapZoom - coords.z);
        gl.uniform4f(this.uniforms.u_bounds, coords.x * scale, coords.y * scale, scale, scale);
        const tileScale = Math.pow(2, textureCoords.z - coords.z);
        gl.uniform3f(
            this.uniforms.u_tileRegion,
            coords.x * tileScale - textureCoords.x,
            coords.y * tileScale - textureCoords.y,
            tileScale,
        );
        gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    private bindGeometry(program: WebGLProgram, position: number): void {
        const gl = this.gl;
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    }

    private resizeTarget(width: number, height: number): void {
        if (this.width === width && this.height === height) {
            return;
        }
        const gl = this.gl;
        bindTexture(gl, DATA_UNIT, this.stackTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.framebufferTexture2D(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.TEXTURE_2D,
            this.stackTexture,
            0,
        );
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            throw new Error('Unable to allocate the dither stack texture');
        }
        this.width = width;
        this.height = height;
    }

    private maskTexture(size: number, pixels: Uint8Array): WebGLTexture {
        const gl = this.gl;
        const texture = createTexture(gl);
        const webgl2 = gl instanceof WebGL2RenderingContext ? gl : null;
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            webgl2?.R8 ?? gl.LUMINANCE,
            size,
            size,
            0,
            webgl2?.RED ?? gl.LUMINANCE,
            gl.UNSIGNED_BYTE,
            pixels,
        );
        return texture;
    }

    private coverageTexture(coverage: Uint8Array): WebGLTexture {
        let texture = this.coverageTextures.get(coverage);
        if (!texture) {
            texture = this.maskTexture(TILE_SIZE, coverage);
            this.coverageTextures.set(coverage, texture);
        }
        return texture;
    }

    private releaseCoverageTexturesExcept(layers: ReadonlyArray<PatternDrawLayer>): void {
        const active = new Set(
            layers.flatMap(({ tiles }) =>
                tiles.flatMap(({ coverage }) => (coverage ? [coverage] : [])),
            ),
        );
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

function patternUniforms(set: PatternSet): PatternUniforms {
    const thresholds = sortedUniqueByFrom(set.thresholds).slice(0, MAX_THRESHOLDS);
    // uniform1fv rejects empty arrays, so both always hold MAX_THRESHOLDS values.
    const from = new Float32Array(MAX_THRESHOLDS);
    const density = new Float32Array(MAX_THRESHOLDS);
    thresholds.forEach((threshold, index) => {
        from[index] = threshold.from;
        density[index] = threshold.density;
    });
    return { from, density, count: thresholds.length, color: parseColor(set.color) };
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

function createProgram(
    gl: WebGLRenderingContext,
    vertexCode: string,
    fragmentCode: string,
): WebGLProgram {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexCode);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentCode);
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

function createTexture(gl: WebGLRenderingContext): WebGLTexture {
    const texture = gl.createTexture();
    if (!texture) {
        throw new Error('Unable to create pattern texture');
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
}

// GLSL ES 1.00 has no implicit int → float conversion, so whole numbers need a decimal point.
function glslFloat(value: number): string {
    return Number.isInteger(value) ? value.toFixed(1) : String(value);
}
