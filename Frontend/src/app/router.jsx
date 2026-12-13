import PraxisPage from "../features/praxis/PraxisPage.jsx";
import MobileMorePage from "../features/work-areas/MobileMorePage.jsx";
import ProductionHome from "../features/work-areas/ProductionHome.jsx";
import { Link, Navigate, Route, Routes, useParams } from "react-router";

import CacheRefreshBoundary from "../shared/components/offline/CacheRefreshBoundary.jsx";
import OfflineStatusCenter from "../shared/components/offline/OfflineStatusCenter.jsx";
import OfficeHome from "../features/work-areas/OfficeHome.jsx";
import { AssignmentManagementPage, PersonalAssignmentsPage } from "../features/assignments/AssignmentPages.jsx";
import PreparationHome from "../features/work-areas/PreparationHome.jsx";
import WorkAreaAccess, { WorkAreaLayout } from "../features/work-areas/WorkAreaLayout.jsx";
import MobileWorkspaceGuard from "../shared/components/MobileWorkspaceGuard.jsx";
import DashboardPage from "../features/dashboard/pages/DashboardPage.jsx";
import LoginPage from "../features/auth/pages/LoginPage.jsx";
import ContactsPage from "../features/customers/pages/CustomersPage.jsx";
import NewContactPage from "../features/customers/pages/NewCustomerPage.jsx";
import ContactDetailsPage from "../features/customers/pages/CustomerDetailsPage.jsx";
import EditContactPage from "../features/customers/pages/EditCustomerPage.jsx";
import ProjectHomePage from "../features/projects/ProjectHomePage.jsx";
import ProjectOverviewPage from "../features/projects/ProjectOverviewPage.jsx";
import MeasurementPage from "../features/projects/measurement/MeasurementPage.jsx";
import PartListPage from "../features/projects/part-list/PartListPage.jsx";
import NestingPage from "../features/projects/nesting/NestingPage.jsx";
import CuttingPage from "../features/projects/cutting/CuttingPage.jsx";
import TimeTrackingPage from "../features/projects/time-tracking/TimeTrackingPage.jsx";
import PartListDraftPage, { LegacyPartListProjectRedirect } from "../features/projects/part-list/PartListDraftPage.jsx";
import ProjectPreflightPage from "../features/projects/preflight/ProjectPreflightPage.jsx";
import ProjectSettingsPage from "../features/projects/settings/ProjectSettingsPage.jsx";
import CabinetEditorPage from "../features/projects/cabinet/CabinetEditorPage.jsx";
import CncEditorPage from "../features/projects/cnc/viewer/CncEditorPage.jsx";
import CncPartEditorPage from "../features/projects/cnc/editor/CncPartEditorPage.jsx";
import ProjectPurchasingPage from "../features/projects/purchasing/ProjectPurchasingPage.jsx";
import ProjectAttachmentsPage from "../features/projects/attachments/ProjectAttachmentsPage.jsx";
import CalculationPage from "../features/projects/calculation/CalculationPage.jsx";
import InventoryPage from "../features/inventory/home.jsx";
import EmployeesPage from "../features/employees/personal.jsx";
import PurchasingPage from "../features/purchasing/purchasing.jsx";
import CompanySettingsPage from "../features/company-settings/CompanySettingsPage.jsx";
import UserProfilePage from "../features/user-profile/UserProfilePage.jsx";
import OfflineMergePage from "../features/offline/OfflineMergeView.jsx";
import ManagementLayout from "../features/management/layout/managementLayout.jsx";
import ManagementOverview from "../features/management/operating/overview.jsx";
import OfficePage from "../features/management/office/OfficePage.jsx";
import ManagementBoard from "../features/management/operating/projectBoard.jsx";
import ManagementTimeline from "../features/management/operating/projectTimeline.jsx";
import ManagementGoals from "../features/management/operating/annualGoals.jsx";
import ManagementRates from "../features/management/operating/hourlyRates.jsx";
import { ManagementDocuments } from "../features/management/documents/documents.jsx";
import ProtectedRoute from "./routing/ProtectedRoute.jsx";
import PublicRoute from "./routing/PublicRoute.jsx";
import CalendarPage from "../features/calendar/CalendarPage.jsx";
import WorkspaceRoot from "../shared/workspace/WorkspaceRoot.jsx";
import GlobalPhoneCallLayer from "../features/contact-history/GlobalPhoneCallLayer.jsx";
import OnboardingGate from "../features/onboarding/OnboardingGate.jsx";
import OnboardingPage from "../features/onboarding/OnboardingPage.jsx";
import GuidedHelpProvider from "../features/guided-help/GuidedHelpProvider.jsx";
import CommissionPage from "../features/commercial/CommissionPage.jsx";
import CommercialDocumentEditorPage from "../features/commercial/CommercialDocumentEditorPage.jsx";

