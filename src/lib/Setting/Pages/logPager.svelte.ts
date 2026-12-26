interface LogPage<T> {
  content: T[]
  total: number
}

export class LogPager<T, Id extends string | number> {
  entries = $state<T[]>([])
  total = $state(0)
  loading = $state(false)
  loadingMore = $state(false)
  hasMore = $state(false)
  error = $state<string | null>(null)
  private generation = 0
  // Paging must keep the query its first page was fetched with.
  private fetchPage?: (beforeId?: Id) => Promise<LogPage<T>>

  private readonly idOf: (entry: T) => Id

  constructor(idOf: (entry: T) => Id) {
    this.idOf = idOf
  }

  async load<P extends LogPage<T>>(fetchPage: (beforeId?: Id) => Promise<P>): Promise<P | null> {
    const generation = ++this.generation
    this.loading = true
    this.loadingMore = false
    this.error = null
    try {
      const page = await fetchPage()
      if (generation !== this.generation) return null
      this.fetchPage = fetchPage
      this.entries = page.content
      this.total = page.total
      this.hasMore = page.content.length > 0 && page.content.length < page.total
      return page
    } catch (error) {
      if (generation === this.generation) this.error = error instanceof Error ? error.message : String(error)
      return null
    } finally {
      if (generation === this.generation) this.loading = false
    }
  }

  async loadMore(onError: (error: unknown) => void) {
    if (this.loading || this.loadingMore || !this.hasMore || !this.fetchPage || !this.entries.length) return
    const generation = this.generation
    this.loadingMore = true
    try {
      const page = await this.fetchPage(this.idOf(this.entries[this.entries.length - 1]))
      if (generation !== this.generation) return
      const existing = new Set(this.entries.map(this.idOf))
      const fresh = page.content.filter(entry => !existing.has(this.idOf(entry)))
      this.entries = [...this.entries, ...fresh]
      this.total = page.total
      this.hasMore = fresh.length > 0 && this.entries.length < page.total
    } catch (error) {
      if (generation === this.generation) onError(error)
    } finally {
      if (generation === this.generation) this.loadingMore = false
    }
  }

  remove(id: Id) {
    this.entries = this.entries.filter(entry => this.idOf(entry) !== id)
    this.total = Math.max(0, this.total - 1)
    this.hasMore = this.entries.length < this.total
  }

  clear() {
    this.generation++
    this.loading = false
    this.loadingMore = false
    this.error = null
    this.entries = []
    this.total = 0
    this.hasMore = false
  }
}
