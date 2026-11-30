import { withoutTrailingUndefined } from './command';
import { resolveConfig } from './config';
import { dimensionCommand, hitDimensions, toDimensionEntries } from './dimensions';
import type { DimensionEntry } from './dimensions';
import {
  cartUpdateCommand,
  clearCartCommand,
  itemCommands,
  normalizeProduct,
  orderCommand,
  productViewParameters,
} from './ecommerce';
import { buildEventCommand, isFiniteNumber } from './event';
import { buildInitCommands } from './init-commands';
import { createLogger } from './logger';
import { buildPageUrl, buildSameOriginReferrerUrl } from './page-url';
import { discardQueuedCommands, enqueue, hasRoomFor, isBrowser } from './queue';
import type { EnqueueOptions } from './queue';
import { injectMatomoScript } from './script';
import { buildSiteSearchCommand } from './site-search';
import { createTabMemory } from './tab-memory';
import { cleanText, toWellFormed } from './text';
import type {
  MatomoCommand,
  MatomoEcommerce,
  MatomoTracker,
  MatomoTrackerOptions,
  PageView,
  SiteSearch,
  SiteSearchPage,
  TrackedEvent,
  UserIdentity,
} from './types';

const NEW_VISIT_PARAMETER = 'new_visit=1';
const ERROR_EVENT_CATEGORY = 'Error';

interface Identity {
  userId: string;
  key: string;
  dimensionIds: number[];
}

/** A hit that stands for a page: a page view, or a site search tracked as its results page. */
interface PageHit {
  /** The sanitized URL the hit reports. */
  url: string;
  title?: string;
  command: MatomoCommand;
  /** Parameters for this one hit, URL-encoded; `''` for none. */
  parameters: string;
}

interface TrackerState {
  started: boolean;
  scriptFailed: boolean;
  lastViewUrl: string | null;
  newVisitPending: boolean;
  /** The product view waiting for the next page view, as that hit's URL-encoded parameters. */
  pendingProduct: string | null;
  identity: Identity | null;
  errorEventsOnPage: number;
  trackedOrderIds: Set<string>;
}

/**
 * Creates a tracker. Nothing happens until it is first used: no script, no `_paq` writes.
 *
 * The rule every method keeps: analytics never throws and never changes what the app does.
 * Server side, with an invalid configuration, or after matomo.js failed to load, every
 * method is a no-op.
 *
 * Every operation that needs several commands queues them as one group, and changes the
 * tracker's own state only once the group was queued; see `enqueue`. The one exception is
 * `reset`, whose commands may use a reserve above the cap.
 */
