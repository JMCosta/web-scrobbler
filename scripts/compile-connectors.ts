import { exec } from 'child_process';
import { promisify } from 'node:util';
import type { PluginOption } from 'vite';
import fs from 'fs-extra';
import colorLog from './log';
import { getBrowser } from './util';
import type { FSWatcher } from 'chokidar';
import chokidar from 'chokidar';

const runCommand = promisify(exec);

/**
 * Bundle connectors in a temporary directory, then move them to the browser build.
 */
async function generateConnectors() {
	const temporaryDirectory = await fs.mkdtemp('build/connectorraw-');
	try {
		await runCommand(
			`esbuild src/connectors/*.ts --bundle --outdir=${temporaryDirectory} --tsconfig=tsconfig.connectors.json`,
		);
		colorLog('Connector file compilation complete', 'success');
		fs.moveSync(temporaryDirectory, `build/${getBrowser()}/connectors`, {
			overwrite: true,
		});
		colorLog('Connector files moved', 'success');
	} catch (error) {
		colorLog(error, 'error');
		throw error;
	} finally {
		await fs.remove(temporaryDirectory);
	}
}

/**
 * chokidar watcher used for HMR purposes
 */
const watcher: FSWatcher | null = null;

/**
 * Vite plugin that compiles the connector .ts files, and moves them to the correct folder
 * for the browser that is currently the build target
 */
export default function compileConnectors(options: {
	watchDirectory: string;
	isDev: boolean;
}): PluginOption {
	return {
		name: 'compile-connectors',
		buildStart: async () => {
			await generateConnectors();
			if (!options.isDev) {
				return;
			}

			/**
			 * HMR if dev
			 */
			const watcher = chokidar.watch(options.watchDirectory, {
				ignoreInitial: true,
			});

			watcher.on('add', () => {
				colorLog('Connector addition detected, rebuilding...', 'info');
				generateConnectors();
			});
			watcher.on('change', () => {
				colorLog('Connector change detected, rebuilding...', 'info');
				generateConnectors();
			});
			watcher.on('unlink', () => {
				colorLog('Connector deletion detected, rebuilding...', 'info');
				generateConnectors();
			});
			watcher.on('error', (err) => {
				colorLog(err, 'error');
			});
		},
		buildEnd: (err?: Error) => {
			watcher?.close();
			if (err) {
				colorLog(err, 'error');
			}
		},
	};
}
