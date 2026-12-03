import { describe, it, expect } from 'vitest'
import { randomBytes } from 'node:crypto'
import { openDatabase } from './sqlite.js'
import { createChunkStore, CHUNK_MARKER } from './chunkStore.js'

// db.js owns the kv schema.
function freshDb() {
    const db = openDatabase(':memory:')
    db.exec(
        'CREATE TABLE kv (key TEXT PRIMARY KEY, value BLOB NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)',
    )
    return db
}
// Seeded LCG so dedup assertions never flake.
function seededBytes(n: number, seed = 1): Buffer {
    const out = Buffer.alloc(n)
    let h = seed >>> 0
    for (let i = 0; i < n; i++) {
        h = (Math.imul(h, 1664525) + 1013904223) >>> 0
        out[i] = h >>> 24
    }
    return out
}
const countChunks = (db: any) => db.prepare('SELECT COUNT(*) c FROM bones').get().c as number
const countChunkBytes = (db: any) =>
    db.prepare('SELECT COALESCE(SUM(LENGTH(data)), 0) b FROM bones').get().b as number
const countManifest = (db: any, key: string) =>
    db.prepare('SELECT COUNT(*) c FROM skeletons WHERE manifest_key = ?').get(key).c as number

describe('createChunkStore — chunk-aware kv (injected :memory: db)', () => {
    const T = { threshold: 1024 } // small threshold so test buffers exercise chunking

    it('putValue(big) → getValue 바이트 동일 (라운드트립)', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        const buf = randomBytes(200_000)
        store.putValue('database/database.bin', buf)
        const got = store.getValue('database/database.bin')
        expect(got).not.toBeNull()
        expect((got as Buffer).equals(buf)).toBe(true)
        expect(countManifest(db, 'database/database.bin')).toBeGreaterThan(1) // 실제로 청킹됨
    })

    it('레거시 raw BLOB(마커 없음)은 그대로 반환', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        const legacy = randomBytes(50_000) // 마커 없이 직접 박힌 옛 값
        db.prepare('INSERT INTO kv (key, value, updated_at) VALUES (?, ?, 0)').run('database/database.bin', legacy)
        expect((store.getValue('database/database.bin') as Buffer).equals(legacy)).toBe(true)
    })

    it('dedup — 유사 버퍼 2개는 chunks가 델타만큼만 증가', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        const buf1 = seededBytes(200_000, 17)
        store.putValue('k', buf1)
        const n1 = countChunks(db)
        const at = 100_000
        const buf2 = Buffer.concat([buf1.subarray(0, at), seededBytes(120, 23), buf1.subarray(at)])
        store.putValue('k', buf2)
        expect(countChunks(db)).toBeLessThanOrEqual(n1 + 3) // 공유 조각은 INSERT OR IGNORE로 재기록 안 됨
    })

    it('축소/덮어쓰기 — big→small이면 manifest 비워지고 정확 반환', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        store.putValue('k', randomBytes(200_000))
        expect(countManifest(db, 'k')).toBeGreaterThan(1)
        const small = randomBytes(300)
        store.putValue('k', small)
        expect(countManifest(db, 'k')).toBe(0)
        expect((store.getValue('k') as Buffer).equals(small)).toBe(true)
    })

    it('sizeValue는 논리 크기 반환 (청킹 여부 무관)', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        const big = randomBytes(200_000)
        store.putValue('big', big)
        store.putValue('small', randomBytes(300))
        expect(store.sizeValue('big')).toBe(big.length)
        expect(store.sizeValue('small')).toBe(300)
        expect(store.sizeValue('missing')).toBeNull()
    })

    it('isChunkedKey — 청킹 키 true, raw/없음 false, 마커가 raw로 덮이면 false', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        store.putValue('big', randomBytes(200_000))
        store.putValue('small', randomBytes(300))
        expect(store.isChunkedKey('big')).toBe(true)
        expect(store.isChunkedKey('small')).toBe(false)
        expect(store.isChunkedKey('missing')).toBe(false)
        db.prepare("UPDATE kv SET value = ? WHERE key = 'big'").run(Buffer.from('raw'))
        expect(store.isChunkedKey('big')).toBe(false)
    })
})

