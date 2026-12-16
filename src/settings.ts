import { isAccumulationDuration } from './accumulation';
import { MAX_THRESHOLDS, sortedUniqueByFrom } from './thresholds';
import type { CatalogueEntry, OverlayId } from './catalogue';
import type { LayerSource, LevelId, ProductId } from './layerSource';
import type { ColorStop, PatternSet, Threshold } from './thresholds';

// Numeric patterns store their whole threshold and colour stop lists; categorical ones store one
// density and one colour per category.
export interface PatternOverride {
    thresholds?: Threshold[];
    colorStops?: ColorStop[];
    densities?: number[];
    colors?: string[];
}

export interface SavedLayer {
    overlay: OverlayId;
    pattern?: PatternOverride;
    source?: LayerSource;
    accumulationHours?: number;
    // Whether the layer's gaps show the base map rather than the layers below; true when absent.
    hidesBelow?: boolean;
}

export interface StoredSettings {
    version: 2;
    stack: string[];
    idToLayer: Record<string, SavedLayer>;
    baseOverlay?: OverlayId;
    rememberStack: boolean;
    rememberBaseLayer: boolean;
}

export type EntryLookup = (
    overlay: string,
) => Pick<CatalogueEntry, 'defaults' | 'source' | 'providers' | 'accumulates'> | undefined;

export const SETTINGS_KEY = 'windy-plugin-second-layer-overlay:settings';

const DEFAULT_STACK = ['rain', 'clouds'] as const;
const LAYER_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

// A bad preference or layer does not invalidate the other stored fields.
export function parseSettings(
    raw: unknown,
    entryFor: EntryLookup,
    levels: ReadonlyArray<LevelId>,
    isBaseOverlay: (overlay: string) => boolean,
    fallbackOverlay?: OverlayId,
): StoredSettings {
    const defaults = Object.fromEntries(
        defaultStack(entryFor, fallbackOverlay).map(overlay => [overlay, { overlay }]),
    );
    const preferences = { rememberStack: true, rememberBaseLayer: true };
    if (!isRecord(raw) || raw.version !== 2) {
        if (raw !== null) {
            warn('settings', raw);
        }
        return { version: 2, idToLayer: defaults, stack: Object.keys(defaults), ...preferences };
    }

    const { stack, idToLayer } = readStack(raw, defaults, entryFor, levels);
    const booleanField = (key: string) =>
        field(raw, key, 'settings', value => (typeof value === 'boolean' ? value : undefined)) ??
        true;
    return definedOnly({
        version: 2,
        stack,
        idToLayer,
        baseOverlay: field(raw, 'baseOverlay', 'settings', value =>
            typeof value === 'string' && isBaseOverlay(value) ? (value as OverlayId) : undefined,
        ),
        rememberStack: booleanField('rememberStack'),
        rememberBaseLayer: booleanField('rememberBaseLayer'),
    });
}

export function startupLayers(
    settings: StoredSettings,
    fallbackOverlay?: OverlayId,
): { stack: string[]; baseOverlay?: OverlayId } {
    return {
        stack: settings.rememberStack
            ? settings.stack
            : defaultStack(overlay => Object.hasOwn(settings.idToLayer, overlay), fallbackOverlay),
        baseOverlay: settings.rememberBaseLayer ? settings.baseOverlay : undefined,
    };
}

// A removed layer can be added back with its settings. Multiple active copies each own their edits.
export function withAddedLayer(settings: StoredSettings, overlay: OverlayId): StoredSettings {
    const { stack, idToLayer } = settings;
    const savedId = Object.keys(idToLayer).find(
        candidate => idToLayer[candidate].overlay === overlay && !stack.includes(candidate),
    );
    if (savedId) {
        return { ...settings, stack: [...stack, savedId] };
    }

    let id: string = overlay;
    for (let copy = 2; Object.hasOwn(idToLayer, id); copy++) {
        id = `${overlay}-${copy}`;
    }
    return {
        ...settings,
        stack: [...stack, id],
        idToLayer: { ...idToLayer, [id]: { overlay } },
    };
}

