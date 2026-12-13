import { Link } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import SidebarIcon from "../../shared/components/SidebarIcon.jsx";
import { canOpenItem, getWorkAreas, SETTINGS_LINKS } from "../../shared/workspace/work-areas.js";
import { WorkAreaLayout } from "./WorkAreaLayout.jsx";

export default function MobileMorePage() {
    const { user } = useAuth();
    const areas = getWorkAreas(user);
    const time = { to: "/Mitarbeiter", icon: "employees", label: "Zeiterfassung", feature: "work-preparation" };
    const shortcuts = [
        time,
        ...(areas.find(area => area.id === "office")?.items.filter(item => ["documents", "contacts"].includes(item.id)) ?? []),
        ...SETTINGS_LINKS
    ].filter(item => canOpenItem(user, item));

    return <WorkAreaLayout title="Mehr">
        <ul className="divide-y divide-gray-700 rounded-xl border border-gray-700 bg-gray-800">
            {shortcuts.map(item => <li key={item.to}><Link to={item.to}
                className="ui-nav-link flex min-h-12 items-center gap-3 rounded-lg px-4 py-2">
                <SidebarIcon name={item.icon} />{item.label}
            </Link></li>)}
        </ul>
        {areas.length > 0 && <section>
            <h2 className="mb-2 font-semibold">Arbeitsbereiche</h2>
            <ul className="divide-y divide-gray-700 rounded-xl border border-gray-700 bg-gray-800">
                {areas.map(area => <li key={area.id}><Link to={area.to}
                    className="ui-nav-link flex min-h-12 items-center gap-3 rounded-lg px-4 py-2">
                    <SidebarIcon name={area.icon} />{area.label}
                </Link></li>)}
            </ul>
        </section>}
    </WorkAreaLayout>;
}
