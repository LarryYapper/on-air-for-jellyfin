import { el } from '../ui/dom';
import {
  formatExternalPlayerName,
  mergeCatalogWithDetected,
  pickBestInstalledExternalPlayer,
  type CatalogPlayerEntry,
} from './playerCatalog';
import type {
  DesktopPlayerMode,
  DesktopPlayerPreferences,
  DetectedExternalPlayer,
} from './types';
import { openExternalLink } from './updater';

export interface PlayerSetupWizardOptions {
  currentPrefs: DesktopPlayerPreferences;
  detectedPlayersOverride?: DetectedExternalPlayer[];
  forceNativeMode?: boolean;
  onComplete: (prefs: DesktopPlayerPreferences) => Promise<void> | void;
  onSkip?: () => Promise<void> | void;
}

export interface PlayerSetupDecision {
  mode: DesktopPlayerMode;
  best: CatalogPlayerEntry | null;
}

/**
 * Chooses the initial wizard decision on Windows: Built-in Seamless Player is the default
 * and recommended option, while also exposing the highest-priority installed external player
 * (Jellyfin Desktop > VLC > PotPlayer > mpv > MPC-HC) for 1-click switching.
 */
export function decideInitialPlayerSetup(
  detected: readonly DetectedExternalPlayer[],
  isNativeDesktop: boolean,
): PlayerSetupDecision {
  const best = isNativeDesktop ? pickBestInstalledExternalPlayer(detected) : null;
  return { mode: 'integrated', best };
}

export class PlayerSetupWizard {
  private dialog: HTMLDialogElement | null = null;

