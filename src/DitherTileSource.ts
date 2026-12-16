import products from '@windy/products';
import { globalProducts } from '@windy/rootScope';
import { makeTileLayerCache } from '@windy/tileHelpers';
import { tileLayerInterpolator } from '@windy/tileInterpolator';
import { passthroughParams, passthroughRange, pickerParams } from './passthrough';
import type {
    InterpolatorPossibleReturns,
    RGBNumValues,
} from '@windy/d.ts.files/interpolatorTypes.d';
import type { FullRenderParameters, LatLon } from '@windy/interfaces.d';
import type { ReadyTile } from '@windy/tileHelpers';
import type { ForecastSource } from './layerSource';
import type { NoDataRule, ValueRange } from './passthrough';
import type { PatternTile } from './patternShader';
import type { PatternSet } from './thresholds';

type TileCoverage = 'full' | 'empty' | Uint8Array;

const TILE_SIZE = 256;
const COVERAGE_GRID_SIZE = 8;
const PRODUCT_COVERAGE_CACHE_LIMIT = 1024;
const CHILD_OFFSETS = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
] as const;
const GLOBAL_PRODUCTS = new Set<string>(globalProducts);
const productCoverageCache = new Map<string, TileCoverage>();

// A source owns its preprocessed tile cache. Windy's tile sources share the downloads with the
// base map and with other entries that read the same underlying data.
export default class DitherTileSource {
    private readonly tileCache: L.TileCache<ReadyTile>;
    private readonly destroyCache: () => void;
    readonly renderKey: string;
    readonly valueRange: ValueRange;

    constructor(
        renderKey: string,
        private readonly params: FullRenderParameters,
        private readonly noData: NoDataRule,
        readonly source: ForecastSource,
        public pattern: PatternSet,
        repaint: () => void,
    ) {
        this.renderKey = renderKey;
        this.valueRange = passthroughRange(pattern);
        const { cache, destroy } = makeTileLayerCache(passthroughParams(params, this.valueRange));
        // The devtools' TileCache refers to an aliased Leaflet GL module absent from the template.
        this.tileCache = cache as L.TileCache<ReadyTile>;
        this.tileCache.on('tileloaded', repaint);
        this.destroyCache = destroy;
    }

    update(bounds: L.Bounds, zoom: number): void {
        this.tileCache.update(bounds, zoom);
    }

    destroy(): void {
        this.destroyCache();
    }

    waitForVisibleTiles(
        bounds: () => L.Bounds,
        zoom: () => number,
        abort: AbortSignal,
    ): Promise<boolean> {
        if (abort.aborted) {
            return Promise.resolve(false);
        }
        const cache = this.tileCache;
        return new Promise(resolve => {
            function finish(ready: boolean) {
                cache.off('alltilesloaded', check);
                abort.removeEventListener('abort', cancel);
                resolve(ready);
            }
            function cancel() {
                finish(false);
            }
            const source = this;
            function check() {
                if (cache.requestedTilesCount > 0 && cache.pendingTilesCount === 0) {
                    const { min, max } = bounds();
                    const currentZoom = zoom();
                    const covered = range(min.y, max.y)
                        .flatMap(y =>
                            range(min.x, max.x).map(x => L.wrappedCoords({ x, y, z: currentZoom })),
                        )
                        .filter(coords => source.coverageAt(coords) !== 'empty');
                    finish(
                        covered.length === 0 ||
                            covered.some(coords => cache.getData(coords)?.valid),
                    );
                }
            }
            cache.on('alltilesloaded', check);
            abort.addEventListener('abort', cancel);
            check();
        });
    }

