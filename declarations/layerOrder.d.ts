// Windy's client 52 moved `layerOrder` out of `@windy/map` into a module of its own, which
// @windycom/plugin-devtools (3.0.5, 3.0.6) doesn't type yet. Earlier clients, such as 51.5 in the
// mobile app, have no such module, so it is undefined there. Only the buckets the plugin uses are
// declared.
declare module '@windy/layerOrder' {
    const layerOrder:
        | {
              readonly LANDMASK_SEAMASK: number;
              readonly BASE_MAP: number;
          }
        | undefined;
    export default layerOrder;
}
