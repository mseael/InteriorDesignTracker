import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.jsx';
import AppLayout from './components/AppLayout.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ProjectPage from './pages/project/ProjectPage.jsx';
import Transactions from './pages/Transactions.jsx';
import Archived from './pages/Archived.jsx';


function RequireAuth() {
  const { user, loading } = useAuth();
  if (loading) return <div className="p-4 text-muted">Loading...</div>;
  if (!user) return <Navigate to="/login" replace />;
  return <Outlet />;
}


function PublicOnly() {
  const { user, loading } = useAuth();
  if (loading) return <div className="p-4 text-muted">Loading...</div>;
  if (user) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<PublicOnly />}>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
      </Route>

      <Route element={<RequireAuth />}>
        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/projects/:id" element={<ProjectPage />} />
          <Route path="/transactions" element={<Transactions />} />
          <Route path="/archived" element={<Archived />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
