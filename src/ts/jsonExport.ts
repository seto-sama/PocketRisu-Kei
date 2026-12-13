// Mark records whose array fields should also be written one item at a time.
export class JsonRecord {
    readonly fields: object

    constructor(fields: object) {
        this.fields = fields
    }
}

class JsonChunks {
    private parts: Blob[] = []
    private pending = ''

    // Flush complete tokens so a chunk boundary never splits a surrogate pair.
    append(token: string) {
        this.pending += token
        if (this.pending.length >= 256 * 1024) {
            this.parts.push(new Blob([this.pending]))
            this.pending = ''
        }
    }

    value(value: unknown) {
        if (value instanceof JsonRecord) {
            this.append('{')
            this.fields(value.fields)
            this.append('}')
        } else if (Array.isArray(value)) {
            this.array(value)
        } else {
            this.append(JSON.stringify(value) ?? 'null')
        }
    }

    fields(fields: object, first = true) {
        for (const [key, value] of Object.entries(fields)) {
            if (value === undefined || typeof value === 'function' || typeof value === 'symbol') continue
            this.append((first ? '' : ',') + JSON.stringify(key) + ':')
            this.value(value)
            first = false
        }
    }

    array(items: Iterable<unknown>) {
        this.append('[')
        let first = true
        for (const item of items) {
            if (!first) this.append(',')
            this.value(item)
            first = false
        }
        this.append(']')
    }

    finish() {
        return new Blob([...this.parts, this.pending], { type: 'application/json' })
    }
}

export function jsonArrayBlob(items: Iterable<unknown>) {
    const chunks = new JsonChunks()
    chunks.array(items)
    return chunks.finish()
}

export function jsonObjectBlob(data: object) {
    const chunks = new JsonChunks()
    chunks.value(new JsonRecord(data))
    return chunks.finish()
}

// Write the array incrementally, including when it belongs to an export envelope.
export async function jsonRowsBlob(rows: AsyncIterable<unknown>, envelope?: object) {
    const chunks = new JsonChunks()
    if (envelope) chunks.append('{"data":')
    chunks.append('[')
    let first = true
    for await (const row of rows) {
        if (!first) chunks.append(',')
        chunks.value(row)
        first = false
    }
    chunks.append(']')
    if (envelope) {
        chunks.fields(envelope, false)
        chunks.append('}')
    }
    return chunks.finish()
}
