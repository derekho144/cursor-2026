import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Suspense } from "react";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { LanguageProvider } from "./contexts/LanguageContext";
import { lazyRetry } from "./lib/lazyRetry";
import { useAuth } from "./_core/hooks/useAuth";
import LoginScreen from "./components/LoginScreen";
import { DashboardLayoutSkeleton } from "./components/DashboardLayoutSkeleton";
import { Button } from "./components/ui/button";

// Lazy-load ALL admin pages so login does not wait on Dashboard/recharts.
const Dashboard = lazyRetry(() => import("./pages/Dashboard"));
const QuotesList = lazyRetry(() => import("./pages/QuotesList"));
const QuoteForm = lazyRetry(() => import("./pages/QuoteForm"));
const QuoteDetail = lazyRetry(() => import("./pages/QuoteDetail"));
const AdExpenses = lazyRetry(() => import("./pages/AdExpenses"));
const AdSync = lazyRetry(() => import("./pages/AdSync"));
const MonthlyReport = lazyRetry(() => import("./pages/MonthlyReport"));
const PlatformEfficiency = lazyRetry(() => import("./pages/PlatformEfficiency"));
const GoogleAdsQuality = lazyRetry(() => import("./pages/GoogleAdsQuality"));
const GrowthPriorities = lazyRetry(() => import("./pages/GrowthPriorities"));
const GrowthCockpit = lazyRetry(() => import("./pages/GrowthCockpit"));
const ClientsList = lazyRetry(() => import("./pages/ClientsList"));
const ClientDetail = lazyRetry(() => import("./pages/ClientDetail"));
const DeliveryList = lazyRetry(() => import("./pages/DeliveryList"));
const DeliveryPage = lazyRetry(() => import("./pages/DeliveryPage"));
const SignPage = lazyRetry(() => import("./pages/SignPage"));
const QuotePrintPage = lazyRetry(() => import("./pages/QuotePrintPage"));
const EmailInquiries = lazyRetry(() => import("./pages/EmailInquiries"));
const FreehunterBoard = lazyRetry(() => import("./pages/FreehunterBoard"));
const Expenses = lazyRetry(() => import("./pages/Expenses"));
const LoyaltyPage = lazyRetry(() => import("./pages/Loyalty"));
const ReceiptPrintPage = lazyRetry(() => import("./pages/ReceiptPrintPage"));
const QuoteFollowUp = lazyRetry(() => import("./pages/QuoteFollowUp"));
const PitchOutreach = lazyRetry(() => import("./pages/PitchOutreach"));
const LinkedInOps = lazyRetry(() => import("./pages/LinkedInOps"));
const AcceptedMerchantsBank = lazyRetry(() => import("./pages/AcceptedMerchantsBank"));
const Employees = lazyRetry(() => import("./pages/Employees"));
const PricingLearning = lazyRetry(() => import("./pages/PricingLearning"));

function PageLoader() {
  return (
    <div className="flex items-center justify-center h-screen bg-background">
      <div
        className="w-6 h-6 border-2 border-t-transparent rounded-full animate-spin"
        style={{ borderColor: "rgba(212,168,67,0.6)", borderTopColor: "transparent" }}
      />
    </div>
  );
}

/** Token / public pages — no admin auth gate. */
function PublicRouter() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Switch>
        <Route path="/delivery/:token" component={DeliveryPage} />
        <Route path="/sign/:token" component={SignPage} />
        <Route path="/receipt/:token" component={ReceiptPrintPage} />
        <Route>
          <AdminApp />
        </Route>
      </Switch>
    </Suspense>
  );
}

function AdminRouter() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Switch>
        <Route path="/" component={Dashboard} />
        {/* Alias: bookmarks / shared links to /login should show the login gate, not 404 */}
        <Route path="/login" component={Dashboard} />
        <Route path="/quotes" component={QuotesList} />
        <Route path="/quotes/accepted-merchants" component={AcceptedMerchantsBank} />
        <Route path="/quotes/new" component={QuoteForm} />
        <Route path="/quotes/:id/edit" component={QuoteForm} />
        <Route path="/quotes/:id" component={QuoteDetail} />
        <Route path="/ad-expenses" component={AdExpenses} />
        <Route path="/ad-sync" component={AdSync} />
        <Route path="/reports" component={MonthlyReport} />
        <Route path="/platform-efficiency" component={PlatformEfficiency} />
        <Route path="/google-ads-quality" component={GoogleAdsQuality} />
        <Route path="/growth-priorities" component={GrowthPriorities} />
        <Route path="/growth-cockpit" component={GrowthCockpit} />
        <Route path="/clients" component={ClientsList} />
        <Route path="/clients/:id" component={ClientDetail} />
        <Route path="/deliveries" component={DeliveryList} />
        <Route path="/print/quote/:id" component={QuotePrintPage} />
        <Route path="/email-inquiries" component={EmailInquiries} />
        <Route path="/freehunter-board" component={FreehunterBoard} />
        <Route path="/expenses" component={Expenses} />
        <Route path="/loyalty" component={LoyaltyPage} />
        <Route path="/follow-up" component={QuoteFollowUp} />
        <Route path="/pitch-outreach" component={PitchOutreach} />
        <Route path="/linkedin-ops" component={LinkedInOps} />
        <Route path="/employees" component={Employees} />
        <Route path="/pricing-learning" component={PricingLearning} />
        <Route path="/404" component={NotFound} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

/**
 * Auth gate for admin UI: show login before downloading Dashboard/recharts.
 * Public routes (delivery/sign/receipt) never enter here.
 */
function AdminApp() {
  const { loading, user, logout } = useAuth();

  if (loading) return <DashboardLayoutSkeleton />;
  if (!user) return <LoginScreen />;

  if (user.role !== "admin" && user.isActive === false) {
    return (
      <div
        className="flex items-center justify-center min-h-screen"
        style={{ background: "#0a0a0a" }}
      >
        <div className="flex flex-col items-center gap-6 p-8 max-w-sm w-full text-center">
          <h2 className="text-lg font-light text-foreground">帳戶已停用</h2>
          <p className="text-sm text-muted-foreground">
            你的員工帳戶尚未開啟使用，請聯絡管理員。
          </p>
          <Button onClick={() => logout()} variant="outline" className="w-full">
            登出
          </Button>
        </div>
      </div>
    );
  }

  return <AdminRouter />;
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <LanguageProvider>
          <TooltipProvider>
            <Toaster
              theme="dark"
              toastOptions={{
                style: {
                  background: "#111",
                  border: "1px solid rgba(212,168,67,0.3)",
                  color: "#e8e0d0",
                },
              }}
            />
            <PublicRouter />
          </TooltipProvider>
        </LanguageProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
