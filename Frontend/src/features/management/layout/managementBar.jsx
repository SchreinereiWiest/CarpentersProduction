import { Link, useLocation } from "react-router";
import { OPERATING_NAVIGATION } from "../defaults/navigation.defaults.js";

export default function ManagementBar() {
  const { pathname } = useLocation();
  return <nav aria-label="Managementbereiche" data-tour="management-nav" className="shrink-0 overflow-x-auto border-b border-gray-700 bg-gray-800">
    <div className="flex min-w-max gap-2 px-2 py-2">
      {OPERATING_NAVIGATION.map(([group, items]) => <div key={group} role="group" aria-label={group}
        className="border-r border-gray-700 px-2 last:border-r-0">
        <p className="mb-1 px-3 text-xs font-medium text-gray-400">{group}</p>
        <div className="flex gap-1">
          {items.map(([path, label, icon]) => {
            const to = path ? `/Management/${path}` : "/Management";
            const current = pathname.replace(/\/$/, "").toLowerCase() === to.toLowerCase();
            return <Link key={path} to={to} title={label} aria-current={current ? "page" : undefined}
              className="ui-nav-link flex min-h-12 items-center gap-2 rounded-md px-3 text-sm">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0"><path d={icon} /></svg>
              {label}
            </Link>;
          })}
        </div>
      </div>)}
    </div>
  </nav>;
}
