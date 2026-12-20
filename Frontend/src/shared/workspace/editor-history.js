import { useCallback, useEffect, useReducer, useRef } from "react";

const HISTORY_LIMIT = 80;

export function createEditorHistory(present) {
    return { past: [], present, future: [], group: null };
}

export function editorHistoryReducer(state, action) {
    if (action.type === "reset") return createEditorHistory(action.value);
    if (action.type === "map") return {
        ...state, present: action.update(state.present), past: state.past.map(action.update), future: state.future.map(action.update)
    };
    if (action.type === "undo" && state.past.length) {
        return {
            past: state.past.slice(0, -1),
            present: state.past.at(-1),
            future: [state.present, ...state.future],
            group: null
        };
    }
    if (action.type === "redo" && state.future.length) {
        return {
            past: [...state.past, state.present],
            present: state.future[0],
            future: state.future.slice(1),
            group: null
        };
    }
    if (action.type !== "commit" && action.type !== "sync") return state;
    const present = typeof action.value === "function" ? action.value(state.present) : action.value;
    if (Object.is(present, state.present)) return state;
    if (action.type === "sync") return { ...state, present };
    const grouped = action.group != null && action.group === state.group;
    return {
        past: grouped ? state.past : [...state.past.slice(1 - HISTORY_LIMIT), state.present],
        present,
        future: [],
        group: action.group ?? null
    };
}

export function useEditorHistory(initialValue) {
    const [history, dispatch] = useReducer(editorHistoryReducer, initialValue, value =>
        createEditorHistory(typeof value === "function" ? value() : value)
    );
    const interaction = useRef(null);
    const field = useRef(null);
    const pointers = useRef(new Map());

    // All changes from one event share a step. Repeated edits to the same field
    // are grouped until blur or a pause in typing.
    const capture = event => {
        const target = event.target;
        const typing = event.type === "change" && target.matches?.(
            "textarea, input:not([type]), input[type=text], input[type=number], input[type=range], input[type=search]"
        );
        const now = performance.now();
        const previous = field.current;
        const pointerGroup = pointers.current.get(event.pointerId);
        const group = pointerGroup ?? (typing && previous?.target === target && now - previous.time < 750
            ? previous.group : {});
        if (typing) field.current = { target, time: now, group };
        if (event.type === "click" || event.type === "blur") field.current = null;
        interaction.current = group;
        queueMicrotask(() => {
            if (interaction.current === group) interaction.current = null;
        });
    };
    const reset = useCallback(value => dispatch({ type: "reset", value }), []);

    return {
        history,
        commit: (value, group = interaction.current) => dispatch({ type: "commit", value, group }),
        sync: value => dispatch({ type: "sync", value }),
        mapSnapshots: update => dispatch({ type: "map", update }),
        reset,
        undo: () => dispatch({ type: "undo" }),
        redo: () => dispatch({ type: "redo" }),
        canUndo: history.past.length > 0,
        canRedo: history.future.length > 0,
        captureProps: {
            onChangeCapture: capture,
            onClickCapture: capture,
            onBlurCapture: capture,
            onPointerDownCapture: event => {
                pointers.current.set(event.pointerId, {});
                capture(event);
            },
            onPointerMoveCapture: capture,
            onPointerUpCapture: event => {
                capture(event);
                pointers.current.delete(event.pointerId);
            },
            onPointerCancelCapture: event => pointers.current.delete(event.pointerId)
        }
    };
}

const EDITOR_NAVIGATION = "carpenters-editor-navigation";
const editorHistoryGuards = new Set();

export function installEditorHistoryGuard() {
    // Listen before the router so a canceled traversal cannot unmount the editor.
    window.addEventListener("popstate", event => {
        for (const guard of editorHistoryGuards) {
            guard(event);
            if (event.cancelBubble) break;
        }
    }, true);
}

export function canLeaveEditor(targetWindow = window) {
    return targetWindow.dispatchEvent(new Event(EDITOR_NAVIGATION, { cancelable: true }));
}

export function useUnsavedEditorWarning(dirty, { guardHistory = false } = {}) {
    useEffect(() => {
        if (!dirty) return;
        const warn = event => {
            event.preventDefault();
            event.returnValue = "";
        };
        const confirmNavigation = event => {
            if (!window.confirm("Ungespeicherte Änderungen verwerfen?")) event.preventDefault();
        };
        const guardLink = event => {
            if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey
                || event.shiftKey || event.altKey) return;
            const link = event.target.closest?.("a[href]:not([download])");
            if (!link || (link.target && link.target !== "_self")) return;
            const destination = new URL(link.href, window.location.href);
            if (destination.origin !== window.location.origin
                || (destination.pathname === window.location.pathname
                    && destination.search === window.location.search)) return;
            if (!canLeaveEditor()) {
                event.preventDefault();
                event.stopPropagation();
            }
        };
        let historyIndex = window.history.state?.idx;
        let restoring = false;
        const guardPop = event => {
            const nextIndex = event.state?.idx;
            if (restoring) {
                restoring = false;
                event.stopImmediatePropagation();
                return;
            }
            if (!Number.isInteger(historyIndex) || !Number.isInteger(nextIndex) || nextIndex === historyIndex) return;
            if (canLeaveEditor()) {
                historyIndex = nextIndex;
                return;
            }
            event.stopImmediatePropagation();
            restoring = true;
            window.history.go(historyIndex - nextIndex);
        };
        if (guardHistory) editorHistoryGuards.add(guardPop);
        window.addEventListener("beforeunload", warn);
        window.addEventListener(EDITOR_NAVIGATION, confirmNavigation);
        document.addEventListener("click", guardLink, true);
        return () => {
            editorHistoryGuards.delete(guardPop);
            window.removeEventListener("beforeunload", warn);
            window.removeEventListener(EDITOR_NAVIGATION, confirmNavigation);
            document.removeEventListener("click", guardLink, true);
        };
    }, [dirty, guardHistory]);
}
