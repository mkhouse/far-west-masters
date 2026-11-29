import { describe, expect, it } from 'vitest'
import { isOptInHost } from './opt-in-host'
import { isResultsHost, isTwilioPath, isVercelProductionHost, routeOnResultsHost } from './hosts'

describe('isResultsHost', () => {
  it('matches the public results host, now and on the club’s domain', () => {
    expect(isResultsHost('fwm-results.mkinthehouse.com')).toBe(true)
    expect(isResultsHost('FWM-Results.mkinthehouse.com')).toBe(true)
    expect(isResultsHost('results.farwestmasters.org')).toBe(true)
    expect(isResultsHost('fwm-results.localhost:3000')).toBe(true)
  })

  it('never matches the officer app, the form, or a preview', () => {
    for (const h of [
      'fwm-apps.mkinthehouse.com',
      'fwm-messaging-optin.mkinthehouse.com',
      'far-west-masters-web.vercel.app',
      'far-west-masters-web-git-fwm-results-abc.vercel.app',
      'fwm-results-x.vercel.app',
      'evil.fwm-results.example.com',
      'localhost:3000',
      '',
      null,
    ]) {
      expect(isResultsHost(h), String(h)).toBe(false)
    }
  })

  it('is never also the opt-in host', () => {
    expect(isOptInHost('fwm-results.mkinthehouse.com')).toBe(false)
    expect(isResultsHost('fwm-messaging-optin.mkinthehouse.com')).toBe(false)
  })
})

describe('isVercelProductionHost', () => {
  it('is only the production address, so previews keep working', () => {
    expect(isVercelProductionHost('far-west-masters-web.vercel.app')).toBe(true)
    expect(isVercelProductionHost('far-west-masters-web-git-main-far-west-masters.vercel.app')).toBe(false)
    expect(isVercelProductionHost('fwm-apps.mkinthehouse.com')).toBe(false)
  })
})

describe('routeOnResultsHost', () => {
  const kind = (path: string, code = false) => routeOnResultsHost(path, code).kind

  it('serves results, and shows them at the root', () => {
    expect(kind('/')).toBe('home')
    expect(kind('/results')).toBe('serve')
    expect(kind('/results/2026-2027/standings')).toBe('serve')
    expect(kind('/_next/static/x.js')).toBe('serve')
    expect(kind('/favicon.ico')).toBe('serve')
  })

  it('sends every officer path to the results', () => {
    for (const p of ['/admin', '/admin/results', '/messages', '/members/1', '/process', '/opt-in', '/account', '/sign-out']) {
      expect(kind(p), p).toBe('to-results')
    }
  })

  it('does not mistake a path that merely starts like results', () => {
    expect(kind('/results-admin')).toBe('to-results')
  })

  it('never redirects Twilio — late delivery reports still arrive here', () => {
    expect(kind('/api/twilio/status')).toBe('serve')
    expect(kind('/api/twilio/inbound')).toBe('serve')
    expect(isTwilioPath('/api/other')).toBe(false)
    expect(kind('/api/other')).toBe('to-results')
  })

  it('sends an old sign-in link to ask for a new one on the officer host', () => {
    expect(kind('/auth/callback', true)).toBe('sign-in')
    expect(kind('/', true)).toBe('sign-in')
    expect(kind('/sign-in')).toBe('sign-in')
  })
})
