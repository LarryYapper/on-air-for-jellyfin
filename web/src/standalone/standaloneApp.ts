import '../styles/onair.css';
import './standalone.css';
import {
  buildBackdropUrl,
  onAirApi,
  registerStandaloneItemHandlers,
} from '../api/client';
import {
  preloadDayPlanArtwork,
  preloadMoviesPlanArtwork,
  preloadWeekPlanArtwork,
} from '../core/imagePreloader';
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
  clearPrefetchedPlaybackPlans,
  formatTimeClock,
  reportPlaybackStart,
  reportPlaybackStopped,
  requestPlaybackPlan,
  setItemPlayedStatus,
  TICKS_PER_SECOND,
} from './playback';
import { formatActivePlayerSummary } from './playerCatalog';
import { IntegratedPlayerModal } from './playerModal';
import { PlayerSetupWizard } from './setupWizard';
import {
  createServerProfileId,
  defaultPlayerPreferences,
  defaultSubtitleStyle,
  findServerProfile,
  loadPersistedState,
  removeServerProfile,
  savePersistedState,
  upsertServerProfile,
} from './storage';
import type {
  DesktopPlayerPreferences,
  DetectedExternalPlayer,
  DiscoveredJellyfinServer,
  ExternalPlaybackStoppedEvent,
  SavedServerProfile,
  ServerProfileRole,
  StandaloneSession,
  SubtitleStylePreferences,
} from './types';
import { checkForAppUpdate, type UpdateCheckResult } from './updater';

const PREVIEW_DISCOVERED_SERVERS: DiscoveredJellyfinServer[] = [
  {
    id: 'mock-lan-1',
    name: 'Home Theater Jellyfin',
    address: 'http://192.168.1.50:8096',
  },
];

const PREVIEW_DETECTED_PLAYERS: DetectedExternalPlayer[] = [
  {
    preset: 'potplayer',
    name: 'PotPlayer',
    executablePath: 'C:\\Program Files\\DAUM\\PotPlayer\\PotPlayerMini64.exe',
    supportsIpcSync: false,
    installed: true,
    category: 'player',
  },
  {
    preset: 'vlc',
    name: 'VLC Media Player',
    executablePath: 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe',
    supportsIpcSync: false,
    installed: true,
    category: 'player',
  },
];

class OnAirStandaloneApp {
  private readonly root: HTMLElement;
  private session: StandaloneSession | null = null;
  private servers: SavedServerProfile[] = [];
  private activeServerId: string | null = null;
  private playerPrefs: DesktopPlayerPreferences = defaultPlayerPreferences();
  private subtitleStyle: SubtitleStylePreferences = defaultSubtitleStyle();
  private playerSetupCompleted = false;
  private deviceId = '';
  private isPreviewMode = false;
  private latestDayPlan: DayPlanResponse | null = null;
  private latestUpdateInfo: UpdateCheckResult | null = null;
  private updateCheckScheduled = false;
  private stopLoginPolling: (() => void) | null = null;
  private unsubscribeExternalStop: (() => void) | null = null;
  private cleanupWorkspaceListeners: (() => void) | null = null;
  private pendingExternalPlans = new Map<string, Awaited<ReturnType<typeof requestPlaybackPlan>>>();

  private readonly playerModal: IntegratedPlayerModal;
  private readonly playerSetupWizard: PlayerSetupWizard;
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

    this.playerSetupWizard = new PlayerSetupWizard();

    this.playerModal = new IntegratedPlayerModal({
      onPlaybackEndedOrClosed: () => {
        void this.refreshDayPlan(true);
      },
      onSubtitleStyleChanged: (style) => {
        this.subtitleStyle = style;
        void this.persist();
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
        this.playerSetupCompleted = true;
        await this.persist();
        this.showToast(`Playback set to ${formatActivePlayerSummary(prefs)}`);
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
        this.syncActiveProfileSession(this.session);
        installWindowApiClient(this.session);
        clearPrefetchedPlaybackPlans();
        await this.persist();
        this.renderWorkspace();
        await this.refreshDayPlan(true);
      },
      onSwitchServerProfile: async (profileId) => {
        await this.switchToServerProfile(profileId);
      },
      onAddServerProfile: () => {
        this.showLogin({ allowCancel: Boolean(this.session), initialRole: 'remote' });
      },
      onRemoveServerProfile: async (profileId) => {
        await this.removeSavedServer(profileId);
      },
      onOpenPlayerWizard: () => {
        void this.openPlayerSetupWizard();
      },
      onSignOut: () => {
        void this.signOut();
      },
    });

