import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AppProvider, useApp } from './context/AppContext';
import { AppShell } from './components/AppShell';
import { BrandMark } from './components/BrandMark';
import { LoginPage } from './pages/LoginPage';
import { HomePage } from './pages/HomePage';
import { AdminPage } from './pages/AdminPage';
import { ModulePlaceholder } from './pages/ModulePlaceholder';

function AppRoutes() {
  const { user, loadingAuth } = useApp();

  if (loadingAuth) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F6F5F2]">
        <BrandMark size="lg" className="animate-pulse" />
        <p className="font-[var(--font-mono)] text-[11px] uppercase tracking-[0.14em] text-stone-500">
          Loading Vulcan Ops
        </p>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route
          path="/memos"
          element={
            <ModulePlaceholder
              num="02"
              title="3-Quote Procurement & Finance Memos"
              description="Camera-ready vendor quote uploads, CEO/Director single sign-off, auto-drafted Finance Memos, GM lock with official branded PDF, and Finance payment closure."
            />
          }
        />
        <Route
          path="/leave"
          element={
            <ModulePlaceholder
              num="03"
              title="Leave Management"
              description="Unified leave balance across all 4 subsidiaries, live overlap visibility, 2-step Admin Manager → Senior Management approval, and Google Calendar sync."
            />
          }
        />
        <Route
          path="/tasks"
          element={
            <ModulePlaceholder
              num="04"
              title="Projects, Quick Tasks & Digest"
              description="Cross-entity projects, standalone one-off operational tasks, Kanban, Timeline, Executive Portfolio rollup, and the 7:30 AM GMT Morning Action Digest."
            />
          }
        />
        <Route
          path="/hub"
          element={
            <ModulePlaceholder
              num="05"
              title="Company Hub & Learning Center"
              description="Group-wide announcements, HR policies, subsidiary SOP libraries backed by Google Shared Drives, and Read & Acknowledge compliance tracking."
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AppProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AppProvider>
    </MotionConfig>
  );
}
