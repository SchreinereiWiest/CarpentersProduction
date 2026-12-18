import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { useApp } from "../../app/providers/AppContext.js";
import { useAuth } from "../../app/providers/AuthContext.js";
import { isWorkspacePane } from "../workspace/workspace-settings.js";
import { useDeviceLayout } from "../workspace/device-layout.js";
import { useWorkspaceViewport } from "../workspace/workspace-viewport.js";
import { canOpenItem, getWorkAreas, GLOBAL_LINKS, matchesSidebarItem, matchesSidebarRoute, resolveWorkArea, SETTINGS_LINKS } from "../workspace/work-areas.js";
import SidebarIcon from "./SidebarIcon.jsx";

const controlClass = "app-sidebar__control";

function storeWorkArea(key, value) {
  try {
    if (value) window.sessionStorage.setItem(key, value);
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function SidebarLink({ item, current, ...props }) {
  return <Link to={item.to} title={item.label} aria-label={item.label}
    aria-current={current ? "page" : undefined} className={controlClass} {...props}>
    <SidebarIcon name={item.icon} />
    <span className="app-sidebar__label">{item.label}</span>
  </Link>;
}

export default function SideBar({ activeRoute, onNavigate }) {
  const { SideBarCollapsed, setSideBarCollapsed } = useApp();
  const user = useAuth()?.user;
  const device = useDeviceLayout();
  const { width, height } = useWorkspaceViewport();
  const tablet = device === "tablet" || device === "tablet-portrait";
  const density = tablet && height < 1000 ? (height < 700 ? "short" : "compact") : undefined;
  const { pathname, search, hash } = useLocation();
  const route = activeRoute ?? `${pathname}${search}${hash}`;
  const areas = getWorkAreas(user);
  const menuRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const preference = `carpenters.work-area:${user?.tenant?.id ?? ""}:${user?.id ?? ""}`;
  const expanded = resolveWorkArea(areas, route, storeWorkArea(preference));

  useEffect(() => {
    if (expanded && !isWorkspacePane()) storeWorkArea(preference, expanded);
  }, [expanded, preference]);

  useEffect(() => {
    const handleFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    const menu = menuRef.current;
    const link = menu?.querySelector('[aria-current="page"]');
    if (link) link.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [route, expanded]);

  if (isWorkspacePane() || device === "phone") return null;

  function handleNavigation(event) {
    if (!onNavigate || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const path = event.currentTarget.getAttribute("href");
    event.preventDefault();
    onNavigate(path);
  }

  return (
    <nav aria-label="Sidebar" data-tour="global-sidebar" data-keybinding-target="sidebar"
      className="app-sidebar h-dvh shrink-0">
      <div className="app-sidebar__items" data-collapsed={SideBarCollapsed} data-density={density} data-wide={width >= 1280 || undefined}>
        <div ref={menuRef} className="app-sidebar__modules">
          {GLOBAL_LINKS.slice(0, 1).filter(item => canOpenItem(user, item)).map(item =>
            <SidebarLink key={item.id} item={item} onClick={handleNavigation} current={matchesSidebarItem(route, item)} />)}
          {areas.map(area => {
            const open = expanded === area.id;
            const id = `sidebar-${area.id}-modules`;
            return <div key={area.id} className="app-sidebar__area" data-expanded={open}>
              <SidebarLink item={area} onClick={handleNavigation} current={matchesSidebarRoute(route, area.to) && !area.items.some(item => matchesSidebarItem(route, item))}
                aria-expanded={open} aria-controls={id} />
              <div id={id} className="app-sidebar__area-links" hidden={!open}>
                {area.items.map(item => <SidebarLink key={item.id} item={item} onClick={handleNavigation}
                  current={matchesSidebarItem(route, item)} />)}
              </div>
            </div>;
          })}
        </div>
        <div className="app-sidebar__secondary">
          <div className="app-sidebar__globals">
            {GLOBAL_LINKS.slice(1).filter(item => canOpenItem(user, item)).map(item =>
              <SidebarLink key={item.id} item={item} onClick={handleNavigation} current={matchesSidebarItem(route, item)} />)}
          </div>
          <div className="app-sidebar__footer">
            {SETTINGS_LINKS.filter(item => canOpenItem(user, item)).map(item =>
              <SidebarLink key={item.id} item={item} onClick={handleNavigation} current={matchesSidebarItem(route, item)} />)}
            <button type="button" className={controlClass} aria-label={SideBarCollapsed ? "Navigation ausklappen" : "Navigation einklappen"}
              title={SideBarCollapsed ? "Navigation ausklappen" : "Navigation einklappen"}
              onClick={() => setSideBarCollapsed(!SideBarCollapsed)}>
              <SidebarIcon name={SideBarCollapsed ? "expand" : "collapse"} />
              <span className="app-sidebar__label">Einklappen</span>
            </button>
            <button type="button" className={controlClass} aria-label={isFullscreen ? "Vollbild verlassen" : "Vollbild aktivieren"}
              title={isFullscreen ? "Vollbild verlassen" : "Vollbild aktivieren"}
              onClick={() => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()}>
              <SidebarIcon name={isFullscreen ? "exitFullscreen" : "fullscreen"} />
              <span className="app-sidebar__label">{isFullscreen ? "Vollbild verlassen" : "Vollbild"}</span>
            </button>
          </div>
        </div>
      </div>
    </nav>
  );
}
