import { useEffect, useState } from "react";

import { EditorCommandContext, activeEditorModal, createEditorCommandRegistry } from "./editor-commands.js";
import {
    EDITOR_ACTIONS,
    focusNavigation,
    getKeybindingAction,
    isEditableTarget,
    triggerApplyAction
} from "./keybindings.js";
import { isWorkspacePane } from "./workspace-settings.js";

const KEYBINDING_MESSAGE = "carpenters-workspace-keybinding";

export default function GlobalKeybindings({ keybindings, activeFrameRef, children }) {
    const [registry] = useState(createEditorCommandRegistry);

    useEffect(() => {
        const embedded = isWorkspacePane() && window.parent !== window;
        const activeFrame = () => activeFrameRef?.current?.contentWindow;
        const messageData = action => ({ type: KEYBINDING_MESSAGE, action });

        const executeEditor = (action, target) => {
            if (action !== "save" && isEditableTarget(target)) return false;
            return registry.execute(action, target, document);
        };

        const executeLegacy = action => {
            if (action === "apply") {
                if (activeFrame()) {
                    activeFrame().postMessage(messageData(action), window.location.origin);
                    return true;
                }
                return triggerApplyAction(activeEditorModal(document) ?? document);
            }
            const target = action === "sidebar" ? "sidebar" : "project-bar";
            if (focusNavigation(target)) return true;

            if (embedded) {
                window.parent.postMessage(messageData(action), window.location.origin);
                return true;
            }
            return false;
        };

        const handleKeyDown = event => {
            if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
            const action = getKeybindingAction(event, keybindings);
            if (!action) return;

            if (EDITOR_ACTIONS.includes(action)) {
                if (event.repeat) {
                    if (action === "save" && event.code === handledSaveCode) event.preventDefault();
                    return;
                }
                const frame = activeFrame();
                let handled;
                if (frame) {
                    if (activeEditorModal(document)) return;
                    // A synchronous, same-origin message lets the pane acknowledge the command
                    // before the browser decides whether to perform its default key action.
                    try {
                        handled = !frame.dispatchEvent(new MessageEvent(KEYBINDING_MESSAGE, {
                            data: messageData(action),
                            origin: window.location.origin,
                            source: window,
                            cancelable: true
                        }));
                    } catch {
                        return;
                    }
                } else {
                    if (embedded && (!window.frameElement || window.frameElement.ownerDocument.activeElement !== window.frameElement)) return;
                    handled = executeEditor(action, event.target?.nodeType === 1 ? event.target : document.activeElement);
                }
                if (action === "save") handledSaveCode = handled ? event.code : null;
                if (handled) event.preventDefault();
                return;
            }

            if (isEditableTarget(event.target)
                && !event.ctrlKey && !event.altKey && !event.metaKey) return;
            if (executeLegacy(action)) event.preventDefault();
        };

        let handledSaveCode = null;
        const clearSaveKey = event => {
            if (event.type === "blur" || event.code === handledSaveCode) handledSaveCode = null;
        };

        const handleMessage = event => {
            if (event.origin !== window.location.origin || event.data?.type !== KEYBINDING_MESSAGE) return;
            const { action } = event.data;
            if (EDITOR_ACTIONS.includes(action)) {
                if (event.type === KEYBINDING_MESSAGE && embedded && event.source === window.parent
                    && executeEditor(action, document.activeElement)) event.preventDefault();
            } else if (event.type === "message") {
                if (action === "apply" && embedded && event.source === window.parent) executeLegacy(action);
                if (["sidebar", "projectBar"].includes(action) && activeFrame() && event.source === activeFrame()) {
                    executeLegacy(action);
                }
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        window.addEventListener("keyup", clearSaveKey);
        window.addEventListener("blur", clearSaveKey);
        window.addEventListener("message", handleMessage);
        window.addEventListener(KEYBINDING_MESSAGE, handleMessage);
        return () => {
            window.removeEventListener("keydown", handleKeyDown);
            window.removeEventListener("keyup", clearSaveKey);
            window.removeEventListener("blur", clearSaveKey);
            window.removeEventListener("message", handleMessage);
            window.removeEventListener(KEYBINDING_MESSAGE, handleMessage);
        };
    }, [activeFrameRef, keybindings, registry]);

    return <EditorCommandContext.Provider value={registry}>{children}</EditorCommandContext.Provider>;
}
