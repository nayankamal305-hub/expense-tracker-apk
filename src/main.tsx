import React, { Suspense, lazy, useState } from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles.css';
import './theme';
import { getProfile, Profile } from './auth';
import { LockGate } from './lock';

const App = lazy(() => import('./App'));
const Login = lazy(() => import('./Login'));
const Splash = () => <div className="splash"><div className="splash-logo">💸</div><div className="splash-dots"><i /><i /><i /></div></div>;

function Boot() {
  const [p, setP] = useState<Profile | null>(getProfile());
  return (
    <Suspense fallback={<Splash />}>
      {p ? <LockGate><App key={p.email} /></LockGate> : <Login done={setP} />}
    </Suspense>
  );
}
ReactDOM.createRoot(document.getElementById('root')!).render(<Boot />);
