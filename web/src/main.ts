import './styles/onair.css';
import { isJellyfinAuthenticated, onAirApi } from './api/client';
import { el, ICONS } from './ui/dom';
import { HomeSectionController } from './ui/homeSection';
import { MovieModalController } from './ui/movieModal';
import { PlannerModalController } from './ui/plannerModal';

const HEADER_BTN_ID = 'onair-header-trigger-btn';

class OnAirClientApp {
  private readonly homeSection: HomeSectionController;
  private readonly plannerModal: PlannerModalController;
  private readonly movieModal: MovieModalController;
  private refreshInFlight = false;
  private lastFetchAt = 0;
  private observerTimer: number | null = null;
  private waitingNewSeasonCount = 0;

  constructor() {
    this.plannerModal = new PlannerModalController({
      onPlanMutated: () => {
        void this.refreshDayPlan(true);
      },
      onSwitchToMovies: () => {
        void this.movieModal.open();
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
      onOpenMoviePicker: () => {
        void this.movieModal.open();
      },
    });
  }

  public start(): void {
    // Observe Jellyfin SPA DOM changes cleanly (resilient alongside Home Screen Sections).
    const observer = new MutationObserver(() => {
      if (this.observerTimer !== null) return;
      this.observerTimer = window.setTimeout(() => {
        this.observerTimer = null;
        this.syncUi();
      }, 150);
    });

    observer.observe(document.body, { childList: true, subtree: true });

    window.addEventListener('hashchange', () => this.syncUi());
    window.addEventListener('popstate', () => this.syncUi());
    document.addEventListener('viewshow', () => {
      void this.refreshDayPlan(true);
    });
    window.addEventListener('focus', () => {
      // Gently refresh when returning to tab in case episode watched state changed.
      if (Date.now() - this.lastFetchAt > 15_000) {
        void this.refreshDayPlan(false);
      }
    });

    this.syncUi();
  }

  private syncUi(): void {
    if (!isJellyfinAuthenticated()) {
      return;
    }

    this.ensureHeaderButton();

    const homeContainer = this.findHomeSectionsContainer();
    if (homeContainer) {
      if (Date.now() - this.lastFetchAt > 10_000) {
        void this.refreshDayPlan(false);
      } else {
        this.homeSection.mountInto(homeContainer);
      }
    }
  }

  private ensureHeaderButton(): void {
    const headerRight =
      document.querySelector<HTMLElement>('.skinHeader .headerRight') ??
      document.querySelector<HTMLElement>('header .headerRight') ??
      document.querySelector<HTMLElement>('.MuiToolbar-root .headerRight');
    if (!headerRight) return;

    let btn = document.getElementById(HEADER_BTN_ID) as HTMLButtonElement | null;
    if (!btn) {
      btn = el('button', 'headerButton headerButtonRight paper-icon-button-light onair-header-btn');
      btn.id = HEADER_BTN_ID;
      btn.type = 'button';
      btn.title = 'On Air — Watch Planner';
      btn.setAttribute('aria-label', 'Open On Air Watch Planner');
      btn.appendChild(ICONS.tv());
      btn.addEventListener('click', () => {
        void this.plannerModal.open('week');
      });
      headerRight.prepend(btn);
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
    if (!hash || hash === '#' || hash === '#/' || hash === '#!/') return true;
    return hash.includes('/home') || hash.includes('home.html');
  }

  private findHomeSectionsContainer(): HTMLElement | null {
    // Stock Jellyfin Web (10.10/10.11/12) & Modular Home / Home Screen Sections containers.
    const indexPage = document.querySelector<HTMLElement>('#indexPage:not(.hide)');
    if (indexPage) {
      const container = indexPage.querySelector<HTMLElement>('.homeSectionsContainer');
      if (container) return container;
    }

    const activeView = document.querySelector<HTMLElement>('.mainAnimatedPage:not(.hide) .homeSectionsContainer');
    if (activeView) {
      return activeView;
    }

    // Jellyfin 12 Modern React layout fallback: only mount when on the Home route.
    if (this.isLikelyHomeRoute()) {
      const visibleContainer = document.querySelector<HTMLElement>('.homeSectionsContainer');
      if (visibleContainer && !visibleContainer.closest('.hide')) {
        return visibleContainer;
      }

      const homeSection = document.querySelector<HTMLElement>(
        '#indexPage:not(.hide) .verticalSection, .mainAnimatedPages > :not(.hide) .verticalSection, main .verticalSection',
      );
      if (homeSection?.parentElement && !homeSection.closest('.hide')) {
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
      this.lastFetchAt = Date.now();
      this.waitingNewSeasonCount = data.waitingNewSeasonCount;
      this.homeSection.update(data);
      this.ensureHeaderButton();

      const homeContainer = this.findHomeSectionsContainer();
      if (homeContainer) {
        this.homeSection.mountInto(homeContainer);
      }
    } catch {
      // Quietly fail if user isn't fully logged in yet or server is restarting.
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
