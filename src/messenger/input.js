const objectIdPattern = /^[0-9a-f]{24}$/i;
const usernamePattern = /^[a-z][a-z0-9_]{2,31}$/;

/** Check untrusted route and cursor parameters before Mongoose casts them. */
export function isObjectId(value) {
	return typeof value === 'string' && objectIdPattern.test(value);
}

/** Validate a bounded member-ID list and prevent self-invites or duplicates. */
export function normalizeMemberIds(value, actorId) {
	if (!Array.isArray(value) || value.length < 1 || value.length > 49) return null;
	if (value.some(id => !isObjectId(id))) return null;
	const unique = [...new Set(value.map(id => id.toLowerCase()))];
	if (unique.length !== value.length || unique.includes(String(actorId).toLowerCase())) return null;
	return unique;
}

/** Normalize registered usernames for direct and group conversation requests. */
export function normalizeUsernames(value) {
	if (!Array.isArray(value) || value.length < 1 || value.length > 49) return null;
	if (value.some(name => typeof name !== 'string')) return null;
	const names = value.map(name => name.trim().toLowerCase());
	if (names.some(name => !usernamePattern.test(name))) return null;
	return [...new Set(names)];
}

/** Return a trimmed group title or null when it violates the conversation contract. */
export function normalizeGroupTitle(value) {
	if (typeof value !== 'string') return null;
	const title = value.trim();
	return title.length > 0 && title.length <= 80 ? title : null;
}

/** Return a trimmed message body within the Messenger text limit. */
export function normalizeMessageBody(value) {
	if (typeof value !== 'string') return null;
	const body = value.trim();
	return body.length > 0 && body.length <= 2000 ? body : null;
}

/** Validate the client-generated key used to make message retries idempotent. */
export function normalizeClientMessageId(value) {
	return typeof value === 'string' && value.length > 0 && value.length <= 100
		? value : null;
}
