import { lazy, Suspense, useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ToastProvider } from './contexts/ToastContext';
import { PageCacheProvider } from './contexts/PageCacheContext';
import { OrgProvider, useOrg } from './contexts/OrgContext';
import { supabase } from './lib/supabase';
// Kept eager: everything on the critical path to first paint (sign-in, shell).
import SignIn from './components/SignIn';
import ResetPassword from './components/ResetPassword';
import Layout from './components/Layout';
import LandingPage from './components/LandingPage';
import { TourProvider } from './components/GuidedTour/TourProvider';
import TourOverlay from './components/GuidedTour/TourOverlay';

// Every page is code-split so users only download the page they open,
// instead of the whole app in one bundle.
// Lazy import that survives a stale deploy: if a route's code chunk 404s
// (its hashed filename changed after a new build) the SPA fallback returns
// index.html, which used to crash with "Unexpected token <". Reload once to
// pull the fresh index instead; the 10s guard prevents a reload loop if a
// chunk is genuinely broken.
function lazyRetry(factory: () => Promise<{ default: any }>) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      const key = 'vr:lastChunkReload';
      const last = Number(sessionStorage.getItem(key) || 0);
      if (Date.now() - last > 10000) {
        sessionStorage.setItem(key, String(Date.now()));
        window.location.reload();
        return new Promise<{ default: any }>(() => {});
      }
      throw err;
    }
  });
}

