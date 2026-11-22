import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import './messenger.css';
import './messenger-controls.css';
import './messenger-theme.css';
import { findMatchingGroup } from './group-match.js';

const api = '/api/messenger';

/** Return the stable identifier for a Mongoose document or API view object. */
const idOf = value => String(value?._id ?? value?.id ?? value);

/** Make an authenticated JSON request to the Messenger API. */
async function request(token, path, options = {}) {
	const response = await fetch(`${api}${path}`, {
		...options,
		headers: {
			Authorization: `Bearer ${token}`,
			...(options.body ? { 'Content-Type': 'application/json' } : {}),
			...options.headers
		}
	});
	const data = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
	return data;
}

/** Reconcile history, socket notifications, and optimistic messages by stable ID. */
function upsertMessage(messages, next) {
	const id = idOf(next);
	const existing = messages.findIndex(message => idOf(message) === id ||
		(message.clientMessageId && message.clientMessageId === next.clientMessageId));
	if (existing < 0) return [...messages, next].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
	const copy = [...messages];
	copy[existing] = { ...copy[existing], ...next };
	return copy;
}

/** Resolve a direct participant's username or a group's saved title for display. */
function conversationName(conversation, viewerId) {
	if (conversation.type === 'group') return conversation.title || 'Untitled group';
	const other = conversation.members?.find(member => idOf(member.user) !== String(viewerId));
	return other?.user?.username ?? other?.username ?? 'Direct message';
}

