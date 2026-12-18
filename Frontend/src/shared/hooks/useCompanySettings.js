import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../../app/providers/AuthContext.js";
import { effectiveUserInterface, useInterfacePreferences } from "../workspace/workspace-settings.js";

import {
    DEFAULT_COMPANY_SETTINGS,
    loadCompanySettings
} from "../settings/company-settings.js";

export default function useCompanySettings() {
    const [settings, setSettings] = useState(null);
    const [loading, setLoading] = useState(true);
    const preferences = useInterfacePreferences(useAuth()?.user);

    useEffect(() => {
        let mounted = true;

        loadCompanySettings()
            .then(data => {
                if (mounted) setSettings(data);
            })
            .catch(error => {
                console.warn("Unternehmenseinstellungen konnten nicht geladen werden:", error);
            })
            .finally(() => {
                if (mounted) setLoading(false);
            });

        return () => {
            mounted = false;
        };
    }, []);

    const effective = useMemo(() => ({
        ...(settings ?? DEFAULT_COMPANY_SETTINGS),
        userInterface: effectiveUserInterface(settings?.userInterface, preferences)
    }), [settings, preferences]);
    return { settings: effective, loading };
}
