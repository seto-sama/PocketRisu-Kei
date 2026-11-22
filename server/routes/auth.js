import { writeFileSync } from 'node:fs';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import nodeCrypto from 'node:crypto';
import { codes as API_ERROR_CODES, sendApiError } from '../utils/apiErrors.js';
import express from 'express';
import { AUTH_TOKEN_LIFETIME_SECONDS } from '../../shared/authToken.mjs';
import { getSyncClientIdFromRequest } from '../syncHub.js';

function installAuthRoutes(app, { auth, syncClientDevices, privacyGuard, broadcastPrivacyGuardChanged }) {
    const {
        sessionFile: SESSION_FILE,
        sessions,
        loginBlockedUntil,
        LOGIN_FAILURE_WINDOW_MS,
        jwtSecret,
        authState,
        checkAuth,
        parseSessionCookie,
        passwordPath,
        isValidSetupToken,
        consumeSetupToken,
    } = auth;
    const parseAuthBody = express.json({ limit: '16kb' });
    function saveSessions() {
        try { writeFileSync(SESSION_FILE, JSON.stringify([...sessions])) }
        catch { /* non-critical */ }
    }

    const LOGIN_FAILURE_LIMIT = 10;

    const LOGIN_LOCK_MS = 30 * 60 * 1000;

    function loginClientKey(req) {
        return ipKeyGenerator(req.ip);
    }

    function sendLoginBlocked(res, blockedUntil) {
        const retryAfterSeconds = Math.max(1, Math.ceil((blockedUntil - Date.now()) / 1000));
        res.set('Retry-After', String(retryAfterSeconds));
        return sendApiError(
            res,
            429,
            API_ERROR_CODES.AUTH_RATE_LIMITED,
            { retryAfterSeconds },
        );
    }

    function startLoginBlock(req, res) {
        const blockedUntil = Date.now() + LOGIN_LOCK_MS;
        loginBlockedUntil.set(loginClientKey(req), blockedUntil);
        return sendLoginBlocked(res, blockedUntil);
    }

    function rejectBlockedLogin(req, res, next) {
        const key = loginClientKey(req);
        const blockedUntil = loginBlockedUntil.get(key) || 0;
        if (blockedUntil > Date.now()) {
            sendLoginBlocked(res, blockedUntil);
            return;
        }
        if (blockedUntil) loginBlockedUntil.delete(key);
        next();
    }

    const loginRouteLimiter = rateLimit({
        windowMs: LOGIN_FAILURE_WINDOW_MS,
        max: LOGIN_FAILURE_LIMIT,
        skipSuccessfulRequests: true,
        requestWasSuccessful: (_req, res) => res.statusCode !== 401,
        standardHeaders: false,
        legacyHeaders: false,
        handler: startLoginBlock,
        validate: { xForwardedForHeader: false }
    });

    function createServerJwt() {
        const now = Math.floor(Date.now() / 1000)
        const header = { alg: 'HS256', typ: 'JWT' }
        const payload = { iat: now, exp: now + AUTH_TOKEN_LIFETIME_SECONDS }
        const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url')
        const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
        const sig = nodeCrypto.createHmac('sha256', jwtSecret)
            .update(`${headerB64}.${payloadB64}`)
            .digest('base64url')
        return `${headerB64}.${payloadB64}.${sig}`
    }

    app.get('/api/test_auth', async(req, res) => {

        if(!authState.password){
            res.send({status: 'unset'})
        }
        else if(!await checkAuth(req, res, true)){
            // JWT missing/invalid – fall back to session cookie (survives page refresh).
            // Privacy guard asks for the password on every page session instead.
            const sessionToken = parseSessionCookie(req)
            if (!privacyGuard.isEnabled() && sessionToken && (sessions.get(sessionToken) ?? 0) > Date.now()) {
                res.send({status: 'success', token: createServerJwt()})
            } else {
                res.send({status: 'incorrect'})
            }
        }
        else{
            res.send({status: 'success', token: createServerJwt()})
        }
    })

    function passwordMatches(password) {
        return authState.password !== ''
            && typeof password === 'string'
            && password.trim() === authState.password.trim()
    }

    function rejectInvalidPassword(req, res) {
        if ((req.rateLimit?.used ?? 0) >= LOGIN_FAILURE_LIMIT) {
            startLoginBlock(req, res)
            return
        }
        sendApiError(res, 401, API_ERROR_CODES.AUTH_INVALID_PASSWORD)
    }

    app.post('/api/login', rejectBlockedLogin, loginRouteLimiter, parseAuthBody, async (req, res) => {
        if(authState.password === ''){
            sendApiError(res, 400, API_ERROR_CODES.AUTH_PASSWORD_NOT_SET)
            return;
        }
        if(passwordMatches(req.body?.password)){
            res.send({status:'success', token: createServerJwt()})
        }
        else{
            rejectInvalidPassword(req, res)
        }
    })

    // Re-entering the password shares the login rate limit, so it is no brute-force side door.
    const requirePassword = [
        async (req, res, next) => {
            if (await checkAuth(req, res)) next()
        },
        rejectBlockedLogin,
        loginRouteLimiter,
        parseAuthBody,
        (req, res, next) => {
            if (passwordMatches(req.body?.password)) next()
            else rejectInvalidPassword(req, res)
        },
    ]

    function switchPrivacyGuard(req, res, enabled) {
        if (privacyGuard.setEnabled(enabled)) broadcastPrivacyGuardChanged(req)
        res.json({ enabled })
    }

    app.post('/api/privacy-guard/enable', async (req, res) => {
        if (await checkAuth(req, res)) switchPrivacyGuard(req, res, true)
    })

    app.post('/api/privacy-guard/disable', requirePassword, (req, res) => switchPrivacyGuard(req, res, false))

    app.post('/api/token/refresh', async (req, res) => {
        if (!await checkAuth(req, res, false, {allowExpired: true})) return
        res.json({ token: createServerJwt() })
    })

    app.post('/api/session', async (req, res) => {
        if (!await checkAuth(req, res)) return
        const clientSessionId = getSyncClientIdFromRequest(req)
        if (clientSessionId) {
            console.log('[Session] Sync client session registered')
        }
        const now = Date.now()
        const existingToken = parseSessionCookie(req)
        const token = existingToken && (sessions.get(existingToken) ?? 0) > now
            ? existingToken
            : nodeCrypto.randomBytes(32).toString('hex')
        const maxAge = 7 * 24 * 60 * 60 // seconds
        const expiresAt = now + maxAge * 1000
        sessions.set(token, expiresAt)
        // Prune stale sessions (bounded by single-user usage, safe to do inline)
        for (const [t, sessionExpiresAt] of sessions) {
            if (sessionExpiresAt <= now) sessions.delete(t)
        }
        saveSessions()
        res.setHeader('Set-Cookie', `risu-session=${token}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}; Path=/`)
        res.json({
            ok: true,
        })
    })

    app.get('/api/active-devices', async (req, res) => {
        if (!await checkAuth(req, res)) return
        const currentClientId = String(getSyncClientIdFromRequest(req))
        res.json({
            devices: [...syncClientDevices].map(([clientId, entry]) => ({
                id: nodeCrypto.createHash('sha256').update(clientId).digest('hex'),
                device: entry.device,
                connectedAt: entry.connectedAt,
                current: clientId === currentClientId,
            })).sort((a, b) => Number(b.current) - Number(a.current) || b.connectedAt - a.connectedAt),
        })
    })

    app.post('/api/crypto', parseAuthBody, async (req, res) => {
        try {
            const hash = nodeCrypto.createHash('sha256')
            hash.update(Buffer.from(req.body.data, 'utf-8'))
            res.send(hash.digest('hex'))
        } catch (error) {
            sendApiError(res, 500, API_ERROR_CODES.AUTH_CRYPTO_FAILED);
        }
    })

    app.post('/api/set_password', (req, res, next) => {
        if (authState.password !== '') {
            sendApiError(res, 409, API_ERROR_CODES.AUTH_PASSWORD_ALREADY_SET);
            return;
        }
        next();
    }, parseAuthBody, (req, res) => {
        if (authState.password !== '') {
            sendApiError(res, 409, API_ERROR_CODES.AUTH_PASSWORD_ALREADY_SET)
            return
        }
        if (!isValidSetupToken(req.body?.setupToken)) {
            sendApiError(res, 403, API_ERROR_CODES.AUTH_SETUP_TOKEN_INVALID)
            return
        }
        const password = req.body?.password
        if (typeof password !== 'string' || !password.trim()) {
            sendApiError(res, 400, API_ERROR_CODES.AUTH_INVALID_PASSWORD)
            return
        }
        try {
            writeFileSync(passwordPath, password, 'utf-8')
        } catch (error) {
            console.error('[Server] Failed to save password:', error)
            sendApiError(res, 500, API_ERROR_CODES.AUTH_PASSWORD_SAVE_FAILED)
            return
        }
        // Only a saved password takes effect, so a failed write leaves setup retryable.
        authState.password = password
        consumeSetupToken()
        res.send({status: 'success'})
    })
}

export { installAuthRoutes };
