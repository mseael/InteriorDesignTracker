import { Link, Outlet, useLocation } from 'react-router-dom';


export default function AppLayout() {
  const { pathname } = useLocation();
  const onDashboard = pathname.startsWith('/dashboard') || pathname.startsWith('/projects');
  const onTransactions = pathname.startsWith('/transactions');
  const onArchived = pathname.startsWith('/archived');

  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <div className="h4 mb-4">Interior Design Tracker</div>
        <nav className="nav flex-column">
          <Link to="/dashboard" className={`nav-link sidebar-link${onDashboard ? ' active' : ''}`}>
            Overview Dashboard
          </Link>
          <Link to="/transactions" className={`nav-link sidebar-link${onTransactions ? ' active' : ''}`}>
            Financial Transactions
          </Link>
          <Link to="/archived" className={`nav-link sidebar-link${onArchived ? ' active' : ''}`}>
            Archived Projects
          </Link>
        </nav>
      </aside>

      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
