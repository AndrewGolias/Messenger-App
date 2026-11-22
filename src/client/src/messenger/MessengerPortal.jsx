import { useState } from 'react';
import MessengerApp from './MessengerApp.jsx';
import './auth.css';

/** Provide account registration/login, then pass the verified session to Messenger. */
export default function MessengerPortal() {
	const [session, setSession] = useState(null);
	const [mode, setMode] = useState('login');
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	/** Register when requested, authenticate, and clear the transient password input. */
	async function submit(event) {
		event.preventDefault();
		const submittedPassword = password;
		setBusy(true);
		setError('');
		try {
			if (mode === 'register') {
				const response = await fetch('/api/auth/register', {
					method: 'POST', headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ username, password: submittedPassword })
				});
				const result = await response.json().catch(() => ({}));
				if (!response.ok) throw new Error(result.error ?? `Registration failed (${response.status})`);
			}
			const response = await fetch('/api/auth/login', {
				method: 'POST', headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ username, password: submittedPassword })
			});
			const result = await response.json().catch(() => ({}));
			if (!response.ok) throw new Error(result.error ?? `Login failed (${response.status})`);
			setSession({ token: result.token, user: result.user });
		} catch (reason) {
			setError(reason.message);
		} finally {
			setPassword('');
			setBusy(false);
		}
	}

	if (session) return <MessengerApp token={session.token} user={session.user} onLogout={() => setSession(null)} />;
	return <main className="messenger-auth-page">
		<section className="messenger-auth-card">
			<div className="auth-brand"><img className="brand-mark" src="/messenger-mark.svg" alt="" /><span>Messenger</span></div>
			<p className="eyebrow">A PLACE TO STUDY TOGETHER</p>
			<h1>{mode === 'login' ? 'Welcome back.' : 'Make room for a new idea.'}</h1>
			<p className="auth-copy">{mode === 'login' ? 'Sign in to pick up where your conversations left off.' : 'Create an account and start a conversation with your study group.'}</p>
			<form onSubmit={submit} className="auth-form">
				<label htmlFor="messenger-username">Username</label>
				<input id="messenger-username" autoComplete="username" required value={username} onChange={event => setUsername(event.target.value)} placeholder="e.g. alex_1" />
				<label htmlFor="messenger-password">Password</label>
				<input id="messenger-password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'register' ? 12 : undefined} value={password} onChange={event => setPassword(event.target.value)} placeholder={mode === 'register' ? 'At least 12 characters' : 'Your password'} />
				{error && <p className="auth-error" role="alert">{error}</p>}
				<button className="auth-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'} <span>↗</span></button>
			</form>
			<button className="auth-switch" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
				{mode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}
			</button>
			<p className="auth-footnote">Your sign-in token stays in this tab and expires after 15 minutes.</p>
		</section>
	</main>;
}
