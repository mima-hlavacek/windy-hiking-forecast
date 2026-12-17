import layerOrder from '@windy/layerOrder';
import { layerOrder as mapLayerOrder } from '@windy/map';
import { resolveRenderParams } from './catalogue';
import DitherTileSource, { tileZoom } from './DitherTileSource';
import { passthroughRange } from './passthrough';
import { PatternShader } from './patternShader';
import type { WeatherParameters } from '@windy/interfaces.d';
import type { CatalogueEntry } from './catalogue';
import type { ForecastSource } from './layerSource';
import type { PatternSet } from './thresholds';

interface OrderedLayers {
    addMapLibreOrderedLayerToBucket(layer: L.CustomLayerInterface, bucketId: number): void;
    removeMapLibreOrderedLayer(layerId: string): void;
}

interface LoadingSource {
    source: DitherTileSource;
    abort: AbortController;
    ready: Promise<boolean>;
}

interface LayerSlot {
    revision: number;
    hidesBelow: boolean;
    visible?: DitherTileSource;
    loading?: LoadingSource;
}

export type LayerNotice =
    | 'Not available for this time'
    | 'Accumulation window unavailable at this time'
    | 'Could not load this layer';

// Clients before 52 keep the draw-order buckets in `@windy/map`, 52 in a module of its own.
const { LANDMASK_SEAMASK, BASE_MAP } = layerOrder ?? mapLayerOrder;

// Above the land/sea mask so a pattern can show wherever it has data, below the basemap labels.
const PATTERN_BUCKET = (LANDMASK_SEAMASK + BASE_MAP) / 2;

// Every other layer of the stack, counted from the top, fills the dither matrix from its other
// end (see `fillRank`). The legends follow the same rule.
export function fillsFromTop(stackIndex: number): boolean {
    return stackIndex % 2 === 1;
}

export default class DitherStackLayer extends L.Layer {
    private readonly shaderLayerId = `dither-stack-${Math.random().toString(36).slice(2)}`;
    private idToSlot = new Map<string, LayerSlot>();

    onAdd(map: L.LeafletGlMap): this {
        (map as L.LeafletGlMap & OrderedLayers).addMapLibreOrderedLayerToBucket(
            this.createShaderLayer(map),
            PATTERN_BUCKET,
        );
        map.maplibreMap.on('move', this.updateTiles);
        return this;
    }

    onRemove(map: L.LeafletGlMap): this {
        map.maplibreMap.off('move', this.updateTiles);
        this.setOrder([]);
        (map as L.LeafletGlMap & OrderedLayers).removeMapLibreOrderedLayer(this.shaderLayerId);
        return this;
    }

    setOrder(ids: ReadonlyArray<string>): void {
        const previous = this.idToSlot;
        this.idToSlot = new Map(
            ids.map(id => [id, previous.get(id) ?? { revision: 0, hidesBelow: true }]),
        );
        for (const [id, slot] of previous) {
            if (!this.idToSlot.has(id)) {
                clearSlot(slot);
            }
        }
        this.repaint();
    }

    visibleSource(id: string): DitherTileSource | undefined {
        return this.idToSlot.get(id)?.visible;
    }

