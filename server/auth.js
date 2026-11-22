import path from 'node:path';
import nodeCrypto from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { codes as API_ERROR_CODES, sendApiError } from './utils/apiErrors.js';

const LOGIN_FAILURE_WINDOW_MS = 5 * 60 * 1000;

// Older session files stored { expiresAt } objects; the map itself holds numbers only.
function storedSessionExpiresAt(session) {
    return typeof session === 'number' ? session : session?.expiresAt ?? 0
}

function parseSessionCookie(req) {
    const cookieHeader = req.headers.cookie || ''
    for (const part of cookieHeader.split(';')) {
        const eq = part.indexOf('=')
        if (eq === -1) continue
        if (part.slice(0, eq).trim() === 'risu-session') return part.slice(eq + 1).trim()
    }
    return null
}

function createAuthService({ savePath }) {
    const passwordPath = path.join(savePath, '__password')
    const authState = {
        password: existsSync(passwordPath) ? readFileSync(passwordPath, 'utf-8') : '',
    };

    // Whoever reaches the server first must not be able to claim it.
    let setupToken = authState.password === '' ? nodeCrypto.randomBytes(32).toString('hex') : ''

    function isValidSetupToken(token) {
        if (!setupToken || typeof token !== 'string') return false
        const expected = Buffer.from(setupToken)
        const received = Buffer.from(token)
        return expected.length === received.length && nodeCrypto.timingSafeEqual(expected, received)
    }

    function consumeSetupToken() {
        setupToken = ''
    }

    function setupLinkPath() {
        return setupToken ? `/#setup=${setupToken}` : ''
    }

    // Sign on the server so login works over HTTP without browser crypto.subtle.
    const jwtSecretPath = path.join(savePath, '__jwt_secret')
    let jwtSecret
    if (existsSync(jwtSecretPath)) {
        jwtSecret = readFileSync(jwtSecretPath, 'utf-8').trim()
    } else {
        jwtSecret = nodeCrypto.randomBytes(64).toString('hex')
        writeFileSync(jwtSecretPath, jwtSecret, 'utf-8')
    }

    // Image requests cannot send auth headers, so they use a session cookie.
    const sessionFile = path.join(savePath, '__sessions')
    const sessions = new Map()
    try {
        const raw = readFileSync(sessionFile, 'utf-8')
        const now = Date.now()
        for (const [token, storedSession] of JSON.parse(raw)) {
            const expiresAt = storedSessionExpiresAt(storedSession)
            if (expiresAt > now) sessions.set(token, expiresAt)
        }
    } catch { /* file missing or corrupt – start fresh */ }

    const loginBlockedUntil = new Map();
    const loginBlockCleanupTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, blockedUntil] of loginBlockedUntil) {
            if (blockedUntil <= now) loginBlockedUntil.delete(key);
        }
    }, LOGIN_FAILURE_WINDOW_MS);
    loginBlockCleanupTimer.unref?.();

    function hasValidSession(req) {
        const token = parseSessionCookie(req)
        return !!token && (sessions.get(token) ?? 0) > Date.now()
    }

    function sessionAuthMiddleware(req, res, next) {
        if (hasValidSession(req)) return next()
        res.status(401).end()
    }

    async function checkAuth(req, res, returnOnlyStatus = false, {allowExpired = false} = {}){
        const reject = (code) => {
            if(!returnOnlyStatus){
                sendApiError(res, 401, code);
            }
            return false
        }
        try {
            const authHeader = req.headers['risu-auth'];
            if(!authHeader){
                return reject(API_ERROR_CODES.AUTH_REQUIRED)
            }

            const [jsonHeaderB64, jsonPayloadB64, signatureB64] = authHeader.split('.');
            const jsonHeader = JSON.parse(Buffer.from(jsonHeaderB64, 'base64url').toString('utf-8'));
            const jsonPayload = JSON.parse(Buffer.from(jsonPayloadB64, 'base64url').toString('utf-8'));

            if(!allowExpired && jsonPayload.exp < Math.floor(Date.now() / 1000)){
                return reject(API_ERROR_CODES.AUTH_TOKEN_EXPIRED)
            }
            if(jsonHeader.alg !== "HS256"){
                return reject(API_ERROR_CODES.AUTH_INVALID_TOKEN)
            }

            const expectedSig = nodeCrypto.createHmac('sha256', jwtSecret)
                .update(`${jsonHeaderB64}.${jsonPayloadB64}`)
                .digest()
            const actualSig = Buffer.from(signatureB64, 'base64url')
            if(expectedSig.length !== actualSig.length || !nodeCrypto.timingSafeEqual(expectedSig, actualSig)){
                return reject(API_ERROR_CODES.AUTH_INVALID_TOKEN)
            }
            return true
        } catch {
            return reject(API_ERROR_CODES.AUTH_INVALID_TOKEN)
        }
    }

    async function checkDownloadAuth(req, res) {
        return hasValidSession(req) || await checkAuth(req, res)
    }

    return {
        authState,
        passwordPath,
        isValidSetupToken,
        consumeSetupToken,
        setupLinkPath,
        jwtSecret,
        sessionFile,
        sessions,
        loginBlockedUntil,
        LOGIN_FAILURE_WINDOW_MS,
        parseSessionCookie,
        sessionAuthMiddleware,
        checkAuth,
        checkDownloadAuth,
    };
}

export { createAuthService };
