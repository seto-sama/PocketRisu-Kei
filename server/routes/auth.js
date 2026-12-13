import { writeFileSync } from 'node:fs';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import nodeCrypto from 'node:crypto';
import { codes as API_ERROR_CODES, sendApiError } from '../utils/apiErrors.js';
import express from 'express';

function installAuthRoutes(app, { auth, privacyGuard, broadcastPrivacyGuardChanged }) {
    const {
        saveSessions, setCookie,
        sessions,
        loginBlockedUntil,
        LOGIN_FAILURE_WINDOW_MS,
        jwtSecret,
        authState,
        checkAuth,
        cookieSession, createSession, removeSession,
        passwordPath,
        isValidSetupToken,
        consumeSetupToken,
    } = auth;
    const parseAuthBody = express.json({ limit: '16kb' });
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

    function sendLogin(res, session) {
        const header = { alg: 'HS256', typ: 'JWT' }
        const payload = { sid: session.id, iat: session.lastSeenAt / 1000, exp: session.expiresAt / 1000 }
        const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url')
        const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
        const sig = nodeCrypto.createHmac('sha256', jwtSecret)
            .update(`${headerB64}.${payloadB64}`)
            .digest('base64url')
        res.set('Cache-Control', 'no-store').json({
            status: 'success',
            token: `${headerB64}.${payloadB64}.${sig}`,
            expiresInMs: session.expiresAt - Date.now(),
        })
    }

    app.get('/api/auth/test', async (req, res) => {
        if (!authState.password) return res.json({status: 'unset'})
        if (await checkAuth(req, res, true)) return sendLogin(res, req.authSession)
        const session = !privacyGuard.isEnabled() && cookieSession(req, res)
        if (session) return sendLogin(res, session)
        res.json({status: 'incorrect'})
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

    app.post('/api/auth/login', rejectBlockedLogin, loginRouteLimiter, parseAuthBody, async (req, res) => {
        if(authState.password === ''){
            sendApiError(res, 400, API_ERROR_CODES.AUTH_PASSWORD_NOT_SET)
            return;
        }
        if(passwordMatches(req.body?.password)){
            const session = createSession(req, res)
            sendLogin(res, session)
        }
        else{
            rejectInvalidPassword(req, res)
        }
    })

    function switchPrivacyGuard(req, res, enabled) {
        if (privacyGuard.setEnabled(enabled)) broadcastPrivacyGuardChanged(req)
        res.json({ enabled })
    }

    app.patch('/api/privacy-guard', async (req, res, next) => {
        if (await checkAuth(req, res)) next()
    }, parseAuthBody, (req, res, next) => {
        const enabled = req.body?.enabled
        if (typeof enabled !== 'boolean') res.status(400).json({ error: 'enabled must be a boolean' })
        else if (enabled) switchPrivacyGuard(req, res, true)
        else next()
    },
    // Disabling re-checks the password under the login rate limit, so it is no brute-force side door.
    rejectBlockedLogin, loginRouteLimiter, (req, res) => {
        if (passwordMatches(req.body?.password)) switchPrivacyGuard(req, res, false)
        else rejectInvalidPassword(req, res)
    })

    app.post('/api/auth/session', async (req, res) => {
        if (!await checkAuth(req, res)) return
        if (!res.hasHeader('Set-Cookie')) setCookie(res, req.authSession)
        res.json({ ok: true })
    })

    app.get('/api/auth/active-devices', async (req, res) => {
        if (!await checkAuth(req, res)) return
        res.json({
            devices: [...sessions.values()]
                .filter(session => session.expiresAt > Date.now())
                .map(({ id, device, createdAt, lastSeenAt }) => ({
                    id, device, createdAt, lastSeenAt, current: id === req.authSession.id,
                })).sort((a, b) => Number(b.current) - Number(a.current) || b.createdAt - a.createdAt),
        })
    })

    app.delete('/api/auth/active-devices/:id', async (req, res) => {
        if (!await checkAuth(req, res)) return
        const { id } = req.params
        removeSession(id)
        saveSessions()
        if (id === req.authSession.id) res.clearCookie('risu-session')
        res.sendStatus(204)
    })

    app.post('/api/auth/set-password', (req, res, next) => {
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