const Dashboard = lazyRetry(() => import('./components/Dashboard'));
const Customers = lazyRetry(() => import('./components/Customers'));
const CronMonitor = lazyRetry(() => import('./components/CronMonitor'));
const SchedulerLogs = lazyRetry(() => import('./components/SchedulerLogs'));
const AcumaticaInvoiceTest = lazyRetry(() => import('./components/AcumaticaInvoiceTest'));
const AcumaticaCustomers = lazyRetry(() => import('./components/AcumaticaCustomers'));
const AcumaticaInvoices = lazyRetry(() => import('./components/AcumaticaInvoices'));
const AcumaticaPayments = lazyRetry(() => import('./components/AcumaticaPayments'));
const InvoiceStatusAnalytics = lazyRetry(() => import('./components/InvoiceStatusAnalytics'));
const PaymentAnalytics = lazyRetry(() => import('./components/PaymentAnalytics'));
const CustomerReportsMonthly = lazyRetry(() => import('./components/CustomerReportsMonthly'));
const CustomerReportTemplates = lazyRetry(() => import('./components/CustomerReportTemplates'));
const SystemDocumentation = lazyRetry(() => import('./components/SystemDocumentation'));
const WebhookConfiguration = lazyRetry(() => import('./components/WebhookConfiguration'));
const SyncStatusDashboard = lazyRetry(() => import('./components/SyncStatusDashboard'));
const SyncConfiguration = lazyRetry(() => import('./components/SyncConfiguration'));
const InvoiceStatusAdminPanel = lazyRetry(() => import('./components/InvoiceStatusAdminPanel'));
const AcumaticaFilesTest = lazyRetry(() => import('./components/AcumaticaFilesTest'));
const RemindersPortal = lazyRetry(() => import('./components/RemindersPortal'));
const ProposedReminderRulesSettings = lazyRetry(() => import('./components/ProposedReminderRulesSettings'));
const AcumaticaCredentialTester = lazyRetry(() => import('./components/AcumaticaCredentialTester'));
const BatchApplicationFetcher = lazyRetry(() => import('./components/BatchApplicationFetcher'));
const BulkApplicationFetcher = lazyRetry(() => import('./components/BulkApplicationFetcher'));
const SyncChangeLogsViewer = lazyRetry(() => import('./components/SyncChangeLogsViewer'));
const SyncDiagnostic = lazyRetry(() => import('./components/SyncDiagnostic'));
const PaymentStructureDiagnostic = lazyRetry(() => import('./components/PaymentStructureDiagnostic'));
const PaymentAttachmentTest = lazyRetry(() => import('./components/PaymentAttachmentTest'));
const RecentSyncApplicationCheck = lazyRetry(() => import('./components/RecentSyncApplicationCheck'));
const PaymentCountComparison = lazyRetry(() => import('./components/PaymentCountComparison'));
const PaymentApplicationStatus = lazyRetry(() => import('./components/PaymentApplicationStatus'));
const PaymentApplicationResync = lazyRetry(() => import('./components/PaymentApplicationResync'));
const OrphanedInvoiceFixer = lazyRetry(() => import('./components/OrphanedInvoiceFixer'));
const ApplicationDateDiagnostic = lazyRetry(() => import('./components/ApplicationDateDiagnostic'));
const InvoiceFormatChecker = lazyRetry(() => import('./components/InvoiceFormatChecker'));
const AcumaticaInvoiceVariationChecker = lazyRetry(() => import('./components/AcumaticaInvoiceVariationChecker'));
const OrphanedApplicationDiagnostic = lazyRetry(() => import('./components/OrphanedApplicationDiagnostic'));
const InvoiceDateComparison = lazyRetry(() => import('./components/InvoiceDateComparison'));
const CollectionTicketing = lazyRetry(() => import('./components/CollectionTicketing'));
const MyAssignments = lazyRetry(() => import('./components/MyAssignments'));
const CollectorHub = lazyRetry(() => import('./components/CollectorHub'));
const RevenueAnalytics = lazyRetry(() => import('./components/RevenueAnalytics'));
const CustomerAnalyticsPage = lazyRetry(() => import('./components/CustomerAnalyticsPage'));
const UserActivityAnalytics = lazyRetry(() => import('./components/UserActivityAnalytics'));
const CollectorControlPanel = lazyRetry(() => import('./components/CollectorControlPanel'));
const UserApprovalPanel = lazyRetry(() => import('./components/UserApprovalPanel'));
const PaymentApplicationDiagnostic = lazyRetry(() => import('./components/PaymentApplicationDiagnostic'));
const PasswordResetTester = lazyRetry(() => import('./components/PasswordResetTester'));
const TestPaymentAppAndAttachmentSync = lazyRetry(() => import('./components/TestPaymentAppAndAttachmentSync'));
const AutoBackfillMonitor = lazyRetry(() => import('./components/AutoBackfillMonitor'));
const PaymentStatusDiagnostic = lazyRetry(() => import('./components/PaymentStatusDiagnostic'));
const PaymentDateRangeResync = lazyRetry(() => import('./components/PaymentDateRangeResync'));
const LiveSyncMonitor = lazyRetry(() => import('./components/LiveSyncMonitor'));
const PaymentSyncHealthCheck = lazyRetry(() => import('./components/PaymentSyncHealthCheck'));
const PaymentSyncDiagnostic = lazyRetry(() => import('./components/PaymentSyncDiagnostic'));
const DeveloperTools = lazyRetry(() => import('./components/DeveloperTools').then(m => ({ default: m.DeveloperTools })));
const Refetch2024Payments = lazyRetry(() => import('./components/Refetch2024Payments'));
const BackfillDocDates = lazyRetry(() => import('./components/BackfillDocDates'));
const AcumaticaPaymentFetch = lazyRetry(() => import('./components/AcumaticaPaymentFetch'));
const AdminCreateUser = lazyRetry(() => import('./components/AdminCreateUser'));
const ResendTemporaryPassword = lazyRetry(() => import('./components/ResendTemporaryPassword'));
const ForceDeleteUser = lazyRetry(() => import('./components/ForceDeleteUser'));
const EditUserProfile = lazyRetry(() => import('./components/EditUserProfile'));
const TicketStatusManagement = lazyRetry(() => import('./components/TicketStatusManagement'));
const InvoiceColorStatusManagement = lazyRetry(() => import('./components/InvoiceColorStatusManagement'));
const SyncHealthDashboard = lazyRetry(() => import('./components/SyncHealthDashboard'));
const AutoTicketRules = lazyRetry(() => import('./components/AutoTicketRules'));
const VoidedPaymentAnalysis = lazyRetry(() => import('./components/VoidedPaymentAnalysis'));
const VoidedPaymentsByDate = lazyRetry(() => import('./components/VoidedPaymentsByDate'));
const Last15DaysPaymentFetch = lazyRetry(() => import('./components/Last15DaysPaymentFetch'));
const ConnectionDiagnostic = lazyRetry(() => import('./components/ConnectionDiagnostic'));
const PaymentBreakdown = lazyRetry(() => import('./components/PaymentBreakdown'));
const InvoiceBreakdown = lazyRetry(() => import('./components/InvoiceBreakdown'));
const EmailSettings = lazyRetry(() => import('./components/EmailSettings'));
const TicketDetailPage = lazyRetry(() => import('./components/TicketDetailPage'));
const CustomerStatements = lazyRetry(() => import('./components/CustomerStatements'));
const StatementSettings = lazyRetry(() => import('./components/StatementSettings'));
const Mailbox = lazyRetry(() => import('./components/Mailbox'));
const ApiKeyManagement = lazyRetry(() => import('./components/ApiKeyManagement'));
const CronJobsMonitor = lazyRetry(() => import('./components/CronJobsMonitor'));
const InvoiceAnalyticsPage = lazyRetry(() => import('./components/InvoiceAnalyticsPage'));
const SuperAdminDashboard = lazyRetry(() => import('./components/SuperAdminDashboard'));

