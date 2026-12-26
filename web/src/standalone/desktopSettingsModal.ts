import { el, ICONS } from '../ui/dom';
import { normalizeServerUrl, resolveBestServerUrl } from './connection';
import type {
  DesktopPlayerMode,
  DesktopPlayerPreferences,
  DetectedExternalPlayer,
  ExternalPlayerPreset,
  StandaloneSession,
} from './types';

export interface DesktopSettingsCallbacks {
  onSavePlayerPrefs: (prefs: DesktopPlayerPreferences) => Promise<void>;
  onUpdateServerUrls: (localUrl: string, tailscaleUrl: string, activeUrl: string, kind: 'local' | 'tailscale') => Promise<void>;
  onSignOut: () => void;
}

export class DesktopSettingsModal {
  private readonly callbacks: DesktopSettingsCallbacks;
  private dialog: HTMLDialogElement | null = null;

  constructor(callbacks: DesktopSettingsCallbacks) {
    this.callbacks = callbacks;
  }

  public async open(session: StandaloneSession, currentPrefs: DesktopPlayerPreferences): Promise<void> {
    this.close();

    let detectedPlayers: DetectedExternalPlayer[] = [];
    if (window.__onAirDesktop?.detectExternalPlayers) {
      try {
        detectedPlayers = await window.__onAirDesktop.detectExternalPlayers();
      } catch {
        detectedPlayers = [];
      }
    }

    const dialog = document.createElement('dialog');
    dialog.className = 'onair-modal onair-desk-settings-dialog';
    dialog.setAttribute('aria-label', 'Player and Server Settings');
    this.dialog = dialog;

    const surface = el('div', 'onair-desk-settings-surface');

    const header = el('div', 'onair-desk-settings-header');
    header.appendChild(el('h2', '', 'Player & Connection'));
    const closeBtn = el('button', 'onair-icon-btn');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close settings');
    closeBtn.appendChild(ICONS.close(16));
    closeBtn.addEventListener('click', () => this.close());
    header.appendChild(closeBtn);

    const body = el('div', 'onair-desk-settings-body');

    // Playback engine section
    const playerSection = el('section', 'onair-desk-section');
    playerSection.appendChild(el('h3', '', 'Video Playback'));

    let selectedMode: DesktopPlayerMode = currentPrefs.mode;
    let selectedPreset: ExternalPlayerPreset = currentPrefs.externalPreset;
    let selectedPath = currentPrefs.externalExecutablePath;

    const modeGrid = el('div', 'onair-desk-mode-grid');

    const integratedCard = el('button', 'onair-desk-mode-card');
    integratedCard.type = 'button';
    integratedCard.append(
      el('strong', '', 'Built-in Seamless Player'),
      el('span', '', 'Plays right inside On Air with Direct Play / HLS, audio & subtitle picker, and live Jellyfin resume sync.'),
    );

    const externalCard = el('button', 'onair-desk-mode-card');
    externalCard.type = 'button';
    externalCard.append(
      el('strong', '', 'External Windows Player'),
      el(
        'span',
        '',
        window.__onAirDesktop?.isNativeDesktop
          ? 'Hands off raw Direct Play to mpv (with live IPC resume sync), VLC, PotPlayer, or MPC-HC.'
          : 'Available when running the Windows Desktop app (OnAir.exe).',
      ),
    );
    if (!window.__onAirDesktop?.isNativeDesktop) {
      externalCard.disabled = true;
    }

    const externalPanel = el('div', 'onair-desk-ext-panel');

    const pathInput = document.createElement('input');
    pathInput.id = 'onair-ext-player-path';
    pathInput.type = 'text';
    pathInput.spellcheck = false;
    pathInput.placeholder = 'C:\\Program Files\\mpv\\mpv.exe';
    pathInput.value = selectedPath;
    pathInput.addEventListener('input', () => {
      selectedPath = pathInput.value.trim();
    });

    if (detectedPlayers.length > 0) {
      const detectedLabel = el('div', 'onair-field-hint', 'Detected players on this PC:');
      const chipList = el('div', 'onair-desk-player-chips');
      for (const p of detectedPlayers) {
        const chip = el('button', 'onair-desk-player-chip');
        chip.type = 'button';
        chip.textContent = p.supportsIpcSync ? `${p.name} (Auto Resume Sync)` : p.name;
        chip.classList.toggle('is-selected', selectedPath.toLowerCase() === p.executablePath.toLowerCase());
        chip.addEventListener('click', () => {
          selectedPreset = p.preset;
          selectedPath = p.executablePath;
          pathInput.value = p.executablePath;
          chipList.querySelectorAll('.onair-desk-player-chip').forEach((c) => c.classList.remove('is-selected'));
          chip.classList.add('is-selected');
        });
        chipList.appendChild(chip);
      }
      externalPanel.append(detectedLabel, chipList);
    }

    const pathField = el('div', 'onair-field');
    const pathLabel = document.createElement('label');
    pathLabel.htmlFor = 'onair-ext-player-path';
    pathLabel.textContent = 'Player executable path';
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
          : lower.includes('vlc')
            ? 'vlc'
            : lower.includes('potplayer')
              ? 'potplayer'
              : lower.includes('mpc')
                ? 'mpchc'
                : 'custom';
      }
    });
    pathRow.append(pathInput, browseBtn);
    pathField.append(pathLabel, pathRow);
    externalPanel.appendChild(pathField);

    const syncModeUi = () => {
      integratedCard.classList.toggle('is-selected', selectedMode === 'integrated');
      externalCard.classList.toggle('is-selected', selectedMode === 'external');
      externalPanel.classList.toggle('is-hidden', selectedMode !== 'external');
    };
    integratedCard.addEventListener('click', () => {
      selectedMode = 'integrated';
      syncModeUi();
    });
    externalCard.addEventListener('click', () => {
      selectedMode = 'external';
      if (!selectedPath && detectedPlayers.length > 0) {
        selectedPreset = detectedPlayers[0].preset;
        selectedPath = detectedPlayers[0].executablePath;
        pathInput.value = selectedPath;
      }
      syncModeUi();
    });
    syncModeUi();

    modeGrid.append(integratedCard, externalCard);
    playerSection.append(modeGrid, externalPanel);

    // Server connection section
    const connSection = el('section', 'onair-desk-section');
    connSection.appendChild(el('h3', '', 'Jellyfin Server (Local LAN + Tailscale)'));

    const localField = el('div', 'onair-field');
    const localLabel = document.createElement('label');
    localLabel.htmlFor = 'onair-set-local';
    localLabel.textContent = 'Local LAN URL';
    const localInput = document.createElement('input');
    localInput.id = 'onair-set-local';
    localInput.type = 'url';
    localInput.spellcheck = false;
    localInput.value = session.localUrl;
    localField.append(localLabel, localInput);

    const tsField = el('div', 'onair-field');
    const tsLabel = document.createElement('label');
    tsLabel.htmlFor = 'onair-set-ts';
    tsLabel.textContent = 'Tailscale Fallback URL';
    const tsInput = document.createElement('input');
    tsInput.id = 'onair-set-ts';
    tsInput.type = 'url';
    tsInput.spellcheck = false;
    tsInput.value = session.tailscaleUrl;
    tsField.append(tsLabel, tsInput);

    const statusLine = el(
      'div',
      'onair-field-hint',
      `Active: ${session.connectionKind === 'local' ? 'Local LAN' : 'Tailscale'} · ${session.activeUrl}`,
    );

    const connActions = el('div', 'onair-desk-inline-actions');
    const testBtn = el('button', 'onair-btn-quiet', 'Test & Switch Connection');
    testBtn.type = 'button';
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true;
      statusLine.textContent = 'Probing Local LAN → Tailscale…';
      try {
        const local = normalizeServerUrl(localInput.value);
        const ts = normalizeServerUrl(tsInput.value);
        const res = await resolveBestServerUrl(local, ts);
        await this.callbacks.onUpdateServerUrls(local, ts, res.activeUrl, res.kind);
        statusLine.textContent = `Connected via ${res.kind === 'local' ? 'Local LAN' : 'Tailscale'} (${res.info.serverName})`;
      } catch (err) {
        statusLine.textContent = err instanceof Error ? err.message : 'Server unreachable.';
      } finally {
        testBtn.disabled = false;
      }
    });
    connActions.appendChild(testBtn);
    connSection.append(localField, tsField, statusLine, connActions);

    body.append(playerSection, connSection);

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
  }

  public close(): void {
    if (this.dialog) {
      if (this.dialog.open) this.dialog.close();
      this.dialog.remove();
      this.dialog = null;
    }
  }
}
