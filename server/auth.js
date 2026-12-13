import path from 'node:path';
import nodeCrypto from 'node:crypto';
import { existsSync, renameSync, readFileSync, writeFileSync } from 'node:fs';
import { codes as API_ERROR_CODES, sendApiError } from './utils/apiErrors.js';

const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_FAILURE_WINDOW_MS = 5 * 60 * 1000;

function connectedDevice(userAgent = '') {
    if (/Windows/i.test(userAgent)) return { name: 'Windows', type: 'desktop' }
    if (/iPhone|iPad|iPod/i.test(userAgent)) return { name: 'iPhone/iPad', type: 'mobile' }
    if (/Android/i.test(userAgent)) return { name: 'Android', type: 'mobile' }
    if (/Macintosh|Mac OS X/i.test(userAgent)) return { name: 'macOS', type: 'desktop' }
    if (/Linux/i.test(userAgent)) return { name: 'Linux', type: 'desktop' }
    return { name: 'Unknown device', type: 'desktop' }
}

function sessionId(token) {
    return nodeCrypto.createHash('sha256').update(token).digest('hex')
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

    const sessionFile = path.join(savePath, '__sessions')
    const sessions = new Map()
    if (authState.password && existsSync(sessionFile)) {
        try {
            for (const [id, session] of JSON.parse(readFileSync(sessionFile, 'utf-8'))) {
                if (session?.token && sessionId(session.token) === id
                    && session.expiresAt === session.lastSeenAt + SESSION_LIFETIME_MS
                    && session.expiresAt > Date.now()) {
                    sessions.set(id, session)
                }
            }
        } catch { sessions.clear() }
    }

    const sockets = new Map()
    function removeSession(id) {
        sessions.delete(id)
        for (const ws of sockets.get(id) ?? []) ws.terminate()
    }

    function saveSessions() {
        for (const [id, session] of sessions) {
            if (session.expiresAt <= Date.now()) removeSession(id)
        }
        const temp = sessionFile + '.tmp'
        writeFileSync(temp, JSON.stringify([...sessions]), { mode: 0o600 })
        renameSync(temp, sessionFile)
    }

    function setCookie(res, session) {
        res.cookie('risu-session', session.token, {
            httpOnly: true, sameSite: 'strict', maxAge: session.expiresAt - Date.now(),
        })
    }

    function createSession(req, res) {
        const previous = cookieSession(req)
        if (previous) removeSession(previous.id)
        const token = nodeCrypto.randomBytes(32).toString('hex')
        const createdAt = Math.floor(Date.now() / 1000) * 1000
        const session = {
            id: sessionId(token), token, createdAt, lastSeenAt: createdAt,
            expiresAt: createdAt + SESSION_LIFETIME_MS,
            device: connectedDevice(req.headers['user-agent']),
        }
        sessions.set(session.id, session)
        saveSessions()
        setCookie(res, session)
        return session
    }

    function touchSession(req, res, session) {
        const now = Math.floor(Date.now() / 1000) * 1000
        if (now > session.lastSeenAt) {
            session.lastSeenAt = now
            session.expiresAt = now + SESSION_LIFETIME_MS
            saveSessions()
        }
        if (res && !res.hasHeader('Set-Cookie') && parseSessionCookie(req) === session.token) {
            setCookie(res, session)
        }
    }

    function trackSocket(ws, session) {
        const { id } = session
        const clients = sockets.get(id) ?? new Set()
        sockets.set(id, clients)
        clients.add(ws)
        let timer
        function checkExpiry() {
            const remaining = session.expiresAt - Date.now()
            if (remaining <= 0) return ws.terminate()
            timer = setTimeout(checkExpiry, remaining)
        }
        ws.once('close', () => {
            clearTimeout(timer)
            clients.delete(ws)
            if (!clients.size) sockets.delete(id)
        })
        checkExpiry()
    }

    const loginBlockedUntil = new Map();
    const loginBlockCleanupTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, blockedUntil] of loginBlockedUntil) {
            if (blockedUntil <= now) loginBlockedUntil.delete(key);
        }
    }, LOGIN_FAILURE_WINDOW_MS);
    loginBlockCleanupTimer.unref?.();

    function cookieSession(req, res) {
        const token = parseSessionCookie(req)
        const session = token && sessions.get(sessionId(token))
        if (!session || session.expiresAt <= Date.now()) return null
        if (res) touchSession(req, res, session)
        return session
    }

    function sessionAuthMiddleware(req, res, next) {
        if (cookieSession(req, res)) return next()
        res.status(401).end()
    }

    async function checkAuth(req, res, returnOnlyStatus = false){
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

            if(jsonPayload.exp <= Math.floor(Date.now() / 1000)){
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
            const session = sessions.get(jsonPayload.sid)
            if (!session || session.expiresAt <= Date.now() || jsonPayload.exp * 1000 > session.expiresAt) {
                return reject(API_ERROR_CODES.AUTH_INVALID_TOKEN)
            }
            touchSession(req, res, session)
            req.authSession = session
            return true
        } catch {
            return reject(API_ERROR_CODES.AUTH_INVALID_TOKEN)
        }
    }

    async function checkDownloadAuth(req, res) {
        return !!cookieSession(req, res) || await checkAuth(req, res)
    }

    return {
        authState,
        passwordPath,
        isValidSetupToken,
        consumeSetupToken,
        setupLinkPath,
        jwtSecret,
        saveSessions, setCookie,
        sessions,
        loginBlockedUntil,
        LOGIN_FAILURE_WINDOW_MS,
        cookieSession, createSession, removeSession, trackSocket,
        sessionAuthMiddleware,
        checkAuth,
        checkDownloadAuth,
    };
}

export { createAuthService };
