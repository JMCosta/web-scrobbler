'use strict';
import LastFmScrobbler from '@/core/scrobbler/lastfm/lastfm-scrobbler';
import LibreFmScrobbler from '@/core/scrobbler/librefm-scrobbler';
import ListenBrainzScrobbler from '@/core/scrobbler/listenbrainz/listenbrainz-scrobbler';
import MalojaScrobbler from '@/core/scrobbler/maloja/maloja-scrobbler';
import WebhookScrobbler from '@/core/scrobbler/webhook-scrobbler';
import PleromaScrobbler from '@/core/scrobbler/pleroma/pleroma-scrobbler';
import { ServiceCallResult } from '@/core/object/service-call-result';
import type { BaseSong } from '@/core/object/song';
import type { ScrobblerSongInfo } from '@/core/scrobbler/base-scrobbler';
import type ClonedSong from './cloned-song';
import { debugLog } from '../content/util';
import {
	appendScrobbles,
	replaceScrobbles,
} from '../storage/scrobble-cache.model';
import { getScrobbleStatus } from '../storage/wrapper';
import type { CacheScrobble } from '../storage/wrapper';

/**
 * Service to handle all scrobbling behavior.
 */

export type Scrobbler =
	| LastFmScrobbler
	| LibreFmScrobbler
	| ListenBrainzScrobbler
	| MalojaScrobbler
	| WebhookScrobbler
	| PleromaScrobbler;

/**
 * Scrobblers that are registered and that can be bound.
 */
const registeredScrobblers = [
	new LastFmScrobbler(),
	new LibreFmScrobbler(),
	new ListenBrainzScrobbler(),
	new MalojaScrobbler(),
	new WebhookScrobbler(),
	new PleromaScrobbler(),
];

export type ScrobblerLabel =
	| 'Last.fm'
	| 'ListenBrainz'
	| 'Libre.fm'
	| 'Maloja'
	| 'Webhook'
	| 'Pleroma';

/**
 * Check if scrobbler is in given array of scrobblers.
 * @param scrobbler - Scrobbler instance
 * @param array - Array of scrobblers
 * @returns True if scrobbler is in array, false otherwise
 */
function isScrobblerInArray(scrobbler: Scrobbler, array: Scrobbler[]) {
	return array.some((s) => {
		return s.getLabel() === scrobbler.getLabel();
	});
}

/** The service replied, but local persistence failed. Keep the two outcomes separate. */
export class CacheWriteError extends Error {
	constructor(
		public readonly results: ServiceCallResult[][],
		cause: unknown,
	) {
		super('Unable to save scrobble history', { cause });
	}
}

class ScrobbleService {
	/**
	 * Scrobblers that are bound, meaning they have valid session IDs.
	 */
	private boundScrobblers: Scrobbler[] = [];

	/**
	 * Bind all registered scrobblers.
	 * @returns Array of bound scrobblers
	 */
	async bindAllScrobblers(): Promise<Scrobbler[]> {
		for (const scrobbler of registeredScrobblers) {
			try {
				await scrobbler.getSession();
				this.bindScrobbler(scrobbler);
			} catch {
				debugLog(`Unable to bind ${scrobbler.getLabel()}`, 'warn');
			}
		}

		return this.boundScrobblers;
	}

	/**
	 * Bind given scrobbler.
	 * @param scrobbler - Scrobbler instance
	 */
	bindScrobbler(scrobbler: Scrobbler): void {
		if (!isScrobblerInArray(scrobbler, this.boundScrobblers)) {
			this.boundScrobblers.push(scrobbler);
			debugLog(`Bind ${scrobbler.getLabel()} scrobbler`);
		}
	}

	/**
	 * Unbind given scrobbler.
	 * @param scrobbler - Scrobbler instance
	 */
	unbindScrobbler(scrobbler: Scrobbler): void {
		if (isScrobblerInArray(scrobbler, this.boundScrobblers)) {
			const index = this.boundScrobblers.indexOf(scrobbler);
			this.boundScrobblers.splice(index, 1);

			debugLog(`Unbind ${scrobbler.getLabel()} scrobbler`);
		} else {
			debugLog(`${scrobbler.getLabel()} is not bound`, 'error');
		}
	}

