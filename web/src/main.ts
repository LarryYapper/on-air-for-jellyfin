import './styles/onair.css';
import { isJellyfinAuthenticated, onAirApi, setJellyfinItemPlayed } from './api/client';
import {
  preloadDayPlanArtwork,
  preloadMoviesPlanArtwork,
  preloadWeekPlanArtwork,
} from './core/imagePreloader';
import { getLocalDateString } from './core/time';
import type { DayPlanResponse } from './core/types';
import { el, ICONS } from './ui/dom';
import { HomeSectionController } from './ui/homeSection';
import { MovieModalController } from './ui/movieModal';
import { PlannerModalController } from './ui/plannerModal';
import { SetupWizardModalController } from './ui/setupWizardModal';

const HEADER_BTN_ID = 'onair-header-trigger-btn';

function isVisibleElement(node: HTMLElement | null | undefined): node is HTMLElement {
  if (!node || !node.isConnected) return false;
  if (node.classList.contains('hide')) return false;
  if (node.closest('.hide')) return false;
  const style = window.getComputedStyle(node);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  // Walk ancestors for inline display:none (e.g. Jellyfin 12 modern layout's hidden legacy AppHeader wrapper).
  let parent: HTMLElement | null = node.parentElement;
  while (parent && parent !== document.body) {
    const pStyle = window.getComputedStyle(parent);
    if (pStyle.display === 'none' || pStyle.visibility === 'hidden') return false;
    parent = parent.parentElement;
  }
  return true;
}

class OnAirClientApp {
  private readonly homeSection: HomeSectionController;
  private readonly plannerModal: PlannerModalController;
  private readonly movieModal: MovieModalController;
  private readonly setupWizard: SetupWizardModalController;
  private latestDayPlan: DayPlanResponse | null = null;
  private lastFetchedLocalDate: string | null = null;
  private refreshInFlight = false;
  private lastFetchAt = 0;
  private observerTimer: number | null = null;
  private bootstrapTimer: number | null = null;
  private waitingNewSeasonCount = 0;
  private backgroundPrefetchStarted = false;

  constructor() {
    this.setupWizard = new SetupWizardModalController({
      onCompleted: (freshDayPlan) => {
        this.latestDayPlan = freshDayPlan;
        this.lastFetchAt = Date.now();
        this.waitingNewSeasonCount = freshDayPlan.waitingNewSeasonCount;
        preloadDayPlanArtwork(freshDayPlan);
        this.homeSection.update(freshDayPlan);
        this.ensureHeaderButton();
        const homeContainer = this.findHomeSectionsContainer();
        if (homeContainer) {
          this.homeSection.mountInto(homeContainer);
        }
      },
    });

    this.plannerModal = new PlannerModalController({
      onPlanMutated: () => {
        void this.refreshDayPlan(true);
      },
      onSwitchToMovies: () => {
        void this.movieModal.open();
      },
      onOpenSetupWizard: () => {
        void this.setupWizard.open(undefined, this.latestDayPlan);
      },
      onResetPlan: async () => {
        const fresh = await onAirApi.resetPlan();
        this.latestDayPlan = fresh;
        this.lastFetchAt = Date.now();
        this.waitingNewSeasonCount = fresh.waitingNewSeasonCount;
        preloadDayPlanArtwork(fresh);
        this.homeSection.update(fresh);
        const homeContainer = this.findHomeSectionsContainer();
        if (homeContainer) {
          this.homeSection.mountInto(homeContainer);
        }
        window.setTimeout(() => {
          void this.setupWizard.open(undefined, fresh);
        }, 120);
      },
    });

    this.movieModal = new MovieModalController({
      onMoviesMutated: () => {
        void this.refreshDayPlan(true);
      },
      onSwitchToTvPlanner: () => {
        void this.plannerModal.open('week');
      },
    });

    this.homeSection = new HomeSectionController({
      onOpenTvPlanner: () => {
        void this.plannerModal.open('week');
      },
      onOpenWaiting: () => {
        void this.plannerModal.open('waiting');
      },
      onWaitingShowRestored: () => {
        void this.refreshDayPlan(true);
      },
      onToggleItemWatched: async (item, nextCompleted) => {
        await setJellyfinItemPlayed(item.itemId, nextCompleted);
        void this.refreshDayPlan(true);
      },
      onOpenMoviePicker: () => {
        void this.movieModal.open();
      },
      onOpenSetupWizard: () => {
        void this.setupWizard.open(undefined, this.latestDayPlan);
      },
      onDismissSetup: () => {
        void this.handleDismissSetup();
      },
    });
  }

