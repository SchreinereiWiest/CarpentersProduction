import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import SidebarIcon from "../components/SidebarIcon.jsx";
import { canOpenItem, matchesSidebarRoute } from "./work-areas.js";

const tabs = [
    { to: "/", label: "Heute", icon: "home" },
    { to: "/Aufgaben", label: "Aufträge", icon: "assignments" },
    { to: "/Calendar", label: "Kalender", icon: "calendar", feature: "work-preparation" },
    { to: "/Projects", label: "Projekte", icon: "projects", feature: "work-preparation", paths: ["/Arbeitsvorbereitung", "/Fertigung"] },
    { to: "/Mehr", label: "Mehr", icon: "more" }
];

export default function MobileShell({ enabled, children }) {
    const { user } = useAuth();
    const active = enabled && Boolean(user);
    const { pathname } = useLocation();
    const root = useRef(null);
    const allowed = tabs.filter(item => canOpenItem(user, item));
    const current = allowed.find(item => [item.to, ...(item.paths ?? [])].some(path => matchesSidebarRoute(pathname, path))) ?? allowed.at(-1);

    useEffect(() => {
        const viewport = window.visualViewport;
        const shell = root.current;
        if (!active || !viewport || !shell) return;
        // The layout viewport can stay unchanged while the software keyboard is open.
        const update = () => {
            if (viewport.scale === 1) shell.style.setProperty("--mobile-viewport-height", `${viewport.height}px`);
            else shell.style.removeProperty("--mobile-viewport-height");
        };
        update();
        viewport.addEventListener("resize", update);
        return () => {
            viewport.removeEventListener("resize", update);
            shell.style.removeProperty("--mobile-viewport-height");
        };
    }, [active]);

    return <div ref={root} className={active ? "mobile-shell" : "contents"} data-mobile-shell={active || undefined}>
        {active && <header className="mobile-shell__header"><span>CarpentersProduction</span></header>}
        <div key="content" className={active ? "mobile-shell__content" : "contents"}>{children}</div>
        {active && <nav className="mobile-shell__nav" aria-label="Mobile Navigation">
            {allowed.map(item => <Link key={item.to} to={item.to} aria-current={current === item ? "page" : undefined}>
                <SidebarIcon name={item.icon} />
                <span>{item.label}</span>
            </Link>)}
        </nav>}
    </div>;
}