function LoadingScreen() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex items-center justify-center">
      <div className="text-center">
        <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-blue-500 mx-auto mb-4"></div>
        <p className="text-slate-400">Loading...</p>
      </div>
    </div>
  );
}

// Lightweight fallback shown while a code-split page chunk downloads.
function PageLoading() {
  return (
    <div className="min-h-[50vh] flex items-center justify-center">
      <div className="animate-spin rounded-full h-10 w-10 border-2 border-blue-500 border-t-transparent" />
    </div>
  );
}

function getDefaultRouteForRole(role: string, orgSlug: string): string {
  // Everyone lands on the dashboard overview.
  switch (role) {
    case 'admin':
    case 'collector':
    default:
      return `/${orgSlug}/dashboard`;
  }
}

// Client-side guard for admin-only pages (dev/diagnostic tools, secret viewers,
// user management). The privileged BACKENDS are separately locked down (edge-fn
// admin checks + RLS); this stops non-admins from opening the pages by URL.
function RequireAdmin({ children }: { children: JSX.Element }) {
  const { profile } = useAuth();
  if (!profile || profile.role !== 'admin') {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center text-center p-8">
        <p className="text-lg font-semibold text-gray-900">Admin access required</p>
        <p className="text-sm text-gray-500 mt-1">You don’t have permission to view this page.</p>
      </div>
    );
  }
  return children;
}