    // Use the best loaded tile independently for this source. Clip shared parents to the areas
    // missing finer tiles, so older zoom levels cannot override the values of a loaded child.
    tilesAt(bounds: L.Bounds, zoom: number): PatternTile[] {
        const tiles = this.tileCache.getOrderedTilePyramid(bounds, zoom, 4, 2);
        const coordsToTile = new Map<string, LoadedTile>();
        const split = new Set<string>();
        for (const coords of tiles) {
            const data = this.tileCache.getData(coords);
            const coverage = this.coverageAt(coords);
            if (!data?.valid || coverage === 'empty') {
                continue;
            }
            coordsToTile.set(tileKey(coords), {
                coords,
                texture: data.tex.texture,
                coverage: coverage === 'full' ? null : coverage,
            });
            for (let ancestor = coords; ancestor.z > zoom; ) {
                ancestor = parentOf(ancestor);
                split.add(tileKey(ancestor));
            }
        }

        const patches: PatternTile[] = [];
        const collect = (coords: L.Coords, fallback: LoadedTile | undefined) => {
            const key = tileKey(coords);
            const loaded = coordsToTile.get(key) ?? fallback;
            if (split.has(key)) {
                for (const [x, y] of CHILD_OFFSETS) {
                    collect({ x: coords.x * 2 + x, y: coords.y * 2 + y, z: coords.z + 1 }, loaded);
                }
            } else if (loaded) {
                patches.push({ ...loaded, coords, textureCoords: loaded.coords });
            }
        };
        const { min, max } = bounds;
        for (const y of range(min.y, max.y)) {
            for (const x of range(min.x, max.x)) {
                const coords = { x, y, z: zoom };
                let fallback = coordsToTile.get(tileKey(coords));
                for (let ancestor = coords; !fallback && ancestor.z > Math.max(0, zoom - 4); ) {
                    ancestor = parentOf(ancestor);
                    fallback = coordsToTile.get(tileKey(ancestor));
                }
                collect(coords, fallback);
            }
        }
        return patches;
    }

    async sampleAt({ lat, lon }: LatLon, abort: AbortController): Promise<RGBNumValues | null> {
        if (!pointIsInProductBounds(this.params, { lat, lon })) {
            return null;
        }
        const { mercX, mercY } = getMercatorCoords(lat, lon);
        const values: InterpolatorPossibleReturns = await tileLayerInterpolator.sampleAtMercator(
            mercX,
            mercY,
            abort,
            pickerParams(this.params, this.noData),
        );
        return Array.isArray(values) ? values : null;
    }

    private coverageAt(coords: L.Coords): TileCoverage {
        return getProductCoverage(this.params, coords, TILE_SIZE);
    }
}

interface LoadedTile {
    coords: L.Coords;
    texture: WebGLTexture;
    coverage: Uint8Array | null;
}

function tileKey({ x, y, z }: L.Coords): string {
    return `${z}/${x}/${y}`;
}

function parentOf({ x, y, z }: L.Coords): L.Coords {
    return { x: Math.floor(x / 2), y: Math.floor(y / 2), z: z - 1 };
}

// The zoom of the map tiles loaded at a map zoom: the one whose tiles come closest to their size on
// screen.
export function tileZoom(mapZoom: number): number {
    return Math.max(0, Math.round(mapZoom));
}

// The integers from `first` to `last`, both included.
function range(first: number, last: number): number[] {
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
}

function getMercatorCoords(lat: number, lon: number): { mercX: number; mercY: number } {
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const latRad = (clampedLat * Math.PI) / 180;
    const mercY = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2;
    const wrappedLon = (((lon + 180) % 360) + 360) % 360;
    const mercX = wrappedLon / 360;
    return { mercX, mercY };
}

function getLatLonFromMercator(mercX: number, mercY: number): LatLon {
    const wrappedMercX = ((mercX % 1) + 1) % 1;
    const lon = wrappedMercX * 360 - 180;
    const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * mercY)));
    return { lat: (latRad * 180) / Math.PI, lon };
}

function pointIsInProductBounds(params: FullRenderParameters, latLon: LatLon): boolean {
    const product = products[params.product];
    return product?.pointIsInBounds(latLon) ?? true;
}

