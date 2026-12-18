import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ScaledWorkspace } from "../../src/shared/workspace/WorkspaceRoot.jsx";
import { useWorkspaceViewport } from "../../src/shared/workspace/workspace-viewport.js";

function Content() {
    const { width } = useWorkspaceViewport();
    return <input aria-label="Testinhalt" data-viewport-width={width} defaultValue="Inhalt" />;
}

describe("workspace scale", () => {
    it("expands the logical viewport before scaling the complete content", () => {
        const { container } = render(
            <ScaledWorkspace scalePercent={80}>
                <Content />
            </ScaledWorkspace>
        );

        const scaled = container.querySelector(".workspace-scale-content");
        expect(scaled).toHaveStyle({
            width: "120%",
            height: "120%",
            transform: `scale(${1 / 1.2})`
        });
        expect(screen.getByRole("textbox")).toHaveAttribute("data-viewport-width", String(window.innerWidth * 1.2));
    });

    it("keeps the active view mounted when switching away from the standard scale", () => {
        const { rerender } = render(
            <ScaledWorkspace scalePercent={100}>
                <Content />
            </ScaledWorkspace>
        );

        const input = screen.getByRole("textbox");
        rerender(<ScaledWorkspace scalePercent={80}><Content /></ScaledWorkspace>);
        expect(screen.getByRole("textbox")).toBe(input);
    });
});
