import { useRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import GlobalKeybindings from "../../src/shared/workspace/GlobalKeybindings.jsx";
import { useEditorCommands, useEditorForm } from "../../src/shared/workspace/editor-commands.js";
import { canLeaveEditor, createEditorHistory, editorHistoryReducer, useUnsavedEditorWarning } from "../../src/shared/workspace/editor-history.js";

function Scope({ name, page, save, undo, redo, isSaving, isModal }) {
    const scopeRef = useRef(null);
    useEditorCommands({ scopeRef, page, save, undo, redo, isSaving, canUndo: Boolean(undo), canRedo: Boolean(redo) });
    return <section ref={scopeRef} role={isModal ? "dialog" : undefined} aria-label={name}>
        <button>{name}</button>
        <input aria-label={`${name} input`} />
        <select aria-label={`${name} select`}><option>Option</option></select>
        <div contentEditable suppressContentEditableWarning><span>{name} text</span></div>
        <input aria-label={`${name} readonly`} readOnly />
    </section>;
}

function Form({ onSave }) {
    const ref = useEditorForm();
    return <form ref={ref} onSubmit={event => {
        event.preventDefault();
        onSave(event.nativeEvent.submitter);
    }}>
        <input required aria-label="Required value" />
        <button type="submit" data-editor-save>Save form</button>
        <button type="submit">Final action</button>
    </form>;
}

const press = (target, key, options) => fireEvent.keyDown(target, {
    key, code: `Key${key.toUpperCase()}`, ctrlKey: true, ...options
});

describe("editor commands", () => {
    it("uses the innermost focused scope and the latest registered callbacks", () => {
        const savePage = vi.fn();
        const saveEditor = vi.fn();
        const newSaveEditor = vi.fn();
        const tree = save => (
            <GlobalKeybindings>
                <Scope name="Page" page save={savePage} />
                {save && <Scope name="Editor" save={save} />}
            </GlobalKeybindings>
        );
        const { rerender } = render(tree(saveEditor));

        expect(press(screen.getByLabelText("Editor input"), "s")).toBe(false);
        expect(saveEditor).toHaveBeenCalledOnce();
        expect(savePage).not.toHaveBeenCalled();

        rerender(tree(newSaveEditor));
        press(screen.getByText("Editor"), "s");
        expect(newSaveEditor).toHaveBeenCalledOnce();
        rerender(tree(null));
        press(document.body, "s");
        expect(savePage).toHaveBeenCalledOnce();
    });

    it("gives a modal priority even while focus remains on the background", () => {
        const save = vi.fn();
        const undo = vi.fn();
        const saveModal = vi.fn();
        const tree = modalSave => (
            <GlobalKeybindings>
                <Scope name="Page" page save={save} undo={undo} />
                <Scope name="Dialog" isModal save={modalSave} />
            </GlobalKeybindings>
        );
        const { rerender } = render(tree(saveModal));
        const background = screen.getByText("Page");
        press(background, "s");
        expect(saveModal).toHaveBeenCalledOnce();
        expect(press(background, "z")).toBe(true);
        rerender(tree(null));
        expect(press(background, "s")).toBe(true);
        expect(save).not.toHaveBeenCalled();
        expect(undo).not.toHaveBeenCalled();
    });

    it("keeps native text undo and ignores composition, repeat and readonly controls", () => {
        const save = vi.fn();
        const undo = vi.fn();
        const redo = vi.fn();
        const { rerender } = render(
            <GlobalKeybindings><Scope name="Page" page save={save} undo={undo} redo={redo} /></GlobalKeybindings>
        );
        const canvas = screen.getByText("Page");
        for (const target of [screen.getByLabelText("Page input"), screen.getByLabelText("Page select"), screen.getByText("Page text")]) {
            expect(press(target, "z")).toBe(true);
            expect(press(target, "y")).toBe(true);
        }
        expect(press(screen.getByLabelText("Page readonly"), "s")).toBe(true);
        expect(press(canvas, "s", { isComposing: true })).toBe(true);
        expect(press(canvas, "s", { keyCode: 229 })).toBe(true);
        expect(save).not.toHaveBeenCalled();
        expect(undo).not.toHaveBeenCalled();
        expect(redo).not.toHaveBeenCalled();

        expect(press(canvas, "z")).toBe(false);
        expect(press(canvas, "z", { repeat: true })).toBe(true);
        expect(press(canvas, "Z", { shiftKey: true })).toBe(false);
        expect(press(canvas, "y", { ctrlKey: false, metaKey: true })).toBe(false);
        expect(undo).toHaveBeenCalledOnce();
        expect(redo).toHaveBeenCalledTimes(2);

        rerender(<GlobalKeybindings><Scope name="Page" page save={save} isSaving /></GlobalKeybindings>);
        expect(press(canvas, "s")).toBe(false);
        expect(press(canvas, "s", { repeat: true })).toBe(false);
        expect(save).not.toHaveBeenCalled();
    });

    it("uses the explicit submitter with native validation and preserves legacy Apply", () => {
        const save = vi.fn();
        const apply = vi.fn();
        const background = vi.fn();
        render(<GlobalKeybindings keybindings={{ apply: "Ctrl+Enter" }}>
            <Scope name="Page" page save={background} />
            <Form onSave={save} />
            <button data-keybinding-action="apply" onClick={apply}>Apply</button>
        </GlobalKeybindings>);
        const input = screen.getByLabelText("Required value");
        press(input, "s");
        expect(save).not.toHaveBeenCalled();
        fireEvent.change(input, { target: { value: "draft" } });
        press(input, "s");
        expect(save).toHaveBeenCalledExactlyOnceWith(screen.getByText("Save form"));
        fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
        expect(apply).toHaveBeenCalledOnce();
        expect(background).not.toHaveBeenCalled();
    });

    it("routes a parent keypress to exactly one active workspace frame", () => {
        const activeFrameRef = { current: null };
        const parentSave = vi.fn();
        render(<GlobalKeybindings activeFrameRef={activeFrameRef}>
            <Scope name="Page" page save={parentSave} />
            <iframe title="First pane" />
            <iframe title="Second pane" />
        </GlobalKeybindings>);
        const firstFrame = screen.getByTitle("First pane");
        const secondFrame = screen.getByTitle("Second pane");
        const firstSave = vi.fn();
        const secondSave = vi.fn(event => event.preventDefault());
        firstFrame.contentWindow.addEventListener("carpenters-workspace-keybinding", firstSave);
        secondFrame.contentWindow.addEventListener("carpenters-workspace-keybinding", secondSave);
        activeFrameRef.current = secondFrame;

        expect(press(document.body, "s")).toBe(false);
        expect(secondSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            source: window,
            origin: window.location.origin,
            data: { type: "carpenters-workspace-keybinding", action: "save" }
        }));
        expect(firstSave).not.toHaveBeenCalled();
        expect(parentSave).not.toHaveBeenCalled();
        activeFrameRef.current = firstFrame;
        expect(press(document.body, "s")).toBe(true);
        expect(firstSave).toHaveBeenCalledOnce();
        expect(parentSave).not.toHaveBeenCalled();
    });

    it("honors configured shortcuts and keeps saved legacy collisions deterministic", () => {
        const save = vi.fn();
        const apply = vi.fn();
        render(<GlobalKeybindings keybindings={{ save: "Ctrl+Shift+S", apply: "Ctrl+S" }}>
            <Scope name="Page" page save={save} />
            <button data-keybinding-action="apply" onClick={apply}>Apply</button>
        </GlobalKeybindings>);
        const canvas = screen.getByText("Page");
        press(canvas, "s");
        expect(apply).toHaveBeenCalledOnce();
        expect(save).not.toHaveBeenCalled();
        press(canvas, "S", { shiftKey: true });
        expect(save).toHaveBeenCalledOnce();
    });

    it("blocks navigation from a dirty editor and removes its warning on unmount", () => {
        function DirtyEditor() {
            useUnsavedEditorWarning(true);
            return <a href="/another-project">Another project</a>;
        }
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
        try {
            const { unmount } = render(<DirtyEditor />);
            expect(fireEvent.click(screen.getByText("Another project"))).toBe(false);
            expect(canLeaveEditor()).toBe(false);
            expect(confirm).toHaveBeenCalledTimes(2);
            unmount();
            expect(canLeaveEditor()).toBe(true);
        } finally {
            confirm.mockRestore();
        }
    });

    it("keeps one history step per transaction and clears redo after a new edit", () => {
        const initial = { cabinets: [], placements: {} };
        const group = {};
        let state = createEditorHistory(initial);
        const commit = value => { state = editorHistoryReducer(state, { type: "commit", value, group }); };
        commit(current => ({ ...current, cabinets: ["a"] }));
        commit(current => ({ ...current, placements: { a: 12 } }));
        commit(current => ({ ...current, placements: { a: 20 } }));
        expect(state.past).toEqual([initial]);
        state = editorHistoryReducer(state, { type: "undo" });
        expect(state.present).toBe(initial);
        state = editorHistoryReducer(state, { type: "redo" });
        expect(state.present).toEqual({ cabinets: ["a"], placements: { a: 20 } });
        state = editorHistoryReducer(state, { type: "undo" });
        commit({ cabinets: ["b"], placements: { b: 0 } });
        expect(state.future).toHaveLength(0);
        state = editorHistoryReducer(state, { type: "reset", value: initial });
        expect(state.past).toHaveLength(0);
    });
});
