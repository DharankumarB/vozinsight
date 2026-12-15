import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function ProtectedRoute({ children }) {
  const { status } = useAuth();
  const location = useLocation();

  if (status === 'checking') {
    return <div className="route-loading" role="status">Checking your session…</div>;
  }
  if (status === 'unavailable') {
    return <div className="route-loading" role="alert">Unable to verify your session. Check your connection and refresh.</div>;
  }
  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  return children;
}
