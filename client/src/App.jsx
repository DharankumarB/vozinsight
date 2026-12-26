import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Dashboard from './pages/Dashboard.jsx';
import DatasetProfile from './pages/DatasetProfile.jsx';
import DashboardLayout from './layouts/DashboardLayout.jsx';
import AuthLayout from './layouts/AuthLayout.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import PublicOnlyRoute from './components/PublicOnlyRoute.jsx';
import UserProfile from './pages/UserProfile.jsx';
import EditUserProfile from './pages/EditUserProfile.jsx';
import About from './pages/About.jsx';

const VisualIqDashboard = lazy(() => import('./pages/VisualIqDashboard.jsx'));
const AskDataset = lazy(() => import('./pages/AskDataset.jsx'));
const DatasetReport = lazy(() => import('./pages/DatasetReport.jsx'));
const Spreadsheet = lazy(() => import('./pages/Spreadsheet.jsx'));

export default function App() {
  return (
    <Routes>
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<PublicOnlyRoute><Login /></PublicOnlyRoute>} />
        <Route path="/register" element={<PublicOnlyRoute><Register /></PublicOnlyRoute>} />
      </Route>
      <Route element={<ProtectedRoute><DashboardLayout /></ProtectedRoute>}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/profile" element={<UserProfile />} />
        <Route path="/profile/edit" element={<EditUserProfile />} />
        <Route path="/about" element={<About />} />
        <Route path="/datasets/:datasetId/dashboard" element={<Suspense fallback={<div className="visualiq-feedback">Loading VisualIQ…</div>}><VisualIqDashboard /></Suspense>} />
        <Route path="/datasets/:datasetId/ask" element={<Suspense fallback={<div className="visualiq-feedback">Loading InsightAI…</div>}><AskDataset /></Suspense>} />
        <Route path="/datasets/:datasetId/report" element={<Suspense fallback={<div className="report-feedback">Preparing report…</div>}><DatasetReport /></Suspense>} />
        <Route path="/datasets/:datasetId/spreadsheet" element={<Suspense fallback={<div className="spreadsheet-feedback">Loading spreadsheet…</div>}><Spreadsheet /></Suspense>} />
        <Route path="/datasets/:datasetId" element={<DatasetProfile />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
