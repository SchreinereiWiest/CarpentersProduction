import { createContext, useContext, useLayoutEffect, useRef } from "react";

export const EditorCommandContext = createContext(null);

const modalSelector = 'dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], [data-editor-modal]';
const inactiveSelector = '[hidden], [inert], [aria-hidden="true"]';

export function activeEditorModal(doc) {
    return [...doc.querySelectorAll(modalSelector)].findLast(element => {
        if (element.closest(inactiveSelector)) return false;
        const style = doc.defaultView.getComputedStyle(element);
        return style.display !== "none" && style.visibility !== "hidden";
    });
}

export function createEditorCommandRegistry() {
    const entries = new Set();
    return {
        register(entry) {
            entries.add(entry);
            return () => entries.delete(entry);
        },
        execute(action, target, doc) {
            const modal = activeEditorModal(doc);
            const element = target?.nodeType === 1 ? target : doc.activeElement;
            if (element?.closest('[inert], [aria-disabled="true"], [data-editor-readonly], :disabled')
                && (!modal || modal.contains(element))) return false;

            const available = [...entries].map(entry => entry()).filter(scope => {
                const node = scope.scopeRef.current;
                return node?.isConnected && !node.closest(inactiveSelector)
                    && (!modal || modal.contains(node));
            });
            const focused = available.filter(scope => scope.scopeRef.current.contains(element))
                .reduce((inner, scope) => !inner || inner.scopeRef.current.contains(scope.scopeRef.current)
                    ? scope : inner, null);
            const defaults = available.filter(scope => scope.page || scope.scopeRef.current === modal);
            const scope = focused ?? (defaults.length === 1 ? defaults[0] : null);
            if (!scope?.[action]) return false;
            if (action === "save" && scope.isSaving) return true;
            if (action === "undo" && !scope.canUndo) return false;
            if (action === "redo" && !scope.canRedo) return false;
            return scope[action]() !== false;
        }
    };
}

export function useEditorCommands(commands) {
    const registry = useContext(EditorCommandContext);
    const latest = useRef(commands);
    useLayoutEffect(() => {
        latest.current = commands;
    });
    useLayoutEffect(() => registry?.register(() => latest.current), [registry]);
}

export function useEditorForm({ page = false } = {}) {
    const scopeRef = useRef(null);
    useEditorCommands({
        scopeRef,
        page,
        save() {
            const form = scopeRef.current;
            const submitter = form.querySelector('[data-editor-save]');
            if (!submitter || submitter.form !== form) return false;
            if (!submitter.matches(":disabled")) form.requestSubmit(submitter);
            return true;
        }
    });
    return scopeRef;
}
