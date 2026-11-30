import type { SCROBBLE_CACHE } from './browser-storage';
import { CustomStorage } from './custom-storage';
import type { CacheScrobble, CacheScrobbleData, DataModels } from './wrapper';

type K = typeof SCROBBLE_CACHE;
type V = DataModels[K];
type T = Record<K, V>;

export default abstract class ScrobbleCacheModel extends CustomStorage<K> {
	public abstract getScrobbleCacheStorage(): Promise<CacheScrobble[] | null>;
	public abstract getScrobbleCacheStorageLocking(): Promise<
		CacheScrobble[] | null
	>;
	public abstract saveScrobbleCacheToStorage(data: T[K]): Promise<void>;
	public abstract saveScrobbleCacheToStorageLocking(
		data: T[K],
	): Promise<void>;
	private MAX_SCROBBLE_CACHE_SIZE = 1000;

	/**
	 * Update retried entries that still match their original cache records.
	 *
	 * @param originals - Original cache entries
	 * @param updates - Retry results in the same order
	 */
	async replaceScrobbles(
		originals: CacheScrobble[],
		updates: CacheScrobbleData[],
	): Promise<void> {
		const byId = new Map(
			originals.map((original, index) => [
				original.id,
				{ original, update: updates[index] },
			]),
		);
		const storageData = (await this.getScrobbleCacheStorageLocking()) ?? [];
		await this.saveScrobbleCacheToStorageLocking(
			storageData.map((entry) => {
				const retry = byId.get(entry.id);
				if (
					!retry ||
					JSON.stringify(entry) !== JSON.stringify(retry.original)
				) {
					return entry;
				}
				return { ...retry.update, id: entry.id };
			}),
		);
	}

	/**
	 * Save scrobble to the storage.
	 *
	 * @param scrobble - {@link CacheScrobbleData} to save
	 *
	 * @returns the id of the new scrobble
	 */
	async pushScrobble(scrobble: CacheScrobbleData): Promise<number> {
		const storageData = await this.getScrobbleCacheStorageLocking();
		if (storageData === null) {
			await this.saveScrobbleCacheToStorageLocking([
				{
					...scrobble,
					id: 1,
				},
			]);
			return 1;
		}

		const id = (storageData.at(-1)?.id ?? 0) + 1;
		storageData.push({
			...scrobble,
			id,
		});

		// limit how much we store
		await this.saveScrobbleCacheToStorageLocking(
			storageData.slice(-this.MAX_SCROBBLE_CACHE_SIZE),
		);
		return id;
	}

	async deleteScrobbles(ids: number[]): Promise<void> {
		const storageData = await this.getScrobbleCacheStorageLocking();
		if (!storageData) {
			return;
		}
		const scrobbleIdMap = new Map<number, boolean>();
		for (const id of ids) {
			scrobbleIdMap.set(id, true);
		}

		await this.saveScrobbleCacheToStorageLocking(
			storageData.filter((e) => scrobbleIdMap.get(e.id) !== true),
		);
	}
}
