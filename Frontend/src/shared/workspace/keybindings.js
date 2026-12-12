export const EDITOR_ACTIONS = ["save", "undo", "redo"];
export const EDITOR_KEYBINDINGS = { save: "Ctrl+S", undo: "Ctrl+Z", redo: "Ctrl+Y" };
const LEGACY_ACTIONS = ["sidebar", "projectBar", "apply"];

export function bindingsForAction(action, keybindings) {
    const configured = keybindings?.[action] ?? EDITOR_KEYBINDINGS[action];
    const bindings = configured ? [configured] : [];
    if (action === "redo") bindings.push("Ctrl+Shift+Z");
    if (EDITOR_ACTIONS.includes(action)) {
        bindings.push(...bindings.filter(binding => /^Ctrl\+/i.test(binding) && !/\+Meta\+/i.test(binding))
            .map(binding => binding.replace(/^(Ctrl\+)(.*?)([^+]+)$/i, "$2Meta+$3")));
    }
    return bindings;
}

export function getKeybindingAction(event, keybindings) {
    const pressed = eventToKeybinding(event).toLowerCase();
    if (!pressed) return undefined;
    const matches = binding => binding?.toLowerCase() === pressed;
    // Explicit, previously configured bindings retain priority over defaults and aliases.
    return [...LEGACY_ACTIONS, ...EDITOR_ACTIONS].find(action => matches(keybindings?.[action]))
        ?? EDITOR_ACTIONS.find(action => bindingsForAction(action, keybindings).some(matches));
}

const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift", "Meta"];

function normalizedKeyName(key) {
    if (!key) return "";
    if (key === " ") return "Space";
    if (key === "Control") return "Ctrl";
    if (key === "Esc") return "Escape";
    if (key.length === 1) return key.toUpperCase();
    return key;
}

export function eventToKeybinding(event) {
    const key = normalizedKeyName(event.key);
    if (!key || MODIFIER_ORDER.includes(key)) return "";

    const parts = [];
    if (event.ctrlKey) parts.push("Ctrl");
    if (event.altKey) parts.push("Alt");
    if (event.shiftKey) parts.push("Shift");
    if (event.metaKey) parts.push("Meta");
    parts.push(key);
    return parts.join("+");
}

export function matchesKeybinding(event, binding) {
    return Boolean(binding) && eventToKeybinding(event).toLowerCase() === String(binding).toLowerCase();
}

export function focusNavigation(target) {
    const navigation = document.querySelector(`[data-keybinding-target="${target}"]`);
    if (!navigation) return false;

    const focusTarget = navigation.querySelector("[aria-current='page']") ?? navigation.querySelector("a, button");
    focusTarget?.focus();
    return Boolean(focusTarget);
}

export function triggerApplyAction(scope = document) {
    const explicit = scope.querySelector(
        '[data-keybinding-action="apply"]:not(:disabled)'
    );
    if (explicit) {
        explicit.click();
        return true;
    }

    const candidates = [...scope.querySelectorAll("button:not(:disabled)")];
    const fallback = candidates.find(button => /^(anwenden|übernehmen|apply|speichern|einstellungen speichern)$/i
        .test(button.textContent.trim()));
    fallback?.click();
    return Boolean(fallback);
}

export function isEditableTarget(target) {
    if (target?.nodeType !== 1) return false;
    const editable = target.closest("[contenteditable]");
    return Boolean(target.closest("input, textarea, select")
        || (editable && editable.getAttribute("contenteditable").toLowerCase() !== "false"));
}