  public start(): void {
    // Observe Jellyfin SPA DOM changes cleanly — ignore mutations inside On Air's own nodes to prevent self-triggering loops.
    const isOwnNode = (node: Node | null): boolean => {
      const elNode = node instanceof Element ? node : node?.parentElement ?? null;
      return Boolean(
        elNode?.closest('#onair-home-section, #onair-header-trigger-btn, dialog.onair-modal'),
      );
    };

    const observer = new MutationObserver((mutations) => {
      // Never run Jellyfin DOM scans or style checks while any On Air modal is open (keeps drag-and-drop & clicks 60fps).
      if (this.hasOpenModal()) return;
      const hasExternalMutation = mutations.some((m) => !isOwnNode(m.target));
      if (!hasExternalMutation) return;
      if (this.observerTimer !== null) return;
      this.observerTimer = window.setTimeout(() => {
        this.observerTimer = null;
        if (!this.hasOpenModal()) {
          this.syncUi();
        }
      }, 250);
    });

    observer.observe(document.body, { childList: true, subtree: true });

    window.addEventListener('hashchange', () => this.syncUi());
    window.addEventListener('popstate', () => this.syncUi());
    document.addEventListener('viewshow', () => {
      if (!this.hasOpenModal()) {
        void this.refreshDayPlan(true);
      }
    });
    const checkDayRolloverOrStale = (isTimer: boolean) => {
      if (!isJellyfinAuthenticated()) return;
      const todayStr = getLocalDateString();
      if (this.lastFetchedLocalDate && todayStr !== this.lastFetchedLocalDate) {
        this.homeSection.resetToToday();
        onAirApi.invalidateCaches();
        void this.refreshDayPlan(true);
        return;
      }
      if (!isTimer && !this.hasOpenModal() && Date.now() - this.lastFetchAt > 15_000) {
        void this.refreshDayPlan(false);
      }
    };
    window.addEventListener('focus', () => checkDayRolloverOrStale(false));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkDayRolloverOrStale(false);
      }
    });
    window.setInterval(() => checkDayRolloverOrStale(true), 60_000);

    // Startup bootstrap interval: covers slow ApiClient hydration on Jellyfin 12 modern React boot.
    let attempts = 0;
    this.bootstrapTimer = window.setInterval(() => {
      if (this.hasOpenModal()) return;
      attempts++;
      this.syncUi();
      const hasHomeSection = Boolean(document.getElementById('onair-home-section'));
      const hasHeader = Boolean(document.getElementById(HEADER_BTN_ID));
      if ((this.lastFetchAt > 0 && hasHeader && (!this.isLikelyHomeRoute() || hasHomeSection)) || attempts >= 40) {
        if (this.bootstrapTimer !== null) {
          window.clearInterval(this.bootstrapTimer);
          this.bootstrapTimer = null;
        }
      }
    }, 400);

    this.syncUi();
  }

  private hasOpenModal(): boolean {
    return Boolean(document.querySelector('dialog.onair-modal[open]'));
  }

  private async handleDismissSetup(): Promise<void> {
    try {
      await onAirApi.dismissOnboarding();
    } catch (err) {
      console.warn('[On Air] Could not persist setup dismissal:', err);
    }
    await this.refreshDayPlan(true);
  }

  private syncUi(): void {
    if (!isJellyfinAuthenticated()) {
      return;
    }

    this.ensureHeaderButton();

    const homeContainer = this.findHomeSectionsContainer();
    if (homeContainer) {
      const hasOpenModal = Boolean(document.querySelector('dialog.onair-modal[open]'));
      if (this.lastFetchAt === 0 || (!hasOpenModal && Date.now() - this.lastFetchAt > 30_000)) {
        void this.refreshDayPlan(false);
      } else {
        this.homeSection.mountInto(homeContainer);
      }
    }
  }

  private findVisibleHeaderTarget(): { container: HTMLElement; isModern: boolean } | null {
    // 1. Legacy Jellyfin Web (10.10 / 10.11 / 12 Classic layout) — only if actually visible!
    const legacyCandidates = document.querySelectorAll<HTMLElement>(
      '.skinHeader .headerRight, header .headerRight',
    );
    for (const elCandidate of legacyCandidates) {
      if (isVisibleElement(elCandidate)) {
        return { container: elCandidate, isModern: false };
      }
    }

    // 2. Jellyfin 12 Modern MUI AppToolbar (<header><div class="MuiToolbar-root">...<Box justify-content:flex-end>{buttons}</Box><Box>{UserMenuButton}</Box></div></header>)
    const toolbars = document.querySelectorAll<HTMLElement>(
      'header .MuiToolbar-root, .MuiAppBar-root .MuiToolbar-root',
    );
    for (const toolbar of toolbars) {
      if (!isVisibleElement(toolbar)) continue;

      // Prefer the right-aligned flex action container holding SyncPlay / Cast / Search buttons.
      const boxes = Array.from(toolbar.children).filter(
        (child): child is HTMLElement => child instanceof HTMLElement && isVisibleElement(child),
      );
      const rightButtonsBox = boxes.find((box) => {
        const s = window.getComputedStyle(box);
        return s.display === 'flex' && (s.justifyContent === 'flex-end' || s.flexGrow === '1');
      });
      if (rightButtonsBox) {
        return { container: rightButtonsBox, isModern: true };
      }

      return { container: toolbar, isModern: true };
    }

    return null;
  }

  private ensureHeaderButton(): void {
    const target = this.findVisibleHeaderTarget();
    if (!target) return;

    let btn = document.getElementById(HEADER_BTN_ID) as HTMLButtonElement | null;
    if (btn && (!isVisibleElement(btn) || btn.parentElement !== target.container)) {
      btn.remove();
      btn = null;
    }

    if (!btn) {
      const classes = target.isModern
        ? 'MuiButtonBase-root MuiIconButton-root MuiIconButton-colorInherit MuiIconButton-sizeLarge onair-header-btn is-modern'
        : 'headerButton headerButtonRight paper-icon-button-light onair-header-btn';
      btn = el('button', classes);
      btn.id = HEADER_BTN_ID;
      btn.type = 'button';
      btn.title = 'On Air — Watch Planner';
      btn.setAttribute('aria-label', 'Open On Air Watch Planner');
      btn.appendChild(ICONS.tv());
      btn.addEventListener('click', () => {
        void this.plannerModal.open('week');
      });
      target.container.prepend(btn);
    }

    let dot = btn.querySelector<HTMLElement>('.onair-header-dot');
    if (this.waitingNewSeasonCount > 0) {
      if (!dot) {
        dot = el('span', 'onair-header-dot');
        btn.appendChild(dot);
      }
      dot.title = `${this.waitingNewSeasonCount} waiting show(s) have a new season available`;
    } else {
      dot?.remove();
    }
  }

  private isLikelyHomeRoute(): boolean {
    const hash = window.location.hash.toLowerCase();
    const path = window.location.pathname.toLowerCase();

    if (hash) {
      if (hash === '#' || hash === '#/' || hash === '#!/') return true;
      if (hash.includes('/home') || hash.includes('home.html')) return true;
      // Non-home hash route (e.g. #!/dashboard, #!/details, #!/movies)
      return false;
    }

    return (
      path === '/' ||
      path === '/web' ||
      path === '/web/' ||
      path.endsWith('/web/index.html') ||
      path.endsWith('/home') ||
      path.endsWith('/home.html')
    );
  }

  private findHomeSectionsContainer(): HTMLElement | null {
    // 1. Active #homeTab inside #indexPage (Jellyfin 10.10, 10.11, and 12 Modern & Legacy!)
    const activeHomeTab =
      document.querySelector<HTMLElement>('#homeTab.is-active .sections.homeSectionsContainer') ??
      document.querySelector<HTMLElement>('#homeTab:not(.hide) .sections.homeSectionsContainer');
    if (isVisibleElement(activeHomeTab)) {
      return activeHomeTab;
    }

    // 2. Classic #indexPage .homeSectionsContainer
    const indexPage = document.querySelector<HTMLElement>('#indexPage:not(.hide)');
    if (isVisibleElement(indexPage)) {
      const container = indexPage.querySelector<HTMLElement>('.homeSectionsContainer');
      if (isVisibleElement(container)) return container;
    }

    // 3. Active animated page .homeSectionsContainer
    const activeView = document.querySelector<HTMLElement>(
      '.mainAnimatedPage:not(.hide) .homeSectionsContainer',
    );
    if (isVisibleElement(activeView)) {
      return activeView;
    }

    // 4. Jellyfin 12 / Home Screen Sections fallback when on Home route
    if (this.isLikelyHomeRoute()) {
      const homeTabSections =
        document.querySelector<HTMLElement>('#homeTab.is-active .sections') ??
        document.querySelector<HTMLElement>('#homeTab:not(.hide) .sections');
      if (isVisibleElement(homeTabSections)) {
        return homeTabSections;
      }

      const visibleContainer = document.querySelector<HTMLElement>('.homeSectionsContainer');
      if (isVisibleElement(visibleContainer)) {
        return visibleContainer;
      }

      const homeSection = document.querySelector<HTMLElement>(
        '#indexPage:not(.hide) .verticalSection, .mainAnimatedPages > :not(.hide) .verticalSection, main .verticalSection',
      );
      if (homeSection?.parentElement && isVisibleElement(homeSection.parentElement)) {
        return homeSection.parentElement;
      }
    }

    return null;
  }

  private async refreshDayPlan(force: boolean): Promise<void> {
    if (!isJellyfinAuthenticated()) return;
    if (this.refreshInFlight && !force) return;

    this.refreshInFlight = true;
    try {
      const data = await onAirApi.getDayPlan();
      this.latestDayPlan = data;
      this.lastFetchedLocalDate = data.today?.date || getLocalDateString();
      this.lastFetchAt = Date.now();
      this.waitingNewSeasonCount = data.waitingNewSeasonCount;
      preloadDayPlanArtwork(data);
      this.homeSection.update(data);
      this.ensureHeaderButton();

      const homeContainer = this.findHomeSectionsContainer();
      if (homeContainer) {
        this.homeSection.mountInto(homeContainer);
      }

      // Gently defer Week Plan + Movies Plan prefetch and artwork warming into idle slots
      // so startup Home rendering and active modal interactions are never starved.
      if (!data.needsSetup && !this.backgroundPrefetchStarted) {
        this.backgroundPrefetchStarted = true;
        window.setTimeout(() => {
          const scheduleIdle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 400));
          scheduleIdle(() => {
            if (!isJellyfinAuthenticated() || this.hasOpenModal()) return;
            const cachedWeek = onAirApi.peekWeekPlan();
            if (cachedWeek) {
              preloadWeekPlanArtwork(cachedWeek);
            } else {
              void onAirApi
                .getWeekPlan()
                .then((week) => preloadWeekPlanArtwork(week))
                .catch(() => {});
            }

            window.setTimeout(() => {
              if (!isJellyfinAuthenticated() || this.hasOpenModal()) return;
              const cachedMovies = onAirApi.peekMoviesPlan();
              if (cachedMovies) {
                preloadMoviesPlanArtwork(cachedMovies);
              } else {
                void onAirApi
                  .getMoviesPlan()
                  .then((movies) => preloadMoviesPlanArtwork(movies))
                  .catch(() => {});
              }
            }, 900);
          });
        }, 1800);
      }
    } catch (err) {
      console.warn('[On Air] Failed to load Watch Plan:', err);
    } finally {
      this.refreshInFlight = false;
    }
  }
}

function bootstrap(): void {
  if (window.__onAirLoaded) return;
  window.__onAirLoaded = true;

  const startApp = () => {
    const app = new OnAirClientApp();
    app.start();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startApp, { once: true });
  } else {
    startApp();
  }
}

bootstrap();
