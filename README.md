# Second Layer Overlay Windy Plugin

Draw a prioritized stack of dithered weather layers over the base overlay selected in Windy.
The default stack shows Rain in black above Clouds in white.

## Using the plugin

The panel shows every legend in priority order, with model and available altitude controls
underneath. A locked source follows the base level and uses the model Windy chooses for that layer.
Open **Layers** to add, remove, or reorder entries and edit their colours and thresholds. Thresholds
control dither density and use Windy's selected units.

Click the map to open a draggable picker with values for the base overlay, stacked layers, and
wind when Windy animates particles. Use **Settings** to choose whether to restore the stack and
base overlay at startup. The browser stores preferences and per-layer settings.

## How it works

The [catalogue](src/catalogue.ts) selects supported numeric and categorical overlays from Windy's
layer definitions. Each entry resolves a model, level, and forecast step or analysis, then uses
Windy's tile preprocessor to decode its data.

At each location, the highest-priority layer with valid data and a positive dither density supplies
the pattern. Gaps in the pattern show the base map. An unavailable layer yields to the layers
below it.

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