	/**
	 * Retrieve song info using scrobbler APIs.
	 * @param song - Song instance
	 * @returns Promise resolved with array of song info objects
	 */
	getSongInfo(
		song: ClonedSong,
	): Promise<(Record<string, never> | ScrobblerSongInfo | null)[]> {
		const scrobblers = registeredScrobblers.filter((scrobbler) => {
			return scrobbler.canLoadSongInfo();
		});

		debugLog(`Send "get info" request: ${scrobblers.length}`);

		return Promise.all(
			scrobblers.map(async (scrobbler) => {
				try {
					return await scrobbler.getSongInfo(song);
				} catch {
					debugLog(
						`Unable to get song info from ${scrobbler.getLabel()}`,
						'warn',
					);
					return null;
				}
			}),
		);
	}

	/**
	 * Send now playing notification to each bound scrobbler.
	 * @param song - Song instance
	 * @returns Promise that will be resolved then the task will complete
	 */
	sendNowPlaying(song: BaseSong): Promise<ServiceCallResult[]> {
		debugLog(`Send "now playing" request: ${this.boundScrobblers.length}`);

		return Promise.all(
			this.boundScrobblers.map(async (scrobbler) => {
				// Forward result (including errors) to caller
				try {
					return await scrobbler.sendNowPlaying(
						scrobbler.applyFilter(song),
					);
				} catch (error) {
					return this.processErrorResult(scrobbler, error);
				}
			}),
		);
	}

	/**
	 * Send now playing notification to each bound scrobbler.
	 * @param song - Song instance
	 * @returns Promise that will be resolved then the task will complete
	 */
	sendPaused(song: BaseSong): Promise<ServiceCallResult[]> {
		const supportedBoundScrobblers = this.boundScrobblers.filter(
			(scrobbler) => typeof scrobbler.sendPaused === 'function',
		);
		if (supportedBoundScrobblers.length === 0) {
			return Promise.resolve([ServiceCallResult.RESULT_OK]);
		}
		debugLog(`Send "paused" request: ${supportedBoundScrobblers.length}`);

		return Promise.all(
			supportedBoundScrobblers.map(async (scrobbler) => {
				// Forward result (including errors) to caller
				try {
					return await scrobbler.sendPaused(
						scrobbler.applyFilter(song),
					);
				} catch (error) {
					return this.processErrorResult(scrobbler, error);
				}
			}),
		);
	}

	/**
	 * Send now playing notification to each bound scrobbler.
	 * @param song - Song instance
	 * @returns Promise that will be resolved then the task will complete
	 */
	sendResumedPlaying(song: BaseSong): Promise<ServiceCallResult[]> {
		const supportedBoundScrobblers = this.boundScrobblers.filter(
			(scrobbler) => typeof scrobbler.sendResumedPlaying === 'function',
		);
		if (supportedBoundScrobblers.length === 0) {
			return Promise.resolve([ServiceCallResult.RESULT_OK]);
		}
		debugLog(`Send "paused" request: ${supportedBoundScrobblers.length}`);

		return Promise.all(
			supportedBoundScrobblers.map(async (scrobbler) => {
				// Forward result (including errors) to caller
				try {
					return await scrobbler.sendResumedPlaying(
						scrobbler.applyFilter(song),
					);
				} catch (error) {
					return this.processErrorResult(scrobbler, error);
				}
			}),
		);
	}