// The layer ends up at `index` of the new stack, with the other layers keeping their order.
export function withMovedLayer(
    settings: StoredSettings,
    id: string,
    index: number,
): StoredSettings {
    if (!settings.stack.includes(id)) {
        return settings;
    }
    const others = settings.stack.filter(layerId => layerId !== id);
    return { ...settings, stack: [...others.slice(0, index), id, ...others.slice(index)] };
}

export function withLayer(
    settings: StoredSettings,
    id: string,
    patch: Partial<Omit<SavedLayer, 'overlay'>>,
): StoredSettings {
    return {
        ...settings,
        idToLayer: {
            ...settings.idToLayer,
            [id]: definedOnly({ ...settings.idToLayer[id], ...patch }),
        },
    };
}

export function resolvePattern(
    entry: Pick<CatalogueEntry, 'defaults' | 'source'>,
    override: PatternOverride | undefined,
): PatternSet {
    const { defaults, source } = entry;
    const { colorTransition } = defaults;
    if ('categories' in source) {
        return {
            thresholds: defaults.thresholds.map(({ from, density }, index) => ({
                from,
                density: override?.densities?.[index] ?? density,
            })),
            colorStops: defaults.colorStops.map(({ from, color }, index) => ({
                from,
                color: override?.colors?.[index] ?? color,
            })),
            colorTransition,
        };
    }
    const thresholds = override?.thresholds ?? defaults.thresholds;
    const colorStops = override?.colorStops ?? defaults.colorStops;
    return {
        thresholds: sortedUniqueByFrom(thresholds).map(threshold => ({ ...threshold })),
        colorStops: sortedUniqueByFrom(colorStops).map(stop => ({ ...stop })),
        colorTransition,
    };
}

function readStack(
    raw: Record<string, unknown>,
    defaults: StoredSettings['idToLayer'],
    entryFor: EntryLookup,
    levels: ReadonlyArray<LevelId>,
): Pick<StoredSettings, 'stack' | 'idToLayer'> {
    const savedLayers = field(raw, 'idToLayer', 'settings', value =>
        isRecord(value) ? value : undefined,
    );
    const idToLayer = { ...defaults };
    for (const [id, value] of Object.entries(savedLayers ?? {})) {
        const layer =
            LAYER_ID_PATTERN.test(id) && isRecord(value)
                ? parseLayer(value, `settings.idToLayer.${id}`, entryFor, levels)
                : undefined;
        if (layer && (!Object.hasOwn(defaults, id) || layer.overlay === id)) {
            idToLayer[id] = layer;
        } else {
            warn(`settings.idToLayer.${id}`, value);
        }
    }

    const stack = field(raw, 'stack', 'settings', value => {
        if (!Array.isArray(value)) {
            return undefined;
        }
        const ids = value.filter(
            (id): id is string => typeof id === 'string' && Object.hasOwn(idToLayer, id),
        );
        return value.length === 0 || ids.length > 0 ? [...new Set(ids)] : undefined;
    });
    return { stack: stack ?? Object.keys(defaults), idToLayer };
}

function defaultStack(
    available: (overlay: OverlayId) => unknown,
    fallback?: OverlayId,
): OverlayId[] {
    const stack: OverlayId[] = DEFAULT_STACK.filter(overlay => available(overlay));
    return stack.length || !fallback ? stack : [fallback];
}

function parseLayer(
    raw: Record<string, unknown>,
    path: string,
    entryFor: EntryLookup,
    levels: ReadonlyArray<LevelId>,
): SavedLayer | undefined {
    const { overlay } = raw;
    const entry = typeof overlay === 'string' ? entryFor(overlay) : undefined;
    if (!entry) {
        return undefined;
    }
    return definedOnly({
        overlay: overlay as OverlayId,
        pattern: nonEmpty(
            field(raw, 'pattern', path, (value, at) =>
                isRecord(value) ? parsePatternOverride(value, entry, at) : undefined,
            ),
        ),
        source: field(raw, 'source', path, value => parseSource(value, entry.providers, levels)),
        accumulationHours: field(raw, 'accumulationHours', path, value =>
            entry.accumulates && isAccumulationDuration(value) ? value : undefined,
        ),
        hidesBelow: field(raw, 'hidesBelow', path, value =>
            typeof value === 'boolean' ? value : undefined,
        ),
    });
}

