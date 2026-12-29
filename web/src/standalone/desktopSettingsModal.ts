import { AUDIO_LANGUAGE_OPTIONS, SUBTITLE_LANGUAGE_OPTIONS } from '../core/languagePrefs';
import { el, ICONS } from '../ui/dom';
import { resolveBestServerUrl } from './connection';
import {
  formatActivePlayerSummary,
  mergeCatalogWithDetected,
  normalizePlayerPreset,
  pickBestInstalledExternalPlayer,
  type CatalogPlayerEntry,
} from './playerCatalog';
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
  onSaveLanguagePrefs?: (preferredAudioLanguage: string, preferredSubtitleLanguage: string) => Promise<void>;
  onUpdateServerUrls: (
    localUrl: string,
    tailscaleUrl: string,
    activeUrl: string,
    kind: 'local' | 'tailscale',
  ) => Promise<void>;
  onSwitchServerProfile: (profileId: string) => Promise<void>;
  onAddServerProfile: () => void;
  onRemoveServerProfile: (profileId: string) => Promise<void>;
  onOpenPlayerWizard?: () => void;
  onSignOut: () => void;
}

export interface DesktopSettingsOpenOptions {
  session: StandaloneSession;
  servers: SavedServerProfile[];
  activeServerId: string | null;
  currentPrefs: DesktopPlayerPreferences;
  preferredAudioLanguage?: string;
  preferredSubtitleLanguage?: string;
  detectedPlayersOverride?: DetectedExternalPlayer[];
  forceNativeMode?: boolean;
  cachedUpdateInfo?: UpdateCheckResult | null;
  focusSection?: 'playback' | 'servers' | 'updates';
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
    const isNative = Boolean(opts.forceNativeMode || window.__onAirDesktop?.isNativeDesktop);

