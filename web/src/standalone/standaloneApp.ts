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
import {
  DAY_PART_LABEL,
  formatDuration,
  getActiveDayPart,
  getLocalDateString,
  getLocalHour,
} from '../core/time';
import type { DayPlanItem, DayPlanResponse } from '../core/types';
import { dayPartIcon, el, ICONS } from '../ui/dom';
import { HomeSectionController } from '../ui/homeSection';
import { MovieModalController } from '../ui/movieModal';
import { PlannerModalController } from '../ui/plannerModal';
import { SetupWizardModalController } from '../ui/setupWizardModal';
import { createUserAvatarElement } from './avatar';
import {
  fetchUserProfileInfo,
  installWindowApiClient,
  MIN_REQUIRED_SERVER_PLUGIN_VERSION,
  probeServerInfo,
  resolveBestServerUrl,
} from './connection';
import { initDesktopHostBridge } from './desktopBridge';
import { DesktopSettingsModal } from './desktopSettingsModal';
import { ItemDetailModal } from './itemDetailModal';
import { renderLoginView } from './loginView';
import {
  applyOptimisticWatchedToggle,
  clearPrefetchedPlaybackPlans,
  formatTimeClock,
  reportPlaybackStart,
  reportPlaybackStopped,
  requestPlaybackPlan,
  setItemPlayedStatus,
  TICKS_PER_SECOND,
  type ResolvedPlaybackPlan,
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
  PublicJellyfinUser,
  SavedServerProfile,
  ServerProfileRole,
  StandaloneSession,
  SubtitleStylePreferences,
} from './types';
import {
  checkForAppUpdate,
  needsServerPluginUpdate,
  type UpdateCheckResult,
} from './updater';

