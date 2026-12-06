import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { zstdDecompress } from 'node:zlib';
import { jsonTokenizerFiles } from '../src/ts/tokenizerCore.ts';

const decompress = promisify(zstdDecompress);
const files = new Set(Object.values(jsonTokenizerFiles));
const assetDirectory = path.resolve(process.argv.includes('--dev') ? 'public' : 'dist');

export async function readTokenizerAsset(file, directory = assetDirectory) {
    return decompress(await readFile(path.join(directory, file + '.zst')));
}

export async function loadTokenizerConfig(file, directory = assetDirectory) {
    return JSON.parse((await readTokenizerAsset(file, directory)).toString('utf8'));
}

export function tokenizerAssetMiddleware(directory = assetDirectory) {
    return (req, res, next) => {
        const file = req.url.split('?')[0].slice(1);
        if (!files.has(file) || (req.method !== 'GET' && req.method !== 'HEAD')) return next();

        readTokenizerAsset(file, directory).then(body => {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Length', body.length);
            res.setHeader('Cache-Control', 'public, max-age=0');
            res.end(body);
        }, next);
    };
}
