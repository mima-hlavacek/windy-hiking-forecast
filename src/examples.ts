import { scaleColorStops } from './scaleColors';
import { cellsToDensity } from './thresholds';
import type { CatalogueEntry, OverlayId } from './catalogue';
import type { PatternOverride, SavedLayer, StoredSettings } from './settings';

// A layer of an example, from the top of the stack down.
export interface ExampleLayer {
    overlay: OverlayId;
    // One pattern over every value, in cells of 64. The layer's default thresholds when absent.
    singlePatternCells?: number;
    // Colours from Windy's colour scale for the layer, the user's custom one if set.
    windyPalette?: boolean;
    // Whether the pattern's gaps show the layers below rather than the base map.
    showsLayersBelow?: boolean;
}

// A configuration the help dialog applies with one click, which documents the plugin by example.
export interface StackExample {
    id: string;
    name: string;
    description: string;
    // A string rather than an OverlayId: the plugin types predate some of Windy's overlays, such
    // as the flight tracker, so availability is checked at runtime.
    baseOverlay: string;
    layers: ReadonlyArray<ExampleLayer>;
}

export const STACK_EXAMPLES: ReadonlyArray<StackExample> = [
    {
        id: 'hiking',
        name: 'Hiking forecast',
        description:
            'Rain in black over clouds in white, over temperature with wind particles. Check whether it is worth to go outside.',
        baseOverlay: 'temp',
        layers: [{ overlay: 'rain' }, { overlay: 'clouds' }],
    },
    {
        id: 'rain-accuracy',
        name: 'Rain forecast accuracy',
        description:
            'Forecast rain in black over the weather radar, to compare where rain was forecast ' +
            'with where it falls.',
        baseOverlay: 'radar',
        layers: [{ overlay: 'rain' }],
    },
    {
        id: 'flight-clouds',
        name: 'Flight tracker with clouds',
        description: "You can use this plugin to change the flightracker base layer like this.",
        baseOverlay: 'ftracker',
        layers: [{ overlay: 'clouds', singlePatternCells: 64, windyPalette: true }],
    },
    {
        id: 'flight-clouds-temp',
        name: 'Flight tracker with clouds and temperature',
        description:
            "Demonstrates how to show multiple layers merged together.",
        baseOverlay: 'ftracker',
        layers: [
            {
                overlay: 'clouds',
                singlePatternCells: 16,
                windyPalette: true,
                showsLayersBelow: true,
            },
            { overlay: 'temp', singlePatternCells: 16, windyPalette: true },
        ],
    },
];

export type ExampleEntryLookup = (
    overlay: OverlayId,
) => Pick<CatalogueEntry, 'defaults' | 'colorScale'> | undefined;

// The example's layers replace the stack under ids of their own, so applying it again restores
// it, and the user's own layers stay saved for adding back. Null when Windy lacks one of its
// layers or its base overlay.
export function withExample(
    settings: StoredSettings,
    example: StackExample,
    entryFor: ExampleEntryLookup,
    isBaseOverlay: (overlay: string) => boolean,
): StoredSettings | null {
    const idToLayer = Object.fromEntries(
        example.layers.flatMap(layer => {
            const entry = entryFor(layer.overlay);
            return entry ? [[`${example.id}-${layer.overlay}`, savedLayer(layer, entry)]] : [];
        }),
    );
    if (
        Object.keys(idToLayer).length < example.layers.length ||
        !isBaseOverlay(example.baseOverlay)
    ) {
        return null;
    }
    return {
        ...settings,
        stack: Object.keys(idToLayer),
        idToLayer: { ...settings.idToLayer, ...idToLayer },
        baseOverlay: example.baseOverlay as OverlayId,
    };
}

function savedLayer(
    { overlay, singlePatternCells, windyPalette, showsLayersBelow }: ExampleLayer,
    { defaults, colorScale }: Pick<CatalogueEntry, 'defaults' | 'colorScale'>,
): SavedLayer {
    const lowest = defaults.thresholds[0]?.from ?? 0;
    const pattern: PatternOverride = {
        ...(singlePatternCells !== undefined && {
            thresholds: [{ from: lowest, density: cellsToDensity(singlePatternCells) }],
        }),
        ...(windyPalette && colorScale && { colorStops: scaleColorStops(colorScale) }),
    };
    return {
        overlay,
        ...(Object.keys(pattern).length > 0 && { pattern }),
        ...(showsLayersBelow && { hidesBelow: false }),
    };
}
