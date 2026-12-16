import colors from '@windy/colors';
import layers from '@windy/layers';
import { getAvailableLevels } from '@windy/levelUtils';
import metrics from '@windy/metrics';
import { getProduct, overlay2product } from '@windy/models';
import overlays from '@windy/overlays';
import products from '@windy/products';
import { createFullRenderingParams } from '@windy/renderUtils';
import { levelsData, overlays as menuOrder } from '@windy/rootScope';
import { t } from '@windy/trans';
import { accumulationDurationLabel, accumulationStart } from './accumulation';
import { categoryBounds } from './categoryBounds';
import { effectiveLevel, forecastTime, modelOptions } from './layerSource';
import { noDataRuleOf } from './passthrough';
import { windyColorScale } from './scaleColors';
import {
    CLOUD_THRESHOLDS,
    DEFAULT_COLOR,
    DEFAULT_RAIN_COLOR,
    RAIN_THRESHOLDS,
    categoryThresholds,
    legendThresholds,
    metricIsInvertible,
} from './thresholds';
import type { Calendar } from '@windy/Calendar';
import type { Color, ColorIdent } from '@windy/Color';
import type { Layer, Layers } from '@windy/Layer';
import type { Metric } from '@windy/Metric';
import type { Renderers } from '@windy/Renderer';
import type { Product } from '@windy/Product';
import type { MetricIdent } from '@windy/d.ts.files/Metric.d';
import type { DiscreteLegend, Legend } from '@windy/d.ts.files/legends.d';
import type { FullRenderParameters, WeatherParameters } from '@windy/interfaces.d';
import type { ColorGradient, LoadedTranslations } from '@windy/types';
import type { SearchRange } from './categoryBounds';
import type { ForecastSource, LayerSource, LevelId, ProductId, ValueTime } from './layerSource';
import type { NoDataRule } from './passthrough';
import type { ColorScale } from './scaleColors';
import type { PatternSet, Threshold } from './thresholds';

export type OverlayId = keyof typeof overlays;

// A categorical layer's category applies to values above `bound`.
export interface Category {
    key: keyof LoadedTranslations;
    bound: number;
}

export type PatternSource = { metric: Metric } | { categories: Category[] };

export interface CatalogueEntry {
    overlay: OverlayId;
    layer: Layers;
    name: string;
    noData: NoDataRule;
    source: PatternSource;
    defaults: PatternSet;
    // Windy's colour scale over the same values, null where the overlay has none.
    colorScale: ColorScale | null;
    providers: ReadonlyArray<ProductId>;
    hasLevels: boolean;
    accumulates: boolean;
    valueTime: ValueTime;
}

type PatternDefinition = Pick<CatalogueEntry, 'source' | 'defaults' | 'colorScale'>;

type AnyOverlay = (typeof overlays)[OverlayId];

// Overlays whose metric isn't in the channel the pattern reads. `ccl` would pass as a scalar layer,
// but its green channel is a cloud-type category drawn as hatching (see the `CCL` shader define),
// and the meaning of its red channel is unverified. `ptype` would pass as a categorical layer, but
// its red channel holds a log-encoded amount (the `LOG` shader define), and its green channel the
// precipitation type, sampled at the nearest value (its `interpolateNearestG`).
const EXCLUDED_OVERLAYS: ReadonlyArray<OverlayId> = ['ccl', 'ptype'];

// Overlays whose values describe the period ending at their forecast step: rain totals (Windy's
// picker labels them "(3h)"), maximum gusts and lightning density. Cloud cover uses the same step
// as rain so they align over radar and satellite too.
const PERIOD_END_OVERLAYS: ReadonlyArray<OverlayId> = ['rain', 'clouds', 'gust', 'thunder'];

// Renderers that draw Windy's standard data tiles, with how they select a forecast step.
// Accumulation tiles start at the selected step and also need a window duration.
const TILE_RENDERER_VALUE_TIMES = {
    tileLayer: 'instant',
    accumulations: 'instant',
    fireDanger: 'instant',
    daySwitcher: 'periodStart',
    noUserControl: 'timeless',
} as const satisfies Partial<Record<Renderers, ValueTime>>;

type TileRenderer = keyof typeof TILE_RENDERER_VALUE_TIMES;

