/** Find an active group with the same title and exact active participant set. */
export function findMatchingGroup(conversations, title, usernames) {
	const normalizedTitle = typeof title === 'string' ? title.trim() : '';
	const requestedMembers = new Set(usernames.map(username => username.trim().toLowerCase()).filter(Boolean));
	if (!normalizedTitle || requestedMembers.size === 0) return undefined;

	return conversations.find(conversation => {
		if (conversation.type !== 'group' || conversation.title?.trim() !== normalizedTitle) return false;
		const activeMembers = conversation.members?.filter(member => member.state === 'active') ?? [];
		const existingMembers = activeMembers.map(member => member.user?.username?.trim().toLowerCase());
		if (existingMembers.some(username => !username) || existingMembers.length !== requestedMembers.size) return false;
		return existingMembers.every(username => requestedMembers.has(username));
	});
}
