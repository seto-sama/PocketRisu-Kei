import { describe, expect, it } from 'vitest'

import { isLocalNetworkHost, normalizeAllowedLocalUrls } from './localNetwork'

it('normalizes wildcard ports separately from default ports and literal path text', () => {
  expect(
    normalizeAllowedLocalUrls([
      ' HTTP://LocalHost:*/api/ ',
      'http://localhost:*/api',
      'http://localhost:80/api',
      'http://localhost/api',
      'https://[::1]:*',
      'http://localhost/api:*',
      'http://localhost:8080:*',
      'http://localhost:*80',
      'http://user@localhost:*',
      'http://localhost:*/api?key=1',
    ]),
  ).toEqual(['http://localhost:*/api', 'http://localhost/api', 'https://[::1]:*', 'http://localhost/api:*'])
})

describe('isLocalNetworkHost', () => {
  it('accepts localhost and loopback hosts', () => {
    expect(isLocalNetworkHost('localhost')).toBe(true)
    expect(isLocalNetworkHost('127.0.0.1')).toBe(true)
    expect(isLocalNetworkHost('0.0.0.0')).toBe(true)
    expect(isLocalNetworkHost('::1')).toBe(true)
  })

  it('accepts private and link-local IPv4 ranges', () => {
    expect(isLocalNetworkHost('10.1.2.3')).toBe(true)
    expect(isLocalNetworkHost('172.16.0.1')).toBe(true)
    expect(isLocalNetworkHost('172.31.255.254')).toBe(true)
    expect(isLocalNetworkHost('192.168.10.20')).toBe(true)
    expect(isLocalNetworkHost('169.254.12.34')).toBe(true)
  })

  it('accepts local IPv6 ranges and .local suffix', () => {
    expect(isLocalNetworkHost('fc00::1')).toBe(true)
    expect(isLocalNetworkHost('fd12:3456:789a::1')).toBe(true)
    expect(isLocalNetworkHost('fe80::1234')).toBe(true)
    expect(isLocalNetworkHost('model-server.local')).toBe(true)
    expect(isLocalNetworkHost('litellm')).toBe(true)
  })

  it('rejects public hosts', () => {
    expect(isLocalNetworkHost('8.8.8.8')).toBe(false)
    expect(isLocalNetworkHost('1.1.1.1')).toBe(false)
    expect(isLocalNetworkHost('api.openai.com')).toBe(false)
    expect(isLocalNetworkHost('2001:4860:4860::8888')).toBe(false)
  })
})
