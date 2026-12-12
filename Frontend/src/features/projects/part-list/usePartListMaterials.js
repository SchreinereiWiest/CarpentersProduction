import axios from "axios";
import { useEffect, useState } from "react";

export function usePartListMaterials() {
    const [catalog, setCatalog] = useState({ materials: [], loadingMaterials: true, materialError: "" });
    useEffect(() => {
        const controller = new AbortController();
        axios.get("/api/materials/get", { signal: controller.signal }).then(({ data }) => {
            if (!controller.signal.aborted) {
                setCatalog({ materials: data?.materials ?? [], loadingMaterials: false, materialError: "" });
            }
        }).catch(() => {
            if (!controller.signal.aborted) {
                setCatalog({ materials: [], loadingMaterials: false, materialError: "Der Materialkatalog konnte nicht geladen werden." });
            }
        });
        return () => controller.abort();
    }, []);
    return catalog;
}
