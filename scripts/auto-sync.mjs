import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import chokidar from 'chokidar';

const execFileAsync = promisify(execFile);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ignoredDirectories = new Set(['.git', 'node_modules', 'dist', 'dist-ssr']);
const debounceMs = 1500;

async function git(...args) {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd: projectRoot,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });
    return stdout.trim();
  } catch (error) {
    const details = error.stderr?.trim() || error.message;
    throw new Error(`git ${args.join(' ')} failed: ${details}`);
  }
}

async function syncChanges() {
  await git('add', '-A');
  const stagedFiles = await git('diff', '--cached', '--name-only');

  if (!stagedFiles) {
    console.log('GitHub auto-sync: no changes to send.');
    return;
  }

  const timestamp = new Date().toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
  await git('commit', '-m', `Auto-sync: ${timestamp}`);

  try {
    await git('push');
    console.log(`GitHub auto-sync: sent changes to GitHub (${timestamp}).`);
  } catch (error) {
    throw new Error(`Changes were committed locally, but the push failed. ${error.message}`);
  }
}

let timer;
let syncing = false;
let queuedDuringSync = false;

function scheduleSync() {
  if (syncing) {
    queuedDuringSync = true;
    return;
  }

  clearTimeout(timer);
  timer = setTimeout(() => {
    void runSync();
  }, debounceMs);
}

async function runSync() {
  if (syncing) {
    queuedDuringSync = true;
    return;
  }

  syncing = true;
  try {
    do {
      queuedDuringSync = false;
      await syncChanges();
    } while (queuedDuringSync);
  } catch (error) {
    console.error(`GitHub auto-sync: synchronization failed. ${error.message}`);
  } finally {
    syncing = false;
    if (queuedDuringSync) {
      scheduleSync();
    }
  }
}

const watcher = chokidar.watch(projectRoot, {
  ignored: (path) => {
    const pathFromRoot = relative(projectRoot, path);
    return pathFromRoot.split(sep).some((segment) => ignoredDirectories.has(segment));
  },
  ignoreInitial: true,
  awaitWriteFinish: {
    stabilityThreshold: 800,
    pollInterval: 100,
  },
});

watcher.on('all', (event) => {
  if (event === 'add' || event === 'change' || event === 'unlink') {
    scheduleSync();
  }
});

watcher.on('ready', () => {
  console.log('GitHub auto-sync: watching for saved changes.');
  scheduleSync();
});

watcher.on('error', (error) => {
  console.error(`GitHub auto-sync: watcher error. ${error.message}`);
});

async function stop() {
  await watcher.close();
  console.log('GitHub auto-sync: stopped.');
  process.exit(0);
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
