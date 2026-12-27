export class VirtualWriter {
  private parts: Blob[] = []
  write(data: Uint8Array): void {
    this.parts.push(new Blob([data as BlobPart]))
  }
  get blob(): Blob {
    return new Blob(this.parts)
  }
}

export class AppendableBuffer {
  #buffer: Uint8Array
  #byteLength: number = 0
  constructor() {
    this.#buffer = new Uint8Array(128)
  }
  get buffer(): Uint8Array {
    return this.#buffer.slice(0, this.#byteLength)
  }
  append(data: Uint8Array) {
    const requiredLength = this.#byteLength + data.length
    if (this.#buffer.byteLength < requiredLength) {
      let newLength = this.#buffer.byteLength * 2
      while (newLength < requiredLength) {
        newLength *= 2
      }
      const newBuffer = new Uint8Array(newLength)
      newBuffer.set(this.#buffer)
      this.#buffer = newBuffer
    }
    this.#buffer.set(data, this.#byteLength)
    this.#byteLength += data.length
  }
}

export class BlankWriter {
  constructor() {}
  async init() {}
  async write(_key: string, _data: Uint8Array | string) {}
  async end() {}
}