function OrgAppContent() {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const { user, profile, loading } = useAuth();

  if (loading) {
    return <LoadingScreen />;
  }

  if (!user || !profile) {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <Routes>
          <Route path="reset-password" element={<ResetPassword />} />
          <Route path="connection-test" element={<ConnectionDiagnostic />} />
          <Route path="*" element={<SignIn />} />
        </Routes>
      </Suspense>
    );
  }

  const defaultRoute = getDefaultRouteForRole(profile.role, orgSlug || '');

  return (
    <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route path="signin" element={<Navigate to={defaultRoute} replace />} />
        <Route path="reset-password" element={<ResetPassword />} />

        <Route path="/" element={<Layout />}>
          <Route index element={<Navigate to={defaultRoute} replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          {/* The Inbox is the embedded webmail (old email system removed). */}
          <Route path="inbox" element={<Mailbox />} />
          <Route path="customers" element={<Customers />} />
          <Route path="schedule" element={<CronMonitor />} />
          <Route path="logs" element={<SchedulerLogs />} />
          <Route path="acumatica" element={<AcumaticaInvoiceTest />} />
          <Route path="acumatica-customers" element={<AcumaticaCustomers />} />
          <Route path="acumatica-invoices" element={<AcumaticaInvoices />} />
          <Route path="acumatica-payments" element={<AcumaticaPayments />} />
          <Route path="invoice-analytics" element={<InvoiceAnalyticsPage />} />
          <Route path="payment-analytics" element={<PaymentAnalytics />} />
          <Route path="payment-breakdown" element={<PaymentBreakdown />} />
          <Route path="invoice-breakdown" element={<InvoiceBreakdown />} />
          <Route path="voided-payment-analysis" element={<VoidedPaymentAnalysis />} />
          <Route path="voided-payments-by-date" element={<VoidedPaymentsByDate />} />
          <Route path="webhooks" element={<RequireAdmin><WebhookConfiguration /></RequireAdmin>} />
          <Route path="sync-status" element={<SyncStatusDashboard />} />
          <Route path="sync-config" element={<RequireAdmin><SyncConfiguration /></RequireAdmin>} />
          <Route path="invoice-status-admin" element={<RequireAdmin><InvoiceStatusAdminPanel /></RequireAdmin>} />
          <Route path="invoice-status-analytics" element={<InvoiceStatusAnalytics />} />
          <Route path="customer-reports" element={<CustomerReportsMonthly />} />
          <Route path="customer-statements" element={<CustomerStatements />} />
          <Route path="statement-settings" element={<StatementSettings />} />
          <Route path="mailbox" element={<Mailbox />} />
          <Route path="customer-report-templates" element={<CustomerReportTemplates />} />
          <Route path="system-documentation" element={<SystemDocumentation />} />
          <Route path="acumatica-files-test" element={<AcumaticaFilesTest />} />
          <Route path="reminders" element={<RemindersPortal />} />
          <Route path="proposed-reminder-rules" element={<ProposedReminderRulesSettings />} />
          <Route path="credential-tester" element={<RequireAdmin><AcumaticaCredentialTester /></RequireAdmin>} />
          <Route path="batch-fetcher" element={<BatchApplicationFetcher />} />
          <Route path="bulk-fetcher" element={<BulkApplicationFetcher />} />
          <Route path="sync-logs" element={<SyncChangeLogsViewer />} />
          <Route path="sync-diagnostic" element={<SyncDiagnostic />} />
          <Route path="payment-diagnostic" element={<PaymentStructureDiagnostic />} />
          <Route path="payment-attachment-test" element={<PaymentAttachmentTest />} />
          <Route path="recent-sync-app-check" element={<RecentSyncApplicationCheck />} />
          <Route path="payment-count" element={<PaymentCountComparison />} />
          <Route path="payment-app-status" element={<PaymentApplicationStatus />} />
          <Route path="payment-app-resync" element={<PaymentApplicationResync onBack={() => window.history.back()} />} />
          <Route path="orphaned-invoice-fixer" element={<OrphanedInvoiceFixer />} />
          <Route path="application-date-diagnostic" element={<ApplicationDateDiagnostic />} />
          <Route path="invoice-format-checker" element={<InvoiceFormatChecker />} />
          <Route path="invoice-variation-checker" element={<AcumaticaInvoiceVariationChecker />} />
          <Route path="invoice-date-comparison" element={<InvoiceDateComparison onBack={() => window.history.back()} />} />
          <Route path="orphaned-application-diagnostic" element={<OrphanedApplicationDiagnostic />} />
          <Route path="collection-ticketing" element={<CollectionTicketing />} />
          <Route path="ticket/:ticketId" element={<TicketDetailPage />} />
          <Route path="my-assignments" element={<MyAssignments />} />
          <Route path="collector-performance" element={<CollectorHub />} />
          <Route path="revenue-analytics" element={<RevenueAnalytics />} />
          <Route path="customer-analytics" element={<CustomerAnalyticsPage />} />
          <Route path="user-activity" element={<UserActivityAnalytics />} />
          <Route path="collector-control-panel" element={<CollectorControlPanel />} />
          <Route path="collector-monitoring" element={<CollectorHub onBack={() => window.history.back()} />} />
          <Route path="user-approval" element={<RequireAdmin><UserApprovalPanel /></RequireAdmin>} />
          <Route path="create-user" element={<RequireAdmin><AdminCreateUser /></RequireAdmin>} />
          <Route path="users/:userId/edit" element={<RequireAdmin><EditUserProfile /></RequireAdmin>} />
          <Route path="payment-app-diagnostic" element={<PaymentApplicationDiagnostic />} />
          <Route path="password-reset-tester" element={<RequireAdmin><PasswordResetTester /></RequireAdmin>} />
          <Route path="test-payment-sync" element={<TestPaymentAppAndAttachmentSync />} />
          <Route path="auto-backfill" element={<AutoBackfillMonitor />} />
          <Route path="payment-status-diagnostic" element={<PaymentStatusDiagnostic />} />
          <Route path="payment-date-range-resync" element={<PaymentDateRangeResync />} />
          <Route path="live-sync-monitor" element={<LiveSyncMonitor />} />
          <Route path="payment-sync-health" element={<PaymentSyncHealthCheck />} />
          <Route path="payment-sync-diagnostic" element={<PaymentSyncDiagnostic />} />
          <Route path="developer-tools" element={<RequireAdmin><DeveloperTools /></RequireAdmin>} />
          <Route path="refetch-2024-payments" element={<Refetch2024Payments />} />
          <Route path="backfill-doc-dates" element={<BackfillDocDates />} />
          <Route path="payment-bulk-fetch" element={<AcumaticaPaymentFetch onBack={() => window.history.back()} />} />
          <Route path="resend-temp-password" element={<RequireAdmin><ResendTemporaryPassword onBack={() => window.history.back()} /></RequireAdmin>} />
          <Route path="force-delete-user" element={<RequireAdmin><ForceDeleteUser onBack={() => window.history.back()} /></RequireAdmin>} />
          <Route path="ticket-status-settings" element={<TicketStatusManagement onBack={() => window.history.back()} />} />
          <Route path="invoice-color-settings" element={<InvoiceColorStatusManagement onBack={() => window.history.back()} />} />
          <Route path="auto-ticket-rules" element={<AutoTicketRules onBack={() => window.history.back()} />} />
          <Route path="sync-health" element={<SyncHealthDashboard />} />
          <Route path="last-15-days-payments" element={<Last15DaysPaymentFetch />} />
          <Route path="email-settings" element={<RequireAdmin><EmailSettings /></RequireAdmin>} />
          <Route path="api-keys" element={<RequireAdmin><ApiKeyManagement /></RequireAdmin>} />
          <Route path="cron-jobs" element={<CronJobsMonitor />} />
        </Route>

        <Route path="*" element={<Navigate to={defaultRoute} replace />} />
      </Routes>
    </Suspense>
  );
}

