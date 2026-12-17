# Second Layer Overlay Windy Plugin

Draw a prioritized stack of dithered weather layers over the base overlay selected in Windy.
The default stack shows Rain in black above Clouds in white.

## Using the plugin

The panel shows every legend in priority order, with model and available altitude controls
underneath. A locked source follows the base level and uses the model Windy chooses for that layer.
Accumulation layers accept a duration of 1–336 hours. The forecast timeline sets the start, and the
layer is unavailable when its full window extends past the model's forecast.
Drag a legend by its title, or use its ↑/↓ arrows, to change its priority. Touch screens always
show the arrows; elsewhere a click on the title reveals them. Each legend removes its layer or opens
a dialog with its pattern. A pattern combines two settings in Windy's selected units: thresholds
set the dither density, and colour stops set the colour, blended between them as in Windy's colour
scales. A lone threshold or stop applies to every value. **Windy palette** replaces the stops with
Windy's colour scale (the user's custom one, if set). Add layers below the legends.

The **?** button lists clickable examples that set up the layers and base layer, such as the
default hiking forecast or clouds over Windy's flight tracker.

Click the map to open a draggable picker with values for the base overlay, stacked layers, and
wind when Windy animates particles. Use the cogwheel to choose whether to restore the stack and
base overlay at startup. The browser stores preferences and per-layer settings.

## How it works

The [catalogue](src/catalogue.ts) selects supported numeric and categorical overlays from Windy's
layer definitions. Each entry resolves a model, level, and forecast step or analysis, then uses
Windy's tile preprocessor to decode its data into 8-bit levels. A per-pattern lookup texture gives
the shader the density and colour of every level.

Layers are drawn from the lowest priority up, each in the cells its density selects. By default a
layer with data and a positive density also clears the layers below in its gaps, which show the
base map; a legend's layers button lets them keep what lower layers drew instead. Neighbouring
layers fill the dither matrix from opposite ends, so two layers whose densities add up to at
most 64 cells never share a cell. An unavailable layer yields to the layers below it.

## Development

1. Run `npm install` and `npm start`.
2. Open [Windy developer mode](https://www.windy.com/developer-mode) and load
   <https://localhost:9999/plugin.js>.

- `npm test` runs the unit tests.
- `npx tsc --noEmit -p .` type-checks the TypeScript modules.
- `npx eslint src` lints the sources.
- `npm run build` writes the distributable plugin to `dist/`.

The panel reports layers with unavailable forecasts or failed tile loads. Use the browser
**Console** for setup and storage errors and **Network** for failed tile requests. Check the
plugin after Windy client updates because it uses Windy's tile and interpolation modules.

## Publishing

Increment the version in [src/pluginConfig.ts](src/pluginConfig.ts) and
[package.json](package.json), then run the
[`publish-plugin` workflow](.github/workflows/publish-plugin.yml). The workflow logs contain
the plugin URL. See the [Windy publishing guide](https://docs.windy-plugins.com/getting-started/publishing-plugin.html).
