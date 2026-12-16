// A legend stretch of equal width, covering the values from `from` to `to`.
export interface LegendSpan {
    from: number;
    to: number;
}

// Where `value` sits along a legend of equal-width spans, as a fraction of its width: within its
// span in proportion to the value, at the start of the span it begins. Null outside every span,
// as for values below the first threshold, which nothing is drawn for.
export function legendPosition(spans: ReadonlyArray<LegendSpan>, value: number): number | null {
    const lastIndex = spans.length - 1;
    const index = spans.findIndex(
        (span, i) =>
            span.from <= value && (value < span.to || (i === lastIndex && value <= span.to)),
    );
    if (index < 0) {
        return null;
    }
    const { from, to } = spans[index];
    const within = to > from ? (value - from) / (to - from) : 0;
    return (index + within) / spans.length;
}