function OrgGate() {
  const { org, loading, error } = useOrg();
  const { profile, loading: authLoading } = useAuth();

  if (loading || authLoading) {
    return <LoadingScreen />;
  }

  if (error === 'Database temporarily unavailable. Please refresh the page.') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center max-w-md p-8">
          <div className="w-16 h-16 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
            </svg>
          </div>
          <h2 className="text-xl font-semibold text-gray-900 mb-2">Temporary Connection Issue</h2>
          <p className="text-gray-600 mb-6">The database is momentarily unavailable. This usually resolves within a few seconds.</p>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-2.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium"
          >
            Refresh Page
          </button>
        </div>
      </div>
    );
  }

  if (error || !org) {
    return <LandingPage />;
  }

  // A signed-in user looking at an organization that is not theirs: send them to
  // their own. Crash recovery used to land everyone on /demo, where their own
  // data still showed (Layout never prints the org name) so they would carry on
  // working in the wrong slug until a write failed with a raw RLS error -- and
  // they could bookmark it and stay there. Super admins switch orgs on purpose.
  if (profile && profile.organization_id && !profile.is_super_admin
      && profile.organization_id !== org.id) {
    return <WrongOrgRedirect ownOrgId={profile.organization_id} />;
  }

  return (
    <PageCacheProvider>
      <TourProvider>
        <OrgAppContent />
        <TourOverlay />
      </TourProvider>
    </PageCacheProvider>
  );
}

/**
 * Resolve the user's own organization slug and send them there. Rendered only
 * when the URL names an organization the user does not belong to.
 */
function WrongOrgRedirect({ ownOrgId }: { ownOrgId: string }) {
  const [slug, setSlug] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    supabase
      .from('organizations')
      .select('slug')
      .eq('id', ownOrgId)
      .maybeSingle()
      .then(({ data }) => {
        if (!live) return;
        if (data?.slug) setSlug(data.slug);
        else setFailed(true);
      });
    return () => { live = false; };
  }, [ownOrgId]);

  if (failed) return <LandingPage />;
  if (!slug) return <LoadingScreen />;
  return <Navigate to={`/${slug}`} replace />;
}

function OrgWrapper() {
  return (
    <OrgProvider>
      <OrgGate />
    </OrgProvider>
  );
}

function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Suspense fallback={<LoadingScreen />}>
            <Routes>
              <Route path="/" element={<Navigate to="/demo" replace />} />
              <Route path="/developer" element={<SuperAdminDashboard />} />
              <Route path="/connection-test" element={<ConnectionDiagnostic />} />
              <Route path="/:orgSlug/*" element={<OrgWrapper />} />
            </Routes>
          </Suspense>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
