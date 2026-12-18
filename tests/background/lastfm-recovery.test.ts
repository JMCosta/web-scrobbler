import webextension from '#/mocks/webextension-polyfill';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	retryCachedScrobbles,
	scrobble,
	sendNowPlaying,
} from '@/core/background/scrobble';
import LastFmScrobbler from '@/core/scrobbler/lastfm/lastfm-scrobbler';
import { ServiceCallResult } from '@/core/object/service-call-result';
import Song from '@/core/object/song';
import {
	getScrobblerStorage,
	getStorage,
	SCROBBLE_CACHE,
} from '@/core/storage/browser-storage';
import scrobbleService from '@/core/object/scrobble-service';
import * as cacheModel from '@/core/storage/scrobble-cache.model';
import scrobbleCache from '@/core/storage/scrobble-cache';
import { ScrobbleStatus } from '@/core/storage/wrapper';

vi.mock('@/util/notifications', () => ({
	showNativeScrobblerWarning: vi.fn(),
}));
vi.mock('@/util/communication', () => ({
	setupBackgroundListeners: vi.fn(),
	backgroundListener: vi.fn(),
}));

const fetchMock = vi.fn<typeof fetch>();
const sessionStorage = getScrobblerStorage('LastFM');

function makeSong(track = 'Track', timestamp = 1_790_000_000) {
	const song = new Song(
		{ artist: 'Artist', track },
		{ id: 'example', label: 'Example', js: '', matches: [] },
	);
	song.metadata.startTimestamp = timestamp;
	return song;
}

function acceptedScrobbles(count = 1) {
	return Response.json({
		scrobbles: { '@attr': { accepted: count, ignored: 0 } },
	});
}

