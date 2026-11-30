import { showNativeScrobblerWarning } from '@/util/notifications';
import ClonedSong from '../object/cloned-song';
import scrobbleService from '../object/scrobble-service';
import { ServiceCallResult } from '../object/service-call-result';
import type { BaseSong } from '../object/song';
import type { ScrobblerSongInfo } from '../scrobbler/base-scrobbler';
import scrobbleCache from '../storage/scrobble-cache';
import type { CacheScrobble } from '../storage/wrapper';
import { ScrobbleStatus } from '../storage/wrapper';

const retryingCacheIds = new Set<number>();

export async function sendNowPlaying(
	song: BaseSong,
): Promise<ServiceCallResult[]> {
	await scrobbleService.bindAllScrobblers();
	void showNativeScrobblerWarning(song.connector);
	return scrobbleService.sendNowPlaying(song);
}

export async function sendPaused(song: BaseSong): Promise<ServiceCallResult[]> {
	await scrobbleService.bindAllScrobblers();
	return scrobbleService.sendPaused(song);
}

export async function sendResumedPlaying(
	song: BaseSong,
): Promise<ServiceCallResult[]> {
	await scrobbleService.bindAllScrobblers();
	return scrobbleService.sendResumedPlaying(song);
}

export async function scrobble(
	songs: BaseSong[],
	currentlyPlaying: boolean,
): Promise<ServiceCallResult[][]> {
	await scrobbleService.bindAllScrobblers();
	return scrobbleService.scrobble(songs, currentlyPlaying);
}

export async function retryCachedScrobbles(
	requested: CacheScrobble[],
): Promise<void> {
	const cache = await scrobbleCache.getScrobbleCacheStorage();
	const originals: CacheScrobble[] = [];
	const songs: ClonedSong[] = [];
	for (const entry of requested
		.slice(0, 50)
		.sort(
			(a, b) =>
				a.song.metadata.startTimestamp - b.song.metadata.startTimestamp,
		)) {
		const original = cache?.find((cached) => cached.id === entry.id);
		if (
			!original ||
			original.status === ScrobbleStatus.SUCCESSFUL ||
			retryingCacheIds.has(entry.id) ||
			original.song.metadata.startTimestamp !==
				entry.song.metadata.startTimestamp ||
			original.song.connector.id !== entry.song.connector.id ||
			original.song.parsed.track !== entry.song.parsed.track ||
			original.song.parsed.artist !== entry.song.parsed.artist
		) {
			continue;
		}
		retryingCacheIds.add(entry.id);
		originals.push(original);
		songs.push(
			new ClonedSong(
				{
					...original.song,
					parsed: { ...original.song.parsed },
					processed: entry.song.processed,
				},
				-1,
			),
		);
	}
	try {
		if (songs.length) {
			await scrobbleService.bindAllScrobblers();
			await scrobbleService.scrobble(songs, false, originals);
		}
	} finally {
		for (const { id } of originals) {
			retryingCacheIds.delete(id);
		}
	}
}

export async function getSongInfo(
	song: ClonedSong,
): Promise<(Record<string, never> | ScrobblerSongInfo | null)[]> {
	await scrobbleService.bindAllScrobblers();
	return scrobbleService.getSongInfo(song);
}

export async function toggleLove(
	song: ClonedSong,
	isLoved: boolean,
): Promise<(ServiceCallResult | Record<string, never>)[]> {
	await scrobbleService.bindAllScrobblers();
	const res = await scrobbleService.toggleLove(song, isLoved);
	if (
		res.some((callResult) => callResult === ServiceCallResult.ERROR_OTHER)
	) {
		throw new Error('An error occurred while toggling love for track');
	}
	return res;
}
