import { el, ICONS } from '../ui/dom';
import { resolveBestServerUrl } from './connection';
import type {
  DesktopPlayerMode,
  DesktopPlayerPreferences,
  DetectedExternalPlayer,
  ExternalPlayerPreset,
  SavedServerProfile,
  StandaloneSession,
  UpdateDownloadProgressEvent,
} from './types';
import {
  checkForAppUpdate,
  FALLBACK_APP_VERSION,
  getCurrentAppVersion,
  openExternalLink,
  type UpdateCheckResult,
} from './updater';
import { createServerUrlPicker } from './urlPicker';

export interface DesktopSettingsCallbacks {
  onSavePlayerPrefs: (prefs: DesktopPlayerPreferences) => Promise<void>;
  onUpdateServerUrls: (
    localUrl: string,
    tailscaleUrl: string,
    activeUrl: string,
    kind: 'local' | 'tailscale',
  ) => Promise<void>;
  onSwitchServerProfile: (profileId: string) => Promise<void>;
  onAddServerProfile: () => void;
  onRemoveServerProfile: (profileId: string) => Promise<void>;
  onSignOut: () => void;
}

export interface DesktopSettingsOpenOptions {
  session: StandaloneSession;
  servers: SavedServerProfile[];
  activeServerId: string | null;
  currentPrefs: DesktopPlayerPreferences;
  cachedUpdateInfo?: UpdateCheckResult | null;
  focusSection?: 'playback' | 'servers' | 'updates';
}

interface CatalogPlayerEntry {
  preset: ExternalPlayerPreset;
  name: string;
  executablePath: string;
  supportsIpcSync: boolean;
  installed: boolean;
  downloadUrl: string;
  description: string;
  category: 'client' | 'player';
}

const RECOMMENDED_PLAYERS_CATALOG: ReadonlyArray<Omit<CatalogPlayerEntry, 'executablePath' | 'installed'>> = [
  {
    preset: 'mpv',
    name: 'mpv',
    supportsIpcSync: true,
    downloadUrl: 'https://mpv.io/installation/',
    description:
      'Recommended external player — ultra-lightweight Direct Play with automatic Jellyfin watch-progress & resume sync via IPC.',
    category: 'player',
  },
  {
    preset: 'jmp',
    name: 'Jellyfin Media Player',
    supportsIpcSync: false,
    downloadUrl: 'https://github.com/jellyfin/jellyfin-media-player/releases',
    description:
      'Official Jellyfin desktop client with built-in mpv playback, full codec/HDR support, and native Jellyfin sync.',
    category: 'client',
  },
  {
    preset: 'vlc',
    name: 'VLC Media Player',
    supportsIpcSync: false,
    downloadUrl: 'https://www.videolan.org/vlc/',
    description:
      'Popular universal media player supporting virtually every video, audio, and subtitle format.',
    category: 'player',
  },
  {
    preset: 'potplayer',
    name: 'PotPlayer',
    supportsIpcSync: false,
    downloadUrl: 'https://potplayer.daum.net/',
    description:
      'Hardware-accelerated Windows video player with rich subtitle, audio, and HDR playback controls.',
    category: 'player',
  },
  {
    preset: 'mpchc',
    name: 'MPC-HC',
    supportsIpcSync: false,
    downloadUrl: 'https://github.com/clsid2/mpc-hc/releases',
    description:
      'Fast, lightweight classic Windows media player (actively maintained clsid2 fork).',
    category: 'player',
  },
];

function normalizePreset(raw: string): ExternalPlayerPreset {
  const lower = raw.trim().toLowerCase();
  if (lower === 'mpv') return 'mpv';
  if (lower === 'jmp' || lower === 'jellyfin' || lower === 'jellyfin-media-player') return 'jmp';
  if (lower === 'vlc') return 'vlc';
  if (lower === 'potplayer') return 'potplayer';
  if (lower === 'mpchc' || lower === 'mpc-hc') return 'mpchc';
  return 'custom';
}