function parseSource(
    value: unknown,
    providers: ReadonlyArray<ProductId>,
    levels: ReadonlyArray<LevelId>,
): LayerSource | undefined {
    if (!isRecord(value)) {
        return undefined;
    }
    const product = providers.find(provider => provider === value.product);
    const level = levels.find(candidate => candidate === value.level);
    return product && level ? { product, level } : undefined;
}

function parsePatternOverride(
    raw: Record<string, unknown>,
    entry: NonNullable<ReturnType<EntryLookup>>,
    path: string,
): PatternOverride {
    const categoryCount = 'categories' in entry.source ? entry.source.categories.length : undefined;
    const thresholds = field(raw, 'thresholds', path, value =>
        categoryCount === undefined && isThresholdList(value)
            ? value.map(({ from, density }) => ({ from, density }))
            : undefined,
    );
    const colorStops = field(raw, 'colorStops', path, value =>
        categoryCount === undefined && isColorStopList(value)
            ? value.map(({ from, color }) => ({ from, color }))
            : undefined,
    );
    const colors = field(raw, 'colors', path, value =>
        categoryCount !== undefined && isColorList(value, categoryCount) ? [...value] : undefined,
    );
    // Earlier versions stored one colour for the whole pattern.
    const singleColor = field(raw, 'color', path, value => (isColor(value) ? value : undefined));
    const lowest = (thresholds ?? entry.defaults.thresholds)[0]?.from ?? 0;
    return definedOnly({
        thresholds,
        colorStops:
            colorStops ??
            (singleColor && categoryCount === undefined
                ? [{ from: lowest, color: singleColor }]
                : undefined),
        densities: field(raw, 'densities', path, value =>
            categoryCount !== undefined && isDensityList(value, categoryCount)
                ? [...value]
                : undefined,
        ),
        colors:
            colors ??
            (singleColor && categoryCount !== undefined
                ? Array.from({ length: categoryCount }, () => singleColor)
                : undefined),
    });
}

// Parses one field if it is present; absent fields stay absent without a warning.
function field<T>(
    raw: Record<string, unknown>,
    key: string,
    path: string,
    parse: (value: unknown, at: string) => T | undefined,
): T | undefined {
    const value = raw[key];
    if (value === undefined) {
        return undefined;
    }
    const at = `${path}.${key}`;
    const parsed = parse(value, at);
    if (parsed === undefined) {
        warn(at, value);
    }
    return parsed;
}

// A pattern without thresholds draws nothing, which a cleared pattern means to.
function isThresholdList(value: unknown): value is Threshold[] {
    return (
        Array.isArray(value) &&
        value.length <= MAX_THRESHOLDS &&
        value.every(t => isRecord(t) && isFiniteNumber(t.from) && isDensity(t.density))
    );
}

function isColorStopList(value: unknown): value is ColorStop[] {
    return (
        Array.isArray(value) &&
        value.length >= 1 &&
        value.length <= MAX_THRESHOLDS &&
        value.every(stop => isRecord(stop) && isFiniteNumber(stop.from) && isColor(stop.color))
    );
}

function isColorList(value: unknown, count: number): value is string[] {
    return Array.isArray(value) && value.length === count && value.every(isColor);
}

function isColor(value: unknown): value is string {
    return typeof value === 'string' && COLOR_PATTERN.test(value);
}

function isDensityList(value: unknown, count: number): value is number[] {
    return Array.isArray(value) && value.length === count && value.every(isDensity);
}

function isDensity(value: unknown): value is number {
    return isFiniteNumber(value) && value >= 0 && value <= 1;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// An empty override changes nothing. Any fields it had were invalid and have been warned about.
function nonEmpty<T extends object>(value: T | undefined): T | undefined {
    return value && Object.keys(value).length > 0 ? value : undefined;
}

function definedOnly<T extends object>(value: T): T {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function warn(path: string, value: unknown): void {
    console.warn(`Second Layer Overlay: ignoring invalid stored ${path}`, value);
}
