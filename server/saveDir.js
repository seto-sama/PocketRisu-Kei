import path from 'node:path';

let saveDir;

export function setSaveDir(directory) {
    saveDir = path.resolve(directory);
}

// Storage migrates this directory on load, so a stray import must not fall back to the cwd's save/.
export function getSaveDir() {
    if (!saveDir) throw new Error('The save directory is not set; call setSaveDir() before loading server storage');
    return saveDir;
}
