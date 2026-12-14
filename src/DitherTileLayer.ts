import layerOrder from '@windy/layerOrder';
import { globalProducts } from '@windy/rootScope';
import products from '@windy/products';
import { makeTileLayerCache } from '@windy/tileHelpers';
import { tileLayerInterpolator } from '@windy/tileInterpolator';
import { PatternShader } from './patternShader';
import { passthroughParams, patternRanges, pickerParams, rangesKey } from './passthrough';
import type { PatternRenderParams } from './catalogue';
import type { NoDataRule, PatternRanges } from './passthrough';
import type { PatternTile } from './patternShader';
import type { DitherSets } from './thresholds';
import type {
    InterpolatorPossibleReturns,
    RGBNumValues,
} from '@windy/d.ts.files/interpolatorTypes.d';
import type { FullRenderParameters, LatLon } from '@windy/interfaces.d';
import type { Cache, ReadyTile } from '@windy/tileHelpers';

// makeTileLayerCache's result with its tile cache typed by `declarations/`: the devtools' typings
// refer to a `@leafletGl` module they don't provide.
type PassthroughCache = Omit<Cache<ReadyTile>, 'cache'> & { cache: L.TileCache<ReadyTile> };

// Each pattern's layer as Windy's tile preprocessor passes its values through, one texture per map
// tile. The caches follow the view and hold their data tiles in Windy's shared tile source, so a
// layer the map also shows is downloaded once.
interface PatternCaches {
    primary: PassthroughCache;
    secondary: PassthroughCache | null;
}

// leaflet-gl's methods for placing MapLibre layers into Windy's draw-order buckets (`layerOrder`).
// They are declared in @windycom/plugin-devtools' leaflet-gl typings, but not in the older copy of
// them in `declarations/`, which comes from the plugin template.
interface OrderedLayers {
    addMapLibreOrderedLayerToBucket(layer: L.CustomLayerInterface, bucketId: number): void;
    removeMapLibreOrderedLayer(layerId: string): void;
}

type TileCoverage = 'full' | 'empty' | Uint8Array;

const TILE_SIZE = 256;
const COVERAGE_GRID_SIZE = 8;
const PRODUCT_COVERAGE_CACHE_LIMIT = 1024;
// Between the land/sea mask and the basemap (see `layerOrder`). The mask hides the land under
// sea-only overlays (waves, currents) and the sea under land-only ones (soil moisture, fire
// danger), so the pattern goes above it to stay visible wherever its own layer has data, and below
// the basemap so that borders and labels stay readable. The particles end up under the pattern.
const PATTERN_BUCKET = (layerOrder.LANDMASK_SEAMASK + layerOrder.BASE_MAP) / 2;
const GLOBAL_PRODUCTS = new Set<string>(globalProducts);
const productCoverageCache = new Map<string, TileCoverage>();

export default class DitherTileLayer extends L.Layer {
    private readonly params: PatternRenderParams;
    private readonly noData: NoDataRule;
    // The value ranges the tiles are preprocessed with, for the layer's whole life.
    private readonly ranges: PatternRanges;
    private readonly shaderLayerId = `dither-pattern-${Math.random().toString(36).slice(2)}`;
    private sets: DitherSets;
    private shader: PatternShader | null = null;
    // Created when the layer is added and destroyed when it's removed, so a removed layer keeps no
    // downloads or textures alive.
    private caches: PatternCaches | null = null;
    patternOpacity = 1;
    readonly renderKey: string;

    constructor(
        renderKey: string,
        params: PatternRenderParams,
        noData: NoDataRule,
        sets: DitherSets,
    ) {
        super();
        this.renderKey = renderKey;
        this.params = params;
        this.noData = noData;
        this.sets = sets;
        this.ranges = patternRanges(sets);
    }

    onAdd(map: L.LeafletGlMap): this {
        this.caches = this.createCaches();
        map.maplibreMap.on('move', this.updateTiles);
        this.updateTiles();
        (map as L.LeafletGlMap & OrderedLayers).addMapLibreOrderedLayerToBucket(
            this.createShaderLayer(map),
            PATTERN_BUCKET,
        );
        return this;
    }

    onRemove(map: L.LeafletGlMap): this {
        (map as L.LeafletGlMap & OrderedLayers).removeMapLibreOrderedLayer(this.shaderLayerId);
        map.maplibreMap.off('move', this.updateTiles);
        if (this.caches) {
            cacheList(this.caches).forEach(cache => cache.destroy());
            this.caches = null;
        }
        return this;
    }

    // Whether the layer's tiles fit the value ranges of `sets`. Sets that don't fit need a new layer.
    fits(sets: DitherSets): boolean {
        return rangesKey(patternRanges(sets)) === rangesKey(this.ranges);
    }

    // Only for sets the layer fits.
    setSets(sets: DitherSets): void {
        this.sets = sets;
        this.shader?.setSets(sets);
        this.repaint();
    }

    setPatternOpacity(opacity: number): void {
        this.patternOpacity = opacity;
        this.repaint();
    }