// An overlay's layer that holds its values, and the renderer Windy draws it with.
interface DataLayer {
    layer: Layers;
    renderer: TileRenderer;
}

// Windy's clouds overlay names rain as its metric, but its passthrough value is cloud cover.
// The separate rain tiles expose the same 3-hour rain amount as a passthrough value of their own.
// Neither overlay's own colour scale fits that value, so each names the scale that does.
const BUILT_IN_PATTERNS: Partial<
    Record<
        OverlayId,
        {
            metric: MetricIdent;
            thresholds: ReadonlyArray<Threshold>;
            color: string;
            colorScale: ColorIdent;
        }
    >
> = {
    clouds: {
        metric: 'clouds',
        thresholds: CLOUD_THRESHOLDS,
        color: DEFAULT_COLOR,
        colorScale: 'clouds',
    },
    rain: {
        metric: 'rain',
        thresholds: RAIN_THRESHOLDS,
        color: DEFAULT_RAIN_COLOR,
        colorScale: 'rain',
    },
};

const MIN_LEGEND_LINES = 2;

// The overlays that can be dithered, in Windy's menu order.
export function buildCatalogue(): CatalogueEntry[] {
    return menuOrder.flatMap(id => {
        const entry = catalogueEntry(id);
        return entry ? [entry] : [];
    });
}

// `redrawFinished` may deliver the base tile layer's FullRenderParameters. Only the weather
// parameters are passed on, so that the base layer's own render fields (`sea`,
// `interpolateNearestG`) don't reach the dithered layer's.
export function toWeatherParams(params: WeatherParameters): WeatherParameters {
    const { acRange, levelsRange, isolinesType, isolinesOn, level, overlay, product } = params;
    return { acRange, levelsRange, isolinesType, isolinesOn, level, overlay, product };
}

// The model and level the dithered layer is drawn from. Locked (no override), they follow the base
// layer: its level, and the model Windy itself picks for this overlay, because the base model may
// not offer it (waves and air quality have their own models). Either way the level goes through
// `effectiveLevel`, so a model or overlay without the level falls back to the surface.
export function effectiveSource(
    entry: CatalogueEntry,
    base: WeatherParameters,
    override?: LayerSource,
): LayerSource {
    const requested = override ?? {
        product: getProduct(entry.overlay, base.product),
        level: baseSource(base).level,
    };
    const available: LevelId[] = getAvailableLevels(entry.overlay, requested.product);
    return {
        product: requested.product,
        level: effectiveLevel(available, requested.level, entry.hasLevels),
    };
}

// The model and level the base overlay is drawn from. An overlay without levels is drawn at the
// surface, whatever the store's level: under the turbulence and icing overlays the store keeps the
// level chosen before, which those overlays don't use.
export function baseSource({
    overlay,
    product,
    level,
    acRange,
}: WeatherParameters): ForecastSource {
    const definition = overlays[overlay as OverlayId];
    return {
        product,
        level: definition.hasMoreLevels ? level : 'surface',
        accumulationHours: definition.isAccu ? Math.floor(acRange) : undefined,
    };
}

// The model and level of the wind that a particle layer shows: the layer's own `product` and
// `levels` override the store's (ECMWF at the surface, for the air-quality and fire-danger overlays
// among others). Otherwise the store's apply, including a level the base overlay doesn't use
// (turbulence, icing).
export function particleSource(
    particleLayer: Layers,
    { product, level }: WeatherParameters,
): LayerSource {
    const { product: pinnedProduct, levels } = layers[particleLayer];
    return {
        product: pinnedProduct ?? product,
        level: levels && !levels.includes(level) ? levels[0] : level,
    };
}

// Null when the model cannot supply the requested step or the full accumulation window.
export async function resolveRenderParams(
    entry: CatalogueEntry,
    base: WeatherParameters,
    source: ForecastSource,
    timestamp: number,
): Promise<FullRenderParameters | null> {
    const { accumulationHours } = source;
    const [calendar, baseCalendar] = await Promise.all([
        calendarOf(source.product),
        accumulationHours === undefined ? calendarOf(base.product) : undefined,
    ]);
    if (!calendar) {
        return null;
    }
    const time =
        accumulationHours === undefined
            ? forecastTime(
                  calendar.timestamps,
                  timestamp,
                  baseCalendar?.timestamps ?? null,
                  entry.valueTime,
              )
            : accumulationStart(calendar, timestamp, accumulationHours);
    if (time === null) {
        return null;
    }
    // The weather parameters name the dithered overlay, model and level, which select the data
    // its tiles are loaded from.
    const weather = {
        ...toWeatherParams(base),
        acRange: accumulationHours ?? base.acRange,
        overlay: entry.overlay,
        product: source.product,
        level: source.level,
    };
    return createFullRenderingParams(entry.layer, weather, time);
}