	/**
	 * Scrobble song to each bound scrobbler.
	 * @param songs - Songs to submit
	 * @param currentlyPlaying - Whether the songs are still playing
	 * @param cachedScrobbles - Original cache entries for a manual resubmission
	 * @returns Results for each service
	 */
	async scrobble(
		songs: BaseSong[],
		currentlyPlaying: boolean,
		cachedScrobbles?: CacheScrobble[],
	): Promise<ServiceCallResult[][]> {
		if (songs.length === 0) {
			return [];
		}
		debugLog(`Send "scrobble" request: ${this.boundScrobblers.length}`);

		// Freeze the destination order before an auth error can unbind a service.
		const services = new Map(
			this.boundScrobblers.map((service) => [
				service.getLabel(),
				service,
			]),
		);
		const activeLabels = [...services.keys()];
		const targets = songs.map(
			(_, index) =>
				cachedScrobbles?.[index].pendingServices ?? activeLabels,
		);
		const labels = [...new Set(targets.flat())];
		const results = await Promise.all(
			labels.map(async (label) => {
				const scrobbler = services.get(label);
				const indices = songs.flatMap((_, index) =>
					targets[index].includes(label) ? [index] : [],
				);
				// A previously accepted destination has no work for this play.
				const row = targets.map(
					(destinations): ServiceCallResult =>
						destinations.length
							? ServiceCallResult.RESULT_OK
							: ServiceCallResult.ERROR_AUTH,
				);
				let replies: ServiceCallResult[];
				if (!scrobbler) {
					replies = indices.map(() => ServiceCallResult.ERROR_AUTH);
				} else {
					try {
						replies = await scrobbler.scrobble(
							indices.map((index) =>
								scrobbler.applyFilter(songs[index]),
							),
							currentlyPlaying,
						);
					} catch (error) {
						const result = await this.processErrorResult(
							scrobbler,
							Array.isArray(error) ? error[0] : error,
						);
						replies = indices.map(() => result);
					}
				}
				indices.forEach((index, position) => {
					row[index] =
						replies[position] ?? ServiceCallResult.ERROR_OTHER;
				});
				return row;
			}),
		);
		if (!results.length) {
			results.push(songs.map(() => ServiceCallResult.ERROR_AUTH));
		}
		const entries = songs.map((song, index) => {
			const pendingServices = labels.filter(
				(_, service) =>
					results[service][index] !== ServiceCallResult.RESULT_OK,
			);
			return {
				song: song.getCloneableData(),
				status: getScrobbleStatus(results, index),
				...(pendingServices.length ? { pendingServices } : {}),
			};
		});
		try {
			if (cachedScrobbles) {
				await replaceScrobbles(cachedScrobbles, entries);
			} else {
				await appendScrobbles(entries);
			}
		} catch (error) {
			throw new CacheWriteError(results, error);
		}

		return results;
	}

	/**
	 * Toggle song love status.
	 * @param song - Song instance
	 * @param flag - Flag indicates song is loved
	 * @returns Promise that will be resolved then the task will complete
	 */
	async toggleLove(
		song: ClonedSong,
		flag: boolean,
	): Promise<(ServiceCallResult | Record<string, never>)[]> {
		const scrobblers = registeredScrobblers.filter((scrobbler) => {
			return scrobbler.canLoveSong();
		});
		const requestName = flag ? 'love' : 'unlove';
		debugLog(`Send "${requestName}" request: ${scrobblers.length}`);

		return Promise.all(
			scrobblers.map(async (scrobbler) => {
				// Forward result (including errors) to caller
				try {
					return await scrobbler.toggleLove(song, flag);
				} catch (error) {
					return this.processErrorResult(scrobbler, error);
				}
			}),
		);
	}

	/**
	 * Get all registered scrobblers.
	 * @returns Array of bound scrobblers
	 */
	getRegisteredScrobblers(): Scrobbler[] {
		return registeredScrobblers;
	}

	/**
	 * Get scrobbler by label.
	 * @param label - Scrobbler label
	 * @returns Found scrobbler object
	 */
	getScrobblerByLabel(label: ScrobblerLabel): Scrobbler | null {
		for (const scrobbler of registeredScrobblers) {
			if (scrobbler.getLabel() === label) {
				return scrobbler;
			}
		}

		return null;
	}

	/**
	 * Process result received from scrobbler.
	 * @param scrobbler - Scrobbler instance
	 * @param error - Error raised by the service
	 * @returns Promise resolved with result object
	 */
	private async processErrorResult(
		scrobbler: Scrobbler,
		error: unknown,
	): Promise<ServiceCallResult> {
		const result = error instanceof Error ? error.message : error;
		if (result === ServiceCallResult.ERROR_AUTH) {
			// Don't unbind scrobblers which have tokens
			const isReady = await scrobbler.isReadyForGrantAccess();
			if (!isReady && this.boundScrobblers.includes(scrobbler)) {
				this.unbindScrobbler(scrobbler);
			}
			return ServiceCallResult.ERROR_AUTH;
		}
		if (result !== ServiceCallResult.ERROR_OTHER) {
			debugLog(`Unexpected error from ${scrobbler.getLabel()}`, 'warn');
		}

		return ServiceCallResult.ERROR_OTHER;
	}
}

export default new ScrobbleService();
