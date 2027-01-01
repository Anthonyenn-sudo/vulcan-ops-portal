import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AppProvider, useApp } from './context/AppContext';
import { AppShell } from './components/AppShell';
import { SplashLoader } from './components/SplashLoader';
import { LoginPage } from './pages/LoginPage';
import { InviteAcceptPage } from './pages/InviteAcceptPage';
import { HomePage } from './pages/HomePage';
import { AdminPage } from './pages/AdminPage';
import { MemosPage } from './pages/MemosPage';
import { ModulePlaceholder } from './pages/ModulePlaceholder';

function AppRoutes() {
  const { user, loadingAuth } = useApp();
  const location = useLocation();

  // Always allow invite acceptance links to load even when signed out
  if (location.pathname.startsWith('/invite/')) {
    return (
      <Routes>
        <Route path="/invite/:token" element={<InviteAcceptPage />} />
      </Routes>
    );
  }

  if (loadingAuth) {
    return <SplashLoader />;
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="/memos" element={<MemosPage />} />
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
