import { EmptyState, PageHeader, StatusIndicator } from "../../shared/components/ui/WorkspaceUi.jsx";
import { projectStateLabels, projectWorkflowStage } from "./project-workflow.js";
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import SideBar from '../../shared/components/sideBar.jsx'
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../app/providers/AuthContext.js';
import { canAccessRequiredRole } from '../../app/routing/roleAuthorization.js';
import { useDeviceLayout } from '../../shared/workspace/device-layout.js';
import ProjectImportDialog from './import/ProjectImportDialog.jsx';
import { getProjectRecords } from '../../shared/projects/project-records.js';
import { formatGermanDate } from '../../shared/utils/date.js';
import useCompanySettings from '../../shared/hooks/useCompanySettings.js';
import {
    ensureGuidedTourDemoProject,
    isGuidedTourDemoProject
} from '../guided-help/guidedTourDemoProject.js';
import { isProductionProject, planningStageIds } from "../work-areas/workAreaProjects.js";

const sortProjects = {
    title: (a, b) => a.title.localeCompare(b.title, "de"),
    start: (a, b) => (a.startDate ?? "9999").localeCompare(b.startDate ?? "9999")
};
const filterClass = "min-h-10 rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)]";

export default function ProjectOverviewPage() {
    const { user } = useAuth();
    const { search, hash } = useLocation();
    const params = new URLSearchParams(search);
    const assignmentId = params.get("auftrag");

    if (assignmentId || hash === "#auftraege" || !user?.features?.includes("work-preparation")) {
        const pathname = canAccessRequiredRole(user?.role, "admin") ? "/Buero/Auftraege" : "/Aufgaben";
        const assignmentSearch = assignmentId ? `?auftrag=${encodeURIComponent(assignmentId)}` : "";
        return <Navigate to={{ pathname, search: assignmentSearch }} replace />;
    }

    return <ProjectOverview user={user} phase={params.get("phase")} onboardingTour={params.get("guidedTour") === "onboarding"} />;
}