/** Render the signed-in Messenger workspace for one account and its saved preferences. */
export default function MessengerApp({ token, user, onLogout }) {
	const viewerId = user?.id ?? user?._id;
	const [conversations, setConversations] = useState([]);
	const [selectedId, setSelectedId] = useState('');
	const [messages, setMessages] = useState([]);
	const [nextBefore, setNextBefore] = useState(null);
	const [loadingOlder, setLoadingOlder] = useState(false);
	const [body, setBody] = useState('');
	const [directUsername, setDirectUsername] = useState('');
	const [groupTitle, setGroupTitle] = useState('');
	const [groupUsers, setGroupUsers] = useState('');
	const [transport] = useState('socket');
	const [connection, setConnection] = useState('connecting');
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState('');
	const socketRef = useRef(null);
	const [retryMessageId, setRetryMessageId] = useState('');
	const [theme, setTheme] = useState('light');
	const [themeLoading, setThemeLoading] = useState(true);
	const [themeSaving, setThemeSaving] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(false);

	const selected = conversations.find(item => idOf(item) === selectedId);
	const refreshConversations = useCallback(async () => {
		const data = await request(token, '/conversations');
		setConversations(data.conversations);
		setSelectedId(current => current && data.conversations.some(item => idOf(item) === current)
			? current : (data.conversations[0] ? idOf(data.conversations[0]) : ''));
	}, [token]);

	// Load this account's conversation list when the Messenger workspace mounts.
	useEffect(() => {
		let live = true;
		request(token, '/conversations')
			.then(data => {
				if (!live) return;
				setConversations(data.conversations);
				setSelectedId(current => current || (data.conversations[0] ? idOf(data.conversations[0]) : ''));
			})
			.catch(reason => live && setError(reason.message));
		return () => { live = false; };
	}, [token]);

	// Fetch the preference from this authenticated profile; a missing profile defaults to light.
	useEffect(() => {
		let live = true;
		// Reset before fetching so an account switch cannot briefly inherit the previous profile's theme.
		setTheme('light');
		setSettingsOpen(false);
		setThemeLoading(true);
		request(token, '/profile/preferences')
			.then(data => { if (live) setTheme(data.preferences.theme); })
			.catch(reason => { if (live) setError(`Could not load profile appearance: ${reason.message}`); })
			.finally(() => { if (live) setThemeLoading(false); });
		return () => { live = false; };
	}, [token]);

	// Outer document body class is used to apply the theme to the entire page, including the top bar and sidebar.
	useEffect(() => {
		document.documentElement.dataset.messengerTheme = theme;
		return () => { delete document.documentElement.dataset.messengerTheme; };
	}, [theme]);

	// Personal socket events refresh the list when another member creates or updates a chat.
	useEffect(() => {
		if (!token) return undefined;
		const notifications = io({ auth: { token }, reconnection: true });
		const refresh = () => {
			refreshConversations().catch(reason => setError(reason.message));
		};
		notifications.on('messenger:conversation', refresh);
		notifications.on('messenger:conversation-updated', refresh);
		return () => notifications.disconnect();
	}, [token, refreshConversations]);

	useEffect(() => {
		if (!token || !selectedId) {
			setMessages([]);
			setNextBefore(null);
			setConnection('offline');
			return undefined;
		}
		let disposed = false;
		setMessages([]);
		setNextBefore(null);
		setLoading(true);
		setError('');
		request(token, `/conversations/${selectedId}/messages`)
			.then(data => { if (!disposed) { setMessages(data.messages); setNextBefore(data.nextBefore); } })
			.catch(reason => !disposed && setError(reason.message))
			.finally(() => !disposed && setLoading(false));

		const socket = io({ auth: { token }, reconnection: true });
		socketRef.current = socket;
		const join = () => socket.emit('messenger:join', { conversationId: selectedId }, result => {
			if (disposed) return;
			if (result?.ok) {
				setConnection('live');
				// Fetch durable history after every join/reconnect; event delivery alone is not recovery.
				request(token, `/conversations/${selectedId}/messages`)
					.then(data => {
						data.messages.forEach(message => setMessages(current => upsertMessage(current, message)));
						setNextBefore(data.nextBefore);
					})
					.catch(reason => setError(`Reconnect history failed: ${reason.message}`));
			} else {
				setConnection('error');
				setError(result?.code ?? 'Could not join this conversation');
			}
		});
		socket.on('connect', join);
		socket.on('connect_error', reason => {
			if (!disposed) { setConnection('error'); setError(reason.message || 'Live connection failed'); }
		});
		socket.on('disconnect', () => !disposed && setConnection('reconnecting'));
		socket.on('messenger:message', message => {
			if (!disposed && idOf(message.conversation) === selectedId) {
				setMessages(current => upsertMessage(current, message));
			}
		});
		return () => {
			disposed = true;
			socket.disconnect();
			if (socketRef.current === socket) socketRef.current = null;
		};
	}, [token, selectedId]);

	/** Create or reopen the canonical direct pair for the entered username. */
	async function createDirect(event) {
		event.preventDefault();
		setError('');
		try {
			const data = await request(token, '/direct', { method: 'POST', body: JSON.stringify({ username: directUsername }) });
			await refreshConversations();
			setSelectedId(idOf(data.conversation));
			setDirectUsername('');
		} catch (reason) { setError(reason.message); }
	}

	/** Reopen a matching active group, or create one if this exact group is not listed. */
	async function createGroup(event) {
		event.preventDefault();
		setError('');
		try {
			const title = groupTitle.trim();
			const usernames = [...new Set(groupUsers.split(',').map(name => name.trim().toLowerCase()).filter(Boolean))];
			const existing = await request(token, '/conversations');
			const matchingGroup = usernames.length > 0
				? findMatchingGroup(existing.conversations, title, [user?.username ?? '', ...usernames])
				: undefined;
			const data = matchingGroup
				? { conversation: matchingGroup }
				: await request(token, '/groups', {
					method: 'POST',
					body: JSON.stringify({ title, usernames })
				});
			await refreshConversations();
			setSelectedId(idOf(data.conversation));
			setGroupTitle('');
			setGroupUsers('');
		} catch (reason) { setError(reason.message); }
	}

	/** Send by the selected transport while preserving the retry ID for ambiguous failures. */
	async function send(event) {
		event.preventDefault();
		const text = body.trim();
		if (!text || !selectedId) return;
		const clientMessageId = retryMessageId || crypto.randomUUID();
		setRetryMessageId('');
		const pending = {
			_id: clientMessageId, clientMessageId, conversation: selectedId,
			sender: { _id: viewerId, username: user?.username }, body: text,
			createdAt: new Date().toISOString(), pending: true
		};
		setMessages(current => upsertMessage(current, pending));
		setBody('');
		setError('');
		try {
			let result;
			if (transport === 'socket') {
				result = await new Promise((resolve, reject) => {
					const socket = socketRef.current;
					if (!socket?.connected) return reject(new Error('Live connection is unavailable'));
					const timer = window.setTimeout(() => reject(new Error('Send acknowledgement timed out; retry this message')), 8000);
					socket.emit('messenger:send', { conversationId: selectedId, body: text, clientMessageId }, acknowledgement => {
						window.clearTimeout(timer);
						if (acknowledgement?.ok) resolve({ message: acknowledgement.message });
						else reject(new Error(acknowledgement?.code ?? 'Message was not saved'));
					});
				});
			}
			if (transport === 'http') {
				result = await request(token, `/conversations/${selectedId}/messages`, {
					method: 'POST', body: JSON.stringify({ body: text, clientMessageId })
				});
			}
			setMessages(current => upsertMessage(current, result.message));
			refreshConversations().catch(() => {});
		} catch (reason) {
			setMessages(current => current.map(message => message.clientMessageId === clientMessageId
				? { ...message, failed: true } : message));
			setBody(text);
			setError(reason.message);
			setRetryMessageId(clientMessageId);
			setMessages(current => current.map(message => message.clientMessageId === clientMessageId
				? { ...message, retryBody: text } : message));
		}
	}

	/** Fetch the next older history page and merge it without duplicating live arrivals. */
	async function loadOlder() {
		if (!nextBefore || loadingOlder || !selectedId) return;
		setLoadingOlder(true);
		try {
			const data = await request(token, `/conversations/${selectedId}/messages?before=${encodeURIComponent(nextBefore)}`);
			setMessages(current => {
				const merged = [...data.messages, ...current];
				return merged.filter((message, index) => merged.findIndex(item => idOf(item) === idOf(message)) === index);
			});
			setNextBefore(data.nextBefore);
		} catch (reason) { setError(reason.message); }
		finally { setLoadingOlder(false); }
	}

	/** Apply a theme immediately, then keep the account preference in sync with the server. */
	async function updateTheme(nextTheme) {
		if (nextTheme === theme || themeSaving || themeLoading) return;
		const previousTheme = theme;
		setTheme(nextTheme);
		setThemeSaving(true);
		try {
			const data = await request(token, '/profile/preferences', {
				method: 'PATCH', body: JSON.stringify({ theme: nextTheme })
			});
			setTheme(data.preferences.theme);
		} catch (reason) {
			setTheme(previousTheme);
			setError(`Could not save profile appearance: ${reason.message}`);
		} finally {
			setThemeSaving(false);
		}
	}

	return <main className="messenger-shell" data-theme={theme}>
		<header className="messenger-topbar">
			<div className="messenger-brand"><img className="brand-mark" src="/messenger-mark.svg" alt="" /><div><strong>Messenger</strong><small>Study together</small></div></div>
			<div className="messenger-account">
				<span>{user?.username}</span>
				<div className="messenger-settings">
					<button className="quiet-button" aria-expanded={settingsOpen} aria-controls="messenger-settings-panel" onClick={() => setSettingsOpen(open => !open)}>Settings</button>
					{settingsOpen && <section id="messenger-settings-panel" className="settings-popover" role="dialog" aria-label="Profile settings">
						<p className="eyebrow">PROFILE SETTINGS</p>
						<h2>Appearance</h2>
						<p className="settings-description">This choice is saved to your profile.</p>
						<div className="theme-options" role="group" aria-label="Color theme">
							<button type="button" aria-pressed={theme === 'light'} disabled={themeLoading || themeSaving} onClick={() => updateTheme('light')}>Light</button>
							<button type="button" aria-pressed={theme === 'dark'} disabled={themeLoading || themeSaving} onClick={() => updateTheme('dark')}>Dark</button>
						</div>
						<p className="settings-status" role="status">{themeLoading ? 'Loading profile setting…' : themeSaving ? 'Saving…' : `Saved as ${theme} mode`}</p>
					</section>}
				</div>
				<button className="quiet-button" onClick={onLogout}>Sign out</button>
			</div>
		</header>
		<div className="messenger-workspace">
			<aside className="conversation-sidebar">
				<div className="sidebar-heading"><div><p className="eyebrow">YOUR SPACE</p><h1>Messages</h1></div><button className="icon-button" title="Start a conversation" onClick={() => document.getElementById('new-direct')?.focus()}>+</button></div>
				<form className="create-form" onSubmit={createDirect}>
					<label htmlFor="new-direct">Start a direct message</label>
					<div className="inline-form"><input id="new-direct" value={directUsername} onChange={event => setDirectUsername(event.target.value)} placeholder="Username" /><button type="submit" aria-label="Create direct message">↗</button></div>
				</form>
				<form className="create-form group-form" onSubmit={createGroup}>
					<label htmlFor="group-title">Create a group</label>
					<input id="group-title" value={groupTitle} onChange={event => setGroupTitle(event.target.value)} placeholder="Group name" />
					<input value={groupUsers} onChange={event => setGroupUsers(event.target.value)} placeholder="Usernames, comma separated" aria-label="Group member usernames" />
					<button className="secondary-button" type="submit">Create group</button>
				</form>
				<div className="list-label"><span>RECENT</span><span>{conversations.length}</span></div>
				<nav className="conversation-list" aria-label="Conversations">
					{conversations.map(conversation => <button key={idOf(conversation)} className={`conversation-item ${selectedId === idOf(conversation) ? 'is-selected' : ''}`} onClick={() => setSelectedId(idOf(conversation))}>
						<span className={`avatar ${conversation.type === 'group' ? 'group-avatar' : ''}`}>{conversation.type === 'group' ? '◉' : conversationName(conversation, viewerId).slice(0, 1).toUpperCase()}</span>
						<span className="conversation-copy"><strong>{conversationName(conversation, viewerId)}</strong><small>{conversation.type === 'group' ? `${conversation.members?.filter(member => member.state === 'active').length ?? 0} members` : 'Direct message'}</small></span>
					</button>)}
					{conversations.length === 0 && <p className="empty-sidebar">Create a direct message or group to get started.</p>}
				</nav>
			</aside>
			<section className="conversation-panel" aria-label="Selected conversation">
				{selected ? <>
					<header className="conversation-header">
						<span className={`avatar large-avatar ${selected.type === 'group' ? 'group-avatar' : ''}`}>{selected.type === 'group' ? '◉' : conversationName(selected, viewerId).slice(0, 1).toUpperCase()}</span>
						<div className="conversation-heading"><h2>{conversationName(selected, viewerId)}</h2><span>{selected.type === 'group' ? `${selected.members?.filter(member => member.state === 'active').length ?? 0} people` : 'Private conversation'}</span></div>
						<div className={`connection-pill ${connection}`}><i />{connection === 'live' ? 'Live' : connection === 'reconnecting' ? 'Reconnecting' : connection === 'error' ? 'Offline' : connection}</div>
					</header>
					<div className="message-history" aria-live="polite">
						{nextBefore && <button className="load-older" onClick={loadOlder} disabled={loadingOlder}>{loadingOlder ? 'Loading…' : 'Load older messages'}</button>}
						<div className="history-intro"><span>•</span><p>This is the beginning of your conversation.</p><small>Messages are saved and available when you return.</small></div>
						{loading && <p className="history-state">Loading messages…</p>}
						{messages.map(message => {
							const own = idOf(message.sender) === String(viewerId) || idOf(message.sender?._id) === String(viewerId);
							return <article key={idOf(message)} className={`message-row ${own ? 'own-message' : ''}`}>
								{!own && <span className="avatar message-avatar">{(message.sender?.username ?? '?').slice(0, 1).toUpperCase()}</span>}
								<div className="message-content">{!own && <div className="message-meta"><strong>{message.sender?.username ?? 'Member'}</strong><time>{new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time></div>}
									<div className={`message-bubble ${message.failed ? 'failed' : ''}`}>{message.body}</div>
									{message.failed && <button className="retry-button" onClick={() => { setBody(message.body); setRetryMessageId(message.clientMessageId); }}>Retry</button>}
									{own && <small className="message-receipt">{message.failed ? 'Not sent' : message.pending ? 'Sending…' : 'Sent'}</small>}
								</div>
							</article>;
						})}
					</div>
					{error && <div className="messenger-error" role="alert">{error}</div>}
					<form className="composer" onSubmit={send}>
						<textarea value={body} onChange={event => setBody(event.target.value)} maxLength={2000} rows={1} placeholder={`Message ${conversationName(selected, viewerId)}…`} aria-label="Message text" />
						<div className="composer-tools"><span>{body.length}/2000</span><button className="send-button" type="submit" disabled={!body.trim()}>Send <span>↗</span></button></div>
					</form>
				</> : <div className="no-conversation"><span className="welcome-icon">✳</span><h2>Your study conversations, together.</h2><p>Choose a message or start a new direct or group conversation.</p></div>}
			</section>
		</div>
	</main>;
}
