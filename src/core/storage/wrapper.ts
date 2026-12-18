import { debugLog } from '../util/debug';
import { hideObjectValue } from '@/util/util';
import type browser from 'webextension-polyfill';
import type {
	CONNECTORS_OPTIONS,
	CONNECTORS_OVERRIDE_OPTIONS,
	CORE,
	CUSTOM_PATTERNS,
	DISABLED_TABS,
	BLOCKED_TAGS,
	LOCAL_CACHE,
	NOTIFICATIONS,
	OPTIONS,
	REGEX_EDITS,
	SCROBBLE_CACHE,
	STATE_MANAGEMENT,
	StorageNamespace,
	BLOCKLISTS,
	NATIVE_SCROBBLER_NOTIFICATION,
} from '@/core/storage/browser-storage';
import type {
	ConnectorOptions,
	ConnectorsOverrideOptions,
	GlobalOptions,
	SavedEdit,
} from '@/core/storage/options';
import type { ControllerModeStr } from '@/core/object/controller/controller';
import type { CloneableSong } from '@/core/object/song';
import type { ScrobblerLabel } from '../object/scrobble-service';
import type connectors from '@/core/connectors';
import type { RegexEdit } from '@/util/regex';
import { ServiceCallResult } from '../object/service-call-result';

export interface CustomPatterns {
	[connectorId: string]: string[];
}

export interface Properties {
	properties?: {
		userApiUrl: string;
		userToken: string;
	};
}

interface ListenBrainzAuthStarted extends Properties {
	isAuthStarted?: boolean;
}

interface ListenBrainzAuthFinished extends Properties {
	sessionID?: string;
	sessionName?: string;
}

export type ListenBrainzModel =
	| ListenBrainzAuthStarted
	| ListenBrainzAuthFinished;

export type WebhookModel = {
	arrayProperties?: {
		applicationName: string;
		userApiUrl: string;
	}[];
};

export type ArrayProperty = {
	applicationName: string;
	userApiUrl: string;
};

export type ArrayProperties = ArrayProperty[];

export interface ScrobblerModels {
	LastFM?: { token?: string } | { sessionID?: string; sessionName?: string };
	LibreFM?: { token?: string } | { sessionID?: string; sessionName?: string };
	ListenBrainz?: ListenBrainzModel;
	Maloja?: Properties;
	Webhook?: WebhookModel;
	Pleroma?: Properties;
}

export interface ManagerTab {
	tabId: number;
	mode: ControllerModeStr;
	permanentMode: ControllerModeStr;
	song: CloneableSong | null;
}

export type BlockedTagType = 'artist' | 'album' | 'track';

export type BlockedTagsArtist = {
	disabled?: true;
	albums: Record<string, true>;
	tracks: Record<string, true>;
};

export type BlockedTags = Record<string, BlockedTagsArtist>;

export type BlockedTagsReference =
	| {
			type: 'artist';
			artist: string;
	  }
	| {
			type: 'album';
			artist: string;
			album: string;
	  }
	| {
			type: 'track';
			artist: string;
			track: string;
	  };

export interface StateManagement {
	activeTabs: ManagerTab[];
	browserPreferredTheme: 'light' | 'dark';
}

export enum ScrobbleStatus {
	SUCCESSFUL = 'success',
	IGNORED = 'ignored',
	ERROR = 'error',
	DISALLOWED = 'disallowed',
	INVALID = 'invalid',
}

export function getScrobbleStatus(
	resultArr: ServiceCallResult[][],
	index: number,
): ScrobbleStatus {
	// RESULT_IGNORE definitely requires action - prioritize it.
	for (const res of resultArr) {
		if (res[index] === ServiceCallResult.RESULT_IGNORE) {
			return ScrobbleStatus.IGNORED;
		}
	}
	for (const res of resultArr) {
		if (res[index] !== ServiceCallResult.RESULT_OK) {
			return ScrobbleStatus.ERROR;
		}
	}
	return ScrobbleStatus.SUCCESSFUL;
}

export interface CacheScrobbleData {
	song: CloneableSong;
	status: ScrobbleStatus;
	/** Targets still needing delivery after a partial submission. */
	pendingServices?: ScrobblerLabel[];
}

export interface CacheScrobble extends CacheScrobbleData {
	/** Older installations have numeric IDs. New plays always get a UUID. */
	id: number | string;
}
export type Blocklists = Record<string, Blocklist>;