function LegacyCadRedirect() {
  const { projectId } = useParams();
  return <Navigate to={`/Projects/Aufmas/${projectId}`} replace />;
}

const protectedPage = (element, requiredRole = "user", requiredFeatures = []) => (
  <ProtectedRoute requiredRole={requiredRole} requiredFeatures={requiredFeatures}>{element}</ProtectedRoute>
);
const editor = (page, title, options) => <MobileWorkspaceGuard title={title} {...options}>{page}</MobileWorkspaceGuard>;

export default function AppRouter() {
  return (
    <GlobalPhoneCallLayer>
      <WorkspaceRoot>
        <OfflineStatusCenter />
        <CacheRefreshBoundary>
          <OnboardingGate>
          <GuidedHelpProvider>
          <Routes>
          <Route path="/login" element={<PublicRoute><LoginPage /></PublicRoute>} />
          <Route path="/init" element={protectedPage(<OnboardingPage />, "admin")} />
          <Route path="/" element={protectedPage(<DashboardPage />, undefined)} />
          <Route path="/Aufgaben" element={protectedPage(<PersonalAssignmentsPage />)} />
          <Route path="/Mehr" element={protectedPage(<MobileMorePage />)} />
          <Route path="/Buero" element={protectedPage(<OfficeHome />, "admin")} />
          <Route path="/Buero/Auftraege" element={protectedPage(<AssignmentManagementPage />, "admin")} />

          <Route path="/Management" element={protectedPage(<ManagementLayout />, "admin", ["business-management"])}>
            <Route index element={<ManagementOverview />} />
            <Route path="Office" element={<OfficePage />} />
            <Route path="Board" element={<ManagementBoard />} />
            <Route path="Timeline" element={<ManagementTimeline />} />
            <Route path="Goals" element={<ManagementGoals />} />
            <Route path="Rates" element={<ManagementRates />} />
            <Route path="Setup/:step" element={<Navigate to="/Management/Rates" replace />} />
            <Route path="Hours" element={<Navigate to="/Management" replace />} />
            <Route path="Costs" element={<Navigate to="/Management/Rates" replace />} />
            <Route path="CostAccounting" element={<Navigate to="/Management/Rates" replace />} />
            <Route path="Calculation" element={<Navigate to="/Management/Rates" replace />} />
            <Route path="Assets" element={<Navigate to="/Management/Rates" replace />} />
            <Route path="Settings" element={<Navigate to="/CompanySettings?section=advanced&tab=management" replace />} />
            <Route path="Transactions" element={<Navigate to="/Management" replace />} />
          </Route>
          <Route path="/Documents" element={protectedPage(<ManagementLayout sidebarSelected={3} />, "admin", ["business-management"])}>
            <Route index element={<ManagementDocuments />} />
          </Route>

          <Route path="/Arbeitsvorbereitung" element={protectedPage(<WorkAreaAccess areaId="preparation"><PreparationHome /></WorkAreaAccess>)} />
          <Route path="/Fertigung" element={protectedPage(<ProductionHome />, "user", ["work-preparation"])} />
          <Route path="/Fertigung/Praxis/:jobId?" element={protectedPage(editor(<PraxisPage />, "Fertigungspraxis"), "user", ["work-preparation"])} />
          <Route path="/Projects" element={protectedPage(<ProjectOverviewPage />)} />
          <Route path="/Calendar" element={protectedPage(<CalendarPage />, "user", ["work-preparation"])} />
          <Route path="/Projects/:projectId" element={protectedPage(<ProjectHomePage />, "user", ["work-preparation"])} />
          <Route path="/Projects/Aufmas/:projectId" element={protectedPage(editor(<MeasurementPage />, "Aufmaß & Exposé"), "user", ["work-preparation"])} />
          <Route path="/Projects/CAD/:projectId" element={protectedPage(<LegacyCadRedirect />, "user", ["work-preparation"])} />
          <Route path="/Projects/List/Draft/:draftId?" element={protectedPage(<PartListDraftPage />, "user", ["work-preparation"])} />
          <Route path="/Projects/List/:projectId" element={protectedPage(<PartListPage />, "user", ["work-preparation"])} />
          <Route path="/Projects/Nesting/:projectId" element={protectedPage(editor(<NestingPage />, "Nesting"), "user", ["work-preparation"])} />
          <Route path="/Projects/Cut/:projectId" element={protectedPage(editor(<CuttingPage />, "Zuschnitt"), "user", ["work-preparation"])} />
          <Route path="/Projects/Time/:projectId" element={protectedPage(<TimeTrackingPage />, "user", ["work-preparation"])} />
          <Route path="/Projects/Create" element={protectedPage(editor(<CabinetEditorPage />, "Projekt anlegen"), "user", ["work-preparation"])} />
          <Route path="/Projects/Create/List" element={protectedPage(<PartListDraftPage />, "user", ["work-preparation"])} />
          <Route path="/Projects/Create/:id" element={protectedPage(<LegacyPartListProjectRedirect />, "user", ["work-preparation"])} />
          <Route path="/Projects/Preflight/:projectId" element={protectedPage(<ProjectPreflightPage />, "user", ["work-preparation"])} />
          <Route path="/Projects/Settings/:projectId" element={protectedPage(<ProjectSettingsPage />, "user", ["work-preparation"])} />
          <Route path="/Projects/Cabinet/:projectId" element={protectedPage(editor(<CabinetEditorPage />, "Schrankkonfigurator"), "user", ["work-preparation"])} />
          <Route path="/Projects/Cnc/:projectId" element={protectedPage(editor(<CncEditorPage />, "CNC-Übersicht"), "user", ["work-preparation"])} />
          <Route path="/Projects/Cnc/:projectId/Edit/:partId" element={protectedPage(editor(<CncPartEditorPage />, "CNC-Bauteileditor", { desktopOnly: true, viewer: "Cnc" }), "user", ["work-preparation"])} />
          <Route path="/Projects/Purchasing/:projectId" element={protectedPage(<ProjectPurchasingPage />, "user", ["work-preparation", "shop"])} />
          <Route path="/Projects/Attachments/:projectId" element={protectedPage(<ProjectAttachmentsPage />, "user", ["work-preparation"])} />
          <Route path="/Projects/Calculation/:projectId" element={protectedPage(<CalculationPage />, "user", ["work-preparation", "calculation"])} />

          <Route path="/Storage" element={protectedPage(<InventoryPage />, "user", ["work-preparation"])} />
          <Route path="/Mitarbeiter" element={protectedPage(<EmployeesPage />, "user", ["work-preparation"])} />
          <Route path="/Purchasing" element={protectedPage(<PurchasingPage />, "user", ["shop"])} />

          <Route path="/Kontakte" element={protectedPage(<ContactsPage />, "admin", ["crm"])} />
          <Route path="/Kontakte/new" element={protectedPage(<NewContactPage />, "admin", ["crm"])} />
          <Route path="/Kontakte/info/:userid" element={protectedPage(<ContactDetailsPage />, "admin", ["crm"])} />
          <Route path="/Kontakte/:userid" element={protectedPage(<ContactDetailsPage />, "admin", ["crm"])} />
          <Route path="/Kontakte/info/:userid/crm" element={protectedPage(<ContactDetailsPage section="crm" />, "admin", ["crm"])} />
          <Route path="/Kontakte/info/:userid/projekte" element={protectedPage(<ContactDetailsPage section="projects" />, "admin", ["crm"])} />
          <Route path="/Kontakte/info/:userid/dokumente" element={protectedPage(<ContactDetailsPage section="documents" />, "admin", ["crm"])} />
          <Route path="/Kontakte/edit/:userid" element={protectedPage(<EditContactPage />, "admin", ["crm"])} />
          <Route path="/Kontakte/NewProject/:userId" element={protectedPage(editor(<CabinetEditorPage />, "Projekt anlegen"), "admin", ["crm", "work-preparation"])} />
          <Route path="/Kommissionen/:commissionId" element={protectedPage(<CommissionPage />, "admin", ["crm", "work-preparation", "calculation"])} />
          <Route path="/Belege/neu" element={protectedPage(<CommercialDocumentEditorPage />, "admin", ["crm"])} />
          <Route path="/Belege/:documentId" element={protectedPage(<CommercialDocumentEditorPage />, "user", ["crm"])} />

          <Route path="/CompanySettings" element={protectedPage(<CompanySettingsPage />, "user")} />
          <Route path="/User" element={protectedPage(<UserProfilePage />)} />
          <Route path="/Offline/Merge/:conflictKey" element={protectedPage(<OfflineMergePage />, "user", ["work-preparation"])} />
          <Route path="*" element={protectedPage(<WorkAreaLayout title="Seite nicht gefunden">
            <Link to="/" className="ui-button">Zur Startseite</Link>
          </WorkAreaLayout>)} />
          </Routes>
          </GuidedHelpProvider>
          </OnboardingGate>
        </CacheRefreshBoundary>
      </WorkspaceRoot>
    </GlobalPhoneCallLayer>
  );
}
