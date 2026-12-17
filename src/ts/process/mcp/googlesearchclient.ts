import { MCPClientLike, textResult, tool } from './internalmcp'
import type { MCPTool, RPCToolCallContent } from './mcplib'
import { fetchNative } from '../../globalApi.svelte'
import { alertInput } from '../../alert.svelte'
interface SearchResult {
  title?: string
  link: string
  snippet?: string
  displayLink?: string
  image?: { thumbnailLink?: string; contextLink?: string; width?: number; height?: number; byteSize?: number }
}
interface SearchArgs {
  query: string
  num?: number
  start?: number
  dateRestrict?: string
  siteSearch?: string
  fileType?: string
  language?: string
  imageSize?: 'huge' | 'icon' | 'large' | 'medium' | 'small' | 'xlarge' | 'xxlarge'
  imageType?: 'clipart' | 'face' | 'lineart' | 'stock' | 'photo' | 'animated'
  imageColorType?: 'color' | 'gray' | 'mono' | 'trans'
  safe?: 'active' | 'off'
}

export class GoogleSearchClient extends MCPClientLike {
  private initialized: boolean = false
  private API_KEY = ''
  private SEARCH_ENGINE_ID = ''
  constructor() {
    super('internal:googlesearch')
    this.serverInfo.serverInfo.name = 'Google Search Client'
    this.serverInfo.serverInfo.version = '1.0.0'
    this.serverInfo.instructions =
      'Provides Google Custom Search functionality using the Google Custom Search REST API to search the web and find images'
  }
  async checkHandshake() {
    if (!this.initialized) {
      await this.initializeCredentials()
      this.initialized = true
    }
    return this.serverInfo
  }
  private async initializeCredentials(): Promise<void> {
    const apiKey = await alertInput('Please enter your Google Custom Search API Key:')
    if (!apiKey || apiKey.trim() === '') throw new Error('Google Custom Search API Key is required')
    const searchEngineId = await alertInput('Please enter your Google Custom Search Engine ID:')
    if (!searchEngineId || searchEngineId.trim() === '') throw new Error('Google Custom Search Engine ID is required')
    this.API_KEY = apiKey.trim()
    this.SEARCH_ENGINE_ID = searchEngineId.trim()
  }
  async getToolList(): Promise<MCPTool[]> {
    const start = {
      type: 'integer',
      description: 'The index of the first result to return (default: 1)',
      minimum: 1,
      default: 1,
    }
    return [
      tool(
        'google_search',
        'Search the web using Google Custom Search API. Returns web page results with titles, links, and snippets.',
        {
          query: { type: 'string', description: 'The search query to execute' },
          num: {
            type: 'integer',
            description: 'Number of search results to return (1-10, default: 10)',
            minimum: 1,
            maximum: 10,
            default: 10,
          },
          start,
          dateRestrict: {
            type: 'string',
            description: "Restrict results to a specific time period (e.g., 'd1' for past day, 'w1' for past week)",
          },
          siteSearch: {
            type: 'string',
            description: "Restrict search to a specific site (e.g., 'reddit.com')",
          },
          fileType: {
            type: 'string',
            description: "Restrict search to specific file types (e.g., 'pdf', 'doc')",
          },
          language: { type: 'string', description: "Language code for search results (e.g., 'en', 'es')" },
          safe: {
            type: 'string',
            description: 'SafeSearch setting',
            enum: ['active', 'off'],
            default: 'active',
          },
        },
        ['query'],
      ),
      tool(
        'google_search_images',
        'Search for images using Google Custom Search API. Returns image results with thumbnails, dimensions, and context.',
        {
          query: { type: 'string', description: 'The image search query to execute' },
          num: {
            type: 'integer',
            description: 'Number of image results to return (1-10, default: 10)',
            minimum: 1,
            maximum: 10,
            default: 10,
          },
          start,
          imageSize: {
            type: 'string',
            description: 'Size of images to search for',
            enum: ['huge', 'icon', 'large', 'medium', 'small', 'xlarge', 'xxlarge'],
          },
          imageType: {
            type: 'string',
            description: 'Type of images to search for',
            enum: ['clipart', 'face', 'lineart', 'stock', 'photo', 'animated'],
          },
          imageColorType: {
            type: 'string',
            description: 'Color type of images',
            enum: ['color', 'gray', 'mono', 'trans'],
          },
          safe: {
            type: 'string',
            description: 'SafeSearch setting',
            enum: ['active', 'off'],
            default: 'active',
          },
        },
        ['query'],
      ),
    ]
  }
  private buildSearchUrl(query: string, extraParams: Record<string, string>): string {
    const baseUrl = 'https://customsearch.googleapis.com/customsearch/v1'
    const params = new URLSearchParams({
      key: this.API_KEY,
      cx: this.SEARCH_ENGINE_ID,
      q: query.trim(),
      ...extraParams,
    })
    return `${baseUrl}?${params.toString()}`
  }
  async callTool(toolName: string, args: SearchArgs): Promise<RPCToolCallContent[]> {
    if (toolName !== 'google_search' && toolName !== 'google_search_images') {
      return textResult(`Unknown tool: ${toolName}`)
    }
    const images = toolName === 'google_search_images'
    try {
      return await this.search(args, images)
    } catch (error) {
      return textResult(`Error: ${error instanceof Error ? error.message : 'Unknown error occurred'}`)
    }
  }
  private async search(args: SearchArgs, images: boolean) {
    const { query, num = 10, start = 1, safe = 'active' } = args
    if (!query || !query.trim()) return textResult('Search query cannot be empty.')
    if (!this.API_KEY || !this.SEARCH_ENGINE_ID) {
      return textResult('Google Custom Search API key and Search Engine ID must be configured.')
    }
    const label = images ? 'Image search' : 'Search'
    try {
      const extraParams: Record<string, string> = { num: num.toString(), start: start.toString() }
      if (images) extraParams.searchType = 'image'
      extraParams.safe = safe
      if (images) {
        if (args.imageSize) extraParams.imgSize = args.imageSize
        if (args.imageType) extraParams.imgType = args.imageType
        if (args.imageColorType) extraParams.imgColorType = args.imageColorType
      } else {
        if (args.dateRestrict) extraParams.dateRestrict = args.dateRestrict
        if (args.siteSearch) extraParams.siteSearch = args.siteSearch
        if (args.fileType) extraParams.fileType = args.fileType
        if (args.language) extraParams.hl = args.language
      }
      const url = this.buildSearchUrl(query, extraParams)
      const response = await fetchNative(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) {
        const errorText = await response.text()
        return textResult(`${label} API error (${response.status}): ${errorText}`)
      }
      const data = await response.json()
      if (!data.items || data.items.length === 0) {
        return textResult(`No ${images ? 'image' : 'search'} results found for query: "${query}"`)
      }
      const results = data.items.map((item: SearchResult, index: number) => {
        const result = { position: start + index, title: item.title || 'No title', link: item.link }
        const snippet = item.snippet || 'No snippet available'
        if (!images) return { ...result, snippet, displayLink: item.displayLink }
        return {
          ...result,
          displayLink: item.displayLink,
          thumbnail: item.image?.thumbnailLink,
          contextLink: item.image?.contextLink,
          width: item.image?.width,
          height: item.image?.height,
          size: item.image?.byteSize,
          snippet,
        }
      })
      const summary = {
        query,
        totalResults: data.searchInformation?.totalResults || 'unknown',
        searchTime: data.searchInformation?.searchTime || 'unknown',
        resultsCount: results.length,
        results,
      }
      return textResult(JSON.stringify(summary, null, 2))
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred'
      return textResult(`${label} failed: ${errorMessage}`)
    }
  }
  destroy() {
    this.initialized = false
    this.API_KEY = ''
    this.SEARCH_ENGINE_ID = ''
  }
}
