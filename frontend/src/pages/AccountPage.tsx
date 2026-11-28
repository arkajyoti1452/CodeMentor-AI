import { useState } from 'react';
import { AlertCircle, ArrowRight, LogOut, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { authRedirectUrl, supabase, supabaseConfigured } from '../services/supabase';

type Mode = 'login' | 'signup' | 'reset';

export default function AccountPage({ email }: { email: string | null }) {
  const [mode, setMode] = useState<Mode>(email ? 'login' : 'signup');
  const [address, setAddress] = useState(email || '');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setStatus('');
    if (!supabase) { setStatus('Supabase Auth is not configured. Check frontend/.env.local.'); return; }
    setBusy(true);
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email: address, password });
        if (error) throw error;
        setStatus('Signed in successfully.');
      } else if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({ email: address, password, options: { emailRedirectTo: authRedirectUrl, data: { display_name: address.split('@')[0].slice(0, 80) || 'Learner' } } });
        if (error) throw error;
        setStatus('Account created. Check your email to verify your address.');
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(address, { redirectTo: authRedirectUrl });
        if (error) throw error;
        setStatus('If the account exists, a password reset email is on its way.');
      }
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Authentication request failed.'); }
    finally { setBusy(false); }
  }

  return <div className="tool-page">
    <div className="tool-heading"><div><div className="eyebrow">SIGN IN AND ACCOUNT</div><h1>Account</h1><p>Sign in or create your CodeMentor AI account.</p></div></div>
    <section className="panel settings-card account-card"><span className="settings-heading-icon"><UserRound size={17}/></span><h2>{email ? 'You’re signed in' : 'Welcome to your learning space'}</h2><p>{email || 'Create an account to save your sessions and track your progress.'}</p>
      {email && <div className="account-actions"><Link to="/app/settings" className="button button-subtle">Learning settings <ArrowRight size={14}/></Link><button className="button button-subtle" onClick={async () => { await supabase?.auth.signOut(); }}>Sign out <LogOut size={14}/></button></div>}
      {!email && <><div className="auth-tabs">{(['signup','login','reset'] as const).map(item => <button className={mode === item ? 'selected' : ''} key={item} onClick={() => { setMode(item); setStatus(''); }}>{item === 'signup' ? 'Create account' : item === 'login' ? 'Sign in' : 'Reset password'}</button>)}</div>
      <form className="auth-form" onSubmit={submit}><label>Email<input type="email" required value={address} onChange={event => setAddress(event.target.value)} autoComplete="email" placeholder="you@example.com"/></label>{mode !== 'reset' && <label>Password<input type="password" required minLength={8} value={password} onChange={event => setPassword(event.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 8 characters"/></label>}<button className="button button-primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'} <ArrowRight size={15}/></button></form></>}
      {!supabaseConfigured && <p className="config-note">Supabase is not connected. Check the frontend environment settings.</p>}{status && <div className="auth-status"><AlertCircle size={15}/>{status}</div>}
    </section>
  </div>;
}
