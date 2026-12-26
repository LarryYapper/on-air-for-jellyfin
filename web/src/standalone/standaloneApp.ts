import '../styles/onair.css';
import './standalone.css';
import {
  buildBackdropUrl,
  onAirApi,
  registerStandaloneItemHandlers,
} from '../api/client';
import { DAY_PART_LABEL, formatDuration } from '../core/time';
import type { DayPlanItem, DayPlanResponse } from '../core/types';
import { dayPartIcon, el, ICONS } from '../ui/dom';
import { HomeSectionController } from '../ui/homeSection';
import { MovieModalController } from '../ui/movieModal';
import { PlannerModalController } from '../ui/plannerModal';
import { SetupWizardModalController } from '../ui/setupWizardModal';
import {
  installWindowApiClient,
  resolveBestServerUrl,
} from './connection';
import { initDesktopHostBridge } from './desktopBridge';
import { DesktopSettingsModal } from './desktopSettingsModal';
import { ItemDetailModal } from './itemDetailModal';
import { renderLoginView } from './loginView';
import {
  formatTimeClock,
  reportPlaybackStart,
  reportPlaybackStopped,
  requestPlaybackPlan,
  setItemPlayedStatus,
  TICKS_PER_SECOND,
} from './playback';
import { IntegratedPlayerModal } from './playerModal';
import {
  defaultPlayerPreferences,
  loadPersistedState,
  savePersistedState,
} from './storage';
import type {
  DesktopPlayerPreferences,
  ExternalPlaybackStoppedEvent,
  StandaloneSession,
} from './types';

class OnAirStandaloneApp {
  private readonly root: HTMLElement;
  private session: StandaloneSession | null = null;
  private playerPrefs: DesktopPlayerPreferences = defaultPlayerPreferences();
  private deviceId = '';
  private latestDayPlan: DayPlanResponse | null = null;
  private stopLoginPolling: (() => void) | null = null;
  private unsubscribeExternalStop: (() => void) | null = null;
  private pendingExternalPlans = new Map<string, Awaited<ReturnType<typeof requestPlaybackPlan>>>();

  private readonly playerModal: IntegratedPlayerModal;
  private readonly detailModal: ItemDetailModal;
  private readonly settingsModal: DesktopSettingsModal;
  private readonly plannerModal: PlannerModalController;
  private readonly movieModal: MovieModalController;
  private readonly setupWizard: SetupWizardModalController;
  private readonly homeSection: HomeSectionController;

  private toastEl: HTMLElement | null = null;
  private toastTimer: number | null = null;