  public async open(opts: PlayerSetupWizardOptions): Promise<void> {
    this.close();

    const isNative = Boolean(opts.forceNativeMode || window.__onAirDesktop?.isNativeDesktop);

    const detectPlayers = async (): Promise<DetectedExternalPlayer[]> => {
      if (opts.detectedPlayersOverride) {
        return opts.detectedPlayersOverride;
      }
      if (isNative && window.__onAirDesktop?.detectExternalPlayers) {
        try {
          return await window.__onAirDesktop.detectExternalPlayers();
        } catch {
          return [];
        }
      }
      return [];
    };

    const dialog = document.createElement('dialog');
    dialog.className = 'onair-modal onair-wizard-dialog';
    const titleId = `onair-wizard-title-${Date.now()}`;
    dialog.setAttribute('aria-labelledby', titleId);
    this.dialog = dialog;

    const surface = el('div', 'onair-wizard-surface');

    const header = el('div', 'onair-wizard-header');
    const titleGroup = el('div', 'onair-wizard-title-group');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    const title = el('h1', 'onair-wizard-title', 'Choose your Windows video player');
    title.id = titleId;
    titleGroup.append(lamp, title);

    const rescanBtn = el('button', 'onair-btn-quiet onair-btn-sm', 'Re-scan PC');
    rescanBtn.type = 'button';
    if (!isNative && !opts.detectedPlayersOverride) {
      rescanBtn.classList.add('is-hidden');
    }
    header.append(titleGroup, rescanBtn);

    const intro = el(
      'p',
      'onair-wizard-intro',
      'Built-in Seamless Player is recommended on Windows — it plays right inside On Air with cinema controls, Picture-in-Picture, subtitle styling, and automatic Jellyfin resume sync. Prefer an external player? Pick one below.',
    );

    const body = el('div', 'onair-wizard-body');
    const footer = el('div', 'onair-wizard-footer');

    const skipBtn = el('button', 'onair-link-btn', 'Decide later');
    skipBtn.type = 'button';
    skipBtn.addEventListener('click', async () => {
      this.close();
      await opts.onSkip?.();
    });

    const finishBtn = el('button', 'onair-btn-primary', 'Continue');
    finishBtn.type = 'button';

    let selectedMode: DesktopPlayerMode = 'integrated';
    let selectedEntry: CatalogPlayerEntry | null = null;

    finishBtn.addEventListener('click', async () => {
      finishBtn.disabled = true;
      const prefs: DesktopPlayerPreferences =
        selectedMode === 'external' && selectedEntry
          ? {
              mode: 'external',
              externalPreset: selectedEntry.preset,
              externalExecutablePath: selectedEntry.executablePath,
            }
          : {
              ...opts.currentPrefs,
              mode: 'integrated',
            };
      this.close();
      await opts.onComplete(prefs);
    });

    footer.append(skipBtn, finishBtn);
    surface.append(header, intro, body, footer);
    dialog.appendChild(surface);

    const renderCatalog = (detectedRaw: DetectedExternalPlayer[], keepUserPick = false) => {
      body.replaceChildren();
      const catalog = mergeCatalogWithDetected(detectedRaw);
      const decision = decideInitialPlayerSetup(detectedRaw, isNative);

      if (!keepUserPick) {
        selectedMode = decision.mode;
        selectedEntry = decision.best;

        // Preserve an already-configured external player when re-opening from Settings.
        if (
          opts.currentPrefs.mode === 'external' &&
          opts.currentPrefs.externalExecutablePath
        ) {
          const existing = catalog.find(
            (c) =>
              c.executablePath &&
              c.executablePath.toLowerCase() ===
                opts.currentPrefs.externalExecutablePath.toLowerCase(),
          );
          if (existing) {
            selectedMode = 'external';
            selectedEntry = existing;
          }
        }
      } else if (selectedMode === 'external' && selectedEntry) {
        const refreshed = catalog.find((c) => c.preset === selectedEntry!.preset && c.installed);
        if (refreshed) {
          selectedEntry = refreshed;
        } else if (decision.best) {
          selectedEntry = decision.best;
        }
      } else if (decision.best) {
        selectedMode = 'external';
        selectedEntry = decision.best;
      }

      const installedCount = catalog.filter((c) => c.installed).length;
      const hasInstalled = installedCount > 0;

      const statusBanner = el(
        'div',
        `onair-wizard-status is-ok`,
      );
      if (!isNative) {
        statusBanner.textContent =
          'Built-in Seamless Player is active and recommended. External players require the native Windows app (OnAir.exe).';
      } else if (hasInstalled) {
        statusBanner.textContent = `Built-in Seamless Player is recommended and pre-selected. We also detected ${installedCount} external player${installedCount === 1 ? '' : 's'} on this PC if you prefer external playback.`;
      } else {
        statusBanner.textContent =
          'Built-in Seamless Player is recommended and ready out of the box. You can also install an external player below and click Re-scan PC anytime.';
      }

      const list = el('div', 'onair-wizard-list');
      const rows: Array<{
        entry: CatalogPlayerEntry;
        row: HTMLElement;
        chooseBtn?: HTMLButtonElement;
      }> = [];

      const builtinRow = el('div', 'onair-wizard-row is-builtin');
      const builtinInfo = el('div', 'onair-wizard-row-info');
      const builtinTitle = el('div', 'onair-wizard-row-title');
      builtinTitle.append(
        el('strong', '', 'Built-in Seamless Player'),
        el('span', 'onair-catalog-tag is-installed', 'Recommended'),
      );
      builtinInfo.append(
        builtinTitle,
        el(
          'p',
          'onair-wizard-row-desc',
          'Plays directly inside On Air with cinema controls, always-on-top Picture-in-Picture, custom subtitle styling, and automatic Jellyfin watch-progress sync.',
        ),
      );
      const builtinChoose = el('button', 'onair-btn-quiet onair-catalog-action-btn', 'Use Built-in');
      builtinChoose.type = 'button';
      builtinChoose.addEventListener('click', () => {
        selectedMode = 'integrated';
        syncUi();
      });
      builtinRow.append(builtinInfo, builtinChoose);

      const syncUi = () => {
        const builtinActive = selectedMode === 'integrated';
        builtinRow.classList.toggle('is-selected', builtinActive);
        builtinRow.classList.toggle('is-dimmed', !builtinActive);
        builtinChoose.textContent = builtinActive ? 'Selected ✓' : 'Use Built-in';
        builtinChoose.classList.toggle('is-selected', builtinActive);

        for (const item of rows) {
          const isChosen =
            selectedMode === 'external' && selectedEntry?.preset === item.entry.preset;
          item.row.classList.toggle('is-selected', isChosen);
          item.row.classList.toggle('is-dimmed', selectedMode === 'external' && !isChosen && item.entry.installed);
          if (item.chooseBtn) {
            item.chooseBtn.textContent = isChosen ? 'Selected ✓' : 'Select';
            item.chooseBtn.classList.toggle('is-selected', isChosen);
          }
        }

        finishBtn.textContent =
          selectedMode === 'external' && selectedEntry
            ? `Use ${selectedEntry.name} & Continue`
            : 'Continue with Built-in Player';

        dialog.setAttribute(
          'aria-description',
          selectedMode === 'external' && selectedEntry
            ? `Selected ${formatExternalPlayerName(selectedEntry.preset, selectedEntry.executablePath)}`
            : 'Selected Built-in Seamless Player',
        );
      };

      // Put Built-in Seamless Player first (recommended), followed by external players in strict recommended order.
      list.appendChild(builtinRow);
      list.appendChild(el('div', 'onair-wizard-divider', 'External Windows Players (Optional)'));

      for (const entry of catalog) {
        const row = el('div', 'onair-wizard-row');
        const info = el('div', 'onair-wizard-row-info');
        const titleRow = el('div', 'onair-wizard-row-title');
        titleRow.appendChild(el('strong', '', entry.name));
        if (entry.supportsIpcSync) {
          titleRow.appendChild(el('span', 'onair-catalog-tag is-sync', 'Auto Resume Sync'));
        }
        if (entry.installed) {
          titleRow.appendChild(el('span', 'onair-catalog-tag is-installed', 'Installed'));
        }
        info.append(titleRow, el('p', 'onair-wizard-row-desc', entry.description));

        const actions = el('div', 'onair-catalog-actions');
        let chooseBtn: HTMLButtonElement | undefined;
        if (entry.installed && entry.executablePath && isNative) {
          chooseBtn = el('button', 'onair-btn-quiet onair-catalog-action-btn', 'Select');
          chooseBtn.type = 'button';
          chooseBtn.addEventListener('click', () => {
            selectedMode = 'external';
            selectedEntry = entry;
            syncUi();
          });
          actions.appendChild(chooseBtn);
        } else {
          const installBtn = el('button', 'onair-btn-quiet onair-catalog-install-btn', 'Install →');
          installBtn.type = 'button';
          installBtn.title = `Open official download page for ${entry.name}`;
          installBtn.addEventListener('click', () => {
            void openExternalLink(entry.downloadUrl);
          });
          actions.appendChild(installBtn);
        }

        row.append(info, actions);
        list.appendChild(row);
        rows.push({ entry, row, chooseBtn });
      }

      body.append(statusBanner, list);
      syncUi();
    };

    rescanBtn.addEventListener('click', async () => {
      rescanBtn.disabled = true;
      rescanBtn.textContent = 'Scanning…';
      try {
        const fresh = await detectPlayers();
        renderCatalog(fresh, true);
      } finally {
        rescanBtn.disabled = false;
        rescanBtn.textContent = 'Re-scan PC';
      }
    });

    const initialDetected = await detectPlayers();
    renderCatalog(initialDetected, false);

    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      skipBtn.click();
    });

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