    // Undefined means a newer request owns this slot. A source swap waits for tiles so a
    // timeline step or an edit doesn't flash, and a failure only hides the affected entry.
    async sync(
        id: string,
        entry: CatalogueEntry,
        source: ForecastSource,
        pattern: PatternSet,
        hidesBelow: boolean,
        base: WeatherParameters,
        timestamp: number,
    ): Promise<LayerNotice | null | undefined> {
        const map = this.leafletMap;
        const slot = this.idToSlot.get(id);
        if (!map || !slot) {
            return undefined;
        }
        if (slot.hidesBelow !== hidesBelow) {
            slot.hidesBelow = hidesBelow;
            this.repaint();
        }
        const revision = ++slot.revision;
        const isCurrent = () => this.idToSlot.get(id) === slot && slot.revision === revision;
        try {
            const params = await resolveRenderParams(entry, base, source, timestamp);
            if (!isCurrent()) {
                return undefined;
            }
            if (!params) {
                clearSlot(slot);
                this.repaint();
                return entry.accumulates
                    ? 'Accumulation window unavailable at this time'
                    : 'Not available for this time';
            }

            const renderKey = [
                entry.overlay,
                params.fullPath,
                source.product,
                source.level,
                ...passthroughRange(pattern),
            ].join('|');
            if (slot.visible?.renderKey === renderKey) {
                clearLoading(slot);
                slot.visible.pattern = pattern;
                this.repaint();
                return null;
            }

            if (slot.loading?.source.renderKey !== renderKey) {
                clearLoading(slot);
                const candidate = new DitherTileSource(
                    renderKey,
                    params,
                    entry.noData,
                    source,
                    pattern,
                    this.repaint,
                );
                const abort = new AbortController();
                const zoom = () => tileZoom(map.getZoom());
                const bounds = () => map.getTileBounds(zoom());
                slot.loading = {
                    source: candidate,
                    abort,
                    ready: candidate.waitForVisibleTiles(bounds, zoom, abort.signal),
                };
                candidate.update(bounds(), zoom());
            }

            const loading = slot.loading;
            loading.source.pattern = pattern;
            const ready = await loading.ready;
            if (!isCurrent()) {
                return undefined;
            }
            if (ready) {
                slot.visible?.destroy();
                slot.visible = loading.source;
                slot.loading = undefined;
                this.repaint();
                return null;
            }
            clearSlot(slot);
        } catch (error) {
            if (!isCurrent()) {
                return undefined;
            }
            clearSlot(slot);
            console.error(`Second Layer Overlay: ${entry.name} setup failed`, error);
        }
        this.repaint();
        return 'Could not load this layer';
    }

    private readonly repaint = () => this.leafletMap?.maplibreMap.triggerRepaint();

    private readonly updateTiles = () => {
        const map = this.leafletMap;
        if (!map) {
            return;
        }
        const zoom = tileZoom(map.getZoom());
        const bounds = map.getTileBounds(zoom);
        for (const { visible, loading } of this.idToSlot.values()) {
            visible?.update(bounds, zoom);
            loading?.source.update(bounds, zoom);
        }
    };

    private createShaderLayer(map: L.LeafletGlMap): L.CustomLayerInterface {
        let shader: PatternShader | undefined;
        return {
            id: this.shaderLayerId,
            type: 'custom',
            renderingMode: '2d',
            onAdd: (_maplibreMap, gl) => {
                shader = new PatternShader(gl);
            },
            prerender: (_gl, { modelViewProjectionMatrix }) => {
                const mapZoom = map.getZoom();
                const zoom = tileZoom(mapZoom);
                const bounds = map.getTileBounds(zoom);
                // Parity counts every layer of the stack, so a layer's cells don't change while
                // another one is unavailable.
                const layers = Array.from(this.idToSlot.values()).flatMap(
                    ({ visible, hidesBelow }, index) =>
                        visible
                            ? [
                                  {
                                      pattern: visible.pattern,
                                      valueRange: visible.valueRange,
                                      hidesBelow,
                                      fillsFromTop: fillsFromTop(index),
                                      tiles: visible.tilesAt(bounds, zoom),
                                  },
                              ]
                            : [],
                );
                shader?.prepare(modelViewProjectionMatrix, layers, mapZoom);
            },
            render: () => shader?.render(),
            onRemove: () => shader?.destroy(),
        };
    }
}

function clearSlot(slot: LayerSlot): void {
    clearLoading(slot);
    slot.visible?.destroy();
    slot.visible = undefined;
}

function clearLoading(slot: LayerSlot): void {
    slot.loading?.abort.abort();
    slot.loading?.source.destroy();
    slot.loading = undefined;
}
