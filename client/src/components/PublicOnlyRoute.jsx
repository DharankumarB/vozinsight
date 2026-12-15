import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function PublicOnlyRoute({ children }) {
  const { status } = useAuth();

  if (status === 'checking') {
    return <div className="route-loading" role="status">Checking your session…</div>;
  }
  if (status === 'unavailable') {
    return <div className="route-loading" role="alert">Unable to connect. Check your connection and refresh.</div>;
  }
  if (status === 'authenticated') {
    return <Navigate to="/" replace />;
  }
  return children;
}
