export function mockNativeDialog() {
    if (typeof HTMLDialogElement.prototype.showModal === "function") return;
    Object.defineProperties(HTMLDialogElement.prototype, {
        showModal: { configurable: true, value() { this.open = true; } },
        close: { configurable: true, value() { this.open = false; } }
    });
}
