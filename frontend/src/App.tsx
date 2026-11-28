import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './styles.css';
import './theme.css';

const LandingPage = lazy(() => import('./pages/LandingPage'));
const WorkspacePage = lazy(() => import('./pages/WorkspacePage'));
const AuthCallbackPage = lazy(() => import('./pages/AuthCallbackPage'));

function RouteLoading() {
  return <main className="app-route-loading" role="status" aria-live="polite">Loading CodeMentor AI…</main>;
}

export default function App() {
  return <BrowserRouter><Suspense fallback={<RouteLoading/>}><Routes>
    <Route path="/" element={<LandingPage/>}/>
    <Route path="/auth/callback" element={<AuthCallbackPage/>}/>
    <Route path="/app/*" element={<WorkspacePage/>}/>
    <Route path="*" element={<Navigate to="/" replace/>}/>
  </Routes></Suspense></BrowserRouter>;
}
