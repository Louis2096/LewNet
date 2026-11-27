import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { PageLoader } from './components/ui/Misc';
import { AppLayout } from './layout/AppLayout';
import { ForgotPasswordPage, InvitePage, LoginPage, RegisterPage, ResetPasswordPage, SetupPage } from './pages/auth/AuthPages';
import { ChangePasswordPage } from './pages/auth/ChangePassword';
import { DashboardPage } from './pages/Dashboard';
import { ForbiddenPage, NotFoundPage } from './pages/Errors';

const NotificationsPage = lazy(() => import('./pages/Notifications'));
const SearchPage = lazy(() => import('./pages/Search'));
const ProfilePage = lazy(() => import('./pages/Profile'));
const UsersPage = lazy(() => import('./pages/admin/Users'));
const RolesPage = lazy(() => import('./pages/admin/Roles'));
const SettingsPage = lazy(() => import('./pages/admin/Settings'));
const AuditPage = lazy(() => import('./pages/admin/Audit'));
const LicensesList = lazy(() => import('./modules/licenses/LicensesList'));
const LicenseDetail = lazy(() => import('./modules/licenses/LicenseDetail'));
const LicenseFormPage = lazy(() => import('./modules/licenses/LicenseForm'));
const ProductsList = lazy(() => import('./modules/licenses/ProductsList'));
const ProductDetail = lazy(() => import('./modules/licenses/ProductDetail'));
const IntegrationPage = lazy(() => import('./modules/licenses/Integration'));
const OrganizationsList = lazy(() => import('./modules/contacts/OrganizationsList'));
const OrganizationDetail = lazy(() => import('./modules/contacts/OrganizationDetail'));
const PersonsList = lazy(() => import('./modules/contacts/PersonsList'));
const PersonDetail = lazy(() => import('./modules/contacts/PersonDetail'));
const AssetsList = lazy(() => import('./modules/assets/AssetsList'));
const AssetDetail = lazy(() => import('./modules/assets/AssetDetail'));
const WorkbookList = lazy(() => import('./modules/spreadsheets/WorkbookList'));
const WorkbookEditor = lazy(() => import('./modules/spreadsheets/WorkbookEditor'));

function Guard({ perm, anyOf, module, children }: { perm?: string; anyOf?: string[]; module?: string; children: ReactNode }) {
  const { can, canAny, hasModule } = useAuth();
  if (module && !hasModule(module)) return <NotFoundPage />;
  if (perm && !can(perm)) return <ForbiddenPage />;
  if (anyOf && !canAny(...anyOf)) return <ForbiddenPage />;
  return <Suspense fallback={<PageLoader />}>{children}</Suspense>;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, system } = useAuth();
  const location = useLocation();
  if (loading || !system) return <PageLoader />;
  if (system.needsSetup) return <Navigate to="/setup" replace />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (user.mustChangePassword) return <ChangePasswordPage />;
  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/setup" element={<SetupPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/invite" element={<InvitePage />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="search" element={<Guard><SearchPage /></Guard>} />
        <Route path="notifications" element={<Guard><NotificationsPage /></Guard>} />
        <Route path="profile" element={<Guard><ProfilePage /></Guard>} />

        <Route path="licenses" element={<Guard module="licenses" perm="licenses.view"><LicensesList /></Guard>} />
        <Route path="licenses/new" element={<Guard module="licenses" perm="licenses.manage"><LicenseFormPage /></Guard>} />
        <Route path="licenses/products" element={<Guard module="licenses" perm="licenses.view"><ProductsList /></Guard>} />
        <Route path="licenses/products/:id" element={<Guard module="licenses" perm="licenses.view"><ProductDetail /></Guard>} />
        <Route path="licenses/integration" element={<Guard module="licenses" perm="licenses.view"><IntegrationPage /></Guard>} />
        <Route path="licenses/:id" element={<Guard module="licenses" perm="licenses.view"><LicenseDetail /></Guard>} />
        <Route path="licenses/:id/edit" element={<Guard module="licenses" perm="licenses.manage"><LicenseFormPage /></Guard>} />

        <Route path="contacts" element={<Navigate to="/contacts/organizations" replace />} />
        <Route path="contacts/organizations" element={<Guard module="contacts" perm="contacts.view"><OrganizationsList /></Guard>} />
        <Route path="contacts/organizations/:id" element={<Guard module="contacts" perm="contacts.view"><OrganizationDetail /></Guard>} />
        <Route path="contacts/persons" element={<Guard module="contacts" perm="contacts.view"><PersonsList /></Guard>} />
        <Route path="contacts/persons/:id" element={<Guard module="contacts" perm="contacts.view"><PersonDetail /></Guard>} />

        <Route path="assets" element={<Guard module="assets" perm="assets.view"><AssetsList /></Guard>} />
        <Route path="assets/:id" element={<Guard module="assets" perm="assets.view"><AssetDetail /></Guard>} />

        <Route path="spreadsheets" element={<Guard module="spreadsheets" anyOf={['spreadsheets.view', 'spreadsheets.create']}><WorkbookList /></Guard>} />
        <Route path="spreadsheets/:id" element={<Guard module="spreadsheets" anyOf={['spreadsheets.view', 'spreadsheets.create']}><WorkbookEditor /></Guard>} />

        <Route path="admin" element={<Navigate to="/admin/users" replace />} />
        <Route path="admin/users" element={<Guard perm="admin.users"><UsersPage /></Guard>} />
        <Route path="admin/users/:id" element={<Guard perm="admin.users"><UsersPage /></Guard>} />
        <Route path="admin/roles" element={<Guard perm="admin.roles"><RolesPage /></Guard>} />
        <Route path="admin/settings" element={<Guard perm="admin.settings"><SettingsPage /></Guard>} />
        <Route path="admin/audit" element={<Guard perm="admin.audit"><AuditPage /></Guard>} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