    this.setupWizard = new SetupWizardModalController({
      onCompleted: (freshDayPlan) => {
        this.latestDayPlan = freshDayPlan;
        preloadDayPlanArtwork(freshDayPlan);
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
        preloadDayPlanArtwork(fresh);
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
      onOpenWaiting: () => {
        void this.plannerModal.open('waiting');
      },
      onWaitingShowRestored: async () => {
        await this.refreshDayPlan(true);
        this.showToast('Show restored to your weekly schedule.');
      },
    });
  }

  public async start(): Promise<void> {
    const bridge = initDesktopHostBridge();
    if (bridge?.onExternalPlaybackStopped) {
      this.unsubscribeExternalStop?.();
      this.unsubscribeExternalStop = bridge.onExternalPlaybackStopped((evt) => {
        void this.handleExternalPlaybackStopped(evt);
      });
    }

    registerStandaloneItemHandlers({
      onOpen: (itemId, item) => this.handleOpenItem(itemId, item),
      onPlay: (itemId, item) =>
        void this.startPlayback(itemId, {
          startPositionTicks:
            item && !item.isCompleted ? (item.playbackPositionTicks ?? undefined) : undefined,
        }),
    });

    const state = await loadPersistedState();
    this.deviceId = state.deviceId;
    this.playerPrefs = state.playerPrefs;
    this.subtitleStyle = state.subtitleStyle;
    this.playerSetupCompleted = state.playerSetupCompleted;
    this.servers = state.servers;
    this.activeServerId = state.activeServerId;
    this.playerModal.setSubtitleStyle(this.subtitleStyle);

    // Optional preview modes via ?preview=mock | ?preview=login | ?preview=wizard for offline UI inspection.
    const params = new URLSearchParams(window.location.search);
    const preview = params.get('preview');
    if (preview === 'login') {
      this.isPreviewMode = true;
      this.showLogin({ allowCancel: false });
      return;
    }
    if (preview === 'mock' || preview === 'wizard') {
      this.isPreviewMode = true;
      await this.bootMockPreview(preview === 'wizard');
      return;
    }

    if (!state.session) {
      this.showLogin({ allowCancel: false });
      return;
    }

    await this.connectAndEnter(state.session);
  }

  private async connectAndEnter(targetSession: StandaloneSession): Promise<void> {
    this.renderConnecting(targetSession);
    try {
      const resolved = await resolveBestServerUrl(
        targetSession.localUrl || (targetSession.connectionKind === 'local' ? targetSession.activeUrl : ''),
        targetSession.tailscaleUrl || (targetSession.connectionKind === 'tailscale' ? targetSession.activeUrl : ''),
      );
      this.session = {
        ...targetSession,
        activeUrl: resolved.activeUrl,
        connectionKind: resolved.kind,
        serverId: resolved.info.id || targetSession.serverId,
        serverName: resolved.info.serverName || targetSession.serverName,
      };
      this.syncActiveProfileSession(this.session);
      installWindowApiClient(this.session);
      clearPrefetchedPlaybackPlans();
      await this.persist();
      await this.enterWorkspace();
    } catch (err) {
      this.session = targetSession;
      this.renderOfflineFallback(err instanceof Error ? err.message : 'Unable to reach Jellyfin server.');
    }
  }

  private syncActiveProfileSession(session: StandaloneSession): void {
    const active = findServerProfile(this.servers, this.activeServerId);
    if (active) {
      this.servers = upsertServerProfile(this.servers, { ...active, session });
      return;
    }
    const role: ServerProfileRole = session.localUrl ? 'home' : 'remote';
    const created: SavedServerProfile = {
      id: createServerProfileId(session, role),
      label: session.serverName || (role === 'home' ? 'Home Server' : 'Remote Server'),
      role,
      session,
    };
    this.servers = upsertServerProfile(this.servers, created);
    this.activeServerId = created.id;
  }

