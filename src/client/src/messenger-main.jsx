import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import MessengerPortal from './messenger/MessengerPortal.jsx';

// This entry is used by the default Messenger page and the /messenger.html alias.
createRoot(document.getElementById('messenger-root')).render(
	<StrictMode><MessengerPortal /></StrictMode>
);
