import { describe, expect, it, vi } from 'vitest';
import { PAGE_ORIGIN, commandsAfterInit, createTracker } from './helpers';

describe('dimensions of one page view', () => {
  it('are passed as the custom data of that hit, after the title it already set', () => {
    createTracker().trackPageView({ url: '/orders', title: 'Orders', dimensions: { 6: 'Sales', 5: '/orders' } });

    expect(commandsAfterInit()).toStrictEqual([
      ['setCustomUrl', `${PAGE_ORIGIN}/orders`],
      ['setDocumentTitle', 'Orders'],
      ['trackPageView', undefined, { dimension5: '/orders', dimension6: 'Sales' }],
    ]);
  });

  it('set nothing that a later hit carries', () => {
    const tracker = createTracker();

    tracker.trackPageView({ url: '/a', dimensions: { 5: '/a' } });
    tracker.trackPageView({ url: '/b' });
    tracker.trackEvent({ category: 'Orders', action: 'Export' });

    expect(commandsAfterInit().some(([name]) => name === 'setCustomDimension')).toBe(false);
    expect(commandsAfterInit().slice(-2)).toStrictEqual([['trackPageView'], ['trackEvent', 'Orders', 'Export']]);
  });

  it('go with the hit inside the new visit parameters that a reset left pending', () => {
    const tracker = createTracker();
    tracker.reset();

    tracker.trackPageView({ url: '/login', dimensions: { 5: '/login' } });

    expect(commandsAfterInit().slice(-3)).toStrictEqual([
      ['appendToTrackingUrl', 'new_visit=1'],
      ['trackPageView', undefined, { dimension5: '/login' }],
      ['appendToTrackingUrl', ''],
    ]);
  });

  it.each([
    ['no dimensions', undefined],
    ['an empty map', {}],
    ['only blank values', { 5: null, 6: '   ', 7: undefined }],
  ])('leave the command as in 1.0 for %s', (_label, dimensions) => {
    createTracker().trackPageView({ url: '/a', dimensions });

    expect(commandsAfterInit().slice(-1)).toStrictEqual([['trackPageView']]);
  });
});

describe('dimensions of one event', () => {
  it('follow the name and the value', () => {
    createTracker().trackEvent({ category: 'Orders', action: 'Export', name: 'csv', value: 3, dimensions: { 8: 'bulk' } });

    expect(commandsAfterInit()).toStrictEqual([['trackEvent', 'Orders', 'Export', 'csv', 3, { dimension8: 'bulk' }]]);
  });

  it('keep undefined in the places of a missing name and value, which matomo.js leaves out', () => {
    createTracker().trackEvent({ category: 'Orders', action: 'Export', dimensions: { 8: 'bulk' } });

    expect(commandsAfterInit()).toStrictEqual([
      ['trackEvent', 'Orders', 'Export', undefined, undefined, { dimension8: 'bulk' }],
    ]);
  });

  it('leave the command as in 1.0 when none has a value', () => {
    createTracker().trackEvent({ category: 'Orders', action: 'Export', name: 'csv', dimensions: { 8: '' } });

    expect(commandsAfterInit()).toStrictEqual([['trackEvent', 'Orders', 'Export', 'csv']]);
  });

  it('are trimmed and cut at the 255 characters Matomo stores', () => {
    createTracker().trackEvent({ category: 'Orders', action: 'Export', dimensions: { 8: `  ${'d'.repeat(300)}  ` } });

    expect(commandsAfterInit()[0]?.[5]).toStrictEqual({ dimension8: 'd'.repeat(255) });
  });

  it('replace a lone surrogate, which would make matomo.js throw while it encodes the hit', () => {
    createTracker().trackEvent({ category: 'Orders', action: 'Export', dimensions: { 8: 'cut \uD83D' } });

    expect(commandsAfterInit()[0]?.[5]).toStrictEqual({ dimension8: 'cut �' });
  });

  it('skip ids that are not positive integers', () => {
    const dimensions = { 0: 'zero', '-1': 'negative', 2.5: 'fraction', x: 'name', 3: 'kept' } as Record<number, string>;

    createTracker().trackEvent({ category: 'Orders', action: 'Export', dimensions });

    expect(commandsAfterInit()[0]?.[5]).toStrictEqual({ dimension3: 'kept' });
  });

  it('do not reach the Error events of trackError', () => {
    createTracker().trackError('ApiTimeout');

    expect(commandsAfterInit()).toStrictEqual([['trackEvent', 'Error', 'ApiTimeout']]);
  });
});

describe('dimensions of one site search', () => {
  it('follow false and undefined in the places of a missing category and results count', () => {
    createTracker().trackSiteSearch({ keyword: 'router', dimensions: { 5: '/products' } });

    expect(commandsAfterInit()).toStrictEqual([['trackSiteSearch', 'router', false, undefined, { dimension5: '/products' }]]);
  });

  it('follow the category and the results count', () => {
    createTracker().trackSiteSearch({ keyword: 'router', category: 'Products', resultsCount: 0, dimensions: { 5: '/p' } });

    expect(commandsAfterInit()).toStrictEqual([['trackSiteSearch', 'router', 'Products', 0, { dimension5: '/p' }]]);
  });

  it('leave the command as in 1.0 when none has a value', () => {
    createTracker().trackSiteSearch({ keyword: 'router', category: 'Products', dimensions: { 5: null } });

    expect(commandsAfterInit()).toStrictEqual([['trackSiteSearch', 'router', 'Products']]);
  });
});

describe('debug output of a hit with dimensions once matomo.js has loaded', () => {
  it('shows the dimensions that were sent, although matomo.js takes them out of the object', () => {
    const logged: string[] = [];
    vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => void logged.push(JSON.stringify(args)));
    const tracker = createTracker({ debug: true });
    tracker.push(['ping']);
    // matomo.js deletes each dimensionN key from the custom data while it builds the request.
    (window as { _paq?: unknown })._paq = {
      push: (command: unknown[]) => {
        const customData = command.find((argument) => typeof argument === 'object' && argument !== null);
        Object.keys(customData ?? {}).forEach((key) => delete (customData as Record<string, unknown>)[key]);
      },
    };

    tracker.trackEvent({ category: 'Orders', action: 'Export', dimensions: { 8: 'bulk' } });

    expect(logged[logged.length - 1]).toBe(JSON.stringify(['[matomo]', 'trackEvent', 'Orders', 'Export', null, null, { dimension8: 'bulk' }]));
  });
});
