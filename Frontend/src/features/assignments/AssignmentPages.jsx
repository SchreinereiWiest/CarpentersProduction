import { WorkAreaLayout } from "../work-areas/WorkAreaLayout.jsx";
import WorkAssignmentsPanel from "./WorkAssignmentsPanel.jsx";

export function PersonalAssignmentsPage() {
  return <WorkAreaLayout title="Meine Aufträge">
    <WorkAssignmentsPanel title="Persönliche Auftragsliste" personal initialView="mine" />
  </WorkAreaLayout>;
}

export function AssignmentManagementPage() {
  return <WorkAreaLayout title="Aufgaben & Zuweisungen">
    <WorkAssignmentsPanel title="Auftragsverwaltung" central initialView="team" defaultPrivate={false} />
  </WorkAreaLayout>;
}
