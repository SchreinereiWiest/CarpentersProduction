import { useId, useState } from "react";
import { useDeviceLayout } from "./device-layout.js";

export function useTabletEditorPanels() {
    const compact = useDeviceLayout() === "tablet";
    const [active, setActive] = useState(null);
    const id = useId();
    return { compact, active, setActive, id };
}