export type Blocklist = Record<string, string>;

export interface DataModels extends ScrobblerModels {
	/* sync options */
	[CUSTOM_PATTERNS]: CustomPatterns;
	[OPTIONS]: GlobalOptions;
	[NOTIFICATIONS]: { authDisplayCount: number };
	[CONNECTORS_OPTIONS]: ConnectorOptions;
	[CONNECTORS_OVERRIDE_OPTIONS]: ConnectorsOverrideOptions;

	/* local options */
	[CORE]: { appVersion: string };
	[LOCAL_CACHE]: { [key: string]: SavedEdit };
	[REGEX_EDITS]: RegexEdit[];
	[SCROBBLE_CACHE]: CacheScrobble[];
	[BLOCKED_TAGS]: BlockedTags;
	[BLOCKLISTS]: Blocklists;

	/* state management */
	[STATE_MANAGEMENT]: StateManagement;
	[DISABLED_TABS]: {
		[key: number]: {
			[key in (typeof connectors)[number]['id']]: true;
		};
	};
	[NATIVE_SCROBBLER_NOTIFICATION]: {
		[key in (typeof connectors)[number]['id']]: true;
	};
}

// Shared by wrappers in the same execution context. The background worker
// owns all cache mutations, including writes requested by tabs and Options.
const queues = new WeakMap<
	browser.Storage.StorageArea,
	Map<StorageNamespace, Promise<void>>
>();

/**
 * StorageArea wrapper for a single namespace.
 *
 * @typeParam K - Namespace key.
 */
export default class StorageWrapper<K extends keyof DataModels> {
	private storage: browser.Storage.StorageArea;
	private namespace: StorageNamespace;
	/**
	 * @param storage - StorageArea object
	 * @param namespace - Storage namespace
	 */
	constructor(
		storage: browser.Storage.StorageArea,
		namespace: StorageNamespace,
	) {
		this.storage = storage;
		this.namespace = namespace;
	}

	async get(): Promise<DataModels[K] | null> {
		const data = await this.storage.get(this.namespace);
		return (data[this.namespace] as DataModels[K] | undefined) ?? null;
	}

	async set(data: DataModels[K]): Promise<void> {
		await this.storage.set({ [this.namespace]: data });
	}

	/**
	 * Serialize read-modify-write operations, including slow storage calls.
	 * An undefined result skips the write. Errors reach the caller without
	 * blocking the next operation or turning a failed read into an empty store.
	 */
	async mutate(
		change: (
			data: DataModels[K] | null,
		) => DataModels[K] | undefined | Promise<DataModels[K] | undefined>,
	): Promise<void> {
		const queue =
			queues.get(this.storage) ??
			new Map<StorageNamespace, Promise<void>>();
		queues.set(this.storage, queue);
		const previous = queue.get(this.namespace);
		let release!: () => void;
		const current = new Promise<void>((resolve) => {
			release = resolve;
		});
		queue.set(this.namespace, current);
		try {
			await previous;
			const next = await change(await this.get());
			if (next !== undefined) {
				await this.set(next);
			}
		} finally {
			if (queue.get(this.namespace) === current) {
				queue.delete(this.namespace);
			}
			release();
		}
	}

	async update(data: Partial<DataModels[K]>): Promise<void> {
		await this.mutate(
			(stored) => Object.assign(stored ?? {}, data) as DataModels[K],
		);
	}

	/**
	 * Log storage data to console output.
	 * @param hiddenKeys - Array of keys should be hidden
	 */
	/* istanbul ignore next */
	async debugLog(hiddenKeys: string[] = []): Promise<void> {
		const data = await this.get();

		const hideSensitiveDataFn = (key: string, value: DataModels[K]) => {
			if (hiddenKeys.includes(key)) {
				return hideObjectValue(value);
			}

			return value;
		};

		const text = JSON.stringify(data, hideSensitiveDataFn, 2);

		// #v-ifdef !VITE_TEST
		// dont log in content script
		if (location?.protocol === 'chrome-extension:') {
			debugLog(`storage.${this.namespace} = ${text}`, 'info');
		}
		// #v-endif
	}

	/**
	 * Clear storage.
	 */
	async clear(): Promise<void> {
		await this.storage.remove(this.namespace);
	}
}
