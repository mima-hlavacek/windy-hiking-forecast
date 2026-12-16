import { BAYER_8X8, ditherCellSize } from './bayer';
import { MAX_LEVEL, patternLookup } from './passthrough';
import { patternColorAt } from './patternColors';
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
    // Whether the gaps of its dither show the base map, rather than the layers below.
    hidesBelow: boolean;
    // Which end of the dither matrix it fills from, see `fillRank`.
    fillsFromTop: boolean;
    tiles: PatternTile[];
}

const TILE_SIZE = 256;
const MIN_DATA_WEIGHT = 0.5;
const DATA_UNIT = 0;
const COVERAGE_UNIT = 1;
const BAYER_UNIT = 2;
const LOOKUP_UNIT = 3;
const LOOKUP_SIZE = MAX_LEVEL + 1;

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

// patternLookup is the tested specification of what each level draws.
const fragmentSource = `
precision highp float;
#define TILE_SIZE ${glslFloat(TILE_SIZE)}
#define MAX_LEVEL ${glslFloat(MAX_LEVEL)}
#define LOOKUP_SIZE ${glslFloat(LOOKUP_SIZE)}
uniform sampler2D u_data;
uniform sampler2D u_coverage;
uniform sampler2D u_bayer;
uniform sampler2D u_lookup;
uniform bool u_hasCoverage;
uniform bool u_hidesBelow;
uniform bool u_fillsFromTop;
uniform float u_cellSize;
varying vec2 v_tile;

// A passthrough texel holds the value's level in red and whether it has data in alpha. Levels map
// linearly to values, so interpolating levels interpolates values.
vec2 weightedTap(vec2 texel, float weight) {
    vec4 data = texture2D(u_data, (texel + 0.5) / TILE_SIZE);
    if (data.a < 0.5) {
        return vec2(0.0);
    }
    return weight * vec2(1.0, floor(data.r * MAX_LEVEL + 0.5));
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
    float level = floor(sum.y / sum.x + 0.5);
    vec4 drawn = texture2D(u_lookup, vec2((level + 0.5) / LOOKUP_SIZE, 0.5));
    float density = floor(drawn.a * 255.0 + 0.5) / 64.0;
    if (density <= 0.0) {
        discard;
    }

    // Screen-space cells stay put while the map zooms. A layer that hides the ones below also
    // overwrites their patterns in the gaps of its dither, leaving those gaps for the base map.
    // Neighbouring layers fill the matrix from opposite ends (fillRank), so a layer that lets
    // the ones below through leaves them its gaps.
    vec2 screenPixel = floor(gl_FragCoord.xy / u_cellSize);
    vec4 bayerTexel = texture2D(u_bayer, (mod(screenPixel, 8.0) + 0.5) / 8.0);
    float bayer = floor(bayerTexel.r * 255.0 + 0.5) / 64.0;
    if (u_fillsFromTop) {
        bayer = 63.0 / 64.0 - bayer;
    }
    if (bayer >= density && !u_hidesBelow) {
        discard;
    }
    gl_FragColor = bayer < density ? vec4(drawn.rgb, 1.0) : vec4(0.0);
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
    'u_lookup',
    'u_hasCoverage',
    'u_hidesBelow',
    'u_fillsFromTop',
    'u_cellSize',
] as const;

export class PatternShader {
    private readonly tileProgram: WebGLProgram;
    private readonly compositeProgram: WebGLProgram;
    private readonly tilePosition: number;
    private readonly compositePosition: number;
    private readonly uniforms: Record<UniformName, WebGLUniformLocation | null>;
    private readonly compositeSampler: WebGLUniformLocation | null;
    private readonly buffer: WebGLBuffer;
    private readonly bayerTexture: WebGLTexture;
    private readonly stackTexture: WebGLTexture;
    private readonly framebuffer: WebGLFramebuffer;
    private readonly coverageTextures = new Map<Uint8Array, WebGLTexture>();
    private readonly lookupTextures = new Map<PatternSet, PatternLookupTexture>();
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
        this.releaseLookupTexturesExcept(layers);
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
            gl.uniform1f(uniforms.u_cellSize, ditherCellSize(drawingBufferPixelsPerCssPixel(gl)));
            gl.uniform1i(uniforms.u_data, DATA_UNIT);
            gl.uniform1i(uniforms.u_coverage, COVERAGE_UNIT);
            gl.uniform1i(uniforms.u_bayer, BAYER_UNIT);
            gl.uniform1i(uniforms.u_lookup, LOOKUP_UNIT);
            bindTexture(gl, BAYER_UNIT, this.bayerTexture);

            for (let index = layers.length - 1; index >= 0; index--) {
                const { pattern, valueRange, hidesBelow, fillsFromTop, tiles } = layers[index];
                bindTexture(gl, LOOKUP_UNIT, this.lookupTexture(pattern, valueRange));
                gl.uniform1i(uniforms.u_hidesBelow, hidesBelow ? 1 : 0);
                gl.uniform1i(uniforms.u_fillsFromTop, fillsFromTop ? 1 : 0);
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
        this.releaseLookupTexturesExcept([]);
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

    // The alpha byte holds a density, which premultiplying, if Windy's renderer left it switched
    // on, would fold into the colour.
    private lookupTexture(pattern: PatternSet, range: ValueRange): WebGLTexture {
        const cached = this.lookupTextures.get(pattern);
        if (cached && cached.range[0] === range[0] && cached.range[1] === range[1]) {
            return cached.texture;
        }
        const gl = this.gl;
        if (cached) {
            gl.deleteTexture(cached.texture);
        }
        gl.activeTexture(gl.TEXTURE0 + LOOKUP_UNIT);
        const texture = createTexture(gl);
        const premultiply: boolean = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            LOOKUP_SIZE,
            1,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            patternLookup(pattern, range, patternColorAt(pattern)),
        );
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
        this.lookupTextures.set(pattern, { range, texture });
        return texture;
    }

    private releaseLookupTexturesExcept(layers: ReadonlyArray<PatternDrawLayer>): void {
        const active = new Set(layers.map(({ pattern }) => pattern));
        for (const [pattern, { texture }] of this.lookupTextures) {
            if (!active.has(pattern)) {
                this.gl.deleteTexture(texture);
                this.lookupTextures.delete(pattern);
            }
        }
    }
}

function bindTexture(gl: WebGLRenderingContext, unit: number, texture: WebGLTexture): void {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
}

// A pattern's lookup table, built for the value range its tiles were decoded with.
interface PatternLookupTexture {
    range: ValueRange;
    texture: WebGLTexture;
}

type UniformName = (typeof UNIFORM_NAMES)[number];

// Windy sizes the map's drawing buffer itself, possibly below `devicePixelRatio`, so the cells are
// sized from the buffer's actual resolution.
function drawingBufferPixelsPerCssPixel(gl: WebGLRenderingContext): number {
    const { canvas } = gl;
    const cssWidth = canvas instanceof HTMLCanvasElement ? canvas.clientWidth : 0;
    return cssWidth > 0 ? gl.drawingBufferWidth / cssWidth : devicePixelRatio;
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
