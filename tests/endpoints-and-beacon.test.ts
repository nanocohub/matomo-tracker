import { describe, expect, it } from 'vitest';
import { createMatomoTracker } from '../src';
import { MATOMO_URL, createTracker, matomoScripts, queuedCommands } from './helpers';

const PROXY = { scriptUrl: '/api/pulse/script', trackerUrl: '/api/pulse' };

function scriptSource(): string | null | undefined {
  return matomoScripts()[0]?.getAttribute('src');
}

describe('scriptUrl and trackerUrl', () => {
  it('load matomo.js and send the hits through a first-party proxy on the page origin', () => {
    createMatomoTracker({ siteId: 22, ...PROXY }).push(['ping']);

    expect(queuedCommands()[0]).toEqual(['setTrackerUrl', '/api/pulse']);
    expect(scriptSource()).toBe('/api/pulse/script');
  });

  it('need no url when both are given', () => {
    expect(createMatomoTracker({ siteId: 22, ...PROXY }).enabled).toBe(true);
  });

  it('take precedence over url', () => {
    createTracker(PROXY).push(['ping']);

    expect(queuedCommands()[0]).toEqual(['setTrackerUrl', '/api/pulse']);
    expect(scriptSource()).toBe('/api/pulse/script');
  });

  it('can replace one of the two, the other still coming from url', () => {
    createTracker({ scriptUrl: '/api/pulse/script' }).push(['ping']);

    expect(queuedCommands()[0]).toEqual(['setTrackerUrl', `${MATOMO_URL}/matomo.php`]);
    expect(scriptSource()).toBe('/api/pulse/script');
  });

  it('accept an absolute https url, without its fragment', () => {
    createTracker({ trackerUrl: ' https://collect.example.com/t?site=a#x ' }).push(['ping']);

    expect(queuedCommands()[0]).toEqual(['setTrackerUrl', 'https://collect.example.com/t?site=a']);
  });

  it('keep the query string of a path and drop its fragment', () => {
    createTracker({ trackerUrl: '/api/pulse?v=2#x' }).push(['ping']);

    expect(queuedCommands()[0]).toEqual(['setTrackerUrl', '/api/pulse?v=2']);
  });

  it.each([['an empty string', ''], ['blanks', '   ']])('fall back to url when given as %s, like an unset env var', (_label, scriptUrl) => {
    createTracker({ scriptUrl }).push(['ping']);

    expect(scriptSource()).toBe(`${MATOMO_URL}/matomo.js`);
  });

  it('disable the tracker when one is missing and there is no url to fall back to', () => {
    expect(createMatomoTracker({ siteId: 22, trackerUrl: '/api/pulse' }).enabled).toBe(false);
  });

  const rejectedValues: Array<[string, unknown]> = [
    ['a protocol-relative url', '//evil.example.com/matomo.js'],
    ['a path that browsers resolve on another host', '/\\evil.example.com/matomo.js'],
    ['a path with a tab that browsers strip', '/\t/evil.example.com/matomo.js'],
    ['a dot segment that normalizes to another host', '/.//evil.example.com/matomo.js'],
    ['an encoded dot segment', '/%2e//evil.example.com/matomo.js'],
    ['a parent segment', '/a/..//evil.example.com/matomo.js'],
    ['an encoded parent segment above the root', '/%2E%2E//evil.example.com/matomo.js'],
    ['a dot segment before a backslash', '/./\\evil.example.com/matomo.js'],
    ['an http url', 'http://cdn.example.com/matomo.js'],
    ['a javascript url', 'javascript:alert(1)'],
    ['a path without a leading slash, which would depend on the current page', 'api/pulse/script'],
    ['a value that is not a string', 42],
  ];

  describe.each(['scriptUrl', 'trackerUrl'] as const)('as %s', (option) => {
    it.each(rejectedValues)('disable the tracker for %s, rather than bypass the proxy', (_label, value) => {
      const tracker = createTracker({ [option]: value as string });

      tracker.trackPageView();

      expect(tracker.enabled).toBe(false);
      expect(queuedCommands()).toEqual([]);
      expect(matomoScripts()).toEqual([]);
    });
  });

  it('keep a path with dot segments or a double slash that stays on the page origin', () => {
    createTracker({ scriptUrl: '/api/./pulse/../pulse/script', trackerUrl: '/api//pulse' }).push(['ping']);

    expect(queuedCommands()[0]).toEqual(['setTrackerUrl', '/api//pulse']);
    expect(scriptSource()).toBe('/api/pulse/script');
  });

  it('do not change the default urls when left out', () => {
    createTracker().push(['ping']);

    expect(queuedCommands()[0]).toEqual(['setTrackerUrl', `${MATOMO_URL}/matomo.php`]);
    expect(scriptSource()).toBe(`${MATOMO_URL}/matomo.js`);
  });
});

describe('sendBeacon', () => {
  it('queues alwaysUseSendBeacon in the configuration, before any hit', () => {
    const tracker = createTracker({ sendBeacon: true });

    tracker.trackEvent({ category: 'Auth', action: 'Login' });

    const commandNames = queuedCommands().map(([name]) => name);
    expect(commandNames.indexOf('alwaysUseSendBeacon')).toBeGreaterThan(commandNames.indexOf('setSiteId'));
    expect(commandNames.indexOf('alwaysUseSendBeacon')).toBeLessThan(commandNames.indexOf('trackEvent'));
  });

  it('queues disableAlwaysUseSendBeacon when false, which turns off the matomo.js default', () => {
    createTracker({ sendBeacon: false }).push(['ping']);

    expect(queuedCommands()).toContainEqual(['disableAlwaysUseSendBeacon']);
    expect(queuedCommands()).not.toContainEqual(['alwaysUseSendBeacon']);
  });

  it.each([[undefined], ['true'], [1]])('leaves the matomo.js default alone for %j, as in 1.0', (sendBeacon) => {
    createTracker({ sendBeacon: sendBeacon as unknown as boolean }).push(['ping']);

    const commandNames = queuedCommands().map(([name]) => name);
    expect(commandNames).not.toContain('alwaysUseSendBeacon');
    expect(commandNames).not.toContain('disableAlwaysUseSendBeacon');
  });
});
