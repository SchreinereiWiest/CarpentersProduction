import { Navigate } from "react-router";
import { useAuth } from "../../app/providers/AuthContext.js";
import SideBar from "../../shared/components/sideBar.jsx";
import { PageHeader } from "../../shared/components/ui/WorkspaceUi.jsx";
import { getWorkAreas } from "../../shared/workspace/work-areas.js";

export function WorkAreaLayout({ title, actions, children }) {
  return <div className="flex h-dvh overflow-hidden bg-gray-900 text-white">
    <SideBar />
    <main className="min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1500px] space-y-5 px-4 py-5 sm:px-7">
        <div className="sm:pr-8"><PageHeader title={title} actions={actions} /></div>
        {children}
      </div>
    </main>
  </div>;
}

export default function WorkAreaAccess({ areaId, children }) {
  const { user } = useAuth();
  return getWorkAreas(user).some(area => area.id === areaId) ? children : <Navigate to="/" replace />;
}