export function createMatomoTracker(options: MatomoTrackerOptions): MatomoTracker {
  const config = resolveConfig(options);
  const logger = createLogger(options.debug === true);
  const memory = createTabMemory(config.siteId);
  const state: TrackerState = {
    started: false,
    scriptFailed: false,
    lastViewUrl: null,
    newVisitPending: false,
    pendingProduct: null,
    identity: null,
    errorEventsOnPage: 0,
    trackedOrderIds: new Set(),
  };

  const isActive = (): boolean => config.enabled && !state.scriptFailed && isBrowser();

  /** Returns whether the commands were queued, all of them or none. */
  function sendAll(commands: MatomoCommand[], options: EnqueueOptions = {}): boolean {
    const group = [...commands, ...(options.cleanup ?? [])];
    if (!hasRoomFor(group.length, options)) {
      logger.warn('queue is full, commands dropped', group);
      return false;
    }
    // Logged before they are pushed: once loaded, matomo.js applies each command at once, and takes the
    // dimensions out of the custom data object of a hit while it sends it.
    group.forEach((command) => logger.command(command));
    return enqueue(commands, options);
  }

  const send = (command: MatomoCommand): boolean => sendAll([command]);

  function start(): void {
    if (state.started) return;
    state.started = true;
    state.newVisitPending = memory.readNewVisitPending();

    const href = window.location.href;
    const page = {
      currentUrl: buildPageUrl(href, href, config),
      sameOriginReferrerUrl: buildSameOriginReferrerUrl(document.referrer, href, config),
    };
    sendAll(buildInitCommands(config, page));
    injectMatomoScript(config.scriptUrl, () => turnTrackingOff('matomo.js could not be loaded'));
  }

  function turnTrackingOff(reason: string): void {
    state.scriptFailed = true;
    discardQueuedCommands();
    logger.warn(`${reason}, tracking is off`);
  }

  function run(action: () => void): void {
    if (!isActive()) return;
    try {
      start();
      action();
    } catch (error) {
      logger.warn('call failed', error);
    }
  }

  /** Kept in the tab's memory too, so a hard reload before the next page view does not forget it. */
  function setNewVisitPending(pending: boolean): void {
    state.newVisitPending = pending;
    memory.writeNewVisitPending(pending);
  }

  function isAccountSwitch(userId: string): boolean {
    const previousUserId = state.identity?.userId ?? memory.readUserId();
    return previousUserId !== null && previousUserId !== undefined && previousUserId !== userId;
  }

  /** The new dimensions replace the previous identity's: any it no longer has are removed. */
  function identityDimensionCommands(entries: DimensionEntry[]): MatomoCommand[] {
    const removed = (state.identity?.dimensionIds ?? [])
      .filter((id) => !entries.some(([entryId]) => entryId === id))
      .map((id): DimensionEntry => [id, null]);
    return [...entries, ...removed].sort(([left], [right]) => left - right).map(dimensionCommand);
  }

  function identify(user: UserIdentity): void {
    run(() => {
      const userId = normalizeUserId(user?.userId);
      if (!userId) {
        logger.warn('identify() ignored: userId is empty');
        return;
      }

      const entries = toDimensionEntries(user.dimensions);
      const key = JSON.stringify([userId, entries]);
      if (state.identity?.key === key) return;

      const switchesAccount = isAccountSwitch(userId);
      if (!sendAll([['setUserId', userId], ...identityDimensionCommands(entries)])) return;

      if (switchesAccount) setNewVisitPending(true);
      state.identity = {
        userId,
        key,
        dimensionIds: entries.filter(([, value]) => value !== null).map(([id]) => id),
      };
      memory.writeUserId(userId);
    });
  }

  function reset(): void {
    run(() => {
      const deletions = (state.identity?.dimensionIds ?? []).map((id): MatomoCommand => ['deleteCustomDimension', id]);
      // Matomo keeps the previous page as the referrer otherwise, and the new visit would open with it.
      const clearingCommands: MatomoCommand[] = [['resetUserId'], ...deletions, ['setReferrerUrl', '']];

      state.identity = null;
      state.lastViewUrl = null;
      state.pendingProduct = null;
      memory.forgetUserId();
      setNewVisitPending(true);

      // These must reach matomo.js before the next hit, whatever the queue holds: without them that hit
      // would go out as a new visit that still carries the previous user's id and dimensions. If even
      // the reserve is full, tracking stops rather than misattribute everything that follows.
      if (!sendAll(clearingCommands, { useReserve: true })) turnTrackingOff('the user id could not be cleared');
    });
  }

  function setDimensions(dimensions: UserIdentity['dimensions']): void {
    run(() => void sendAll(toDimensionEntries(dimensions).map(dimensionCommand)));
  }

  /** Queues the hit with the previous tracked page as its referrer, and returns whether it was queued. */
  function sendPageHit(hit: PageHit): boolean {
    const commands: MatomoCommand[] = [];
    if (state.lastViewUrl !== null) commands.push(['setReferrerUrl', state.lastViewUrl]);
    commands.push(['setCustomUrl', hit.url]);
    if (hit.title !== undefined) commands.push(['setDocumentTitle', hit.title]);

    // matomo.js adds appended parameters to every request after them, so they are set for this one hit and
    // cleared right after it, even if matomo.js throws while applying the hit.
    if (!hit.parameters) return sendAll([...commands, hit.command]);
    commands.push(['appendToTrackingUrl', hit.parameters], hit.command);
    return sendAll(commands, { cleanup: [['appendToTrackingUrl', '']] });
  }

  /** What a page hit changes once it was queued. */
  function markPageTracked(url: string): void {
    state.lastViewUrl = url;
    state.errorEventsOnPage = 0;
    if (state.newVisitPending) setNewVisitPending(false);
  }

  /** The pending new visit flag, as a parameter of the next page hit only. */
  function newVisitParameter(): string {
    return state.newVisitPending ? NEW_VISIT_PARAMETER : '';
  }

  /** The pending new visit flag and product view, as parameters of the next page view only. */
  function pageViewParameters(): string {
    return [newVisitParameter(), state.pendingProduct ?? ''].filter(Boolean).join('&');
  }

  /** The sanitized URL of the page a hit stands for, or `null` when it is not an http(s) URL. */
  function resolvePageUrl(requested: string | undefined): string | null {
    return buildPageUrl(requested ?? window.location.href, window.location.href, config);
  }

  /** A product viewed again on the page already tracked (a remounted component) belongs to that page. */
  function dropPendingProduct(): void {
    if (state.pendingProduct === null) return;
    logger.warn('product view dropped: the page view repeats the last tracked URL', state.pendingProduct);
    state.pendingProduct = null;
  }

  function trackPageView(view?: PageView): void {
    run(() => {
      const url = resolvePageUrl(view?.url);
      if (url === null) {
        logger.warn('page view dropped: not an http(s) URL', view?.url);
        return;
      }
      if (view?.force !== true && url === state.lastViewUrl) {
        dropPendingProduct(); // kept pending, it would ride on the next page instead
        return;
      }
      const sent = sendPageHit({
        url,
        title: toWellFormed(String(view?.title ?? document.title)),
        // The title is set above, so the custom title argument holds only the place of the dimensions.
        command: withoutTrailingUndefined(['trackPageView', undefined, hitDimensions(view?.dimensions)]),
        parameters: pageViewParameters(),
      });
      if (!sent) return;

      markPageTracked(url);
      state.pendingProduct = null;
    });
  }

  /** Returns whether an event was actually sent. */
  function sendEvent(event: TrackedEvent): boolean {
    const command = buildEventCommand(event, logger);
    return command !== null && send(command);
  }

  function trackEvent(event: TrackedEvent): void {
    run(() => void sendEvent(event));
  }

  function trackSiteSearch(search: SiteSearch): void {
    run(() => {
      const command = buildSiteSearchCommand(search);
      if (command === null) {
        logger.warn('site search dropped: keyword is empty', search);
        return;
      }
      if (search.page) trackSearchPage(command, search.page);
      else send(command);
    });
  }

  /**
   * A search is never skipped as a repeat, but it counts as the view of its page: a `trackPageView` of the
   * same URL right after it is skipped. It carries no product view, which stays pending for the next page view.
   */
  function trackSearchPage(command: MatomoCommand, page: true | SiteSearchPage): void {
    const requested = page === true ? undefined : page.url;
    const url = resolvePageUrl(requested);
    if (url === null) {
      logger.warn('site search dropped: its page is not an http(s) URL', requested);
      return;
    }
    if (sendPageHit({ url, command, parameters: newVisitParameter() })) markPageTracked(url);
  }

  function trackError(kind: string): void {
    run(() => {
      if (state.errorEventsOnPage >= config.maxErrorEventsPerPage) {
        logger.warn(`error event "${kind}" dropped: ${config.maxErrorEventsPerPage} per page reached`);
        return;
      }
      if (sendEvent({ category: ERROR_EVENT_CATEGORY, action: kind })) state.errorEventsOnPage += 1;
    });
  }

  const ecommerce: MatomoEcommerce = {
    productView(product) {
      run(() => {
        const view = normalizeProduct(product);
        if (view === null) {
          logger.warn('productView ignored: sku is required', product);
          return;
        }
        // Built now, so a product that cannot be sent never becomes pending.
        state.pendingProduct = productViewParameters(view);
      });
    },

    cartUpdate(items, grandTotal) {
      run(() => {
        if (!isFiniteNumber(grandTotal)) {
          logger.warn('cartUpdate ignored: grandTotal must be a number', grandTotal);
          return;
        }
        sendAll([clearCartCommand(), ...itemCommands(items), cartUpdateCommand(grandTotal)]);
      });
    },

    order(order) {
      run(() => {
        const orderId = cleanText(order?.orderId);
        if (!orderId || !isFiniteNumber(order.grandTotal)) {
          logger.warn('order ignored: orderId and a numeric grandTotal are required', order);
          return;
        }
        if (state.trackedOrderIds.has(orderId)) {
          logger.warn(`order "${orderId}" ignored: it was already tracked in this page session`);
          return;
        }
        if (sendAll([clearCartCommand(), ...itemCommands(order.items), orderCommand(order, orderId)])) {
          state.trackedOrderIds.add(orderId);
        }
      });
    },
  };

  function push(command: unknown[]): void {
    run(() => {
      if (!Array.isArray(command) || command.length === 0) {
        logger.warn('push() ignored: a command is a non-empty array', command);
        return;
      }
      send(command);
    });
  }

  return {
    get enabled() {
      return config.enabled && !state.scriptFailed;
    },
    identify,
    reset,
    setDimensions,
    trackPageView,
    trackEvent,
    trackSiteSearch,
    trackError,
    ecommerce,
    push,
  };
}

function normalizeUserId(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? cleanText(String(value)) : '';
}
