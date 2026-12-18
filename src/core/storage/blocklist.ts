import * as BrowserStorage from '@/core/storage/browser-storage';
import type { ChannelInfo } from '../content/util';

export default class Blocklist {
	private storage = BrowserStorage.getStorage(BrowserStorage.BLOCKLISTS);
	private connectorId: string;
	private isReady: Promise<true>;

	constructor(connectorId: string) {
		this.connectorId = connectorId;
		this.isReady = this.init();
	}

	/**
	 * Sets default values to blocklist if necessary
	 */
	private async setupDefaultBlocklist() {
		await this.storage.mutate((stored) => {
			const data = stored ?? {};
			if (!(this.connectorId in data) || !data[this.connectorId]) {
				data[this.connectorId] = {};
			}
			return data;
		});
	}

	/**
	 * Initializes the blocklist with default values
	 */
	private async init(): Promise<true> {
		await this.setupDefaultBlocklist();
		return true;
	}

	/**
	 * Adds a channel ID to blocklist
	 *
	 * @param id - ID of channel to add
	 */
	public async addToBlocklist(
		channelInfo: ChannelInfo | null,
	): Promise<void> {
		if (!channelInfo?.id) {
			return;
		}
		await this.isReady;
		await this.storage.mutate((data) => {
			if (
				!data ||
				!(this.connectorId in data) ||
				!data[this.connectorId]
			) {
				return;
			}
			data[this.connectorId] = {
				...data[this.connectorId],
				[channelInfo.id]: channelInfo.label || channelInfo.id,
			};
			return data;
		});
	}

	/**
	 * Removes a channel ID from blocklist
	 *
	 * @param id - ID of channel to remove
	 */
	public async removeFromBlocklist(id: string | null) {
		if (!id) {
			return;
		}
		await this.isReady;
		await this.storage.mutate((data) => {
			if (
				!data ||
				!(this.connectorId in data) ||
				!data[this.connectorId]
			) {
				return;
			}
			delete data[this.connectorId][id];
			return data;
		});
	}

	/**
	 * @param id - ID of channel to check
	 *
	 * @returns label if channel is blocklisted; null if it isn't
	 */
	public async getChannelLabel(
		id: string | undefined | null,
	): Promise<string | null> {
		if (!id) {
			return null;
		}
		await this.isReady;
		const data = await this.storage.get();
		if (!data || !(this.connectorId in data) || !data[this.connectorId]) {
			return null;
		}

		return data[this.connectorId][id];
	}

	/**
	 * @param id - ID of channel to check
	 *
	 * @returns true if channel isn't blocklisted; false if it is.
	 */
	public async shouldScrobbleChannel(
		id: string | undefined | null,
	): Promise<boolean> {
		return !(await this.getChannelLabel(id));
	}
}