function makePreviewAvatarUri(bgHex: string, accentHex: string, initials: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bgHex}"/><stop offset="100%" stop-color="${accentHex}"/></linearGradient></defs><rect width="80" height="80" rx="40" fill="url(#g)"/><text x="40" y="49" text-anchor="middle" fill="#f4f0e6" font-family="Segoe UI,system-ui,sans-serif" font-size="30" font-weight="700">${initials}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const PREVIEW_AVATAR_FILIP = makePreviewAvatarUri('#c94a38', '#6b221a', 'F');
const PREVIEW_AVATAR_ALEX = makePreviewAvatarUri('#3e7b63', '#1c4033', 'A');
const PREVIEW_AVATAR_MAYA = makePreviewAvatarUri('#4b669c', '#223152', 'M');

const PREVIEW_DISCOVERED_SERVERS: DiscoveredJellyfinServer[] = [
  {
    id: 'mock-lan-1',
    name: 'Home Theater Jellyfin',
    address: 'http://192.168.1.50:8096',
  },
];

const PREVIEW_PUBLIC_USERS: PublicJellyfinUser[] = [
  { id: 'mock-user-1', name: 'Filip', primaryImageTag: PREVIEW_AVATAR_FILIP, hasPassword: true },
  { id: 'mock-user-2', name: 'Alex', primaryImageTag: PREVIEW_AVATAR_ALEX, hasPassword: true },
  { id: 'mock-user-3', name: 'Maya', primaryImageTag: PREVIEW_AVATAR_MAYA, hasPassword: false },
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

const PREVIEW_PLAYER_PLAN: ResolvedPlaybackPlan = {
  itemId: 'mock-ep-1',
  mediaSourceId: 'mock-ms-1',
  playSessionId: 'mock-ps-1',
  title: 'Severance',
  subtitle: 'S02E04 · Woe’s Hollow',
  overview: '',
  playMethod: 'DirectPlay',
  isHls: false,
  streamUrl: '',
  directRawStreamUrl: '',
  startPositionTicks: 11_400_000_000,
  runTimeTicks: 31_800_000_000,
  audioTracks: [
    { index: 1, label: 'English 5.1', language: 'eng', codec: 'eac3', isDefault: true, isExternal: false },
    { index: 2, label: 'Czech Stereo', language: 'ces', codec: 'aac', isDefault: false, isExternal: false },
  ],
  subtitleTracks: [
    { index: 3, label: 'English (SDH)', language: 'eng', codec: 'subrip', isDefault: true, isExternal: false, vttUrl: 'about:blank' },
    { index: 4, label: 'Czech', language: 'ces', codec: 'subrip', isDefault: false, isExternal: false, vttUrl: 'about:blank' },
  ],
  selectedAudioIndex: 1,
  selectedSubtitleIndex: 3,
  backdropUrl: null,
  posterUrl: null,
  isPlayed: false,
};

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
  private lastFetchedLocalDate: string | null = null;
  private lastFetchedAt = 0;
  private refreshInFlight = false;
  private latestUpdateInfo: UpdateCheckResult | null = null;
  private serverPluginVersion: string | null = null;
  private updateBannerDismissed = false;
  private pluginMismatchDismissed = false;
  private updateCheckScheduled = false;
  private lastLocalReprobeAt = 0;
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
  private refreshBtnEl: HTMLButtonElement | null = null;

  constructor(root: HTMLElement) {
    this.root = root;

    this.playerSetupWizard = new PlayerSetupWizard();

    this.playerModal = new IntegratedPlayerModal({
      onPlaybackEndedOrClosed: (info) => {
        if (info?.completed && this.latestDayPlan) {
          // 0ms instant visual watched state while backend playback-stopped + refresh settle asynchronously.
          this.latestDayPlan = applyOptimisticWatchedToggle(this.latestDayPlan, info.itemId, true);
          this.renderWorkspace();
        }
        const finalize = () => void this.refreshDayPlan(true);
        if (info?.syncPromise) {
          void info.syncPromise.finally(finalize);
        } else {
          finalize();
        }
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
      onToggleWatched: (item, nextPlayed) => {
        void this.handleOptimisticWatchedToggle(item, nextPlayed, true);
      },
    });

    this.settingsModal = new DesktopSettingsModal({
      onSavePlayerPrefs: async (prefs) => {
        this.playerPrefs = prefs;
        this.playerSetupCompleted = true;
        await this.persist();
        this.showToast(`Playback set to ${formatActivePlayerSummary(prefs)}`);
      },
      onSaveLanguagePrefs: async (preferredAudioLanguage, preferredSubtitleLanguage) => {
        const currentPrefs = this.latestDayPlan?.preferences;
        if (!currentPrefs) return;
        const nextPrefs = {
          ...currentPrefs,
          preferredAudioLanguage,
          preferredSubtitleLanguage,
        };
        if (this.latestDayPlan) {
          this.latestDayPlan = { ...this.latestDayPlan, preferences: nextPrefs };
        }
        try {
          const saved = await onAirApi.updatePreferences(nextPrefs);
          if (this.latestDayPlan) {
            this.latestDayPlan = { ...this.latestDayPlan, preferences: saved };
          }
        } catch {
          // Keep optimistic local preference if offline
        }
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
        this.showLogin({
          allowCancel: Boolean(this.session),
          initialRole: 'remote',
          mode: 'addServer',
        });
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
      onToggleItemWatched: (item, nextCompleted) => {
        return this.handleOptimisticWatchedToggle(item, nextCompleted, false);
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

    // Optional preview modes via ?preview=mock | ?preview=login | ?preview=wizard | ?preview=player
    const params = new URLSearchParams(window.location.search);
    const preview = params.get('preview');
    if (preview === 'login') {
      this.isPreviewMode = true;
      this.showLogin({
        allowCancel: false,
        initialLocalUrl: 'http://192.168.1.50:8096',
        mode: 'signIn',
      });
      return;
    }
    if (preview === 'mock' || preview === 'wizard' || preview === 'player') {
      this.isPreviewMode = true;
      await this.bootMockPreview(preview);
      return;
    }

    if (!state.session) {
      this.showLogin({ allowCancel: false, mode: 'signIn' });
      return;
    }

    await this.connectAndEnter(state.session);
  }

  private async handleOptimisticWatchedToggle(
    item: DayPlanItem,
    nextPlayed: boolean,
    reRenderImmediately: boolean,
  ): Promise<void> {
    if (!this.session) return;
    const prevPlan = this.latestDayPlan;

    if (this.latestDayPlan) {
      this.latestDayPlan = applyOptimisticWatchedToggle(
        this.latestDayPlan,
        item.itemId,
        nextPlayed,
      );
      if (reRenderImmediately) {
        this.renderWorkspace();
      } else {
        // Also keep the desktop Up Next hero banner in sync in 0ms!
        this.renderWorkspace();
      }
    }

    this.showToast(
      nextPlayed ? `Marked "${item.title}" as watched` : `Marked "${item.title}" as unwatched`,
    );

    if (this.isPreviewMode) {
      return;
    }

    try {
      await setItemPlayedStatus(this.session, item.itemId, nextPlayed);
      // Quietly refresh DayPlan in background so Next Up episode advances cleanly.
      void this.refreshDayPlan(true);
    } catch (err) {
      if (prevPlan) {
        this.latestDayPlan = prevPlan;
        this.renderWorkspace();
      }
      this.showToast(err instanceof Error ? err.message : 'Could not update watched status.');
      throw err;
    }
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
      this.servers = upsertServerProfile(this.servers, {
        ...active,
        primaryImageTag: session.primaryImageTag ?? active.primaryImageTag ?? null,
        session,
      });
      return;
    }
    const role: ServerProfileRole = session.localUrl ? 'home' : 'remote';
    const created: SavedServerProfile = {
      id: createServerProfileId(session, role),
      label: session.serverName || (role === 'home' ? 'Home Server' : 'Remote Server'),
      role,
      primaryImageTag: session.primaryImageTag ?? null,
      session,
    };
    this.servers = upsertServerProfile(this.servers, created);
    this.activeServerId = created.id;
  }

  private async syncUserAvatarInBackground(): Promise<void> {
    if (!this.session || this.isPreviewMode) return;
    const targetSession = this.session;
    try {
      const info = await fetchUserProfileInfo(
        targetSession.activeUrl,
        targetSession.userId,
        targetSession.accessToken,
        targetSession.deviceId,
      );
      if (
        !this.session ||
        this.session.userId !== targetSession.userId ||
        this.session.serverId !== targetSession.serverId
      ) {
        return;
      }

      const nextName = info.name || this.session.username;
      const nextTag = info.primaryImageTag ?? null;
      if (nextName !== this.session.username || nextTag !== (this.session.primaryImageTag ?? null)) {
        this.session = {
          ...this.session,
          username: nextName,
          primaryImageTag: nextTag,
        };
        this.syncActiveProfileSession(this.session);
        await this.persist();
        this.renderWorkspace();
      }
    } catch {
      // Non-fatal: fallback initials avatar remains clean.
    }
  }

  private async bootMockPreview(mode: 'mock' | 'wizard' | 'player'): Promise<void> {
    const { installMockJellyfinEnvironment } = await import('../preview/mockServer');
    installMockJellyfinEnvironment();
    const filipHome: StandaloneSession = {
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
      primaryImageTag: PREVIEW_AVATAR_FILIP,
    };
    const alexHome: StandaloneSession = {
      ...filipHome,
      userId: 'mock-user-2',
      username: 'Alex',
      accessToken: 'mock-token-alex',
      primaryImageTag: PREVIEW_AVATAR_ALEX,
    };
    const remoteSession: StandaloneSession = {
      localUrl: '',
      tailscaleUrl: 'https://jellyfin.example.net',
      activeUrl: 'https://jellyfin.example.net',
      connectionKind: 'tailscale',
      serverId: 'mock-server-2',
      serverName: 'Remote Cloud Jellyfin',
      userId: 'mock-user-3',
      username: 'Maya',
      accessToken: 'mock-token-2',
      deviceId: this.deviceId,
      primaryImageTag: PREVIEW_AVATAR_MAYA,
    };
    this.servers = [
      {
        id: 'mock-server-1:mock-user-1',
        label: 'Home Server',
        role: 'home',
        primaryImageTag: PREVIEW_AVATAR_FILIP,
        session: filipHome,
      },
      {
        id: 'mock-server-1:mock-user-2',
        label: 'Home Server',
        role: 'home',
        primaryImageTag: PREVIEW_AVATAR_ALEX,
        session: alexHome,
      },
      {
        id: 'mock-server-2:mock-user-3',
        label: 'Remote Server',
        role: 'remote',
        primaryImageTag: PREVIEW_AVATAR_MAYA,
        session: remoteSession,
      },
    ];
    this.activeServerId = 'mock-server-1:mock-user-1';
    this.session = filipHome;
    await this.enterWorkspace();
    if (mode === 'wizard') {
      await this.openPlayerSetupWizard();
    } else if (mode === 'player') {
      await this.playerModal.play(filipHome, PREVIEW_PLAYER_PLAN.itemId, {
        subtitleStyle: this.subtitleStyle,
        mockPlan: PREVIEW_PLAYER_PLAN,
        previewCornerStatus: 'Loading subtitles…',
      });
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

  private showLogin(opts?: {
    allowCancel?: boolean;
    initialRole?: ServerProfileRole;
    initialLocalUrl?: string;
    initialTailscaleUrl?: string;
    initialLabel?: string;
    mode?: 'signIn' | 'addUser' | 'addServer';
  }): void {
    this.cleanupWorkspaceListeners?.();
    this.cleanupWorkspaceListeners = null;
    this.stopLoginPolling?.();

    const mode = opts?.mode ?? (opts?.allowCancel ? 'addServer' : 'signIn');
    document.title =
      mode === 'addUser'
        ? 'Switch / Add User | On Air'
        : mode === 'addServer'
          ? 'Add Server | On Air'
          : 'Sign In | On Air';

    const activeProfile = findServerProfile(this.servers, this.activeServerId);
    const prefillLocal =
      opts?.initialLocalUrl !== undefined
        ? opts.initialLocalUrl
        : mode === 'addUser'
          ? (this.session?.localUrl ?? '')
          : mode === 'addServer'
            ? ''
            : (this.session?.localUrl ?? '');
    const prefillRemote =
      opts?.initialTailscaleUrl !== undefined
        ? opts.initialTailscaleUrl
        : mode === 'addUser'
          ? (this.session?.tailscaleUrl ?? '')
          : mode === 'addServer'
            ? ''
            : (this.session?.tailscaleUrl ?? '');

    this.stopLoginPolling = renderLoginView(this.root, {
      deviceId: this.deviceId,
      initialLocalUrl: prefillLocal,
      initialTailscaleUrl: prefillRemote,
      initialRole: opts?.initialRole ?? (mode === 'addUser' ? (activeProfile?.role ?? 'home') : 'home'),
      initialLabel: opts?.initialLabel ?? (mode === 'addUser' ? activeProfile?.label : undefined),
      mode,
      savedServers: this.servers,
      allowCancel: Boolean(opts?.allowCancel && this.session),
      discoverServersOverride: this.isPreviewMode
        ? async () => PREVIEW_DISCOVERED_SERVERS
        : undefined,
      fetchPublicUsersOverride: this.isPreviewMode
        ? async () => PREVIEW_PUBLIC_USERS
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
          primaryImageTag: session.primaryImageTag ?? null,
          session,
        };
        this.servers = upsertServerProfile(this.servers, profile);
        const saved =
          this.servers.find(
            (s) =>
              s.id === profile.id ||
              (Boolean(s.session.serverId) &&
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

    if (this.isPreviewMode) {
      this.session = profile.session;
      await this.enterWorkspace();
      this.showToast(`Switched to ${profile.session.username} (${profile.label})`);
      return;
    }

    await this.connectAndEnter(profile.session);
    this.showToast(`Switched to ${profile.session.username} (${profile.label})`);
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
    this.showToast('Profile removed.');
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
        `Connecting as ${session.username} to ${session.serverName || 'Jellyfin'} (checking Home LAN → Remote)…`,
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
      const switchBtn = el(
        'button',
        'onair-btn-quiet',
        `Switch to ${otherServer.session.username} (${otherServer.label})`,
      );
      switchBtn.type = 'button';
      switchBtn.addEventListener('click', () => void this.switchToServerProfile(otherServer.id));
      actions.appendChild(switchBtn);
    }

    const signInBtn = el('button', 'onair-btn-quiet', 'Change Server / Sign In');
    signInBtn.type = 'button';
    signInBtn.addEventListener('click', () => this.showLogin({ allowCancel: false, mode: 'signIn' }));
    actions.append(retryBtn, signInBtn);

    box.append(brand, el('p', 'onair-login-sub', reason), actions);
    this.root.appendChild(box);
  }

  private async enterWorkspace(): Promise<void> {
    document.title = 'On Air — Watch Planner';
    this.renderWorkspace();
    await this.refreshDayPlan(true);

    // Sync active Jellyfin user's profile picture in background.
    void this.syncUserAvatarInBackground();

    // Show the Windows Player Setup Wizard once after first sign-in.
    if (!this.playerSetupCompleted && !this.isPreviewMode) {
      window.setTimeout(() => {
        if (!this.playerSetupCompleted && this.session) {
          void this.openPlayerSetupWizard();
        }
      }, 220);
    }

    // Background prefetch WeekPlan & MoviesPlan + preload artwork gently.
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

    // Silent background check for newer GitHub Releases + Jellyfin server plugin version once per session.
    if (!this.updateCheckScheduled && !this.isPreviewMode) {
      this.updateCheckScheduled = true;
      window.setTimeout(() => {
        void onAirApi
          .getStatus()
          .then((st) => {
            if (st?.version) {
              this.serverPluginVersion = st.version;
              if (
                this.session &&
                needsServerPluginUpdate(MIN_REQUIRED_SERVER_PLUGIN_VERSION, st.version)
              ) {
                this.renderWorkspace();
              }
            }
          })
          .catch(() => {});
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

  private async reprobeLocalLanIfRemote(manual = false): Promise<boolean> {
    if (!this.session || this.isPreviewMode) return false;
    const localUrl = this.session.localUrl?.trim();
    if (!localUrl || this.session.connectionKind === 'local') return false;

    const now = Date.now();
    if (!manual && now - this.lastLocalReprobeAt < 30_000) {
      return false;
    }
    this.lastLocalReprobeAt = now;

    const probe = await probeServerInfo(localUrl, manual ? 2200 : 1500);
    if (!probe.ok || !this.session || this.session.localUrl?.trim() !== localUrl) {
      if (manual) {
        this.showToast('Home Local LAN server is not reachable on this network.');
      }
      return false;
    }

    this.session = {
      ...this.session,
      activeUrl: probe.url,
      connectionKind: 'local',
      serverId: probe.info.id || this.session.serverId,
      serverName: probe.info.serverName || this.session.serverName,
    };
    this.syncActiveProfileSession(this.session);
    installWindowApiClient(this.session);
    clearPrefetchedPlaybackPlans();
    await this.persist();
    this.renderWorkspace();
    this.showToast(`Switched to Local LAN (${probe.info.serverName})`);
    return true;
  }

  private hasOpenModal(): boolean {
    return Boolean(document.querySelector('dialog.onair-modal[open], .onair-player-backdrop'));
  }

  private checkForDayRolloverOrStaleRefresh(trigger: 'focus' | 'visible' | 'timer'): void {
    if (!this.session) return;
    const todayStr = getLocalDateString();
    const dateChanged = Boolean(this.lastFetchedLocalDate && todayStr !== this.lastFetchedLocalDate);
    const dayPartChanged = Boolean(
      this.latestDayPlan &&
        getActiveDayPart(getLocalHour(), this.latestDayPlan.preferences.timeWindows) !==
          this.latestDayPlan.activeDayPart,
    );

    if (dateChanged) {
      this.homeSection.resetToToday();
      void this.refreshDayPlan(true).then(() => {
        if (!this.session) return;
        void onAirApi
          .getWeekPlan()
          .then((weekPlan) => preloadWeekPlanArtwork(weekPlan))
          .catch(() => {});
        void onAirApi
          .getMoviesPlan()
          .then((moviesPlan) => preloadMoviesPlanArtwork(moviesPlan))
          .catch(() => {});
      });
      return;
    }

    if (this.hasOpenModal()) return;

    if (trigger !== 'timer') {
      if (dayPartChanged || Date.now() - this.lastFetchedAt > 60_000) {
        void this.refreshDayPlan(true);
      }
    } else if (dayPartChanged) {
      void this.refreshDayPlan(true);
    }
  }

  private syncRefreshButtonUi(): void {
    const btn = this.refreshBtnEl;
    if (!btn) return;
    btn.classList.toggle('is-refreshing', this.refreshInFlight);
    btn.disabled = this.refreshInFlight;
    btn.setAttribute('aria-busy', String(this.refreshInFlight));
  }

  private async refreshDayPlan(force = false, opts?: { userInitiated?: boolean }): Promise<void> {
    if (!this.session) return;
    if (this.refreshInFlight && !force) return;
    this.refreshInFlight = true;
    this.syncRefreshButtonUi();
    if (force) {
      await this.reprobeLocalLanIfRemote(false);
      onAirApi.invalidateCaches();
    }
    try {
      const shouldCheckPluginVersion =
        force ||
        !this.serverPluginVersion ||
        needsServerPluginUpdate(MIN_REQUIRED_SERVER_PLUGIN_VERSION, this.serverPluginVersion);
      const [plan, status] = await Promise.all([
        onAirApi.getDayPlan(),
        shouldCheckPluginVersion ? onAirApi.getStatus().catch(() => null) : Promise.resolve(null),
      ]);
      if (status?.version) {
        const wasMismatch = needsServerPluginUpdate(
          MIN_REQUIRED_SERVER_PLUGIN_VERSION,
          this.serverPluginVersion,
        );
        this.serverPluginVersion = status.version;
        if (wasMismatch && !needsServerPluginUpdate(MIN_REQUIRED_SERVER_PLUGIN_VERSION, status.version)) {
          this.pluginMismatchDismissed = false;
        }
      }
      this.latestDayPlan = plan;
      this.lastFetchedLocalDate = plan.today?.date || getLocalDateString();
      this.lastFetchedAt = Date.now();
      preloadDayPlanArtwork(plan);
      this.renderWorkspace();
      if (opts?.userInitiated) {
        this.showToast('Watch plan refreshed.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load watch plan.';
      if (msg.includes('HTTP 401')) {
        this.showToast('Session expired — please sign in again.');
        this.showLogin({ allowCancel: false, mode: 'signIn' });
        return;
      }
      this.showToast(msg);
    } finally {
      this.refreshInFlight = false;
      this.syncRefreshButtonUi();
    }
  }

  private openSettings(focusSection?: 'playback' | 'servers' | 'updates'): void {
    if (!this.session) return;
    void this.settingsModal.open({
      session: this.session,
      servers: this.servers,
      activeServerId: this.activeServerId,
      currentPrefs: this.playerPrefs,
      preferredAudioLanguage: this.latestDayPlan?.preferences?.preferredAudioLanguage ?? 'original',
      preferredSubtitleLanguage: this.latestDayPlan?.preferences?.preferredSubtitleLanguage ?? 'off',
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
        closeAllTopPopovers();
        if (!isCur) {
          void this.switchToServerProfile(srv.id);
        }
      });
      switcherMenu.appendChild(item);
    }

    const srvDivider = document.createElement('hr');
    srvDivider.className = 'onair-switcher-divider';
    srvDivider.setAttribute('aria-hidden', 'true');
    switcherMenu.appendChild(srvDivider);

    if (this.session.localUrl && this.session.connectionKind !== 'local') {
      const retryLanBtn = el('button', 'onair-switcher-action', '↻ Switch to Local LAN');
      retryLanBtn.type = 'button';
      retryLanBtn.addEventListener('click', () => {
        closeAllTopPopovers();
        void this.reprobeLocalLanIfRemote(true).then((switched) => {
          if (switched) void this.refreshDayPlan(true);
        });
      });
      switcherMenu.appendChild(retryLanBtn);
    }

    const addSrvBtn = el('button', 'onair-switcher-action', '+ Add Server (Home / Remote)');
    addSrvBtn.type = 'button';
    addSrvBtn.addEventListener('click', () => {
      closeAllTopPopovers();
      this.showLogin({ allowCancel: true, initialRole: 'remote', mode: 'addServer' });
    });

    const manageBtn = el('button', 'onair-switcher-action', 'Manage Server URLs…');
    manageBtn.type = 'button';
    manageBtn.addEventListener('click', () => {
      closeAllTopPopovers();
      this.openSettings('servers');
    });

    switcherMenu.append(addSrvBtn, manageBtn);
    switcherWrap.append(switcherBtn, switcherMenu);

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
    moviesBtn.append(ICONS.film(15), el('span', '', 'Movies'));
    moviesBtn.addEventListener('click', () => void this.movieModal.open());

    const refreshBtn = el('button', 'onair-desk-nav-btn onair-desk-refresh-btn');
    refreshBtn.type = 'button';
    refreshBtn.title = 'Refresh watch plan';
    refreshBtn.append(ICONS.reset(14), el('span', '', 'Refresh'));
    refreshBtn.addEventListener('click', () => {
      void this.refreshDayPlan(true, { userInitiated: true });
    });
    this.refreshBtnEl = refreshBtn;
    this.syncRefreshButtonUi();

    // User Profile Switcher button (circular Jellyfin avatar + username + chevron) & popover
    const profileWrap = el('div', 'onair-profile-switcher-wrap');
    const profileBtn = el('button', 'onair-desk-nav-btn onair-profile-switcher-btn');
    profileBtn.type = 'button';
    profileBtn.setAttribute('aria-expanded', 'false');
    profileBtn.title = `Signed in as ${this.session.username} — switch profile or open settings`;

    const topAvatar = createUserAvatarElement(
      this.session.activeUrl,
      this.session.userId,
      this.session.username,
      activeProfile?.primaryImageTag ?? this.session.primaryImageTag,
      'is-sm',
    );
    profileBtn.append(
      topAvatar,
      el('span', 'onair-profile-switcher-name', this.session.username),
      el('span', 'onair-conn-pill-caret', '▾'),
    );

    const profileMenu = el('div', 'onair-profile-switcher-popover');
    profileMenu.hidden = true;
    profileMenu.setAttribute('role', 'region');
    profileMenu.setAttribute('aria-label', 'Switch user profile');
    profileMenu.appendChild(el('div', 'onair-switcher-heading', 'Switch User'));

    for (const prof of this.servers) {
      const isCur = prof.id === this.activeServerId;
      const row = el('button', `onair-switcher-item${isCur ? ' is-active' : ''}`);
      row.type = 'button';

      const avatar = createUserAvatarElement(
        prof.session.activeUrl,
        prof.session.userId,
        prof.session.username,
        prof.primaryImageTag ?? prof.session.primaryImageTag,
        'is-md',
      );

      const info = el('span', 'onair-switcher-item-info');
      info.append(
        el('span', 'onair-switcher-item-label', prof.session.username),
        el(
          'span',
          'onair-switcher-item-sub',
          `${prof.label} · ${prof.session.connectionKind === 'local' ? 'Local LAN' : 'Remote'}`,
        ),
      );

      row.append(avatar, info);
      if (isCur) {
        row.appendChild(el('span', 'onair-switcher-check', '✓'));
      }
      row.addEventListener('click', () => {
        closeAllTopPopovers();
        if (!isCur) {
          void this.switchToServerProfile(prof.id);
        }
      });
      profileMenu.appendChild(row);
    }

    const profDivider = document.createElement('hr');
    profDivider.className = 'onair-switcher-divider';
    profDivider.setAttribute('aria-hidden', 'true');
    profileMenu.appendChild(profDivider);

    const addUserBtn = el('button', 'onair-switcher-action', '+ Add / Switch User');
    addUserBtn.type = 'button';
    addUserBtn.addEventListener('click', () => {
      closeAllTopPopovers();
      this.showLogin({
        allowCancel: true,
        mode: 'addUser',
        initialLocalUrl: this.session?.localUrl ?? '',
        initialTailscaleUrl: this.session?.tailscaleUrl ?? '',
        initialRole: activeProfile?.role ?? 'home',
        initialLabel: activeProfile?.label,
      });
    });

    const openSettingsBtn = el('button', 'onair-switcher-action onair-switcher-action-icon');
    openSettingsBtn.type = 'button';
    openSettingsBtn.append(ICONS.settings(), el('span', '', 'Player & Server Settings'));
    openSettingsBtn.addEventListener('click', () => {
      closeAllTopPopovers();
      this.openSettings();
    });

    const signOutAction = el(
      'button',
      'onair-switcher-action onair-btn-muted-danger',
      `Sign Out (${this.session.username})`,
    );
    signOutAction.type = 'button';
    signOutAction.addEventListener('click', () => {
      closeAllTopPopovers();
      void this.signOut();
    });

    profileMenu.append(addUserBtn, openSettingsBtn, signOutAction);
    profileWrap.append(profileBtn, profileMenu);

    const closeAllTopPopovers = () => {
      switcherMenu.hidden = true;
      switcherMenu.classList.remove('is-open');
      switcherBtn.setAttribute('aria-expanded', 'false');
      profileMenu.hidden = true;
      profileMenu.classList.remove('is-open');
      profileBtn.setAttribute('aria-expanded', 'false');
    };

    switcherBtn.addEventListener('click', () => {
      const willOpen = switcherMenu.hidden;
      closeAllTopPopovers();
      if (willOpen) {
        switcherMenu.hidden = false;
        switcherMenu.classList.add('is-open');
        switcherBtn.setAttribute('aria-expanded', 'true');
      }
    });

    profileBtn.addEventListener('click', () => {
      const willOpen = profileMenu.hidden;
      closeAllTopPopovers();
      if (willOpen) {
        profileMenu.hidden = false;
        profileMenu.classList.add('is-open');
        profileBtn.setAttribute('aria-expanded', 'true');
      }
    });

    const onDocPointer = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (switcherWrap.contains(target) || profileWrap.contains(target)) return;
      if (!switcherMenu.hidden || !profileMenu.hidden) {
        closeAllTopPopovers();
      }
    };
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (!switcherMenu.hidden || !profileMenu.hidden)) {
        const wasProfile = !profileMenu.hidden;
        closeAllTopPopovers();
        if (wasProfile) profileBtn.focus();
        else switcherBtn.focus();
      }
    };
    const onWindowFocus = () => {
      void this.reprobeLocalLanIfRemote(false);
      this.checkForDayRolloverOrStaleRefresh('focus');
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void this.reprobeLocalLanIfRemote(false);
        this.checkForDayRolloverOrStaleRefresh('visible');
      }
    };
    const onWindowOnline = () => {
      void this.reprobeLocalLanIfRemote(false);
      this.checkForDayRolloverOrStaleRefresh('focus');
    };
    const dayRolloverTimer = window.setInterval(() => {
      this.checkForDayRolloverOrStaleRefresh('timer');
    }, 60_000);
    document.addEventListener('pointerdown', onDocPointer);
    document.addEventListener('keydown', onDocKey);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('online', onWindowOnline);
    this.cleanupWorkspaceListeners = () => {
      window.clearInterval(dayRolloverTimer);
      document.removeEventListener('pointerdown', onDocPointer);
      document.removeEventListener('keydown', onDocKey);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('online', onWindowOnline);
    };

    nav.append(plannerBtn, moviesBtn, refreshBtn, profileWrap);
    header.append(leftBrand, nav);

    const main = el('main', 'onair-desktop-main');

    if (this.latestUpdateInfo?.hasUpdate && !this.updateBannerDismissed) {
      const upd = this.latestUpdateInfo;
      const banner = el('div', 'onair-desktop-update-banner');
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-label', 'App update available');

      const textWrap = el('div', 'onair-desktop-update-banner-text');
      const releaseRequiresPlugin = needsServerPluginUpdate(
        upd.minServerPluginVersion,
        this.serverPluginVersion,
      );
      const updateSubtitle = releaseRequiresPlugin && upd.minServerPluginVersion
        ? `You are running v${upd.currentVersion}. This update also requires On Air server plugin v${upd.minServerPluginVersion}+ in Jellyfin Dashboard → Plugins.`
        : `You are running v${upd.currentVersion}. Client-only update — no Jellyfin server restart needed.`;
      textWrap.append(
        el('strong', '', `On Air v${upd.latestVersion} is available`),
        el('span', '', updateSubtitle),
      );

      const bannerActions = el('div', 'onair-desktop-update-banner-actions');
      const installBtn = el('button', 'onair-btn-primary', `Download & Install v${upd.latestVersion}`);
      installBtn.type = 'button';
      installBtn.addEventListener('click', () => this.openSettings('updates'));

      const laterBtn = el('button', 'onair-btn-quiet', 'Later');
      laterBtn.type = 'button';
      laterBtn.addEventListener('click', () => {
        this.updateBannerDismissed = true;
        this.renderWorkspace();
      });

      bannerActions.append(installBtn, laterBtn);
      banner.append(textWrap, bannerActions);
      main.appendChild(banner);
    } else if (
      this.serverPluginVersion &&
      !this.pluginMismatchDismissed &&
      needsServerPluginUpdate(MIN_REQUIRED_SERVER_PLUGIN_VERSION, this.serverPluginVersion)
    ) {
      const warn = el('div', 'onair-desktop-update-banner is-plugin-mismatch');
      warn.setAttribute('role', 'region');
      warn.setAttribute('aria-label', 'Jellyfin server plugin update required');

      const textWrap = el('div', 'onair-desktop-update-banner-text');
      textWrap.append(
        el(
          'strong',
          '',
          `Jellyfin server plugin update required (server v${this.serverPluginVersion}, needs v${MIN_REQUIRED_SERVER_PLUGIN_VERSION}+)`,
        ),
        el(
          'span',
          '',
          'Update On Air in Jellyfin Dashboard → Plugins and restart Jellyfin to enable new server features in this release.',
        ),
      );

      const dismissBtn = el('button', 'onair-btn-quiet', 'Dismiss');
      dismissBtn.type = 'button';
      dismissBtn.addEventListener('click', () => {
        this.pluginMismatchDismissed = true;
        this.renderWorkspace();
      });
      warn.append(textWrap, dismissBtn);
      main.appendChild(warn);
    }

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
          ? `Planned Movie · ${DAY_PART_LABEL[item.dayPart]}`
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
          preferredAudioLanguage: this.latestDayPlan?.preferences?.preferredAudioLanguage ?? 'original',
          preferredSubtitleLanguage: this.latestDayPlan?.preferences?.preferredSubtitleLanguage ?? 'off',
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
      preferredAudioLanguage: this.latestDayPlan?.preferences?.preferredAudioLanguage ?? 'original',
      preferredSubtitleLanguage: this.latestDayPlan?.preferences?.preferredSubtitleLanguage ?? 'off',
    });
  }

  private async handleExternalPlaybackStopped(evt: ExternalPlaybackStoppedEvent): Promise<void> {
    if (!this.session) return;
    const plan = this.pendingExternalPlans.get(evt.itemId);
    this.pendingExternalPlans.delete(evt.itemId);

    // 0ms instant visual watched state when external player (mpv IPC) reports completion.
    if (evt.completed && this.latestDayPlan) {
      this.latestDayPlan = applyOptimisticWatchedToggle(this.latestDayPlan, evt.itemId, true);
      this.renderWorkspace();
    }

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
    this.showLogin({ allowCancel: false, mode: 'signIn' });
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