  private async bootMockPreview(openWizard = false): Promise<void> {
    const { installMockJellyfinEnvironment } = await import('../preview/mockServer');
    installMockJellyfinEnvironment();
    const homeSession: StandaloneSession = {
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
    const remoteSession: StandaloneSession = {
      localUrl: '',
      tailscaleUrl: 'https://jellyfin.example.net',
      activeUrl: 'https://jellyfin.example.net',
      connectionKind: 'tailscale',
      serverId: 'mock-server-2',
      serverName: 'Remote Cloud Jellyfin',
      userId: 'mock-user-2',
      username: 'Filip',
      accessToken: 'mock-token-2',
      deviceId: this.deviceId,
    };
    this.servers = [
      { id: 'home-mock', label: 'Home Server', role: 'home', session: homeSession },
      { id: 'remote-mock', label: 'Remote Server', role: 'remote', session: remoteSession },
    ];
    this.activeServerId = 'home-mock';
    this.session = homeSession;
    await this.enterWorkspace();
    if (openWizard) {
      await this.openPlayerSetupWizard();
    }
  }

  private async persist(): Promise<void> {
    await savePersistedState({
      session: this.session,
      activeServerId: this.activeServerId,
      servers: this.servers,
      playerPrefs: this.playerPrefs,
      subtitleStyle: this.subtitleStyle,
      playerSetupCompleted: this.playerSetupCompleted,
      deviceId: this.deviceId,
    });
  }

  private async openPlayerSetupWizard(): Promise<void> {
    await this.playerSetupWizard.open({
      currentPrefs: this.playerPrefs,
      detectedPlayersOverride: this.isPreviewMode ? PREVIEW_DETECTED_PLAYERS : undefined,
      forceNativeMode: this.isPreviewMode || undefined,
      onComplete: async (prefs) => {
        this.playerPrefs = prefs;
        this.playerSetupCompleted = true;
        await this.persist();
        this.renderWorkspace();
        this.showToast(`Player ready: ${formatActivePlayerSummary(prefs)}`);
      },
      onSkip: async () => {
        this.playerSetupCompleted = true;
        await this.persist();
      },
    });
  }

  private showLogin(opts?: { allowCancel?: boolean; initialRole?: ServerProfileRole }): void {
    this.cleanupWorkspaceListeners?.();
    this.cleanupWorkspaceListeners = null;
    this.stopLoginPolling?.();
    document.title = opts?.allowCancel ? 'Add Server | On Air' : 'Sign In | On Air';

    this.stopLoginPolling = renderLoginView(this.root, {
      deviceId: this.deviceId,
      initialLocalUrl: opts?.allowCancel ? '' : (this.session?.localUrl ?? ''),
      initialTailscaleUrl: opts?.allowCancel ? '' : (this.session?.tailscaleUrl ?? ''),
      initialRole: opts?.initialRole ?? 'home',
      savedServers: this.servers,
      allowCancel: Boolean(opts?.allowCancel && this.session),
      discoverServersOverride: this.isPreviewMode
        ? async () => PREVIEW_DISCOVERED_SERVERS
        : undefined,
      onCancel: () => {
        if (this.session) {
          this.renderWorkspace();
        }
      },
      onSelectSavedServer: (profileId) => {
        void this.switchToServerProfile(profileId);
      },
      onAuthenticated: ({ session, role, label }) => {
        this.stopLoginPolling?.();
        this.stopLoginPolling = null;

        const profile: SavedServerProfile = {
          id: createServerProfileId(session, role),
          label,
          role,
          session,
        };
        this.servers = upsertServerProfile(this.servers, profile);
        const saved =
          this.servers.find(
            (s) =>
              s.id === profile.id ||
              (s.role === role &&
                s.session.serverId === session.serverId &&
                s.session.userId === session.userId),
          ) ?? profile;
        this.activeServerId = saved.id;
        this.session = session;
        this.latestDayPlan = null;
        installWindowApiClient(session);
        onAirApi.invalidateCaches();
        clearPrefetchedPlaybackPlans();
        void this.persist().then(() => this.enterWorkspace());
      },
    });
  }

  private async switchToServerProfile(profileId: string): Promise<void> {
    const profile = findServerProfile(this.servers, profileId);
    if (!profile) return;
    this.activeServerId = profile.id;
    this.latestDayPlan = null;
    onAirApi.invalidateCaches();
    clearPrefetchedPlaybackPlans();
    await this.connectAndEnter(profile.session);
    this.showToast(`Switched to ${profile.label}`);
  }

  private async removeSavedServer(profileId: string): Promise<void> {
    const wasActive = this.activeServerId === profileId;
    this.servers = removeServerProfile(this.servers, profileId);
    if (this.servers.length === 0) {
      await this.signOut();
      return;
    }
    if (wasActive) {
      const next = this.servers[0];
      await this.switchToServerProfile(next.id);
      return;
    }
    await this.persist();
    this.renderWorkspace();
    this.showToast('Server profile removed.');
  }

  private renderConnecting(session: StandaloneSession): void {
    this.cleanupWorkspaceListeners?.();
    this.cleanupWorkspaceListeners = null;
    this.root.replaceChildren();
    const box = el('main', 'onair-standalone-status-screen');
    const brand = el('div', 'onair-login-title');
    brand.append(el('span', 'onair-lamp'), el('span', 'onair-home-title-text', 'On Air'));
    box.append(
      brand,
      el(
        'p',
        'onair-login-sub',
        `Connecting to ${session.serverName || 'Jellyfin'} (checking Home LAN → Remote)…`,
      ),
    );
    this.root.appendChild(box);
  }

  private renderOfflineFallback(reason: string): void {
    this.cleanupWorkspaceListeners?.();
    this.cleanupWorkspaceListeners = null;
    this.root.replaceChildren();
    const box = el('main', 'onair-standalone-status-screen');
    const brand = el('div', 'onair-login-title');
    brand.append(el('span', 'onair-lamp'), el('span', 'onair-home-title-text', 'On Air'));
    const actions = el('div', 'onair-desk-inline-actions');

    const retryBtn = el('button', 'onair-btn-primary', 'Retry Connection');
    retryBtn.type = 'button';
    retryBtn.addEventListener('click', () => {
      if (this.session) {
        void this.connectAndEnter(this.session);
      } else {
        void this.start();
      }
    });

    const otherServer = this.servers.find((s) => s.id !== this.activeServerId);
    if (otherServer) {
      const switchBtn = el('button', 'onair-btn-quiet', `Switch to ${otherServer.label}`);
      switchBtn.type = 'button';
      switchBtn.addEventListener('click', () => void this.switchToServerProfile(otherServer.id));
      actions.appendChild(switchBtn);
    }

    const signInBtn = el('button', 'onair-btn-quiet', 'Change Server / Sign In');
    signInBtn.type = 'button';
    signInBtn.addEventListener('click', () => this.showLogin({ allowCancel: false }));
    actions.append(retryBtn, signInBtn);

    box.append(brand, el('p', 'onair-login-sub', reason), actions);
    this.root.appendChild(box);
  }

  private async enterWorkspace(): Promise<void> {
    document.title = 'On Air — Watch Planner';
    this.renderWorkspace();
    await this.refreshDayPlan(true);

    // Show the Windows Player Setup Wizard once after first sign-in (focused on reliable external players).
    if (!this.playerSetupCompleted && !this.isPreviewMode) {
      window.setTimeout(() => {
        if (!this.playerSetupCompleted && this.session) {
          void this.openPlayerSetupWizard();
        }
      }, 220);
    }

    // Background prefetch WeekPlan & MoviesPlan + preload all artwork into browser cache so tab/modal switches are instant.
    window.setTimeout(() => {
      void onAirApi
        .getWeekPlan()
        .then((weekPlan) => preloadWeekPlanArtwork(weekPlan))
        .catch(() => {});
      void onAirApi
        .getMoviesPlan()
        .then((moviesPlan) => preloadMoviesPlanArtwork(moviesPlan))
        .catch(() => {});
    }, 300);

    // Silent background check for newer GitHub Releases once per session.
    if (!this.updateCheckScheduled && !this.isPreviewMode) {
      this.updateCheckScheduled = true;
      window.setTimeout(() => {
        void checkForAppUpdate()
          .then((info) => {
            this.latestUpdateInfo = info;
            if (info.hasUpdate && this.session) {
              this.renderWorkspace();
            }
          })
          .catch(() => {
            // Silent when offline or rate-limited.
          });
      }, 1400);
    }
  }

  private async refreshDayPlan(force = false): Promise<void> {
    if (!this.session) return;
    if (force) {
      onAirApi.invalidateCaches();
    }
    try {
      const plan = await onAirApi.getDayPlan();
      this.latestDayPlan = plan;
      preloadDayPlanArtwork(plan);
      this.renderWorkspace();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load watch plan.';
      if (msg.includes('HTTP 401')) {
        this.showToast('Session expired — please sign in again.');
        this.showLogin({ allowCancel: false });
        return;
      }
      this.showToast(msg);
    }
  }

  private openSettings(focusSection?: 'playback' | 'servers' | 'updates'): void {
    if (!this.session) return;
    void this.settingsModal.open({
      session: this.session,
      servers: this.servers,
      activeServerId: this.activeServerId,
      currentPrefs: this.playerPrefs,
      detectedPlayersOverride: this.isPreviewMode ? PREVIEW_DETECTED_PLAYERS : undefined,
      forceNativeMode: this.isPreviewMode || undefined,
      cachedUpdateInfo: this.latestUpdateInfo,
      focusSection,
    });
  }

  private renderWorkspace(): void {
    if (!this.session) return;
    this.cleanupWorkspaceListeners?.();
    this.cleanupWorkspaceListeners = null;
    this.root.replaceChildren();

    const activeProfile = findServerProfile(this.servers, this.activeServerId);
    const activeLabel =
      activeProfile?.label ||
      this.session.serverName ||
      (this.session.connectionKind === 'local' ? 'Home Server' : 'Remote Server');

    const shell = el('div', 'onair-desktop-shell');

    // Top navigation chrome
    const header = el('header', 'onair-desktop-topbar');

    const leftBrand = el('div', 'onair-desktop-brand-group');
    const brandTitle = el('h1', 'onair-desktop-brand');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    brandTitle.append(lamp, el('span', 'onair-home-title-text', 'On Air'));

    // Quick Server Switcher pill + popover menu
    const switcherWrap = el('div', 'onair-server-switcher-wrap');
    const switcherBtn = el('button', `onair-conn-pill is-${this.session.connectionKind}`);
    switcherBtn.type = 'button';
    switcherBtn.setAttribute('aria-expanded', 'false');
    switcherBtn.title = `${activeLabel} · ${this.session.activeUrl} (Click to switch servers)`;
    const routeTag = this.session.connectionKind === 'local' ? 'Local LAN' : 'Remote';
    switcherBtn.append(
      el('span', 'onair-conn-pill-name', activeLabel),
      el('span', 'onair-conn-pill-route', routeTag),
      el('span', 'onair-conn-pill-caret', '▾'),
    );

    const switcherMenu = el('div', 'onair-server-switcher-popover');
    switcherMenu.hidden = true;
    switcherMenu.setAttribute('role', 'region');
    switcherMenu.setAttribute('aria-label', 'Switch Jellyfin server');

    switcherMenu.appendChild(el('div', 'onair-switcher-heading', 'Servers'));

    for (const srv of this.servers) {
      const isCur = srv.id === this.activeServerId;
      const item = el('button', `onair-switcher-item${isCur ? ' is-active' : ''}`);
      item.type = 'button';
      const dot = el('span', `onair-server-dot is-${srv.role}`);
      dot.setAttribute('aria-hidden', 'true');

      const info = el('span', 'onair-switcher-item-info');
      info.append(
        el('span', 'onair-switcher-item-label', srv.label),
        el('span', 'onair-switcher-item-sub', `${srv.session.username} · ${srv.session.activeUrl}`),
      );

      item.append(dot, info);
      if (isCur) {
        item.appendChild(el('span', 'onair-switcher-check', '✓'));
      }
      item.addEventListener('click', () => {
        closeSwitcher();
        if (!isCur) {
          void this.switchToServerProfile(srv.id);
        }
      });
      switcherMenu.appendChild(item);
    }

    const divider = document.createElement('hr');
    divider.className = 'onair-switcher-divider';
    divider.setAttribute('aria-hidden', 'true');
    switcherMenu.appendChild(divider);

    const addBtn = el('button', 'onair-switcher-action', '+ Add Server (Home / Remote)');
    addBtn.type = 'button';
    addBtn.addEventListener('click', () => {
      closeSwitcher();
      this.showLogin({ allowCancel: true, initialRole: 'remote' });
    });

    const manageBtn = el('button', 'onair-switcher-action', 'Manage Server URLs…');
    manageBtn.type = 'button';
    manageBtn.addEventListener('click', () => {
      closeSwitcher();
      this.openSettings('servers');
    });

    switcherMenu.append(addBtn, manageBtn);
    switcherWrap.append(switcherBtn, switcherMenu);

    const closeSwitcher = () => {
      switcherMenu.hidden = true;
      switcherMenu.classList.remove('is-open');
      switcherBtn.setAttribute('aria-expanded', 'false');
    };

    switcherBtn.addEventListener('click', () => {
      const willOpen = switcherMenu.hidden;
      if (willOpen) {
        switcherMenu.hidden = false;
        switcherMenu.classList.add('is-open');
        switcherBtn.setAttribute('aria-expanded', 'true');
      } else {
        closeSwitcher();
      }
    });

    const onDocPointer = (e: PointerEvent) => {
      if (switcherMenu.hidden) return;
      const target = e.target as Node | null;
      if (target && switcherWrap.contains(target)) return;
      closeSwitcher();
    };
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !switcherMenu.hidden) {
        closeSwitcher();
        switcherBtn.focus();
      }
    };
    document.addEventListener('pointerdown', onDocPointer);
    document.addEventListener('keydown', onDocKey);
    this.cleanupWorkspaceListeners = () => {
      document.removeEventListener('pointerdown', onDocPointer);
      document.removeEventListener('keydown', onDocKey);
    };

