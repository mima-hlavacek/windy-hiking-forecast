// Windy's client (52.0.0) moved `layerOrder` out of `@windy/map` into a module of its own, which
// @windycom/plugin-devtools (3.0.5, 3.0.6) doesn't type yet. Only the buckets the plugin uses are
// declared.
declare module '@windy/layerOrder' {
    const layerOrder: {
        readonly LANDMASK_SEAMASK: number;
        readonly BASE_MAP: number;
    };
    export default layerOrder;
}