    const [detectedRaw, appVersion] = await Promise.all([
      opts.detectedPlayersOverride
        ? Promise.resolve(opts.detectedPlayersOverride)
        : window.__onAirDesktop?.detectExternalPlayers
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

    const closeBtn = el('button', 'onair-settings-close-btn');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close settings');
    closeBtn.title = 'Close (Esc)';
    closeBtn.appendChild(ICONS.close(16));
    closeBtn.addEventListener('click', () => this.close());
    header.appendChild(closeBtn);

    const body = el('div', 'onair-desk-settings-body');

    // ── 1. Playback Engine + Unmistakable Active Status + Collapsible External Players ──
    const playerSection = el('section', 'onair-desk-section');
    const playerSectionHeader = el('div', 'onair-desk-section-header');
    playerSectionHeader.appendChild(el('h2', '', 'Video Playback'));

    if (this.callbacks.onOpenPlayerWizard) {
      const wizardBtn = el('button', 'onair-btn-quiet onair-btn-sm', 'Player Setup Wizard');
      wizardBtn.type = 'button';
      wizardBtn.addEventListener('click', () => {
        this.close();
        this.callbacks.onOpenPlayerWizard?.();
      });
      playerSectionHeader.appendChild(wizardBtn);
    }
    playerSection.appendChild(playerSectionHeader);

    let selectedMode: DesktopPlayerMode = currentPrefs.mode;
    let selectedPreset: ExternalPlayerPreset = normalizePlayerPreset(currentPrefs.externalPreset);
    let selectedPath = currentPrefs.externalExecutablePath;
    let builtinDisclosureOpen = false;

    // Prominent "Currently Active" status pill right at the top of Video Playback
    const activePill = el('div', 'onair-active-player-pill');
    const activeDot = el('span', 'onair-active-player-dot');
    activeDot.setAttribute('aria-hidden', 'true');
    const activePillText = el('span', 'onair-active-player-text', '');
    activePill.append(activeDot, activePillText);
    playerSection.appendChild(activePill);

    const modeGrid = el('div', 'onair-desk-mode-grid');

    const integratedCard = el('button', 'onair-desk-mode-card');
    integratedCard.type = 'button';
    const intHead = el('div', 'onair-desk-mode-head');
    intHead.appendChild(el('strong', '', 'Built-in Seamless Player'));
    const intBadges = el('div', 'onair-desk-mode-badges');
    intBadges.appendChild(el('span', 'onair-catalog-tag is-recommended', 'Recommended'));
    const intActiveBadge = el('span', 'onair-catalog-tag is-active-emerald', 'Active ✓');
    intBadges.appendChild(intActiveBadge);
    intHead.appendChild(intBadges);
    integratedCard.append(
      intHead,
      el(
        'span',
        '',
        'Plays inside On Air with cinema controls, Picture-in-Picture, live subtitle border & styling, and instant Jellyfin resume sync.',
      ),
    );

    const externalCard = el('button', 'onair-desk-mode-card');
    externalCard.type = 'button';
    const extHead = el('div', 'onair-desk-mode-head');
    extHead.appendChild(el('strong', '', 'External Windows Client / Player'));
    const extActiveBadge = el('span', 'onair-catalog-tag is-active-emerald', 'Active ✓');
    extHead.appendChild(extActiveBadge);
    externalCard.append(
      extHead,
      el(
        'span',
        '',
        isNative
          ? 'Hands off playback to Jellyfin Desktop, VLC, PotPlayer, mpv (auto resume sync), or MPC-HC.'
          : 'Available when running the native Windows Desktop app (OnAir.exe).',
      ),
    );
    if (!isNative) {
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
      syncModeUi();
    });

    // Collapsed secondary disclosure button shown ONLY when Built-in Seamless Player is active
    const extDisclosureBtn = el('button', 'onair-ext-disclosure-btn');
    extDisclosureBtn.type = 'button';
    extDisclosureBtn.setAttribute('aria-expanded', 'false');
    const extDisclosureLabel = el(
      'span',
      '',
      `External Players (${installedPlayers.length} installed) — click to switch`,
    );
    const extDisclosureChevron = el('span', 'onair-ext-disclosure-chevron', '▸');
    extDisclosureChevron.setAttribute('aria-hidden', 'true');
    extDisclosureBtn.append(extDisclosureLabel, extDisclosureChevron);

    // External Players catalog container
    const externalArea = el('div', 'onair-external-players-area');
    const catalogWrap = el('div', 'onair-player-catalog');
    const catalogTopRow = el('div', 'onair-catalog-rescan-row');
    const catalogIntro = el(
      'p',
      'onair-field-hint',
      'Recommended external order: Jellyfin Desktop, VLC, PotPlayer, mpv, then MPC-HC.',
    );
    const rescanBtn = el('button', 'onair-btn-quiet onair-btn-sm', 'Re-scan');
    rescanBtn.type = 'button';
    rescanBtn.title = 'Re-scan this PC for newly installed players';
    if (!isNative && !opts.detectedPlayersOverride) {
      rescanBtn.classList.add('is-hidden');
    }
    catalogTopRow.append(catalogIntro, rescanBtn);
    catalogWrap.appendChild(catalogTopRow);

    const catalogList = el('div', 'onair-player-catalog-list');
    let currentCatalog = playerCatalog;
    let catalogCards: Array<{
      entry: CatalogPlayerEntry;
      card: HTMLElement;
      activeBadge: HTMLElement;
      selectBtn?: HTMLButtonElement;
    }> = [];

    const syncCatalogSelection = () => {
      for (const item of catalogCards) {
        const isChosen =
          selectedMode === 'external' &&
          Boolean(item.entry.executablePath) &&
          selectedPath.toLowerCase() === item.entry.executablePath.toLowerCase();

        item.card.classList.toggle('is-selected', isChosen);
        item.card.classList.toggle('is-dimmed', selectedMode === 'external' && !isChosen);
        item.activeBadge.classList.toggle('is-hidden', !isChosen);

        if (item.selectBtn) {
          item.selectBtn.textContent = isChosen ? 'Active ✓' : 'Select';
          item.selectBtn.classList.toggle('is-selected', isChosen);
        }
      }
    };

    const syncModeUi = () => {
      const isExternal = selectedMode === 'external';

      activePillText.textContent = `Currently Active: ${formatActivePlayerSummary({
        mode: selectedMode,
        externalPreset: selectedPreset,
        externalExecutablePath: selectedPath,
      })}`;
      activePill.classList.toggle('is-external', isExternal);

      integratedCard.classList.toggle('is-selected', !isExternal);
      integratedCard.setAttribute('aria-pressed', String(!isExternal));
      intActiveBadge.classList.toggle('is-hidden', isExternal);

      externalCard.classList.toggle('is-selected', isExternal);
      externalCard.setAttribute('aria-pressed', String(isExternal));
      extActiveBadge.classList.toggle('is-hidden', !isExternal);

      // When Built-in is selected, collapse external players behind a clear secondary disclosure!
      extDisclosureBtn.classList.toggle('is-hidden', isExternal);
      extDisclosureBtn.setAttribute('aria-expanded', String(builtinDisclosureOpen));
      extDisclosureChevron.textContent = builtinDisclosureOpen ? '▾' : '▸';

      const showExternalArea = isExternal || builtinDisclosureOpen;
      externalArea.classList.toggle('is-hidden', !showExternalArea);
      externalPanel.classList.toggle('is-hidden', !isExternal);
      syncCatalogSelection();
    };

    extDisclosureBtn.addEventListener('click', () => {
      builtinDisclosureOpen = !builtinDisclosureOpen;
      syncModeUi();
    });

    const renderCatalogRows = (entries: CatalogPlayerEntry[]) => {
      currentCatalog = entries;
      const installedCount = entries.filter((p) => p.installed && p.executablePath).length;
      extDisclosureLabel.textContent = `External Players (${installedCount} installed) — click to switch`;
      catalogList.replaceChildren();
      catalogCards = [];

      for (const entry of entries) {
        const rowCard = el('div', 'onair-catalog-card');
        const infoCol = el('div', 'onair-catalog-info');

        const titleRow = el('div', 'onair-catalog-title-row');
        titleRow.appendChild(el('strong', '', entry.name));
        const activeBadge = el('span', 'onair-catalog-tag is-active-emerald is-hidden', 'Active ✓');
        titleRow.appendChild(activeBadge);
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
          selectBtn.disabled = !isNative;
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
        catalogCards.push({ entry, card: rowCard, activeBadge, selectBtn });
      }
      syncCatalogSelection();
    };

    renderCatalogRows(playerCatalog);

    rescanBtn.addEventListener('click', async () => {
      rescanBtn.disabled = true;
      rescanBtn.textContent = 'Scanning…';
      try {
        const freshRaw = opts.detectedPlayersOverride
          ? opts.detectedPlayersOverride
          : window.__onAirDesktop?.detectExternalPlayers
            ? await window.__onAirDesktop.detectExternalPlayers().catch(() => [] as DetectedExternalPlayer[])
            : [];
        renderCatalogRows(mergeCatalogWithDetected(freshRaw));
      } finally {
        rescanBtn.disabled = false;
        rescanBtn.textContent = 'Re-scan';
      }
    });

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
          : lower.includes('jellyfinmediaplayer') ||
              lower.includes('jellyfindesktop') ||
              lower.includes('jellyfin desktop')
            ? 'jmp'
            : lower.includes('vlc')
              ? 'vlc'
              : lower.includes('potplayer')
                ? 'potplayer'
                : lower.includes('mpc')
                  ? 'mpchc'
                  : 'custom';
        syncModeUi();
      }
    });
    pathRow.append(pathInput, browseBtn);
    pathField.append(pathLabel, pathRow);
    externalPanel.appendChild(pathField);
    externalArea.append(catalogWrap, externalPanel);

    integratedCard.addEventListener('click', () => {
      selectedMode = 'integrated';
      builtinDisclosureOpen = false;
      syncModeUi();
    });
    externalCard.addEventListener('click', () => {
      selectedMode = 'external';
      if (!selectedPath) {
        const best = pickBestInstalledExternalPlayer(currentCatalog);
        if (best) {
          selectedPreset = best.preset;
          selectedPath = best.executablePath;
          pathInput.value = selectedPath;
        }
      }
      syncModeUi();
    });
    syncModeUi();

    modeGrid.append(integratedCard, externalCard);

    // Default Audio & Subtitle Track selectors (synced to Jellyfin user preferences)
    let selectedAudioLang = (opts.preferredAudioLanguage ?? 'original').trim().toLowerCase() || 'original';
    let selectedSubLang = (opts.preferredSubtitleLanguage ?? 'off').trim().toLowerCase() || 'off';

    const langBlock = el('div', 'onair-desk-lang-block');
    langBlock.style.marginTop = '14px';
    langBlock.style.paddingTop = '12px';
    langBlock.style.borderTop = '1px solid rgba(255,255,255,0.08)';
    langBlock.appendChild(el('div', 'onair-field-label', 'Default Audio & Subtitle Tracks'));

    const langGrid = el('div', 'onair-desk-mode-grid');
    langGrid.style.marginTop = '8px';

    const audioField = el('div', 'onair-field');
    const audioLabel = document.createElement('label');
    audioLabel.htmlFor = 'onair-desk-default-audio';
    audioLabel.textContent = 'Default Audio Track';
    const audioSelect = document.createElement('select');
    audioSelect.id = 'onair-desk-default-audio';
    audioSelect.className = 'onair-select';
    for (const opt of AUDIO_LANGUAGE_OPTIONS) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      o.selected = selectedAudioLang === opt.value;
      audioSelect.appendChild(o);
    }
    audioSelect.addEventListener('change', () => {
      selectedAudioLang = audioSelect.value;
    });
    audioField.append(audioLabel, audioSelect);

    const subField = el('div', 'onair-field');
    const subLabel = document.createElement('label');
    subLabel.htmlFor = 'onair-desk-default-sub';
    subLabel.textContent = 'Default Subtitle Track';
    const subSelect = document.createElement('select');
    subSelect.id = 'onair-desk-default-sub';
    subSelect.className = 'onair-select';
    for (const opt of SUBTITLE_LANGUAGE_OPTIONS) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      o.selected = selectedSubLang === opt.value;
      subSelect.appendChild(o);
    }
    subSelect.addEventListener('change', () => {
      selectedSubLang = subSelect.value;
    });
    subField.append(subLabel, subSelect);

    langGrid.append(audioField, subField);
    langBlock.append(
      langGrid,
      el(
        'p',
        'onair-field-hint',
        'Applied automatically in the built-in player and external players (mpv, VLC). Synced across your devices.',
      ),
    );

    playerSection.append(modeGrid, extDisclosureBtn, externalArea, langBlock);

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

    // Updates at the top for quick visibility, followed by Playback and Servers (rarely changed after setup).
    body.append(updatesSection, playerSection, serversSection);

    const footer = el('div', 'onair-desk-settings-footer');
    const signOutBtn = el('button', 'onair-btn-quiet onair-btn-muted-danger', `Sign Out (${session.username})`);
    signOutBtn.type = 'button';
    signOutBtn.addEventListener('click', () => {
      this.close();
      this.callbacks.onSignOut();
    });

    const footerRight = el('div', 'onair-desk-settings-footer-right');
    const cancelBtn = el('button', 'onair-settings-cancel-btn', 'Cancel');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => this.close());

    const saveBtn = el('button', 'onair-settings-save-btn');
    saveBtn.type = 'button';
    saveBtn.append(el('span', 'onair-settings-save-check', '✓'), el('span', '', 'Save Changes'));
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      await this.callbacks.onSavePlayerPrefs({
        mode: selectedMode,
        externalPreset: selectedPreset,
        externalExecutablePath: selectedPath,
      });
      if (this.callbacks.onSaveLanguagePrefs) {
        await this.callbacks.onSaveLanguagePrefs(selectedAudioLang, selectedSubLang);
      }
      this.close();
    });

    footerRight.append(cancelBtn, saveBtn);
    footer.append(signOutBtn, footerRight);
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