function getProductCoverage(
    params: FullRenderParameters,
    coords: L.Coords,
    tileRes: number,
): TileCoverage {
    if (GLOBAL_PRODUCTS.has(params.product)) {
        return 'full';
    }

    const cacheKey = `${params.product}:${coords.z}:${coords.x}:${coords.y}:${tileRes}`;
    const cached = productCoverageCache.get(cacheKey);
    if (cached) {
        return cached;
    }

    const tilesPerSide = Math.pow(2, coords.z);
    const coarseCoverage = classifyCoarseProductCoverage(params, coords, tilesPerSide);
    const coverage =
        coarseCoverage === 'partial'
            ? createExactProductCoverage(params, coords, tileRes, tilesPerSide)
            : coarseCoverage;

    setCachedProductCoverage(cacheKey, coverage);
    return coverage;
}

function setCachedProductCoverage(cacheKey: string, coverage: TileCoverage): void {
    if (productCoverageCache.size >= PRODUCT_COVERAGE_CACHE_LIMIT) {
        const oldestKey = productCoverageCache.keys().next().value;
        if (oldestKey) {
            productCoverageCache.delete(oldestKey);
        }
    }

    productCoverageCache.set(cacheKey, coverage);
}

function tilePointIsInProductBounds(
    params: FullRenderParameters,
    coords: L.Coords,
    tilesPerSide: number,
    tileOffsetX: number,
    tileOffsetY: number,
): boolean {
    const mercX = (coords.x + tileOffsetX) / tilesPerSide;
    const mercY = (coords.y + tileOffsetY) / tilesPerSide;
    return pointIsInProductBounds(params, getLatLonFromMercator(mercX, mercY));
}

function classifyCoarseProductCoverage(
    params: FullRenderParameters,
    coords: L.Coords,
    tilesPerSide: number,
): 'full' | 'empty' | 'partial' {
    let inBoundsCount = 0;
    let sampleCount = 0;

    const sample = (tileOffsetX: number, tileOffsetY: number): void => {
        if (tilePointIsInProductBounds(params, coords, tilesPerSide, tileOffsetX, tileOffsetY)) {
            inBoundsCount++;
        }
        sampleCount++;
    };

    sample(0, 0);
    sample(1, 0);
    sample(0, 1);
    sample(1, 1);
    sample(0.5, 0.5);

    for (let gy = 0; gy < COVERAGE_GRID_SIZE; gy++) {
        const tileOffsetY = (gy + 0.5) / COVERAGE_GRID_SIZE;
        for (let gx = 0; gx < COVERAGE_GRID_SIZE; gx++) {
            sample((gx + 0.5) / COVERAGE_GRID_SIZE, tileOffsetY);
        }
    }

    if (inBoundsCount === sampleCount) {
        return 'full';
    }

    return inBoundsCount === 0 ? 'empty' : 'partial';
}

// 255 inside the product's bounds, 0 outside, so the shader reads it as a 0…1 texture.
function createExactProductCoverage(
    params: FullRenderParameters,
    coords: L.Coords,
    tileRes: number,
    tilesPerSide: number,
): TileCoverage {
    const mask = new Uint8Array(tileRes * tileRes);
    let inBoundsCount = 0;

    for (let py = 0; py < tileRes; py++) {
        const tileOffsetY = (py + 0.5) / tileRes;
        for (let px = 0; px < tileRes; px++) {
            const inBounds = tilePointIsInProductBounds(
                params,
                coords,
                tilesPerSide,
                (px + 0.5) / tileRes,
                tileOffsetY,
            );
            mask[py * tileRes + px] = inBounds ? 255 : 0;
            if (inBounds) {
                inBoundsCount++;
            }
        }
    }

    if (inBoundsCount === mask.length) {
        return 'full';
    }

    return inBoundsCount === 0 ? 'empty' : mask;
}