// The models offered for the entry, like Windy's model switch: those visible in the current view
// (`visibleProducts`), plus the selected one, by name.
export function modelChoices(
    entry: CatalogueEntry,
    selected: ProductId,
    visible: ReadonlyArray<ProductId>,
): ProductId[] {
    return modelOptions(entry.providers, visible, selected, modelLabel);
}

export function levelChoices(entry: CatalogueEntry, product: ProductId): LevelId[] {
    return getAvailableLevels(entry.overlay, product);
}

// As in Windy's model switch, e.g. "ECMWF 9km".
export function modelLabel(product: ProductId): string {
    const { modelName, modelResolution }: Product = products[product];
    return modelResolution ? `${modelName} ${modelResolution}km` : modelName;
}

// As in Windy's level selector, e.g. "850hPa 1500m 5000ft".
export function levelLabel(level: LevelId): string {
    return level === 'surface' ? t.SFC : `${levelsData[level][0]} ${levelsData[level][1]}`;
}

export function shortLevelLabel(level: LevelId): string {
    return level === 'surface' ? t.SFC : levelsData[level][0];
}

// Picker rows always name the accumulation duration and include a model or level that differs
// from the base layer's.
export function sourceSuffix(source: ForecastSource, base: ForecastSource): string {
    const model = source.product === base.product ? [] : [products[source.product].modelName];
    const level = source.level === base.level ? [] : [shortLevelLabel(source.level)];
    const duration =
        source.accumulationHours === undefined
            ? []
            : [accumulationDurationLabel(source.accumulationHours)];
    return [...model, ...level, ...duration].map(part => ` · ${part}`).join('');
}

function catalogueEntry(id: OverlayId): CatalogueEntry | null {
    const overlay = overlays[id];
    const dataLayer = singleTileLayer(overlay.layers ?? []);
    if (!isRealEntry(id, overlay) || EXCLUDED_OVERLAYS.includes(id) || !dataLayer) {
        return null;
    }
    const { layer, renderer } = dataLayer;
    const patterns = overlayPatterns(id, overlay);
    if (!patterns) {
        return null;
    }
    const defines = layers[layer].renderParams?.shaderDefines ?? [];
    return {
        overlay: id,
        layer,
        name: entryName(id, overlay),
        noData: noDataRuleOf(defines),
        ...patterns,
        providers: overlay2product[id] ?? [],
        hasLevels: overlay.hasMoreLevels ?? false,
        accumulates: renderer === 'accumulations',
        valueTime: PERIOD_END_OVERLAYS.includes(id)
            ? 'periodEnd'
            : TILE_RENDERER_VALUE_TIMES[renderer],
    };
}

// Overlays named like others, such as the extreme forecast's temperature, carry a `fullname`, as
// in Windy's colour editor. Windy builds it before the user's language loads, so it stays English.
function entryName(id: OverlayId, overlay: AnyOverlay): string {
    if (overlay.fullname) {
        return overlay.fullname;
    }
    const name = overlay.getName(id === 'rain');
    const variantName =
        overlay.trans === 'INTERSUCHO_DFM' ? overlay.getName(true) : overlay.shortname;
    return variantName && variantName !== name ? `${name} ${variantName}` : name;
}

// Aliases such as `swell` (of `swell1`) carry another overlay's ident.
function isRealEntry(id: OverlayId, overlay: AnyOverlay): boolean {
    return overlay.ident === id;
}