describe('keySetPhysicalCost — 공유 데이터를 중복 없이 합산', () => {
    const T = { threshold: 1024 }

    it('keySetPhysicalCost — 공유 청크는 한 번, 각 marker/raw 행은 한 번 합산', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        const shared = seededBytes(200_000, 41)
        store.putValue('snapA', shared)
        store.putValue('snapB', shared)
        store.putValue('raw', seededBytes(500, 43))

        const uniqueChunkBytes = db.prepare(
            `SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM bones
             WHERE hash IN (
                 SELECT hash FROM skeletons WHERE manifest_key IN ('snapA', 'snapB')
             )`,
        ).get().n as number
        const markerBytes = db.prepare(
            `SELECT SUM(LENGTH(value)) AS n FROM kv WHERE key IN ('snapA', 'snapB')`,
        ).get().n as number

        expect(store.keySetPhysicalCost(['snapA', 'snapB', 'raw']))
            .toBe(uniqueChunkBytes + markerBytes + 500)
        expect(store.keySetPhysicalCost(['raw', 'snapB', 'snapA', 'snapA', 'missing']))
            .toBe(uniqueChunkBytes + markerBytes + 500)
    })

    it('keySetPhysicalCost — 부분 공유 청크를 고유 hash 기준으로 정확히 합산', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        const before = seededBytes(300_000, 47)
        const after = Buffer.concat([
            before.subarray(0, 150_000),
            seededBytes(120, 53),
            before.subarray(150_000),
        ])
        store.putValue('snapA', before)
        store.putValue('snapB', after)

        const expected = db.prepare(
            `SELECT
                (SELECT SUM(LENGTH(value)) FROM kv WHERE key IN ('snapA', 'snapB')) +
                (SELECT SUM(LENGTH(data)) FROM bones WHERE hash IN (
                    SELECT hash FROM skeletons WHERE manifest_key IN ('snapA', 'snapB')
                )) AS n`,
        ).get().n as number
        expect(store.keySetPhysicalCost(['snapA', 'snapB'])).toBe(expected)

        db.prepare("UPDATE kv SET value = ? WHERE key = 'snapA'").run(Buffer.from('raw'))
        const snapBOnlyChunks = db.prepare(
            `SELECT SUM(LENGTH(c.data)) AS n
             FROM bones c
             WHERE c.hash IN (SELECT hash FROM skeletons WHERE manifest_key = 'snapB')`,
        ).get().n as number
        expect(store.keySetPhysicalCost(['snapA', 'snapB']))
            .toBe(3 + CHUNK_MARKER.length + snapBOnlyChunks)
    })

    it('keySetPhysicalCost — 빈 집합은 0, 비배열 입력은 거부', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        expect(store.keySetPhysicalCost([])).toBe(0)
        expect(() => store.keySetPhysicalCost(new Set(['snap']) as unknown as string[])).toThrow(TypeError)
    })
})

describe('gc — mark-sweep (참조 없는 조각만 삭제)', () => {
    const T = { threshold: 1024 }

    it('keeps chunks referenced only by a snapshot and reclaims them after rotation', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        const v0 = randomBytes(200_000)
        store.putValue('live', v0)
        store.putValue('snapA', v0)
        const v1 = Buffer.concat([v0.subarray(0, 100_000), randomBytes(120), v0.subarray(100_000)])
        store.putValue('live', v1)
        store.putValue('snapB', v1)
        expect(store.gc()).toBe(0)
        expect((store.getValue('snapA') as Buffer).equals(v0)).toBe(true)

        store.dropValue('snapA')
        expect(store.gc()).toBeGreaterThan(0)
        expect((store.getValue('snapB') as Buffer).equals(v1)).toBe(true)
        expect((store.getValue('live') as Buffer).equals(v1)).toBe(true)
        const distinct = db.prepare('SELECT COUNT(DISTINCT hash) c FROM skeletons').get().c as number
        expect(countChunks(db)).toBe(distinct)
    })

    it('sweeps manifests whose kv row is gone or no longer the marker', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        store.putValue('deleted', randomBytes(200_000))
        store.putValue('overwritten', randomBytes(200_000))
        store.putValue('live', randomBytes(200_000))
        db.prepare("DELETE FROM kv WHERE key = 'deleted'").run()
        db.prepare("UPDATE kv SET value = ? WHERE key = 'overwritten'").run(Buffer.from('raw'))
        store.gc()
        expect(countManifest(db, 'deleted')).toBe(0)
        expect(countManifest(db, 'overwritten')).toBe(0)
        expect(countChunks(db)).toBe(countManifest(db, 'live'))
        expect((store.getValue('live') as Buffer).length).toBe(200_000)
    })

    it('물리 크기와 논리 크기 파생값을 변경 시점에 유지한다', () => {
        const db = freshDb()
        const store = createChunkStore(db, T)
        const value = randomBytes(200_000)
        store.putValue('live', value)

        expect(store.stats()).toEqual({
            count: countChunks(db),
            bytes: countChunkBytes(db),
        })
        expect(store.sizeValue('live')).toBe(value.length)
        expect(db.prepare(`
          SELECT logical_bytes FROM skeleton_sizes WHERE manifest_key = 'live'
        `).get()).toEqual({ logical_bytes: value.length })

        store.dropValue('live')
        expect(store.reclaimableBytes()).toBe(store.stats().bytes)
        store.gc()
        expect(store.stats()).toEqual({ count: 0, bytes: 0 })
        expect(store.reclaimableBytes()).toBe(0)
    })
})
