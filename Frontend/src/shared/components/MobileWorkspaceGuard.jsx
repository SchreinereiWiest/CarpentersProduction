import { useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import SideBar from "./sideBar.jsx";
import { useDeviceLayout } from "../workspace/device-layout.js";

export default function MobileWorkspaceGuard(props) {
    const { pathname } = useLocation();
    return <EditorAccess key={pathname} {...props} />;
}

function EditorAccess({ title, desktopOnly, viewer, children }) {
    const layout = useDeviceLayout();
    const { projectId } = useParams();
    const blocked = layout === "phone" || layout === "tablet-portrait" || (desktopOnly && layout === "tablet");
    const [opened, setOpened] = useState(!blocked);

    // Keep an already-open editor mounted during rotation, including its undo
    // history and dirty state. Direct links on small screens load only this notice.
    if (!blocked && !opened) setOpened(true);

    const reason = layout === "tablet-portrait" && !desktopOnly
        ? "Drehe das Tablet ins Querformat, um die Arbeitsfläche zu öffnen."
        : desktopOnly ? "Diese Bearbeitung benötigt einen Laptop oder Desktop."
        : "Öffne diese Produktionsansicht auf einem Tablet im Querformat oder am Desktop.";

    return <>
        {opened && <div className={blocked ? "hidden" : "contents"} inert={blocked || undefined}>{children}</div>}
        {blocked && <div className="flex h-dvh overflow-hidden">
            <SideBar />
            <main className="min-w-0 flex-1 overflow-y-auto p-4">
                <section data-editor-modal-overlay className="mx-auto max-w-lg space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
                    <h1 className="text-xl font-semibold">{title}</h1>
                    <p className="text-sm text-gray-300">{reason}</p>
                    <div className="flex flex-wrap gap-2">
                        <Link className="ui-button ui-button--primary" to={projectId ? `/Projects/${projectId}` : "/Projects"}>
                            {projectId ? "Zum Projekt" : "Projekte öffnen"}
                        </Link>
                        {projectId && <Link className="ui-button" to={`/Projects/Attachments/${projectId}`}>Anlagen & Pläne</Link>}
                        {projectId && viewer && layout === "tablet" && <Link className="ui-button" to={`/Projects/${viewer}/${projectId}`}>Vorschau öffnen</Link>}
                    </div>
                </section>
            </main>
        </div>}
    </>;
}
