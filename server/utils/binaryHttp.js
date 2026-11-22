import { decodeBinaryMessage, BINARY_MESSAGE_CONTENT_TYPE } from '../../src/ts/network/binaryMessage.ts';
import express from 'express';

function binaryBodyParser(limit) {
    return express.raw({ type: BINARY_MESSAGE_CONTENT_TYPE, limit });
}

function decodeBinaryRequest(req, res, decode = decodeBinaryMessage) {
    if (!Buffer.isBuffer(req.body)) {
        res.status(415).send({ error: 'Request requires a binary envelope' });
        return undefined;
    }
    try {
        return decode(req.body);
    } catch (error) {
        res.status(error instanceof RangeError ? 413 : 400).send({ error: error.message });
        return undefined;
    }
}

export { decodeBinaryRequest, binaryBodyParser, BINARY_MESSAGE_CONTENT_TYPE };
