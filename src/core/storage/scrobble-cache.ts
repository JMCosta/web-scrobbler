import { sendContentMessage } from '@/util/communication';
import { getStorage, SCROBBLE_CACHE } from './browser-storage';
import {
	ScrobbleStatus,
	type CacheScrobble,
	type CacheScrobbleData,
} from './wrapper';

const storage = getStorage(SCROBBLE_CACHE);

export default {
	async getScrobbleCacheStorage() {
		const entries = await storage.get();
		// Old builds saved some YouTube ads as recoverable songs. Keep them
		// out of both the Options list and the background retry lookup.
		return (
			entries?.filter(
				({ status, song }) =>
					!(
						status === ScrobbleStatus.DISALLOWED &&
						song.connector.id === 'youtube' &&
						song.parsed.scrobblingDisallowedReason === 'IsAd'
					),
			) ?? null
		);
	},
	pushScrobble: (entry: CacheScrobbleData) =>
		sendContentMessage({ type: 'appendCacheEntry', payload: entry }),
	deleteScrobbles: (ids: CacheScrobble['id'][]) =>
		sendContentMessage({ type: 'deleteCacheEntries', payload: ids }),
};

/** Sort before splitting so service batch limits never discard selected plays. */
export async function forEachRetryBatch(
	requested: CacheScrobble[],
	submit: (batch: CacheScrobble[]) => Promise<void>,
) {
	const ordered = [
		...new Map(requested.map((entry) => [entry.id, entry])).values(),
	].sort(
		(a, b) =>
			a.song.metadata.startTimestamp - b.song.metadata.startTimestamp,
	);
	for (let start = 0; start < ordered.length; start += 50) {
		await submit(ordered.slice(start, start + 50));
	}
}
