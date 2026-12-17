import type { CoordsInterpolationFun } from '@windy/interpolatorTypes';
import type { TileLayerInterpolator } from '@windy/tileLayerInterpolator';

// Exports of Windy's clients (51.5, 52.0) that @windycom/plugin-devtools (3.0.5, 3.0.6) types
// differently.

// At runtime `@windy/tileInterpolator` exports what the devtools type as `@windy/tileLayerInterpolator`,
// while they type it as an older module without this export.
declare module '@windy/tileInterpolator' {
    export const tileLayerInterpolator: TileLayerInterpolator;
}

// Client 52 replaced the asynchronous getLatLonInterpolator with this one. Earlier clients, such as
// 51.5 in the mobile app, only have the asynchronous one.
declare module '@windy/interpolator' {
    export const getLatLonInterpolatorSync: (() => CoordsInterpolationFun | null) | undefined;
}