    // Resolves once every tile in view has settled in every cache: true when any of them can be
    // drawn or lies outside the model's coverage, and false when none of them loaded (all
    // downloads failed, offline for example). Also false when the wait is aborted or the layer is
    // removed.
    waitForVisibleTiles(abort?: AbortSignal): Promise<boolean> {
        if (!this.caches || abort?.aborted) {
            return Promise.resolve(false);
        }

        const layer = this;
        const caches = this.caches;
        const tileCaches = cacheList(caches).map(({ cache }) => cache);
        return new Promise(resolve => {
            function finish(ready: boolean) {
                tileCaches.forEach(cache => cache.off('alltilesloaded', check));
                layer.off('remove', cancel);
                abort?.removeEventListener('abort', cancel);
                resolve(ready);
            }

            function cancel() {
                finish(false);
            }

            // A tile cache fires 'alltilesloaded' whenever its last pending tile settles.
            function check() {
                const settled = tileCaches.every(
                    cache => cache.requestedTilesCount > 0 && cache.pendingTilesCount === 0,
                );
                if (settled) {
                    finish(
                        layer
                            .tilesInView()
                            .some(
                                coords =>
                                    layer.coverageAt(coords) === 'empty' ||
                                    layer.drawableTile(caches, coords) !== null,
                            ),
                    );
                }
            }

            tileCaches.forEach(cache => cache.on('alltilesloaded', check));
            layer.on('remove', cancel);
            abort?.addEventListener('abort', cancel);
            check();
        });
    }

    // The decoded R, G and B at a point, as the overlay's createPickerHTML takes them, read by
    // Windy's interpolator from the data tiles this layer holds. Null where the layer has no data,
    // and when no data tile is loaded for the point before `abort`.
    async sampleAt({ lat, lon }: LatLon, abort: AbortController): Promise<RGBNumValues | null> {
        const { primary } = this.params;
        if (!pointIsInProductBounds(primary, { lat, lon })) {
            return null;
        }
        const { mercX, mercY } = getMercatorCoords(lat, lon);
        const values = await tileLayerInterpolator.sampleAtMercator(
            mercX,
            mercY,
            abort,
            pickerParams(primary, this.noData),
        );
        return isRGB(values) ? values : null;
    }

    private readonly repaint = () => this.leafletMap?.maplibreMap.triggerRepaint();

    private readonly updateTiles = () => {
        const map = this.leafletMap;
        if (!map || !this.caches) {
            return;
        }
        const zoom = tileZoom(map.getZoom());
        const bounds = map.getTileBounds(zoom);
        cacheList(this.caches).forEach(({ cache }) => cache.update(bounds, zoom));
    };

    // The map tiles the tile caches load for the current view, keyed like their own.
    private tilesInView(): L.Coords[] {
        const map = this.leafletMap;
        if (!map) {
            return [];
        }
        const zoom = tileZoom(map.getZoom());
        const { min, max } = map.getTileBounds(zoom);
        return range(min.y, max.y).flatMap(y =>
            range(min.x, max.x).map(x => L.wrappedCoords({ x, y, z: zoom })),
        );
    }

    private createCaches(): PatternCaches {
        const { primary, secondary } = this.params;
        const caches: PatternCaches = {
            primary: makeTileLayerCache(passthroughParams(primary, this.ranges.primary)),
            secondary:
                secondary &&
                makeTileLayerCache(passthroughParams(secondary, this.ranges.secondary)),
        };
        cacheList(caches).forEach(({ cache }) => cache.on('tileloaded', this.repaint));
        return caches;
    }

    private createShaderLayer(map: L.LeafletGlMap): L.CustomLayerInterface {
        return {
            id: this.shaderLayerId,
            type: 'custom',
            renderingMode: '2d',
            onAdd: (_maplibreMap, gl) => {
                this.shader = new PatternShader(gl, this.ranges);
                this.shader.setSets(this.sets);
            },
            render: (_gl, options) => {
                const caches = this.caches;
                if (!this.shader || !caches) {
                    return;
                }
                const zoom = Math.max(0, Math.floor(map.getZoom()));
                const pixels = map.getPixelBounds();
                // Pixel bounds use the animated map zoom; tile-cache bounds use an integer zoom.
                const tileSize = TILE_SIZE * Math.pow(2, map.getZoom() - zoom);
                const bounds = new L.Bounds(
                    new L.Point(
                        Math.floor(pixels.min.x / tileSize),
                        Math.floor(pixels.min.y / tileSize),
                    ),
                    new L.Point(
                        Math.floor(pixels.max.x / tileSize),
                        Math.floor(pixels.max.y / tileSize),
                    ),
                );
                const tiles = caches.primary.cache
                    .getOrderedTilePyramid(bounds, zoom, 4, 2)
                    .flatMap(coords => {
                        const data = this.drawableTile(caches, coords);
                        return data ? [{ coords, data }] : [];
                    });
                this.shader.render(
                    options.modelViewProjectionMatrix,
                    tiles,
                    this.patternOpacity,
                    map.getZoom(),
                );
            },
            onRemove: () => {
                this.shader?.destroy();
                this.shader = null;
            },
        };
    }

    // A map tile is drawn where its model has data and once every pattern's tile has loaded.
    private drawableTile(caches: PatternCaches, coords: L.Coords): PatternTile | null {
        const coverage = this.coverageAt(coords);
        const primary = caches.primary.cache.getData(coords);
        const secondary = caches.secondary?.cache.getData(coords);
        if (coverage === 'empty' || !primary?.valid || (caches.secondary && !secondary?.valid)) {
            return null;
        }
        return {
            primary: primary.tex.texture,
            secondary: secondary?.valid ? secondary.tex.texture : null,
            coverage: coverage === 'full' ? null : coverage,
        };
    }

    private coverageAt(coords: L.Coords): TileCoverage {
        return getProductCoverage(this.params.primary, coords, TILE_SIZE);
    }
}

// The interpolator returns R, G and B, or null, NaN or -1 when it has no value.
function isRGB(values: InterpolatorPossibleReturns): values is RGBNumValues {
    return Array.isArray(values);
}

function cacheList({ primary, secondary }: PatternCaches): PassthroughCache[] {
    return secondary ? [primary, secondary] : [primary];
}

// The zoom of the map tiles loaded at a map zoom: the one whose tiles come closest to their size on
// screen.
function tileZoom(mapZoom: number): number {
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
