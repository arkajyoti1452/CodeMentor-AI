import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Camera, Check, GraduationCap, ImagePlus, LoaderCircle, UserRound } from 'lucide-react';
import { supabase, supabaseConfigured } from '../services/supabase';

const languages = ['Python','Java','C','C++','JavaScript','TypeScript','HTML','CSS'];
const bucket = 'avatars';

export default function SettingsPage({ email }: { email: string | null }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [displayName, setDisplayName] = useState('');
  const [preferred, setPreferred] = useState('Python');
  const [goal, setGoal] = useState('15');
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true;
    client.auth.getUser().then(async ({ data, error }) => {
      if (!active) return;
      if (error || !data.user) { setLoaded(true); return; }
      const { data: profile, error: profileError } = await client.from('profiles')
        .select('display_name,avatar_path,preferred_language,daily_goal_minutes')
        .eq('id', data.user.id).maybeSingle();
      if (!active) return;
      if (profileError) setStatus(`Could not load your profile: ${profileError.message}`);
      if (profile) {
        setDisplayName(profile.display_name || data.user.user_metadata?.display_name || 'Learner');
        setAvatarPath(profile.avatar_path);
        setPreferred(profile.preferred_language);
        setGoal(String(profile.daily_goal_minutes));
        if (profile.avatar_path) {
          const { data: signed, error: signedError } = await client.storage.from(bucket).createSignedUrl(profile.avatar_path, 3600);
          if (active && signed) setAvatarUrl(signed.signedUrl);
          else if (active && signedError) setStatus(`Could not load profile picture: ${signedError.message}`);
        }
      } else {
        setDisplayName(data.user.user_metadata?.display_name || 'Learner');
      }
      setLoaded(true);
      if (profileError) setStatus(profileError.message);
    });
    return () => { active = false; };
  }, []);

  function chooseAvatar(file?: File) {
    setStatus('');
    if (!file) return;
    if (!['image/png','image/jpeg','image/webp'].includes(file.type)) { setStatus('Choose a PNG, JPG, or WebP image.'); return; }
    if (file.size > 2 * 1024 * 1024) { setStatus('Choose an image smaller than 2 MB.'); return; }
    setAvatarFile(file);
    setAvatarUrl(URL.createObjectURL(file));
  }

  async function save() {
    setStatus('');
    if (!supabase) { setStatus('Supabase is not configured; profile changes were not saved.'); return; }
    setBusy(true);
    let uploadedPath: string | null = null;
    let profileSaved = false;
    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (!user) throw new Error('Sign in from Account before editing your profile.');
      let nextAvatarPath = avatarPath;
      if (avatarFile) {
        const extension = avatarFile.type === 'image/png' ? 'png' : avatarFile.type === 'image/webp' ? 'webp' : 'jpg';
        uploadedPath = `${user.id}/avatar-${Date.now()}.${extension}`;
        const { error: uploadError } = await supabase.storage.from(bucket).upload(uploadedPath, avatarFile, { contentType: avatarFile.type, cacheControl: '3600', upsert: false });
        if (uploadError) throw uploadError;
        nextAvatarPath = uploadedPath;
      }
      const cleanName = displayName.trim();
      if (!cleanName || cleanName.length > 80) throw new Error('Name must be between 1 and 80 characters.');
      const { data: savedProfile, error: profileError } = await supabase.from('profiles').upsert({ id: user.id, display_name: cleanName, avatar_path: nextAvatarPath, preferred_language: preferred, daily_goal_minutes: Number(goal) }).select('id,avatar_path').single();
      if (profileError) throw profileError;
      if (!savedProfile || savedProfile.avatar_path !== nextAvatarPath) throw new Error('The profile saved without the expected avatar path. Please try again.');
      profileSaved = true;
      const { error: metadataError } = await supabase.auth.updateUser({ data: { display_name: cleanName } });
      if (metadataError) throw metadataError;
      if (avatarFile && avatarPath) await supabase.storage.from(bucket).remove([avatarPath]);
      setAvatarPath(nextAvatarPath);
      setAvatarFile(null);
      if (nextAvatarPath) {
        const { data: signed } = await supabase.storage.from(bucket).createSignedUrl(nextAvatarPath, 3600);
        if (signed) setAvatarUrl(signed.signedUrl);
      }
      const { data: currentAvatar } = nextAvatarPath ? await supabase.storage.from(bucket).createSignedUrl(nextAvatarPath, 3600) : { data: null };
      window.dispatchEvent(new CustomEvent('codementor:profile-updated', { detail: { displayName: cleanName, avatarUrl: currentAvatar?.signedUrl || null } }));
      setStatus('Profile and learning preferences saved.');
    } catch (error) {
      if (uploadedPath && !profileSaved && supabase) await supabase.storage.from(bucket).remove([uploadedPath]);
      setStatus(error instanceof Error ? error.message : 'Profile update failed.');
    } finally { setBusy(false); }
  }

  return <div className="tool-page"><div className="tool-heading"><div><div className="eyebrow">YOUR PROFILE</div><h1>Account settings</h1><p>Update your profile and personalize your learning experience.</p></div></div>
    <section className="panel settings-card preferences-card"><span className="settings-heading-icon"><UserRound size={17}/></span><h2>Profile</h2><p>Your profile is private to your account.</p>
      <div className="avatar-editor"><button className="avatar-upload" onClick={() => inputRef.current?.click()} disabled={!supabaseConfigured || busy} aria-label="Choose profile picture">{avatarUrl ? <img src={avatarUrl} alt="Profile avatar preview"/> : <span className="avatar-placeholder"><UserRound size={27}/></span>}<span className="avatar-camera"><Camera size={14}/></span></button><div><strong>Profile picture</strong><small>PNG, JPG or WebP · up to 2 MB</small><button className="text-button avatar-choose" onClick={() => inputRef.current?.click()} disabled={!supabaseConfigured || busy}><ImagePlus size={13}/> Choose image</button></div><input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => chooseAvatar(event.target.files?.[0])}/></div>
      <label className="preference-label">Display name<input className="profile-input" value={displayName} maxLength={80} onChange={event => setDisplayName(event.target.value)} placeholder="Your name"/></label>
      <label className="preference-label">Email<input className="profile-input" value={email || ''} readOnly placeholder="Visible when signed in"/></label>
      <div className="profile-section-title"><GraduationCap size={16}/> Learning preferences</div>
      <label className="preference-label">Preferred language<select value={preferred} onChange={event => setPreferred(event.target.value)}>{languages.map(language => <option key={language}>{language}</option>)}</select></label>
      <label className="preference-label">Daily learning goal<select value={goal} onChange={event => setGoal(event.target.value)}><option value="5">5 minutes</option><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">1 hour</option></select></label>
      <button className="button button-subtle" disabled={busy || !loaded || !supabaseConfigured} onClick={save}>{busy ? <><LoaderCircle className="spinner-icon" size={14}/> Saving…</> : <><Check size={14}/> Save changes</>}</button>
      {!supabaseConfigured && <small className="config-note">Not connected — sign in and configure Supabase before saving.</small>}
      {status && <div className="auth-status profile-status"><AlertCircle size={15}/>{status}</div>}
    </section>
  </div>;
}