function ProjectOverview({ user, phase, onboardingTour }) {
    const navigate = useNavigate();
    const phone = useDeviceLayout() === "phone";
    const { settings } = useCompanySettings();

    const [projects, setProjects] = useState([]);
    const [showImport, setShowImport] = useState(false);
    const [loadError, setLoadError] = useState("");
    const [loadingProjects, setLoadingProjects] = useState(true);
    const [search, setSearch] = useState("");
    const [sort, setSort] = useState("title");
    const projectsEndpoint = user?.role === "user"
        ? "/api/projects/getActive"
        : "/api/projects/getAll";

    const prepareProjects = useCallback(async records => {
        const realProjects = (records ?? []).filter(project => !isGuidedTourDemoProject(project));
        if (!onboardingTour || realProjects.length > 0) return realProjects;
        return [await ensureGuidedTourDemoProject()];
    }, [onboardingTour]);

    const fetchProjects = async () => {
        try {
            setProjects(await prepareProjects(await getProjectRecords(projectsEndpoint)));
            setLoadError("");
        } catch (error) {
            console.error("Projekte konnten nicht geladen werden:", error);
            setLoadError("Die Projekte konnten nicht geladen werden. Bitte die Verbindung zum Backend prüfen.");
        }
    };

    useEffect(() => {
        let active = true;
        getProjectRecords(projectsEndpoint).then(prepareProjects).then(projects => {
            if (active) {
                setProjects(projects);
                setLoadError("");
            }
        }).catch(async error => {
            console.error("Projekte konnten nicht geladen werden:", error);
            if (!active) return;
            if (onboardingTour) {
                try {
                    setProjects([await ensureGuidedTourDemoProject()]);
                    setLoadError("");
                    return;
                } catch (demoError) {
                    console.error("Temporäres Rundgangsprojekt konnte nicht angelegt werden:", demoError);
                }
            }
            setLoadError("Die Projekte konnten nicht geladen werden. Bitte die Verbindung zum Backend prüfen.");
        }).finally(() => { if (active) setLoadingProjects(false); });
        return () => {
            active = false;
        };
    }, [projectsEndpoint, onboardingTour, prepareProjects]);

    const groupedProjects = useMemo(() => {
        const commissions = new Map();
        const standalone = [];
        const query = search.trim().toLocaleLowerCase("de");
        const visibleProjects = projects.filter(project => (phase !== "planung" || (project.status !== "archive" &&
            planningStageIds.includes(project.managementStage?.stageId))) &&
            (phase !== "fertigung" || isProductionProject(project)) && [
            project.title, project.projectNumber, project.customer?.companyName,
            [project.customer?.firstName, project.customer?.lastName].filter(Boolean).join(" "),
            project.commission?.title, project.commission?.commissionNumber
        ].some(value => value?.toLocaleLowerCase("de").includes(query)));
        for (const project of visibleProjects.sort(sortProjects[sort])) {
            if (!project.commission?.id) {
                standalone.push(project);
                continue;
            }
            if (!commissions.has(project.commission.id)) {
                commissions.set(project.commission.id, { ...project.commission, projects: [] });
            }
            commissions.get(project.commission.id).projects.push(project);
        }
        return { commissions: [...commissions.values()], standalone };
    }, [phase, projects, search, sort]);

    const visibleCount = groupedProjects.standalone.length +
        groupedProjects.commissions.reduce((count, commission) => count + commission.projects.length, 0);

    const projectRow = project => (
        <tr key={project.id} data-tour-project-route={`/Projects/${project.id}`} className="bg-gray-700 hover:bg-gray-600 transition duration-300 cursor-pointer"
            onClick={() => {navigate(`/Projects/${project.id}`)}}
        >
            <td data-label="Projekt" className="xl:py-4 py-3 px-6"><Link onClick={event => event.stopPropagation()} className="ui-link font-medium" to={`/Projects/${project.id}`}>{project.title}</Link></td>
            <td data-label="Kunde" className="xl:py-4 py-3 px-6">
                {project.customer?.id ? (
                    <Link to={`/Kontakte/${project.customer.id}`} onClick={event => event.stopPropagation()} className="ui-link font-medium">
                        {project.customer.companyName || [project.customer.firstName, project.customer.lastName].filter(Boolean).join(" ") || "Kunde"}
                    </Link>
                ) : (project.localOnly ? "Ohne Kunde (lokal)" : "—")}
            </td>
            <td data-label="Start" className="xl:py-4 py-3 px-6 truncate">{formatGermanDate(project.startDate)}</td>
            <td data-label="Arbeitsphase" className="xl:py-4 py-3 px-6 truncate">{projectWorkflowStage(project, settings.management.workflowStates)?.label ?? "—"}</td>
            <td data-label="Projektzustand" className="xl:py-4 py-3 px-6 truncate"><StatusIndicator>{projectStateLabels[project.status] ?? project.status ?? "—"}</StatusIndicator></td>
        </tr>
    );

    return (
<>
    <div className='h-screen bg-gray-900 text-white flex justify-left'>

        <SideBar selected={2} className="flex-1" />

        <main className="h-full min-w-0 flex-1 overflow-y-auto pt-4 pb-6 sm:pt-5 xl:pt-10">

            <div className="mx-4 sm:mx-8">
                <PageHeader title="Projekte" description={["planung", "fertigung"].includes(phase) && <Link className="ui-link" to={`/Projects?bereich=${phase === "fertigung" ? "fertigung" : "av"}`}>
                    {phase === "fertigung" ? "Fertigungsansicht" : "Planungsphasen"} · Alle Projekte anzeigen
                </Link>} actions={!phone && <div data-tour="projects-actions" className="flex flex-wrap gap-2">
                    <Link to="/Projects/Create" state={{ mode: "create" }} className="ui-button ui-button--primary">Projekt anlegen</Link>
                    <Link to="/Projects/List/Draft" className="ui-button">Manuelle Teileliste</Link>
                    <button type="button" className="ui-button" onClick={() => setShowImport(true)}>Projekt importieren</button>
                </div>} />
            </div>

            {projects.length > 0 && <div className="mx-4 mt-4 flex flex-wrap items-end gap-3 sm:mx-8">
                <label className="text-sm text-gray-300">Projekte suchen
                    <input type="search" className={`mt-1 block ${filterClass}`} placeholder="Projekt, Kunde oder Kommission"
                        value={search} onChange={event => setSearch(event.target.value)} />
                </label>
                <label className="text-sm text-gray-300">Sortieren nach
                    <select className={`mt-1 block ${filterClass}`} value={sort} onChange={event => setSort(event.target.value)}>
                        <option value="title">Projektname</option>
                        <option value="start">Projektstart</option>
                    </select>
                </label>
            </div>}
            <div data-tour="projects-list" className="mx-4 mt-4 overflow-hidden rounded-lg sm:mx-8">
                        {loadError && <div role="alert" className="ui-alert text-sm">{loadError}</div>}
                        {loadingProjects && <p role="status" className="text-sm text-gray-400">Projekte werden geladen …</p>}
                        {!loadingProjects && !loadError && projects.length === 0 && <EmptyState>Keine Projekte vorhanden.</EmptyState>}
                        {projects.length > 0 && visibleCount === 0 && <EmptyState>Keine passenden Projekte gefunden.</EmptyState>}
                        {visibleCount > 0 && <table className="responsive-card-table w-full table-fixed">
                            <thead>
                                <tr className="bg-gray-800">
                                    <th className="w-1/5 xl:py-4 py-2 px-6 text-left text-gray-300 font-bold uppercase">Projekt</th>
                                    <th className="w-1/5 xl:py-4 py-2 px-6 text-left text-gray-300 font-bold uppercase">Kunde</th>
                                    <th className="w-1/5 xl:py-4 py-2 px-6 text-left text-gray-300 font-bold uppercase">Projektstart</th>
                                    <th className="w-1/5 xl:py-4 py-2 px-6 text-left text-gray-300 font-bold uppercase">Arbeitsphase</th>
                                    <th className="w-1/5 xl:py-4 py-2 px-6 text-left text-gray-300 font-bold uppercase">Projektzustand</th>

                                </tr>
                            </thead>

                            <tbody>

                                {groupedProjects.commissions.map(commission => (
                                    <Fragment key={commission.id}>
                                        <tr className="border-y border-gray-700 bg-gray-800">
                                            <td colSpan={5} className="px-6 py-3">
                                                <button type="button" onClick={() => navigate(`/Kommissionen/${commission.id}`)} className="flex w-full items-center justify-between gap-4 text-left ui-link">
                                                    <span><span className="font-semibold">Kommission · {commission.title}</span><span className="ml-2 text-xs text-gray-400">{commission.commissionNumber || `${commission.projects.length} Projekte`}</span></span>
                                                    <span aria-hidden="true">→</span>
                                                </button>
                                            </td>
                                        </tr>
                                        {commission.projects.map(projectRow)}
                                    </Fragment>
                                ))}
                                {groupedProjects.commissions.length > 0 && groupedProjects.standalone.length > 0 && (
                                    <tr className="border-y border-slate-700 bg-slate-800/90"><td colSpan={5} className="px-6 py-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Einzelprojekte</td></tr>
                                )}
                                {groupedProjects.standalone.map(projectRow)}
                            </tbody>
                        </table>}
                    </div>
        </main>

        <ProjectImportDialog
            open={showImport}
            canCreateCustomer={["admin", "manager"].includes(user?.role) && user?.features?.includes("crm") === true}
            onClose={() => setShowImport(false)}
            onImported={async projectId => {
                await fetchProjects();
                setShowImport(false);
                navigate(`/Projects/List/${projectId}`);
            }}
        />

    </div>
    </>
    );
}
