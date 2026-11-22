import { useCallback, useEffect, useState } from 'react';
import { login, listBoards } from './studyApi.js';
import LoginForm from './LoginForm.jsx';
import BoardList from './BoardList.jsx';
import StudyBoardPanel from './StudyBoardPanel.jsx';

export default function App() {
	const [session, setSession] = useState(null);
	const [loginBusy, setLoginBusy] = useState(false);
	const [loginError, setLoginError] = useState('');
	const [boards, setBoards] = useState([]);
	const [selectedId, setSelectedId] = useState(null);
	const [boardsBusy, setBoardsBusy] = useState(false);
	const [boardsError, setBoardsError] = useState('');

	const endSession = useCallback((message = '') => {
		setSession(null);
		setBoards([]);
		setSelectedId(null);
		setLoginError(message);
	}, []);

	async function handleLogin(username, password) {
		setLoginBusy(true);
		setLoginError('');
		try {
			const result = await login(username, password);
			setSession({ token: result.token, user: result.user });
		} catch (err) {
			setLoginError(err.message);
		} finally {
			setLoginBusy(false);
		}
	}

	useEffect(() => {
		if (session === null) return undefined;
		
		const controller = new AbortController();
		setBoards([]);
		setSelectedId(null);
		setBoardsBusy(true);
		setBoardsError('');

		listBoards(session.token, controller.signal).then(({ boards: loadedBoards }) => {
			if (controller.signal.aborted) return;
			setBoards(loadedBoards);
			setSelectedId(loadedBoards[0]?.id ?? null);
		}).catch((err) => {
			if (controller.signal.aborted) return;
			if (err.status === 401) endSession('Session expired. Please log in again.');
			else setBoardsError(`Board unavailable: ${err.message}`);
		}).finally(() => {
			if (!controller.signal.aborted) setBoardsBusy(false);
		});
	}, [session, endSession]);

	if (session === null) {
		return <main><h1>Study Board</h1>
		<LoginForm onLogin={handleLogin} busy={loginBusy} error={loginError} />
		</main>;
	}

	const selectedBoard = boards.find((board) => board.id === selectedId);
	return (
		<main>
		<header className="app-header">
			<h1>Study Board</h1>
			<p>Signed in as {session.user.username}</p>
			<button type="button" onClick={() => endSession()}>Log out</button>
		</header>
		{boardsBusy && <p role="status">Loading boards...</p>}
		{boardsError && <p role="alert">{boardsError}</p>}
		<BoardList boards={boards} selectedId={selectedId} onSelect={setSelectedId} />
		{selectedBoard && (
			<StudyBoardPanel key={selectedBoard.id} board={selectedBoard}
			token={session.token} userId={session.user.id} onUnauthorized={endSession} />
		)}
		</main>
	);
}