    leftBrand.append(brandTitle, switcherWrap);

    const nav = el('nav', 'onair-desktop-nav');
    nav.setAttribute('aria-label', 'Primary');

    // Subtle Update available pill when a newer GitHub release is detected
    if (this.latestUpdateInfo?.hasUpdate) {
      const updatePill = el(
        'button',
        'onair-update-pill',
        `Update v${this.latestUpdateInfo.latestVersion}`,
      );
      updatePill.type = 'button';
      updatePill.title = `On Air v${this.latestUpdateInfo.latestVersion} is available — click to download & install`;
      updatePill.addEventListener('click', () => this.openSettings('updates'));
      nav.appendChild(updatePill);
    }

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
    settingsBtn.title = 'Player, Servers & Updates';
    settingsBtn.addEventListener('click', () => this.openSettings());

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

    const externalLabel =
      this.playerPrefs.externalPreset === 'jmp' ||
      this.playerPrefs.externalPreset === 'jellyfin-media-player'
        ? 'Jellyfin Media Player'
        : this.playerPrefs.externalPreset.toUpperCase();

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
            ? `Watch in ${externalLabel}`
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
        this.showToast('Pick your external player in Settings first.');
        this.openSettings('playback');
        return;
      }

      try {
        const extLabel =
          this.playerPrefs.externalPreset === 'jmp' ||
          this.playerPrefs.externalPreset === 'jellyfin-media-player'
            ? 'Jellyfin Media Player'
            : this.playerPrefs.externalPreset.toUpperCase();
        this.showToast(`Launching ${extLabel}…`);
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
      subtitleStyle: this.subtitleStyle,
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
    if (this.activeServerId) {
      this.servers = removeServerProfile(this.servers, this.activeServerId);
    }
    this.activeServerId = null;
    this.session = null;
    this.latestDayPlan = null;
    installWindowApiClient(null);
    onAirApi.invalidateCaches();
    clearPrefetchedPlaybackPlans();
    await this.persist();
    this.showLogin({ allowCancel: false });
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