function mergeCatalogWithDetected(detected: DetectedExternalPlayer[]): CatalogPlayerEntry[] {
  const byPreset = new Map<string, DetectedExternalPlayer>();
  for (const item of detected) {
    byPreset.set(normalizePreset(item.preset), item);
  }

  return RECOMMENDED_PLAYERS_CATALOG.map((base) => {
    const hit = byPreset.get(base.preset);
    const installed = hit
      ? hit.installed !== undefined
        ? Boolean(hit.installed)
        : Boolean(hit.executablePath)
      : false;

    return {
      preset: base.preset,
      name: hit?.name || base.name,
      executablePath: hit?.executablePath || '',
      supportsIpcSync: hit?.supportsIpcSync ?? base.supportsIpcSync,
      installed,
      downloadUrl: hit?.downloadUrl || base.downloadUrl,
      description: hit?.description || base.description,
      category: hit?.category || base.category,
    };
  });
}

export class DesktopSettingsModal {
  private readonly callbacks: DesktopSettingsCallbacks;
  private dialog: HTMLDialogElement | null = null;
  private unsubProgress: (() => void) | null = null;

  constructor(callbacks: DesktopSettingsCallbacks) {
    this.callbacks = callbacks;
  }

  public async open(opts: DesktopSettingsOpenOptions): Promise<void> {
    this.close();

    const { session, servers, activeServerId, currentPrefs } = opts;

    const [detectedRaw, appVersion] = await Promise.all([
      window.__onAirDesktop?.detectExternalPlayers
        ? window.__onAirDesktop.detectExternalPlayers().catch(() => [] as DetectedExternalPlayer[])
        : Promise.resolve([] as DetectedExternalPlayer[]),
      getCurrentAppVersion().catch(() => FALLBACK_APP_VERSION),
    ]);

    const playerCatalog = mergeCatalogWithDetected(detectedRaw);
    const installedPlayers = playerCatalog.filter((p) => p.installed && p.executablePath);

    const dialog = document.createElement('dialog');
    dialog.className = 'onair-modal onair-desk-settings-dialog';
    const titleId = `onair-settings-title-${Date.now()}`;
    dialog.setAttribute('aria-labelledby', titleId);
    this.dialog = dialog;

    const surface = el('div', 'onair-desk-settings-surface');

    const header = el('div', 'onair-desk-settings-header');
    const titleH1 = el('h1', '', 'Settings — Player, Servers & Updates');
    titleH1.id = titleId;
    header.appendChild(titleH1);

    const closeBtn = el('button', 'onair-icon-btn');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close settings');
    closeBtn.appendChild(ICONS.close(16));
    closeBtn.addEventListener('click', () => this.close());
    header.appendChild(closeBtn);

    const body = el('div', 'onair-desk-settings-body');

    // ── 1. Playback Engine + Recommended Clients & Players Explainer ──
    const playerSection = el('section', 'onair-desk-section');
    playerSection.appendChild(el('h2', '', 'Video Playback & Recommended Players'));

    let selectedMode: DesktopPlayerMode = currentPrefs.mode;
    let selectedPreset: ExternalPlayerPreset = normalizePreset(currentPrefs.externalPreset);
    let selectedPath = currentPrefs.externalExecutablePath;

    const modeGrid = el('div', 'onair-desk-mode-grid');

    const integratedCard = el('button', 'onair-desk-mode-card');
    integratedCard.type = 'button';
    integratedCard.append(
      el('strong', '', 'Built-in Seamless Player'),
      el(
        'span',
        '',
        'Plays inside On Air with cinema icon controls, audio & subtitle pickers, live subtitle styling, and automatic Jellyfin resume sync.',
      ),
    );

    const externalCard = el('button', 'onair-desk-mode-card');
    externalCard.type = 'button';
    externalCard.append(
      el('strong', '', 'External Windows Client / Player'),
      el(
        'span',
        '',
        window.__onAirDesktop?.isNativeDesktop
          ? 'Hands off raw Direct Play to mpv (with live IPC resume sync), Jellyfin Media Player, VLC, PotPlayer, or MPC-HC.'
          : 'Available when running the native Windows Desktop app (OnAir.exe).',
      ),
    );
    if (!window.__onAirDesktop?.isNativeDesktop) {
      externalCard.disabled = true;
    }

    const pathInput = document.createElement('input');
    pathInput.id = 'onair-ext-player-path';
    pathInput.type = 'text';
    pathInput.spellcheck = false;
    pathInput.placeholder = 'C:\\Program Files\\mpv\\mpv.exe';
    pathInput.value = selectedPath;
    pathInput.addEventListener('input', () => {
      selectedPath = pathInput.value.trim();
    });

    // Playback Clients & Players Catalog Explainer
    const catalogWrap = el('div', 'onair-player-catalog');
    const catalogIntro = el(
      'p',
      'onair-field-hint',
      'Installed Windows players are auto-detected below for 1-click selection. For native Direct Play with automatic Jellyfin watch-progress sync, we recommend mpv or Jellyfin Media Player.',
    );
    catalogWrap.appendChild(catalogIntro);

    const catalogList = el('div', 'onair-player-catalog-list');
    const catalogCards: Array<{ entry: CatalogPlayerEntry; card: HTMLElement; selectBtn?: HTMLButtonElement }> = [];

    const syncCatalogSelection = () => {
      for (const item of catalogCards) {
        const isChosen =
          selectedMode === 'external' &&
          Boolean(item.entry.executablePath) &&
          selectedPath.toLowerCase() === item.entry.executablePath.toLowerCase();
        item.card.classList.toggle('is-selected', isChosen);
        if (item.selectBtn) {
          item.selectBtn.textContent = isChosen ? 'Selected' : 'Select';
          item.selectBtn.classList.toggle('is-selected', isChosen);
        }
      }
    };

    const syncModeUi = () => {
      integratedCard.classList.toggle('is-selected', selectedMode === 'integrated');
      integratedCard.setAttribute('aria-pressed', String(selectedMode === 'integrated'));
      externalCard.classList.toggle('is-selected', selectedMode === 'external');
      externalCard.setAttribute('aria-pressed', String(selectedMode === 'external'));
      externalPanel.classList.toggle('is-hidden', selectedMode !== 'external');
      syncCatalogSelection();
    };

    for (const entry of playerCatalog) {
      const rowCard = el('div', 'onair-catalog-card');
      const infoCol = el('div', 'onair-catalog-info');

      const titleRow = el('div', 'onair-catalog-title-row');
      titleRow.appendChild(el('strong', '', entry.name));
      titleRow.appendChild(
        el(
          'span',
          `onair-catalog-tag is-${entry.category}`,
          entry.category === 'client' ? 'Client' : 'Player',
        ),
      );
      if (entry.supportsIpcSync) {
        titleRow.appendChild(el('span', 'onair-catalog-tag is-sync', 'Auto Resume Sync'));
      }
      if (entry.installed) {
        titleRow.appendChild(el('span', 'onair-catalog-tag is-installed', 'Installed'));
      }

      const descEl = el('p', 'onair-catalog-desc', entry.description);
      infoCol.append(titleRow, descEl);

      const actionCol = el('div', 'onair-catalog-actions');
      let selectBtn: HTMLButtonElement | undefined;

      if (entry.installed && entry.executablePath) {
        selectBtn = el('button', 'onair-btn-quiet onair-catalog-action-btn', 'Select');
        selectBtn.type = 'button';
        selectBtn.disabled = !window.__onAirDesktop?.isNativeDesktop;
        selectBtn.addEventListener('click', () => {
          selectedMode = 'external';
          selectedPreset = entry.preset;
          selectedPath = entry.executablePath;
          pathInput.value = entry.executablePath;
          syncModeUi();
        });
        actionCol.appendChild(selectBtn);
      } else {
        const installBtn = el('button', 'onair-btn-quiet onair-catalog-install-btn', 'Install →');
        installBtn.type = 'button';
        installBtn.title = `Open official download page for ${entry.name}`;
        installBtn.addEventListener('click', () => {
          void openExternalLink(entry.downloadUrl);
        });
        actionCol.appendChild(installBtn);
      }

      rowCard.append(infoCol, actionCol);
      catalogList.appendChild(rowCard);
      catalogCards.push({ entry, card: rowCard, selectBtn });
    }
    catalogWrap.appendChild(catalogList);

    const externalPanel = el('div', 'onair-desk-ext-panel');
    const pathField = el('div', 'onair-field');
    const pathLabel = document.createElement('label');
    pathLabel.htmlFor = 'onair-ext-player-path';
    pathLabel.textContent = 'Custom player executable path';
    const pathRow = el('div', 'onair-desk-path-row');
    const browseBtn = el('button', 'onair-btn-quiet', 'Browse…');
    browseBtn.type = 'button';
    browseBtn.addEventListener('click', async () => {
      const picked = await window.__onAirDesktop?.browseForPlayerExecutable();
      if (picked) {
        selectedPath = picked;
        pathInput.value = picked;
        const lower = picked.toLowerCase();
        selectedPreset = lower.includes('mpv')
          ? 'mpv'
          : lower.includes('jellyfinmediaplayer')
            ? 'jmp'
            : lower.includes('vlc')
              ? 'vlc'
              : lower.includes('potplayer')
                ? 'potplayer'
                : lower.includes('mpc')
                  ? 'mpchc'
                  : 'custom';
        syncCatalogSelection();
      }
    });
    pathRow.append(pathInput, browseBtn);
    pathField.append(pathLabel, pathRow);
    externalPanel.appendChild(pathField);

    integratedCard.addEventListener('click', () => {
      selectedMode = 'integrated';
      syncModeUi();
    });
    externalCard.addEventListener('click', () => {
      selectedMode = 'external';
      if (!selectedPath && installedPlayers.length > 0) {
        selectedPreset = installedPlayers[0].preset;
        selectedPath = installedPlayers[0].executablePath;
        pathInput.value = selectedPath;
      }
      syncModeUi();
    });
    syncModeUi();

    modeGrid.append(integratedCard, externalCard);
    playerSection.append(modeGrid, catalogWrap, externalPanel);

    // ── 2. Servers (Home + Remote Profiles + Structured URL Pickers) ──
    const serversSection = el('section', 'onair-desk-section');
    const serversHeaderRow = el('div', 'onair-desk-section-header');
    serversHeaderRow.appendChild(el('h2', '', 'Jellyfin Servers (Home & Remote)'));

    const addServerBtn = el('button', 'onair-btn-quiet onair-btn-sm', '+ Add Server');
    addServerBtn.type = 'button';
    addServerBtn.addEventListener('click', () => {
      this.close();
      this.callbacks.onAddServerProfile();
    });
    serversHeaderRow.appendChild(addServerBtn);
    serversSection.appendChild(serversHeaderRow);

    if (servers.length > 0) {
      const serverList = el('div', 'onair-server-profile-list');
      for (const srv of servers) {
        const isCurrent = srv.id === activeServerId;
        const row = el('div', `onair-server-profile-row${isCurrent ? ' is-active' : ''}`);
        const meta = el('div', 'onair-server-profile-meta');
        const head = el('div', 'onair-server-profile-head');
        const dot = el('span', `onair-server-dot is-${srv.role}`);
        dot.setAttribute('aria-hidden', 'true');
        head.append(
          dot,
          el('strong', '', srv.label),
          el('span', 'onair-catalog-tag', srv.role === 'home' ? 'Home' : srv.role === 'remote' ? 'Remote' : 'Server'),
        );
        if (isCurrent) {
          head.appendChild(el('span', 'onair-catalog-tag is-installed', 'Active'));
        }
        const sub = el(
          'div',
          'onair-field-hint',
          `${srv.session.username} · ${srv.session.activeUrl}`,
        );
        meta.append(head, sub);

        const acts = el('div', 'onair-server-profile-actions');
        if (!isCurrent) {
          const switchBtn = el('button', 'onair-btn-quiet onair-btn-sm', 'Switch');
          switchBtn.type = 'button';
          switchBtn.addEventListener('click', async () => {
            switchBtn.disabled = true;
            switchBtn.textContent = 'Switching…';
            this.close();
            await this.callbacks.onSwitchServerProfile(srv.id);
          });
          acts.appendChild(switchBtn);
        }
        if (servers.length > 1) {
          const rmBtn = el('button', 'onair-btn-quiet onair-btn-sm onair-btn-muted-danger', 'Remove');
          rmBtn.type = 'button';
          rmBtn.addEventListener('click', async () => {
            rmBtn.disabled = true;
            this.close();
            await this.callbacks.onRemoveServerProfile(srv.id);
          });
          acts.appendChild(rmBtn);
        }

        row.append(meta, acts);
        serverList.appendChild(row);
      }
      serversSection.appendChild(serverList);
    }

    // Active server's Home LAN + Remote failover structured URL pickers
    const localPicker = createServerUrlPicker({
      idPrefix: 'onair-set-local',
      label: 'Active Server — Home (Local LAN) URL',
      initialUrl: session.localUrl,
      hostPlaceholder: '192.168.1.50',
      defaultProtocol: 'http',
    });

    const remotePicker = createServerUrlPicker({
      idPrefix: 'onair-set-remote',
      label: 'Active Server — Remote (Tailscale / Public) Fallback URL',
      initialUrl: session.tailscaleUrl,
      hostPlaceholder: '100.x.y.z or jf.example.com',
      defaultProtocol: 'http',
    });

    const statusLine = el(
      'div',
      'onair-field-hint',
      `Active route: ${session.connectionKind === 'local' ? 'Local LAN' : 'Remote'} · ${session.activeUrl}`,
    );

    const connActions = el('div', 'onair-desk-inline-actions');
    const testBtn = el('button', 'onair-btn-quiet', 'Test & Save Server URLs');
    testBtn.type = 'button';
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true;
      statusLine.textContent = 'Probing Home LAN → Remote…';
      try {
        const local = localPicker.getUrl();
        const remote = remotePicker.getUrl();
        const res = await resolveBestServerUrl(local, remote);
        await this.callbacks.onUpdateServerUrls(local, remote, res.activeUrl, res.kind);
        statusLine.textContent = `Connected via ${res.kind === 'local' ? 'Local LAN' : 'Remote'} (${res.info.serverName})`;
      } catch (err) {
        statusLine.textContent = err instanceof Error ? err.message : 'Server unreachable.';
      } finally {
        testBtn.disabled = false;
      }
    });
    connActions.appendChild(testBtn);
    serversSection.append(localPicker.root, remotePicker.root, statusLine, connActions);

    // ── 3. Built-in App Updates Card ──
    const updatesSection = el('section', 'onair-desk-section');
    updatesSection.appendChild(el('h2', '', 'App Updates'));

    const updateCard = el('div', 'onair-update-card');
    const updateHeader = el('div', 'onair-update-card-top');
    const versionInfo = el('div', 'onair-update-version-col');
    const versionTitle = el('strong', '', `On Air Desktop v${appVersion}`);
    const updateStatusText = el('div', 'onair-field-hint', 'Check GitHub Releases for new desktop builds.');
    versionInfo.append(versionTitle, updateStatusText);

    const checkUpdatesBtn = el('button', 'onair-btn-quiet onair-btn-sm', 'Check for Updates');
    checkUpdatesBtn.type = 'button';
    updateHeader.append(versionInfo, checkUpdatesBtn);

    const updateActionRow = el('div', 'onair-update-actions is-hidden');
    const installUpdateBtn = el('button', 'onair-btn-primary', 'Download & Install');
    installUpdateBtn.type = 'button';
    const releaseNotesBtn = el('button', 'onair-btn-quiet', 'Release Notes ↗');
    releaseNotesBtn.type = 'button';
    updateActionRow.append(installUpdateBtn, releaseNotesBtn);

    const progressWrap = el('div', 'onair-update-progress-wrap is-hidden');
    const progressEl = document.createElement('progress');
    progressEl.className = 'onair-update-progress';
    progressEl.max = 100;
    progressEl.value = 0;
    const progressLabel = el('div', 'onair-field-hint', 'Preparing download…');
    progressWrap.append(progressEl, progressLabel);

    updateCard.append(updateHeader, updateActionRow, progressWrap);
    updatesSection.appendChild(updateCard);

    let currentUpdateResult: UpdateCheckResult | null = opts.cachedUpdateInfo ?? null;

    const renderUpdateState = (info: UpdateCheckResult | null) => {
      currentUpdateResult = info;
      if (!info) return;
      if (info.hasUpdate) {
        updateStatusText.textContent = `Update available: v${info.latestVersion} (current: v${info.currentVersion})`;
        updateCard.classList.add('has-update');
        updateActionRow.classList.remove('is-hidden');
        installUpdateBtn.textContent = info.isInstallerExe
          ? `Download & Install v${info.latestVersion}`
          : `Download v${info.latestVersion}`;
        installUpdateBtn.classList.toggle('is-hidden', !info.downloadUrl);
      } else {
        updateStatusText.textContent = `You’re up to date (latest: v${info.latestVersion}).`;
        updateCard.classList.remove('has-update');
        updateActionRow.classList.add('is-hidden');
      }
    };

    if (currentUpdateResult) {
      renderUpdateState(currentUpdateResult);
    }

    checkUpdatesBtn.addEventListener('click', async () => {
      checkUpdatesBtn.disabled = true;
      checkUpdatesBtn.textContent = 'Checking…';
      updateStatusText.textContent = 'Checking GitHub Releases…';
      try {
        const res = await checkForAppUpdate(appVersion);
        renderUpdateState(res);
      } catch (err) {
        updateStatusText.textContent = err instanceof Error ? err.message : 'Unable to check for updates.';
      } finally {
        checkUpdatesBtn.disabled = false;
        checkUpdatesBtn.textContent = 'Check for Updates';
      }
    });

    releaseNotesBtn.addEventListener('click', () => {
      const url =
        currentUpdateResult?.releaseUrl ??
        'https://github.com/LarryYapper/on-air-for-jellyfin/releases/latest';
      void openExternalLink(url);
    });

    if (window.__onAirDesktop?.onUpdateDownloadProgress) {
      this.unsubProgress = window.__onAirDesktop.onUpdateDownloadProgress(
        (evt: UpdateDownloadProgressEvent) => {
          progressWrap.classList.remove('is-hidden');
          const pct = Math.max(0, Math.min(100, Math.round(evt.percent)));
          progressEl.value = pct;
          progressLabel.textContent = evt.status ? `${evt.status} (${pct}%)` : `Downloading… ${pct}%`;
        },
      );
    }

    installUpdateBtn.addEventListener('click', async () => {
      if (!currentUpdateResult?.downloadUrl || !currentUpdateResult.fileName) return;
      if (!window.__onAirDesktop?.downloadAndInstallUpdate) {
        void openExternalLink(currentUpdateResult.downloadUrl);
        return;
      }

      installUpdateBtn.disabled = true;
      progressWrap.classList.remove('is-hidden');
      progressEl.value = 0;
      progressLabel.textContent = `Starting download for ${currentUpdateResult.fileName}…`;

      try {
        const res = await window.__onAirDesktop.downloadAndInstallUpdate({
          downloadUrl: currentUpdateResult.downloadUrl,
          fileName: currentUpdateResult.fileName,
          version: currentUpdateResult.latestVersion,
        });
        if (!res.started) {
          progressLabel.textContent = res.error || 'Could not start update download.';
          installUpdateBtn.disabled = false;
        }
      } catch (err) {
        progressLabel.textContent = err instanceof Error ? err.message : 'Update download failed.';
        installUpdateBtn.disabled = false;
      }
    });

    body.append(playerSection, serversSection, updatesSection);

    const footer = el('div', 'onair-desk-settings-footer');
    const signOutBtn = el('button', 'onair-btn-danger', `Sign Out (${session.username})`);
    signOutBtn.type = 'button';
    signOutBtn.addEventListener('click', () => {
      this.close();
      this.callbacks.onSignOut();
    });

    const saveBtn = el('button', 'onair-btn-primary', 'Save Settings');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      await this.callbacks.onSavePlayerPrefs({
        mode: selectedMode,
        externalPreset: selectedPreset,
        externalExecutablePath: selectedPath,
      });
      this.close();
    });

    footer.append(signOutBtn, saveBtn);
    surface.append(header, body, footer);
    dialog.appendChild(surface);

    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) this.close();
    });
    dialog.addEventListener('cancel', () => this.close());

    document.body.appendChild(dialog);
    dialog.showModal();

    if (opts.focusSection === 'updates') {
      updatesSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (opts.focusSection === 'servers') {
      serversSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  public close(): void {
    this.unsubProgress?.();
    this.unsubProgress = null;
    if (this.dialog) {
      if (this.dialog.open) this.dialog.close();
      this.dialog.remove();
      this.dialog = null;
    }
  }
}