describe('Last.fm scrobble recovery', () => {
	beforeEach(() => {
		webextension.reset();
		webextension.setUser();
		fetchMock.mockReset();
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('records a dropped connection as a failed scrobble and keeps the session', async () => {
		const song = makeSong();
		fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

		await expect(scrobble([song], true)).resolves.toEqual([
			[ServiceCallResult.ERROR_OTHER],
		]);
		expect(await scrobbleCache.getScrobbleCacheStorage()).toEqual([
			expect.objectContaining({
				song: song.getCloneableData(),
				status: ScrobbleStatus.ERROR,
			}),
		]);
		expect(await sessionStorage.get()).toMatchObject({ sessionID: 'no' });
	});

	it.each([
		[
			'an HTTP outage page',
			() => new Response('<html>Unavailable</html>', { status: 503 }),
		],
		['an API outage', () => Response.json({ error: 11 })],
		['a temporary API error', () => Response.json({ error: 16 })],
		['a rate limit', () => Response.json({ error: 29 }, { status: 429 })],
		[
			'a malformed success response',
			() => Response.json({ scrobbles: {} }),
		],
	] as const)('recovers from %s on a subsequent play', async (_, failure) => {
		fetchMock
			.mockResolvedValueOnce(failure())
			.mockResolvedValueOnce(acceptedScrobbles());

		await expect(scrobble([makeSong('First')], true)).resolves.toEqual([
			[ServiceCallResult.ERROR_OTHER],
		]);
		await expect(scrobble([makeSong('Second')], true)).resolves.toEqual([
			[ServiceCallResult.RESULT_OK],
		]);
		expect(await scrobbleCache.getScrobbleCacheStorage()).toMatchObject([
			{ status: ScrobbleStatus.ERROR },
			{ status: ScrobbleStatus.SUCCESSFUL },
		]);
		expect(await sessionStorage.get()).toMatchObject({ sessionID: 'no' });
	});

	it('keeps the cache entry during an in-flight retry and updates it once', async () => {
		const song = makeSong();
		fetchMock.mockRejectedValueOnce(new TypeError('Offline'));
		await scrobble([song], true);
		const entries = (await scrobbleCache.getScrobbleCacheStorage()) ?? [];
		let finishRequest!: (response: Response) => void;
		fetchMock.mockReturnValueOnce(
			new Promise<Response>((resolve) => {
				finishRequest = resolve;
			}),
		);

		const firstRetry = retryCachedScrobbles(entries);
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		await retryCachedScrobbles(entries);
		expect(await scrobbleCache.getScrobbleCacheStorage()).toEqual(entries);
		expect(fetchMock).toHaveBeenCalledTimes(2);

		finishRequest(acceptedScrobbles());
		await firstRetry;
		await retryCachedScrobbles(entries);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		const retryUrl = new URL(String(fetchMock.mock.calls[1][0]));
		expect(retryUrl.searchParams.get('timestamp[0]')).toBe(
			String(song.metadata.startTimestamp),
		);
		expect(await scrobbleCache.getScrobbleCacheStorage()).toEqual([
			{
				...entries[0],
				pendingServices: undefined,
				status: ScrobbleStatus.SUCCESSFUL,
			},
		]);
	});

	it('keeps every cached play after a failed batch and records partial success per play', async () => {
		const songs = [makeSong('First'), makeSong('Second')];
		fetchMock.mockRejectedValueOnce(new TypeError('Offline'));
		await scrobble(songs, true);
		const entries = (await scrobbleCache.getScrobbleCacheStorage()) ?? [];
		fetchMock.mockRejectedValueOnce(new TypeError('Still offline'));
		await retryCachedScrobbles(entries);
		expect(await scrobbleCache.getScrobbleCacheStorage()).toEqual(entries);

		fetchMock.mockResolvedValueOnce(
			Response.json({
				scrobbles: {
					'@attr': { accepted: 1, ignored: 1 },
					scrobble: songs.map((song, index) => ({
						timestamp: String(song.metadata.startTimestamp),
						ignoredMessage: { code: index ? '0' : '2' },
					})),
				},
			}),
		);
		await retryCachedScrobbles(entries);
		expect(await scrobbleCache.getScrobbleCacheStorage()).toEqual([
			{ ...entries[0], status: ScrobbleStatus.IGNORED },
			{
				...entries[1],
				pendingServices: undefined,
				status: ScrobbleStatus.SUCCESSFUL,
			},
		]);
	});

	it('retries the edited original play without resubmitting its successful replay', async () => {
		const original = makeSong();
		original.processed.track = 'Edited title';
		const replay = makeSong(
			'Track',
			original.metadata.startTimestamp + 120,
		);
		replay.processed.track = 'Edited title';
		fetchMock
			.mockRejectedValueOnce(new TypeError('Offline'))
			.mockResolvedValueOnce(acceptedScrobbles())
			.mockResolvedValueOnce(acceptedScrobbles());

		await scrobble([original], true);
		await scrobble([replay], true);
		const entries = (await scrobbleCache.getScrobbleCacheStorage()) ?? [];
		await retryCachedScrobbles(entries);

		expect(fetchMock).toHaveBeenCalledTimes(3);
		const { searchParams } = new URL(String(fetchMock.mock.calls[2][0]));
		expect(searchParams.get('track[0]')).toBe('Edited title');
		expect(searchParams.get('timestamp[0]')).toBe(
			String(original.metadata.startTimestamp),
		);
		expect(searchParams.has('timestamp[1]')).toBe(false);
		expect(await scrobbleCache.getScrobbleCacheStorage()).toEqual([
			{
				...entries[0],
				pendingServices: undefined,
				status: ScrobbleStatus.SUCCESSFUL,
			},
			entries[1],
		]);
	});

	it('reports a failed Now Playing request and still lets the play scrobble', async () => {
		const song = makeSong();
		fetchMock
			.mockRejectedValueOnce(new TypeError('Offline'))
			.mockResolvedValueOnce(acceptedScrobbles());
		await expect(sendNowPlaying(song)).resolves.toEqual([
			ServiceCallResult.ERROR_OTHER,
		]);
		await expect(scrobble([song], true)).resolves.toEqual([
			[ServiceCallResult.RESULT_OK],
		]);
	});

	it.each([200, 403])(
		'signs out for Last.fm error 9 over HTTP %s',
		async (status) => {
			fetchMock.mockResolvedValueOnce(
				Response.json({ error: 9 }, { status }),
			);
			await expect(scrobble([makeSong()], true)).resolves.toEqual([
				[ServiceCallResult.ERROR_AUTH],
			]);
			expect(await sessionStorage.get()).not.toHaveProperty('sessionID');
			expect(await scrobbleCache.getScrobbleCacheStorage()).toMatchObject(
				[{ status: ScrobbleStatus.ERROR }],
			);
		},
	);

	it('can finish a pending Last.fm authorization after a connection failure', async () => {
		await sessionStorage.set({ token: 'test-token' });
		const lastfm = new LastFmScrobbler();
		fetchMock
			.mockRejectedValueOnce(new TypeError('Offline'))
			.mockResolvedValueOnce(
				Response.json({
					session: { key: 'test-session', name: 'listener' },
				}),
			);
		await expect(lastfm.getSession()).rejects.toThrow(
			ServiceCallResult.ERROR_OTHER,
		);
		expect(await sessionStorage.get()).toEqual({ token: 'test-token' });
		await expect(lastfm.getSession()).resolves.toEqual({
			sessionID: 'test-session',
			sessionName: 'listener',
		});
		expect(await sessionStorage.get()).not.toHaveProperty('token');
	});

	it('times out when the Last.fm response body stalls', async () => {
		vi.useFakeTimers();
		fetchMock.mockImplementationOnce(async (_url, options) => {
			const body = new ReadableStream({
				start(controller) {
					options?.signal?.addEventListener('abort', () =>
						controller.error(options.signal?.reason),
					);
				},
			});
			return new Response(body);
		});
		const result = expect(scrobble([makeSong()], true)).resolves.toEqual([
			[ServiceCallResult.ERROR_OTHER],
		]);
		await vi.advanceTimersByTimeAsync(15_000);
		await result;
		expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
	});

	it('retries only the failed destinations even when different services accepted different tracks', async () => {
		const webhook = scrobbleService.getScrobblerByLabel('Webhook')!;
		const send = vi
			.spyOn(webhook, 'scrobble')
			.mockResolvedValueOnce([
				ServiceCallResult.ERROR_OTHER,
				ServiceCallResult.RESULT_OK,
			])
			.mockResolvedValueOnce([ServiceCallResult.RESULT_OK]);
		scrobbleService.bindScrobbler(webhook);
		try {
			const songs = [makeSong('A'), makeSong('B', 1790000010)];
			fetchMock
				.mockResolvedValueOnce(
					Response.json({
						scrobbles: {
							'@attr': { accepted: 1, ignored: 1 },
							scrobble: songs.map((song, index) => ({
								timestamp: String(song.metadata.startTimestamp),
								ignoredMessage: { code: index ? '2' : '0' },
							})),
						},
					}),
				)
				.mockResolvedValueOnce(acceptedScrobbles());
			await scrobble(songs, true);
			const entries = (await scrobbleCache.getScrobbleCacheStorage())!;
			expect(entries).toMatchObject([
				{ pendingServices: ['Webhook'] },
				{ pendingServices: ['Last.fm'] },
			]);
			scrobbleService.unbindScrobbler(webhook);
			await retryCachedScrobbles(entries);
			expect(send).toHaveBeenCalledOnce();
			expect(
				(await scrobbleCache.getScrobbleCacheStorage())?.[0].status,
			).toBe(ScrobbleStatus.ERROR);
			scrobbleService.bindScrobbler(webhook);
			await retryCachedScrobbles(entries);
			expect(
				send.mock.calls[1][0].map((song) => song.parsed.track),
			).toEqual(['A']);
			expect(fetchMock).toHaveBeenCalledTimes(2);
			const params = new URL(String(fetchMock.mock.calls[1][0]))
				.searchParams;
			expect(params.get('track[0]')).toBe('B');
			expect(params.has('track[1]')).toBe(false);
			expect(
				(await scrobbleCache.getScrobbleCacheStorage())?.map(
					(entry) => entry.status,
				),
			).toEqual([ScrobbleStatus.SUCCESSFUL, ScrobbleStatus.SUCCESSFUL]);
		} finally {
			send.mockRestore();
			scrobbleService.unbindScrobbler(webhook);
		}
	});

	it('retries 101 legacy plays in order and leaves only a failed middle batch for another retry', async () => {
		const entries = Array.from({ length: 101 }, (_, id) => ({
			song: makeSong(`Track ${id}`, 1790000000 + id).getCloneableData(),
			status: ScrobbleStatus.ERROR,
			id,
		}));
		await getStorage(SCROBBLE_CACHE).set(entries);
		fetchMock
			.mockResolvedValueOnce(acceptedScrobbles(50))
			.mockRejectedValueOnce(new Error('Offline'))
			.mockResolvedValueOnce(acceptedScrobbles());
		await retryCachedScrobbles([...entries].reverse());
		const updated = (await scrobbleCache.getScrobbleCacheStorage())!;
		expect(
			updated
				.filter((entry) => entry.status === ScrobbleStatus.ERROR)
				.map((entry) => entry.id),
		).toEqual(entries.slice(50, 100).map((e) => e.id));
		expect(
			fetchMock.mock.calls.map(([url]) =>
				new URL(String(url)).searchParams.get('timestamp[0]'),
			),
		).toEqual(['1790000000', '1790000050', '1790000100']);
		fetchMock.mockResolvedValueOnce(acceptedScrobbles(50));
		await retryCachedScrobbles(entries);
		expect(fetchMock).toHaveBeenCalledTimes(4);
		expect(
			(await scrobbleCache.getScrobbleCacheStorage())?.every(
				(entry) => entry.status === ScrobbleStatus.SUCCESSFUL,
			),
		).toBe(true);
	});
	it('reports failure to persist an accepted play separately', async () => {
		fetchMock.mockResolvedValueOnce(acceptedScrobbles());
		const fail = vi
			.spyOn(cacheModel, 'appendScrobbles')
			.mockRejectedValueOnce(new Error('Quota'));
		try {
			await expect(scrobble([makeSong()], true)).rejects.toMatchObject({
				results: [[ServiceCallResult.RESULT_OK]],
				message: 'Unable to save scrobble history',
			});
			expect(fetchMock).toHaveBeenCalledOnce();
		} finally {
			fail.mockRestore();
		}
	});
});
