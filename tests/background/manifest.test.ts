import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { chromeManifest, operaManifest } from '../../manifest.config';

it('keeps the published Chromium extension ID so upgrades retain existing storage', () => {
	expect(chromeManifest.key).toBeTypeOf('string');
	const digest = createHash('sha256')
		.update(Buffer.from(chromeManifest.key, 'base64'))
		.digest('hex');
	const extensionId = digest
		.slice(0, 32)
		.replace(/[0-9a-f]/g, (digit) =>
			String.fromCharCode(97 + Number.parseInt(digit, 16)),
		);
	expect(extensionId).toBe('hhinaapppaileiechjoiifaancjggfjm');
});

it('gives local Opera packages a fourth version component and the signing key identity', () => {
	const version = operaManifest.version.split('.');
	expect(version).toHaveLength(4);
	expect(version.slice(0, 3).join('.')).toBe(chromeManifest.version);
	expect(version[3]).toMatch(/^[1-9]\d{0,4}$/);
	expect(Number(version[3])).toBeLessThanOrEqual(65535);
	expect(operaManifest).not.toHaveProperty('key');
	expect(operaManifest).not.toHaveProperty('update_url');
	expect(operaManifest.background).toEqual(chromeManifest.background);
});
