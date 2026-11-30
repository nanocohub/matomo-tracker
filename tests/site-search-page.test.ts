import { describe, expect, it } from 'vitest';
import { PAGE_ORIGIN, commandsAfterInit, createTracker, navigateTo, queuedCommands } from './helpers';

const NEW_VISIT = ['appendToTrackingUrl', 'new_visit=1'];
const CLEAR_PARAMETERS = ['appendToTrackingUrl', ''];

function names(): unknown[] {
  return commandsAfterInit().map(([name]) => name);
}

describe('a site search tracked as its results page', () => {
  it('reports the current page, sanitized, and the previous tracked page as its referrer', () => {
    const tracker = createTracker({ keepQueryParams: ['page'] });
    tracker.trackPageView({ url: '/home' });
    navigateTo('/search?q=router&page=2#top');

    tracker.trackSiteSearch({ keyword: 'router', resultsCount: 4, page: true });

    expect(commandsAfterInit().slice(3)).toStrictEqual([
      ['setReferrerUrl', `${PAGE_ORIGIN}/home`],
      ['setCustomUrl', `${PAGE_ORIGIN}/search?page=2`],
      ['trackSiteSearch', 'router', false, 4],
    ]);
  });

  it('reports the page it is given, through normalizePath like a page view', () => {
    const tracker = createTracker({ normalizePath: (path) => path.replace(/\/\d+/g, '/:id') });

    tracker.trackSiteSearch({ keyword: 'router', page: { url: '/shops/42/search?q=router' } });

    expect(commandsAfterInit()).toStrictEqual([
      ['setCustomUrl', `${PAGE_ORIGIN}/shops/:id/search`],
      ['trackSiteSearch', 'router'],
    ]);
  });

  it('sets no title, because Matomo sends none with a search', () => {
    document.title = 'Search results';

    createTracker().trackSiteSearch({ keyword: 'router', page: true });

    expect(names()).not.toContain('setDocumentTitle');
  });

  it('becomes the referrer of the next page view', () => {
    const tracker = createTracker();
    tracker.trackSiteSearch({ keyword: 'router', page: { url: '/search' } });

    tracker.trackPageView({ url: '/products/7' });

    expect(queuedCommands()).toContainEqual(['setReferrerUrl', `${PAGE_ORIGIN}/search`]);
  });

  it('counts as the view of its page: a page view of the same url right after it is skipped', () => {
    const tracker = createTracker();
    tracker.trackSiteSearch({ keyword: 'router', page: { url: '/search?q=router' } });

    tracker.trackPageView({ url: '/search?q=router' });

    expect(names()).not.toContain('trackPageView');
  });

  it('is never skipped as a repeat itself', () => {
    const tracker = createTracker();

    tracker.trackSiteSearch({ keyword: 'router', page: true });
    tracker.trackSiteSearch({ keyword: 'switch', page: true });

    expect(names().filter((name) => name === 'trackSiteSearch')).toHaveLength(2);
  });

  it('starts the new visit that a reset left pending, with that hit only', () => {
    const tracker = createTracker();
    tracker.reset();

    tracker.trackSiteSearch({ keyword: 'router', page: { url: '/search' } });
    tracker.trackPageView({ url: '/products/7' });

    const appended = commandsAfterInit().filter(([name]) => name === 'appendToTrackingUrl');
    expect(appended).toStrictEqual([NEW_VISIT, CLEAR_PARAMETERS]);
    const search = names().indexOf('trackSiteSearch');
    expect(commandsAfterInit().slice(search - 1, search + 2)).toStrictEqual([
      NEW_VISIT,
      ['trackSiteSearch', 'router'],
      CLEAR_PARAMETERS,
    ]);
  });

  it('does not carry a pending product view, which waits for the next page view', () => {
    const tracker = createTracker();
    tracker.ecommerce.productView({ sku: 'SKU-1' });

    tracker.trackSiteSearch({ keyword: 'router', page: { url: '/search' } });
    tracker.trackPageView({ url: '/products/1' });

    const appended = commandsAfterInit().filter(([name]) => name === 'appendToTrackingUrl');
    expect(appended).toStrictEqual([['appendToTrackingUrl', '_pks=SKU-1'], CLEAR_PARAMETERS]);
  });

  it('starts counting the trackError cap again, like a page view', () => {
    const tracker = createTracker({ maxErrorEventsPerPage: 1 });
    tracker.trackPageView({ url: '/home' });
    tracker.trackError('First');

    tracker.trackSiteSearch({ keyword: 'router', page: { url: '/search' } });
    tracker.trackError('OnTheResultsPage');

    expect(commandsAfterInit()).toContainEqual(['trackEvent', 'Error', 'OnTheResultsPage']);
  });

  it('carries its dimensions with the hit', () => {
    createTracker().trackSiteSearch({ keyword: 'router', page: { url: '/search' }, dimensions: { 5: '/search' } });

    expect(commandsAfterInit().slice(-1)).toStrictEqual([['trackSiteSearch', 'router', false, undefined, { dimension5: '/search' }]]);
  });

  it.each(['javascript:alert(1)', 'mailto:someone@example.com'])('is dropped when its page is %s', (url) => {
    createTracker().trackSiteSearch({ keyword: 'router', page: { url } });

    expect(commandsAfterInit()).toStrictEqual([]);
  });

  it('is dropped for a blank keyword, as without a page', () => {
    createTracker().trackSiteSearch({ keyword: '  ', page: true });

    expect(commandsAfterInit()).toStrictEqual([]);
  });
});

describe('a site search without a page, as in 1.0', () => {
  it.each([
    ['no page', undefined],
    ['page: false', false],
  ])('with %s is sent alone, in the page context of the last tracked view', (_label, page) => {
    const tracker = createTracker();
    tracker.trackPageView({ url: '/home' });
    navigateTo('/search?q=router');

    tracker.trackSiteSearch({ keyword: 'router', page });

    expect(commandsAfterInit().slice(3)).toStrictEqual([['trackSiteSearch', 'router']]);
  });

  it('does not count as the view of a page', () => {
    const tracker = createTracker();
    tracker.trackSiteSearch({ keyword: 'router' });

    tracker.trackPageView({ url: '/' });

    expect(names()).toContain('trackPageView');
  });
});
