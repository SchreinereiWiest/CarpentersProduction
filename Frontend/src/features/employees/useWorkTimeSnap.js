import { useEffect, useState } from "react";
import axios from "axios";
import { errorText, workTimePath } from "./work-time-ui.js";

export function useWorkTimeSnap(day, userId, revision, enabled) {
    const [state, setState] = useState(null);
    const [retry, setRetry] = useState(0);
    const [options, setOptions] = useState({ maxGapMinutes: 10, maxShiftMinutes: 7 });
    const date = day?.date;
    const valid = Number.isInteger(options.maxGapMinutes) && options.maxGapMinutes >= 0 && options.maxGapMinutes <= 15
        && Number.isInteger(options.maxShiftMinutes) && options.maxShiftMinutes >= 1 && options.maxShiftMinutes <= 7;
    useEffect(() => {
        if (!date || !enabled || !valid) return undefined;
        const controller = new AbortController();
        axios.get(`${workTimePath}/days/${date}/snap`, {
            params: { userId, ...options }, signal: controller.signal, skipOfflineCache: true
        }).then(({ data }) => {
            if (!controller.signal.aborted) setState({ date, revision, retry, options, data });
        }).catch(problem => {
            if (!controller.signal.aborted) setState({ date, revision, retry, options, error: errorText(problem) });
        });
        return () => controller.abort();
    }, [date, userId, enabled, valid, revision, options, retry]);
    const current = state?.date === date && state?.revision === revision && state?.retry === retry && state.options === options ? state : null;
    return {
        data: current?.data, error: valid ? current?.error : "Lücke 0–15 Minuten und Verschiebung 1–7 Minuten angeben.",
        options, setOptions, reload: () => setRetry(value => value + 1)
    };
}