  constructor(root: HTMLElement) {
    this.root = root;

    this.playerModal = new IntegratedPlayerModal({
      onPlaybackEndedOrClosed: () => {
        void this.refreshDayPlan(true);
      },
    });

    this.detailModal = new ItemDetailModal({
      onPlay: (itemId, opts) => {
        void this.startPlayback(itemId, opts);
      },
      onWatchedToggled: () => {
        void this.refreshDayPlan(true);
      },
    });

    this.settingsModal = new DesktopSettingsModal({
      onSavePlayerPrefs: async (prefs) => {
        this.playerPrefs = prefs;
        await this.persist();
        this.showToast(
          prefs.mode === 'integrated'
            ? 'Playback set to Built-in Seamless Player'
            : `Playback set to external player (${prefs.externalPreset.toUpperCase()})`,
        );
      },
      onUpdateServerUrls: async (localUrl, tailscaleUrl, activeUrl, kind) => {
        if (!this.session) return;
        this.session = {
          ...this.session,
          localUrl,
          tailscaleUrl,
          activeUrl,
          connectionKind: kind,
        };
        installWindowApiClient(this.session);
        await this.persist();
        this.renderWorkspace();
        await this.refreshDayPlan(true);
      },
      onSignOut: () => {
        void this.signOut();
      },
    });

    this.setupWizard = new SetupWizardModalController({
      onCompleted: (freshDayPlan) => {
        this.latestDayPlan = freshDayPlan;
        this.renderWorkspace();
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
        this.renderWorkspace();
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
      onOpenMoviePicker: () => {
        void this.movieModal.open();
      },
      onOpenSetupWizard: () => {
        void this.setupWizard.open(undefined, this.latestDayPlan);
      },
      onDismissSetup: () => {
        void onAirApi.dismissOnboarding().then(() => this.refreshDayPlan(true));
      },
    });
  }

  public async start(): Promise<void> {
    const bridge = initDesktopHostBridge();
    if (bridge?.onExternalPlaybackStopped) {
      this.unsubscribeExternalStop = bridge.onExternalPlaybackStopped((evt) => {
        void this.handleExternalPlaybackStopped(evt);
      });
    }

    registerStandaloneItemHandlers({
      onOpen: (itemId, item) => this.handleOpenItem(itemId, item),
      onPlay: (itemId, item) => void this.startPlayback(itemId, {
        startPositionTicks: item && !item.isCompleted ? (item.playbackPositionTicks ?? undefined) : undefined,
      }),
    });

    const state = await loadPersistedState();
    this.deviceId = state.deviceId;
    this.playerPrefs = state.playerPrefs;

    // Optional preview mode via ?preview=mock so standalone desktop UI can be visually tested offline.
    const params = new URLSearchParams(window.location.search);
    if (params.get('preview') === 'mock') {
      await this.bootMockPreview();
      return;
    }

    if (!state.session) {
      this.showLogin();
      return;
    }

    this.renderConnecting(state.session);
    try {
      const resolved = await resolveBestServerUrl(
        state.session.localUrl || state.session.activeUrl,
        state.session.tailscaleUrl,
      );
      this.session = {
        ...state.session,
        activeUrl: resolved.activeUrl,
        connectionKind: resolved.kind,
        serverId: resolved.info.id || state.session.serverId,
        serverName: resolved.info.serverName || state.session.serverName,
      };
      installWindowApiClient(this.session);
      await this.persist();
      await this.enterWorkspace();
    } catch (err) {
      this.session = state.session;
      this.renderOfflineFallback(err instanceof Error ? err.message : 'Unable to reach Jellyfin server.');
    }
  }

  private async bootMockPreview(): Promise<void> {
    const { installMockJellyfinEnvironment } = await import('../preview/mockServer');
    installMockJellyfinEnvironment();
    this.session = {
      localUrl: 'http://192.168.1.50:8096',
      tailscaleUrl: 'http://100.84.12.9:8096',
      activeUrl: 'http://192.168.1.50:8096',
      connectionKind: 'local',
      serverId: 'mock-server-1',
      serverName: 'Home Theater Jellyfin',
      userId: 'mock-user-1',
      username: 'Filip',
      accessToken: 'mock-token',
      deviceId: this.deviceId,
    };
    await this.enterWorkspace();
  }

  private async persist(): Promise<void> {
    await savePersistedState({
      session: this.session,
      playerPrefs: this.playerPrefs,
      deviceId: this.deviceId,
    });
  }

  private showLogin(): void {
    this.stopLoginPolling?.();
    document.title = 'Sign In | On Air';
    this.stopLoginPolling = renderLoginView(this.root, {
      deviceId: this.deviceId,
      initialLocalUrl: this.session?.localUrl ?? '',
      initialTailscaleUrl: this.session?.tailscaleUrl ?? '',
      onAuthenticated: (session) => {
        this.stopLoginPolling?.();
        this.stopLoginPolling = null;
        this.session = session;
        installWindowApiClient(session);
        void this.persist().then(() => this.enterWorkspace());
      },
    });
  }

  private renderConnecting(session: StandaloneSession): void {
    this.root.replaceChildren();
    const box = el('main', 'onair-standalone-status-screen');
    const brand = el('div', 'onair-login-title');
    brand.append(el('span', 'onair-lamp'), el('span', 'onair-home-title-text', 'On Air'));
    box.append(
      brand,
      el('p', 'onair-login-sub', `Connecting to ${session.serverName || 'Jellyfin'} (checking Local LAN → Tailscale)…`),
    );
    this.root.appendChild(box);
  }

  private renderOfflineFallback(reason: string): void {
    this.root.replaceChildren();
    const box = el('main', 'onair-standalone-status-screen');
    const brand = el('div', 'onair-login-title');
    brand.append(el('span', 'onair-lamp'), el('span', 'onair-home-title-text', 'On Air'));
    const actions = el('div', 'onair-desk-inline-actions');
    const retryBtn = el('button', 'onair-btn-primary', 'Retry Connection');
    retryBtn.type = 'button';
    retryBtn.addEventListener('click', () => void this.start());
    const signInBtn = el('button', 'onair-btn-quiet', 'Change Server / Sign In');
    signInBtn.type = 'button';
    signInBtn.addEventListener('click', () => this.showLogin());
    actions.append(retryBtn, signInBtn);
    box.append(brand, el('p', 'onair-login-sub', reason), actions);
    this.root.appendChild(box);
  }

  private async enterWorkspace(): Promise<void> {
    document.title = 'On Air — Watch Planner';
    this.renderWorkspace();
    await this.refreshDayPlan(true);
    window.setTimeout(() => {
      void onAirApi.getWeekPlan().catch(() => {});
      void onAirApi.getMoviesPlan().catch(() => {});
    }, 350);
  }

  private async refreshDayPlan(force = false): Promise<void> {
    if (!this.session) return;
    if (force) {
      onAirApi.invalidateCaches();
    }
    try {
      const plan = await onAirApi.getDayPlan();
      this.latestDayPlan = plan;
      this.renderWorkspace();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load watch plan.';
      if (msg.includes('HTTP 401')) {
        this.showToast('Session expired — please sign in again.');
        this.showLogin();
        return;
      }
      this.showToast(msg);
    }
  }

  private renderWorkspace(): void {
    if (!this.session) return;
    this.root.replaceChildren();

    const shell = el('div', 'onair-desktop-shell');

    // Top navigation chrome
    const header = el('header', 'onair-desktop-topbar');

    const leftBrand = el('div', 'onair-desktop-brand-group');
    const brandTitle = el('h1', 'onair-desktop-brand');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    brandTitle.append(lamp, el('span', 'onair-home-title-text', 'On Air'));

    const connPill = el(
      'span',
      `onair-conn-pill is-${this.session.connectionKind}`,
      this.session.connectionKind === 'local' ? 'Local LAN' : 'Tailscale',
    );
    connPill.title = `${this.session.serverName} · ${this.session.activeUrl}`;
    leftBrand.append(brandTitle, connPill);

    const nav = el('nav', 'onair-desktop-nav');
    nav.setAttribute('aria-label', 'Primary');

    const plannerBtn = el('button', 'onair-desk-nav-btn');
    plannerBtn.type = 'button';
    plannerBtn.append(ICONS.calendarGrid(), el('span', '', 'Weekly Planner'));
    if ((this.latestDayPlan?.waitingNewSeasonCount ?? 0) > 0) {
      plannerBtn.appendChild(el('span', 'onair-new-season-dot'));
    }
    plannerBtn.addEventListener('click', () => void this.plannerModal.open('week'));

    const moviesBtn = el('button', 'onair-desk-nav-btn');
    moviesBtn.type = 'button';
    moviesBtn.append(ICONS.film(15), el('span', '', 'Evening Movies'));
    moviesBtn.addEventListener('click', () => void this.movieModal.open());

    const refreshBtn = el('button', 'onair-desk-nav-btn');
    refreshBtn.type = 'button';
    refreshBtn.title = 'Refresh watch plan';
    refreshBtn.textContent = 'Refresh';
    refreshBtn.addEventListener('click', () => void this.refreshDayPlan(true));

    const settingsBtn = el('button', 'onair-desk-nav-btn');
    settingsBtn.type = 'button';
    settingsBtn.append(ICONS.settings(), el('span', '', this.session.username));
    settingsBtn.title = 'Player & Server Settings';
    settingsBtn.addEventListener('click', () => {
      if (this.session) {
        void this.settingsModal.open(this.session, this.playerPrefs);
      }
    });

    nav.append(plannerBtn, moviesBtn, refreshBtn, settingsBtn);
    header.append(leftBrand, nav);

    const main = el('main', 'onair-desktop-main');

    if (!this.latestDayPlan) {
      const loading = el('div', 'onair-desktop-loading', 'Loading today’s broadcast lineup…');
      main.appendChild(loading);
    } else {
      const featured = this.pickFeaturedItem(this.latestDayPlan);
      if (featured && !this.latestDayPlan.needsSetup) {
        main.appendChild(this.renderHeroBanner(featured));
      }

      const stageWrap = el('div', 'onair-desktop-home-wrap');
      this.homeSection.update(this.latestDayPlan);
      this.homeSection.mountInto(stageWrap);
      main.appendChild(stageWrap);
    }

    shell.append(header, main);
    this.root.appendChild(shell);
  }

  private pickFeaturedItem(plan: DayPlanResponse): DayPlanItem | null {
    const todayPlayable = plan.today.items.filter((i) => !i.isCompleted && i.isAvailableInLibrary);
    if (todayPlayable.length > 0) {
      const activeMatch = todayPlayable.find((i) => i.dayPart === plan.activeDayPart);
      return activeMatch ?? todayPlayable[0];
    }
    const tomorrowPlayable = plan.tomorrow.items.filter((i) => !i.isCompleted && i.isAvailableInLibrary);
    return tomorrowPlayable[0] ?? null;
  }

  private renderHeroBanner(item: DayPlanItem): HTMLElement {
    const hero = el('section', 'onair-desktop-hero');
    const backdropUrl = buildBackdropUrl(item.backdropItemId, item.backdropImageTag, 1440);
    if (backdropUrl) {
      const bg = el('div', 'onair-desktop-hero-bg');
      bg.style.backgroundImage = `url("${backdropUrl}")`;
      hero.appendChild(bg);
    }

    const content = el('div', 'onair-desktop-hero-content');

    const kicker = el('div', 'onair-desktop-hero-kicker');
    kicker.append(
      item.kind === 'movie' ? ICONS.film(14) : dayPartIcon(item.dayPart, 14),
      el(
        'span',
        '',
        item.kind === 'movie'
          ? 'Tonight’s Feature'
          : `Up Next · ${DAY_PART_LABEL[item.dayPart]}`,
      ),
    );
    if (item.episodeCode) {
      kicker.appendChild(el('span', 'onair-hero-meta-dot', '·'));
      kicker.appendChild(el('span', 'onair-hero-code', item.episodeCode));
    }
    if (item.runtimeMinutes) {
      kicker.appendChild(el('span', 'onair-hero-meta-dot', '·'));
      kicker.appendChild(el('span', 'onair-hero-code', formatDuration(item.runtimeMinutes)));
    }

    const title = el('h2', 'onair-desktop-hero-title', item.title);
    content.append(kicker, title);

    if (item.subtitle) {
      content.appendChild(el('div', 'onair-desktop-hero-sub', item.subtitle));
    }
    if (item.overview) {
      content.appendChild(el('p', 'onair-desktop-hero-overview', item.overview));
    }

    const resumeSec = Math.floor((item.playbackPositionTicks ?? 0) / TICKS_PER_SECOND);
    const actions = el('div', 'onair-desktop-hero-actions');

    const watchBtn = el('button', 'onair-btn-primary onair-hero-play-btn');
    watchBtn.type = 'button';
    watchBtn.append(
      ICONS.playFilled(),
      el(
        'span',
        '',
        resumeSec > 10
          ? `Resume (${formatTimeClock(resumeSec)})`
          : this.playerPrefs.mode === 'external'
            ? `Watch in ${this.playerPrefs.externalPreset.toUpperCase()}`
            : 'Watch Now',
      ),
    );
    watchBtn.addEventListener('click', () => {
      void this.startPlayback(item.itemId, {
        startPositionTicks: resumeSec > 10 ? item.playbackPositionTicks : 0,
      });
    });

    const detailsBtn = el('button', 'onair-btn-quiet', 'Details');
    detailsBtn.type = 'button';
    detailsBtn.addEventListener('click', () => this.handleOpenItem(item.itemId, item));

    actions.append(watchBtn, detailsBtn);
    content.appendChild(actions);
    hero.appendChild(content);
    return hero;
  }

  private handleOpenItem(itemId: string, item?: DayPlanItem): void {
    if (!this.session) return;
    const found =
      item ??
      this.latestDayPlan?.today.items.find((i) => i.itemId === itemId) ??
      this.latestDayPlan?.tomorrow.items.find((i) => i.itemId === itemId);

    if (found) {
      this.detailModal.open(this.session, this.playerPrefs, found);
    } else {
      void this.startPlayback(itemId);
    }
  }

  private async startPlayback(
    itemId: string,
    opts?: { startPositionTicks?: number; forceExternal?: boolean },
  ): Promise<void> {
    if (!this.session) return;

    const useExternal =
      (opts?.forceExternal || this.playerPrefs.mode === 'external') &&
      Boolean(window.__onAirDesktop?.isNativeDesktop);

    if (useExternal && window.__onAirDesktop) {
      if (!this.playerPrefs.externalExecutablePath) {
        this.showToast('Pick your external player in Player & Server Settings first.');
        void this.settingsModal.open(this.session, this.playerPrefs);
        return;
      }

      try {
        this.showToast(`Launching ${this.playerPrefs.externalPreset.toUpperCase()}…`);
        const plan = await requestPlaybackPlan(this.session, itemId, {
          startPositionTicks: opts?.startPositionTicks,
        });
        const startSec = Math.floor(plan.startPositionTicks / TICKS_PER_SECOND);
        const durSec = Math.floor(plan.runTimeTicks / TICKS_PER_SECOND);
        this.pendingExternalPlans.set(itemId, plan);
        await reportPlaybackStart(this.session, plan, plan.startPositionTicks);

        const res = await window.__onAirDesktop.launchExternalPlayer({
          itemId,
          title: plan.subtitle ? `${plan.title} — ${plan.subtitle}` : plan.title,
          streamUrl: plan.directRawStreamUrl,
          startPositionSeconds: startSec,
          durationSeconds: durSec,
          preset: this.playerPrefs.externalPreset,
          executablePath: this.playerPrefs.externalExecutablePath,
          subtitleUrls: plan.subtitleTracks
            .filter((s) => Boolean(s.vttUrl))
            .map((s) => ({ label: s.label, language: s.language, url: s.vttUrl! })),
        });

        if (!res.started) {
          this.pendingExternalPlans.delete(itemId);
          this.showToast(res.error || 'Could not launch external player.');
        }
      } catch (err) {
        this.showToast(err instanceof Error ? err.message : 'External launch failed.');
      }
      return;
    }

    await this.playerModal.play(this.session, itemId, {
      startPositionTicks: opts?.startPositionTicks,
    });
  }

  private async handleExternalPlaybackStopped(evt: ExternalPlaybackStoppedEvent): Promise<void> {
    if (!this.session) return;
    const plan = this.pendingExternalPlans.get(evt.itemId);
    this.pendingExternalPlans.delete(evt.itemId);

    if (plan && evt.ipcTracked) {
      const posTicks = Math.floor(Math.max(0, evt.positionSeconds) * TICKS_PER_SECOND);
      await reportPlaybackStopped(this.session, plan, posTicks);
      if (evt.completed) {
        try {
          await setItemPlayedStatus(this.session, evt.itemId, true);
        } catch {
          // Stopped report may already mark played depending on server threshold.
        }
      }
    }
    await this.refreshDayPlan(true);
  }

  private async signOut(): Promise<void> {
    this.unsubscribeExternalStop?.();
    this.session = null;
    this.latestDayPlan = null;
    installWindowApiClient(null);
    onAirApi.invalidateCaches();
    await this.persist();
    this.showLogin();
  }

  private showToast(message: string): void {
    if (!this.toastEl) {
      this.toastEl = el('div', 'onair-standalone-toast');
      this.toastEl.setAttribute('role', 'status');
      this.toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(this.toastEl);
    }
    this.toastEl.textContent = message;
    this.toastEl.classList.add('is-visible');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl?.classList.remove('is-visible');
    }, 3400);
  }
}

const root = document.getElementById('onair-standalone-root');
if (root) {
  const app = new OnAirStandaloneApp(root);
  void app.start();
}
