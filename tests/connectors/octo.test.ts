import type BaseConnector from '@/core/content/connector';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

it('uses the Octo dock when Media Session is unavailable', async () => {
	const connector = {} as BaseConnector;
	vi.stubGlobal('Connector', connector);
	vi.stubGlobal('navigator', {});
	vi.stubGlobal('Util', {
		getTextFromSelectors: (selector: string) =>
			selector === '#dock-title' ? 'Track' : 'Artist · Album',
	});
	await import('@/connectors/octo');
	expect(connector.getTrack()).toBe('Track');
	expect(connector.getArtist()).toBe('Artist');
	expect(connector.getAlbum()).toBe('Album');
});
