import { useAuth } from '../auth/AuthContext.jsx';
import LogoutButton from './LogoutButton.jsx';


export default function TopBar({ title }) {
  const { user } = useAuth();
  const name = user ? `${user.FirstName ?? ''} ${user.LastName ?? ''}`.trim() : 'User Account';

  return (
    <header className="d-flex justify-content-between align-items-center mb-4">
      <h1>{title}</h1>
      <div className="d-flex align-items-center gap-3">
        <span>
          Connected Host: <strong>{name}</strong>
        </span>
        <LogoutButton />
      </div>
    </header>
  );
}
