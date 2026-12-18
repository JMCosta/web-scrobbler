import webextension from '#/mocks/webextension-polyfill';
import browser from 'webextension-polyfill';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { getStorage, SCROBBLE_CACHE } from '@/core/storage/browser-storage';
import {
	appendScrobbles,
	deleteScrobbles,
	replaceScrobbles,
} from '@/core/storage/scrobble-cache.model';
import scrobbleCache, {
	forEachRetryBatch,
} from '@/core/storage/scrobble-cache';
import { ScrobbleStatus } from '@/core/storage/wrapper';
import Song from '@/core/object/song';

const storage = getStorage(SCROBBLE_CACHE);
function play(track: string, status = ScrobbleStatus.ERROR) {
	const song = new Song(
		{ artist: 'Artist', track },
		{ id: 'test', label: 'Test', js: '', matches: [] },
	);
	return { song: song.getCloneableData(), status };
}
describe('scrobble cache persistence', () => {
	beforeEach(() => webextension.reset());
	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});
	it('excludes old disallowed YouTube ads from display and retries without erasing history', async () => {
		const ad = { ...play('Advert', ScrobbleStatus.DISALLOWED), id: 1 };
		ad.song.connector.id = 'youtube';
		ad.song.parsed.scrobblingDisallowedReason = 'IsAd';
		const blocked = {
			...play('Blocked song', ScrobbleStatus.DISALLOWED),
			id: 2,
		};
		blocked.song.connector.id = 'youtube';
		blocked.song.parsed.scrobblingDisallowedReason =
			'ForbiddenYouTubeCategory';
		const other = {
			...play('Other service', ScrobbleStatus.DISALLOWED),
			id: 3,
		};
		other.song.parsed.scrobblingDisallowedReason = 'IsAd';
		await storage.set([ad, blocked, other]);
		expect(await scrobbleCache.getScrobbleCacheStorage()).toEqual([
			blocked,
			other,
		]);
		expect(await storage.get()).toHaveLength(3);
	});
	it('shares a single read and write across a burst while returning only each caller’s own IDs', async () => {
		const get = vi.spyOn(browser.storage.local, 'get');
		const set = vi.spyOn(browser.storage.local, 'set');
		const ids = await Promise.all(
			Array.from({ length: 20 }, (_, index) =>
				appendScrobbles([play(String(index))]),
			),
		);
		expect(get).toHaveBeenCalledOnce();
		expect(set).toHaveBeenCalledOnce();
		expect(ids.every((result) => result.length === 1)).toBe(true);
		expect(new Set(ids.flat()).size).toBe(20);
		expect((await storage.get())?.map((entry) => entry.id)).toEqual(
			ids.flat(),
		);
	});
	it('reports shared read and write failures to every waiting caller and starts fresh', async () => {
		vi.spyOn(browser.storage.local, 'get').mockRejectedValueOnce(
			new Error('Read'),
		);
		const set = vi
			.spyOn(browser.storage.local, 'set')
			.mockRejectedValueOnce(new Error('Write'));
		for (const reason of ['Read', 'Write']) {
			const writes = [
				appendScrobbles([play('A')]),
				appendScrobbles([play('B')]),
			];
			await Promise.all(
				writes.map((write) => expect(write).rejects.toThrow(reason)),
			);
		}
		expect(set).toHaveBeenCalledOnce();
		await appendScrobbles([play('C')]);
		expect(await storage.get()).toMatchObject([
			{ song: { parsed: { track: 'C' } } },
		]);
	});
	it('does not batch across deletions or rewrite history for stale IDs', async () => {
		const set = vi.spyOn(browser.storage.local, 'set');
		await Promise.all([
			appendScrobbles([play('A')]),
			deleteScrobbles([11]),
			appendScrobbles([play('B')]),
		]);
		expect(set).toHaveBeenCalledTimes(2);
		expect(await storage.get()).toHaveLength(2);
	});
	it('serializes multiple writers and does not lose a simultaneous delete', async () => {
		const [remove] = await appendScrobbles([play('Remove')]);
		await Promise.all([
			appendScrobbles([play('A')]),
			deleteScrobbles([remove]),
			appendScrobbles([play('B')]),
		]);
		expect((await storage.get())?.map((e) => e.song.parsed.track)).toEqual([
			'A',
			'B',
		]);
	});
	it('does not release slow writes on an idle timer or on a second wrapper', async () => {
		vi.useFakeTimers();
		const second = getStorage(SCROBBLE_CACHE);
		let finish!: () => void;
		const paused = new Promise<void>((resolve) => {
			finish = resolve;
		});
		const first = storage.mutate(async () => {
			await paused;
			return [{ ...play('A'), id: 1 }];
		});
		const change = vi.fn(() => undefined);
		const next = second.mutate(change);
		await vi.advanceTimersByTimeAsync(12000);
		expect(change).not.toHaveBeenCalled();
		finish();
		await Promise.all([first, next]);
		expect(change).toHaveBeenCalledWith([
			expect.objectContaining({ id: 1 }),
		]);
		expect(vi.getTimerCount()).toBe(0);
	});
	it('surfaces read and write errors and releases the queue after either failure', async () => {
		await appendScrobbles([play('Keep')]);
		const set = vi.spyOn(browser.storage.local, 'set');
		vi.spyOn(browser.storage.local, 'get').mockRejectedValueOnce(
			new Error('Read failed'),
		);
		await expect(appendScrobbles([play('Bad read')])).rejects.toThrow(
			'Read failed',
		);
		expect(set).not.toHaveBeenCalled();
		set.mockRejectedValueOnce(new Error('Quota'));
		await expect(appendScrobbles([play('Bad write')])).rejects.toThrow(
			'Quota',
		);
		await expect(
			storage.mutate(() => {
				throw new Error('Bad change');
			}),
		).rejects.toThrow('Bad change');
		await appendScrobbles([play('Next')]);
		expect((await storage.get())?.map((e) => e.song.parsed.track)).toEqual([
			'Keep',
			'Next',
		]);
	});
	it('accepts legacy IDs and ignores stale deletes and delayed retries', async () => {
		const legacy = { ...play('Original'), id: 1 };
		await storage.set([legacy]);
		await deleteScrobbles([1]);
		const [a] = await appendScrobbles([play('A')]);
		await deleteScrobbles([a]);
		const [b] = await appendScrobbles([play('B')]);
		await deleteScrobbles([a, 1]);
		await replaceScrobbles(
			[legacy],
			[play('Original', ScrobbleStatus.SUCCESSFUL)],
		);
		expect(a).not.toEqual(b);
		expect(await storage.get()).toMatchObject([
			{ id: b, song: { parsed: { track: 'B' } } },
		]);
	});
	it('evicts the oldest successful play before a failed one', async () => {
		const success = play('Success', ScrobbleStatus.SUCCESSFUL);
		await storage.set([
			{ ...play('Recover'), id: 0 },
			...Array.from({ length: 999 }, (_, i) => ({
				...success,
				id: i + 1,
			})),
		]);
		await appendScrobbles([success]);
		const ids = (await storage.get())?.map((e) => e.id);
		expect(ids).toHaveLength(1000);
		expect(ids?.slice(0, 2)).toEqual([0, 2]);
	});
	it('keeps failures when there are no successes to trim', async () => {
		const failed = play('Pending');
		await appendScrobbles(Array.from({ length: 1001 }, () => failed));
		expect(await storage.get()).toHaveLength(1001);
	});
	it.each([0, 1, 50, 51, 101])(
		'orders and batches %i selected plays',
		async (count) => {
			const entries = Array.from({ length: count }, (_, id) => {
				const entry = play(String(id));
				entry.song.metadata.startTimestamp = id;
				return { ...entry, id };
			});
			const batches: (number | string)[][] = [];
			await forEachRetryBatch([...entries].reverse(), async (batch) => {
				batches.push(batch.map((e) => e.id));
			});
			expect(batches.flat()).toEqual(entries.map((e) => e.id));
			expect(batches).toHaveLength(Math.ceil(count / 50));
			expect(batches.every((batch) => batch.length <= 50)).toBe(true);
		},
	);
});