// The overlay's data layer, if it is drawn by one of the renderers in TILE_RENDERER_VALUE_TIMES
// and every other layer only adds particles. A layer missing from Windy's definitions is neither,
// so it leaves the overlay out instead of breaking the whole catalogue.
function singleTileLayer(layerIds: ReadonlyArray<Layers>): DataLayer | null {
    const rendererOf = (id: Layers) => (layers[id] as Layer | undefined)?.renderer;
    const dataLayers = layerIds.flatMap(layer => {
        const renderer = rendererOf(layer);
        return renderer && isTileRenderer(renderer) ? [{ layer, renderer }] : [];
    });
    const othersAreParticles = layerIds.every(
        id => rendererOf(id) === 'particles' || dataLayers.some(({ layer }) => layer === id),
    );
    return dataLayers.length === 1 && othersAreParticles ? dataLayers[0] : null;
}

function isTileRenderer(renderer: Renderers): renderer is TileRenderer {
    return Object.hasOwn(TILE_RENDERER_VALUE_TIMES, renderer);
}

function overlayPatterns(id: OverlayId, overlay: AnyOverlay): PatternDefinition | null {
    const builtIn = BUILT_IN_PATTERNS[id];
    if (builtIn) {
        const builtInMetric = metrics[builtIn.metric];
        return metricIsInvertible(builtInMetric)
            ? {
                  source: { metric: builtInMetric },
                  defaults: singleColorPattern(builtIn.thresholds, builtIn.color),
                  colorScale: windyColorScale(colors[builtIn.colorScale]),
              }
            : null;
    }
    // Undefined at runtime for overlays without values (hurricanes, heatmaps, …).
    const metric = overlay.overlayMetric as Metric | undefined;
    const legend: Legend | DiscreteLegend | undefined = overlay.alternativeLegend ?? metric?.legend;
    if (!metric || !legend) {
        return null;
    }
    const pattern = legend.isDiscrete
        ? categoricalPattern(id, overlay, metric, legend)
        : scalarPattern(metric, legend);
    // Undefined at runtime for overlays without a colour scale.
    const overlayColor = overlay.overlayColor as Color | undefined;
    return (
        pattern && { ...pattern, colorScale: overlayColor ? windyColorScale(overlayColor) : null }
    );
}

// Discrete legends name their categories but carry no values, so each category's bound is found
// where the metric's `convertValue` starts naming it, across the overlay's default colour gradient.
function categoricalPattern(
    id: OverlayId,
    overlay: AnyOverlay,
    metric: Metric,
    legend: DiscreteLegend,
): Omit<PatternDefinition, 'colorScale'> | null {
    const keys = legend.labels.map(([key]) => key);
    const range = gradientRange(overlay.overlayColor?.defaultColorGradient ?? []);
    const bounds =
        range &&
        categoryBounds(
            value => metric.convertValue(value),
            keys.map(key => t[key]),
            range,
        );
    if (!bounds) {
        console.warn(`Second Layer Overlay: leaving out ${id}, its category bounds weren't found`);
        return null;
    }
    const categories = keys.map((key, i) => ({ key, bound: bounds[i] }));
    return {
        source: { categories },
        defaults: {
            thresholds: categoryThresholds(bounds),
            colorStops: bounds.map(from => ({ from, color: DEFAULT_COLOR })),
            colorTransition: 'step',
        },
    };
}

function scalarPattern(
    metric: Metric,
    legend: Legend,
): Omit<PatternDefinition, 'colorScale'> | null {
    if (legend.lines.length < MIN_LEGEND_LINES || !metricIsInvertible(metric)) {
        return null;
    }
    // The base-value column: the per-unit label columns aren't always numbers (`1.5k`, `FL150`).
    return {
        source: { metric },
        defaults: singleColorPattern(
            legendThresholds(legend.lines.map(line => line[0])),
            DEFAULT_COLOR,
        ),
    };
}

// The single stop sits at the lowest threshold, so it doesn't widen the value range on its own.
function singleColorPattern(thresholds: ReadonlyArray<Threshold>, color: string): PatternSet {
    return {
        thresholds: thresholds.map(threshold => ({ ...threshold })),
        colorStops: [{ from: thresholds[0]?.from ?? 0, color }],
        colorTransition: 'blend',
    };
}

function gradientRange(gradient: ColorGradient): SearchRange | null {
    const values = gradient.map(([value]) => value);
    return values.length > 0 ? { min: Math.min(...values), max: Math.max(...values) } : null;
}

// Radar and satellite have no forecast calendar.
async function calendarOf(product: ProductId): Promise<Calendar | undefined> {
    return products[product].getCalendar();
}
