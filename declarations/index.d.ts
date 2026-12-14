import 'svelte/elements';

declare module 'svelte/elements' {
    interface HTMLDialogAttributes {
        closedby?: 'any' | 'closerequest' | 'none';
    }
}
