import { getStorage, SCROBBLE_CACHE } from './browser-storage';
import { ScrobbleStatus } from './wrapper';
import type { CacheScrobble, CacheScrobbleData } from './wrapper';

const storage = getStorage(SCROBBLE_CACHE);
const historyLimit = 1000;

// Keep failed submissions even if the whole history is pending. Reclaim
// successful plays first, then blocked or unrecognized tracks, oldest first.
function trim(entries: CacheScrobble[]): CacheScrobble[] {
	let excess = entries.length - historyLimit;
	if (excess <= 0) {
		return entries;
	}
	const remaining = entries.filter(({ status }) => {
		if (excess > 0 && status === ScrobbleStatus.SUCCESSFUL) {
			excess--;
			return false;
		}
		return true;
	});
	if (excess <= 0) {
		return remaining;
	}
	return remaining.filter(({ status }) => {
		if (
			excess > 0 &&
			(status === ScrobbleStatus.INVALID ||
				status === ScrobbleStatus.DISALLOWED)
		) {
			excess--;
			return false;
		}
		return true;
	});
}

// Share one read and write with other appends arriving while the read is
// pending. Never wait for a batching timer or acknowledge before the write.
let pendingAppend:
	| { entries: CacheScrobble[]; saved: Promise<void> }
	| undefined;

export async function appendScrobbles(entries: CacheScrobbleData[]) {
	const additions = entries.map((entry) => ({
		...entry,
		id: crypto.randomUUID(),
	}));
	if (additions.length === 0) {
		return [];
	}
	if (pendingAppend) {
		pendingAppend.entries.push(...additions);
		await pendingAppend.saved;
	} else {
		const batch = [...additions];
		const closeBatch = () => {
			if (pendingAppend?.entries === batch) {
				pendingAppend = undefined;
			}
		};
		const saved = storage
			.mutate((stored) => {
				closeBatch();
				return trim([...(stored ?? []), ...batch]);
			})
			.finally(closeBatch);
		pendingAppend = { entries: batch, saved };
		await saved;
	}
	return additions.map(({ id }) => id);
}

export async function deleteScrobbles(ids: CacheScrobble['id'][]) {
	// Do not let a later append jump ahead of a queued delete.
	pendingAppend = undefined;
	const removed = new Set(ids);
	await storage.mutate((stored) => {
		const retained = stored?.filter((entry) => !removed.has(entry.id));
		return retained?.length === stored?.length ? undefined : retained;
	});
}

/** A deleted or edited record must not be revived by a late network reply. */
export async function replaceScrobbles(
	originals: CacheScrobble[],
	updates: CacheScrobbleData[],
) {
	pendingAppend = undefined;
	const byId = new Map(
		originals.map((original, index) => [
			original.id,
			{ original, update: updates[index] },
		]),
	);
	await storage.mutate((stored) => {
		if (!stored) {
			return;
		}
		let changed = false;
		const updated = stored.map((entry) => {
			const retry = byId.get(entry.id);
			if (
				!retry ||
				JSON.stringify(entry) !== JSON.stringify(retry.original)
			) {
				return entry;
			}
			changed = true;
			return { ...retry.update, id: entry.id };
		});
		return changed ? trim(updated) : undefined;
	});
}
