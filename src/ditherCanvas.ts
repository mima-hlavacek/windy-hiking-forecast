import { ditherCellSize, fillRank, getBayerValue, isDithered } from './bayer';
import type { ActionReturn } from 'svelte/action';

// A stretch drawn with one density, its colour running from the pattern's colour at `from` to its
// colour at `to`.
export interface DitherSegment {
    density: number;
    from: number;
    to: number;
}

// Equal-width segments, left to right, the pattern's colour at a value, and which end of the
// matrix its layer fills from (see `fillRank`).
export interface DitherPaint {
    segments: ReadonlyArray<DitherSegment>;
    colorAt: (value: number) => string;
    fillsFromTop: boolean;
}

interface CanvasResolution {
    width: number;
    height: number;
    pixelsPerCssPixel: number;
}

// Neutral grey, so that both white and black patterns stay visible.
const BACKGROUND = '#808080';

// Svelte action keeping a canvas painted with dither segments, using the same cell rule as the map
// layer. The canvas takes its pixel size from its CSS size in device pixels, and its cells from
// that same resolution, so they are about one CSS pixel wide as on the map.
export function ditherCanvas(
    canvas: HTMLCanvasElement,
    initial: DitherPaint,
): ActionReturn<DitherPaint> {
    let paint = initial;
    let resolution: CanvasResolution | null = null;
    let frame: number | null = null;

    const schedule = () => {
        if (frame == null) {
            frame = requestAnimationFrame(() => {
                frame = null;
                if (resolution) {
                    draw(canvas, resolution, paint);
                }
            });
        }
    };

    // Also fires once when observation starts, which draws the initial state.
    const observer = new ResizeObserver(([entry]) => {
        resolution = canvasResolution(entry);
        schedule();
    });
    // The device-pixel box also reports changes of devicePixelRatio alone. Safari rejects it.
    try {
        observer.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
        observer.observe(canvas);
    }

    return {
        update(next: DitherPaint) {
            paint = next;
            schedule();
        },
        destroy() {
            observer.disconnect();
            if (frame != null) {
                cancelAnimationFrame(frame);
            }
        },
    };
}

function draw(
    canvas: HTMLCanvasElement,
    { width, height, pixelsPerCssPixel }: CanvasResolution,
    { segments, colorAt, fillsFromTop }: DitherPaint,
): void {
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
        return;
    }

    const cellSize = ditherCellSize(pixelsPerCssPixel);
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, width, height);
    for (let x = 0; x < width; x++) {
        const position = ((x + 0.5) * segments.length) / width;
        const index = Math.floor(position);
        const { density, from, to } = segments[index];
        ctx.fillStyle = colorAt(from + (position - index) * (to - from));
        const cellX = Math.floor(x / cellSize);
        for (let y = 0; y < height; y++) {
            const bayer = getBayerValue(cellX, Math.floor(y / cellSize));
            if (isDithered(fillRank(bayer, fillsFromTop), density)) {
                ctx.fillRect(x, y, 1, 1);
            }
        }
    }
}

// The canvas's content box in device pixels. Safari doesn't report those, so there it's the CSS size
// scaled by devicePixelRatio, which may land a fraction of a pixel off the screen's pixel grid.
function canvasResolution(entry: ResizeObserverEntry): CanvasResolution {
    const [cssBox] = entry.contentBoxSize;
    const deviceBox = reportedDevicePixelBox(entry) ?? {
        inlineSize: cssBox.inlineSize * devicePixelRatio,
        blockSize: cssBox.blockSize * devicePixelRatio,
    };
    const width = Math.max(1, Math.round(deviceBox.inlineSize));
    return {
        width,
        height: Math.max(1, Math.round(deviceBox.blockSize)),
        pixelsPerCssPixel: cssBox.inlineSize > 0 ? width / cssBox.inlineSize : devicePixelRatio,
    };
}

// Typed as always present, but undefined in Safari.
function reportedDevicePixelBox(entry: ResizeObserverEntry): ResizeObserverSize | undefined {
    const sizes = entry.devicePixelContentBoxSize as ReadonlyArray<ResizeObserverSize> | undefined;
    return sizes?.[0];
}
