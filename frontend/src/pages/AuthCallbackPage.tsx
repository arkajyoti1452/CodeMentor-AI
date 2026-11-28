import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Code2, LoaderCircle } from 'lucide-react';
import { supabase, supabaseConfigured } from '../services/supabase';

export default function AuthCallbackPage() {
  const navigate = useNavigate();
  const [message, setMessage] = useState(supabaseConfigured ? 'Confirming your sign-in link…' : 'Supabase Auth is not configured.');
  const [recovery, setRecovery] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supabase) return;
    const hash = new URLSearchParams(window.location.hash.slice(1));
    setRecovery(hash.get('type') === 'recovery');
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (session && event !== 'PASSWORD_RECOVERY') {
        setMessage('Email verified. Taking you to your workspace…');
        window.setTimeout(() => navigate('/app', { replace: true }), 900);
      }
    });
    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) setError(sessionError.message);
      else if (!data.session) setMessage('The link may have expired. Request a fresh one from account settings.');
    });
    return () => subscription.unsubscribe();
  }, [navigate]);

  async function updatePassword(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true); setError('');
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (updateError) setError(updateError.message);
    else { setMessage('Password updated. Redirecting to your workspace…'); window.setTimeout(() => navigate('/app', { replace: true }), 900); }
  }

  return <div className="auth-callback-page"><div className="auth-callback-card"><Link to="/" className="brand"><span className="brand-mark"><Code2 size={18}/></span><span>CodeMentor<span className="brand-ai"> AI</span></span></Link>{recovery ? <><h1>Choose a new password</h1><p>Set a new password for your account.</p><form className="auth-form" onSubmit={updatePassword}><label>New password<input type="password" minLength={8} required value={password} onChange={e=>setPassword(e.target.value)} autoComplete="new-password" placeholder="At least 8 characters"/></label><button className="button button-primary" disabled={busy}>{busy?<LoaderCircle className="spinner-icon" size={15}/>:null}Update password</button></form></> : <div className="callback-status">{error?<AlertCircle/>:message.includes('verified')?<CheckCircle2/>:<LoaderCircle className="spinner-icon"/>}<p>{error||message}</p></div>}{error&&<p className="callback-error">{error}</p>}<Link to="/app/settings" className="callback-link">Back to account settings</Link></div></div>;
}
