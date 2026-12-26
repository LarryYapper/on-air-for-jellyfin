import { onAirApi } from '../api/client';
import {
  createShowAtSlot,
  type DragPayload,
  duplicateShowIntoSlot,
  moveShowSlot,
  removeShowSlot,
  type SlotCoord,
} from '../core/dragDrop';
import { formatDuration } from '../core/time';
import type {
  IsoWeekday,
  LibraryShowSearchItem,
  TrackedShowView,
  UpsertShowRequest,
  UserPreferences,
  WeekPlanResponse,
} from '../core/types';
import { createManagedDialog, type ManagedDialog } from './dialogUtils';
import { createPosterElement, el, ICONS } from './dom';
import { renderInspectorPanel } from './inspectorPanel';
import { renderListView } from './listView';
import { renderMatrixView, serializeDragPayload } from './matrixView';
import { renderSettingsView } from './settingsView';
import { renderWaitingView } from './waitingView';

export interface PlannerModalCallbacks {
  onPlanMutated: () => void;
  onSwitchToMovies: () => void;
  onOpenSetupWizard?: () => void;
  onResetPlan?: () => Promise<void>;
}

type ModalTab = 'week' | 'list' | 'waiting' | 'settings';

export class PlannerModalController {
  private managedDialog: ManagedDialog | null = null;
  private plan: WeekPlanResponse | null = null;
  private activeTab: ModalTab = 'week';
  private selectedSeriesId: string | null = null;
  private selectedDay: IsoWeekday | null = null;
  private searchQuery = '';
  private searchResults: LibraryShowSearchItem[] = [];
  private searchOpen = false;
  private searchTimer: number | null = null;
  private readonly sessionAddedIds = new Set<string>();
  private readonly callbacks: PlannerModalCallbacks;

  constructor(callbacks: PlannerModalCallbacks) {
    this.callbacks = callbacks;
  }

  public async open(initialTab: ModalTab = 'week'): Promise<void> {
    this.activeTab = initialTab;
    this.mountDialog();
    this.renderLoading();

    try {
      this.plan = await onAirApi.getWeekPlan();
      this.render();
    } catch {
      this.renderError('Could not load your Watch Plan. Make sure you are signed in to Jellyfin.');
    }
  }

  public close(): void {
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    const dlg = this.managedDialog;
    this.managedDialog = null;
    this.searchOpen = false;
    void dlg?.close();
  }

  private mountDialog(): void {
    if (this.managedDialog) {
      this.managedDialog.element.remove();
      this.managedDialog = null;
    }

    const managed = createManagedDialog({
      className: 'onair-modal onair-planner-modal',
      labelledById: 'onair-planner-title',
      onCancelIntercept: () => {
        if (this.searchOpen) {
          this.searchOpen = false;
          this.renderSearchDropdown();
          return true;
        }
        if (this.selectedSeriesId) {
          this.selectedSeriesId = null;
          this.selectedDay = null;
          this.render();
          return true;
        }
        return false;
      },
      onClosed: () => {
        if (this.managedDialog === managed) {
          this.managedDialog = null;
        }
        this.searchOpen = false;
      },
    });

    this.managedDialog = managed;
    managed.open();
  }

  private renderLoading(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const title = el('h1', 'onair-visually-hidden', 'On Air Weekly TV Planner');
    title.id = 'onair-planner-title';
    dialog.replaceChildren(title, el('div', 'onair-modal-loading', 'Loading Watch Plan...'));
  }

  private renderError(message: string): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const title = el('h1', 'onair-visually-hidden', 'On Air Weekly TV Planner');
    title.id = 'onair-planner-title';
    const body = el('div', 'onair-modal-loading', message);
    const closeBtn = el('button', 'onair-btn-quiet', 'Close');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.close());
    body.appendChild(closeBtn);
    dialog.replaceChildren(title, body);
  }

  private render(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog || !this.plan) return;
    const plan = this.plan;

    // Preserve selection only if show is still active
    const selectedShow = this.selectedSeriesId
      ? plan.activeShows.find((s) => s.seriesId === this.selectedSeriesId) ?? null
      : null;
    if (!selectedShow) {
      this.selectedSeriesId = null;
      this.selectedDay = null;
    }

    // 1. Unified single-row studio header (Variation A: brand + tabs + inline search + actions)
    const header = el('header', 'onair-modal-header');

    const titleWrap = el('div', 'onair-modal-brand');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    const heading = el('h1', 'onair-modal-title', 'On Air');
    heading.id = 'onair-planner-title';
    titleWrap.append(lamp, heading);

    const tabs = el('div', 'onair-modal-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Planner views');

    const weekTab = this.makeTabButton('week', 'Week');
    const listTab = this.makeTabButton('list', 'List');
    const waitingTab = this.makeWaitingTabButton(plan.waitingShows.length, plan.hasWaitingNewSeason);
    const tabButtons = [weekTab, listTab, waitingTab];

    tabs.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const idx = tabButtons.indexOf(document.activeElement as HTMLButtonElement);
      if (idx < 0) return;
      e.preventDefault();
      const nextIdx = (idx + (e.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length;
      tabButtons[nextIdx].focus();
      tabButtons[nextIdx].click();
    });

    tabs.append(weekTab, listTab, waitingTab);

    header.append(titleWrap, tabs);

    // Inline library search field inside the unified header (Week & List tabs)
    if (this.activeTab === 'week' || this.activeTab === 'list') {
      header.appendChild(this.renderHeaderSearchInput());
    } else {
      header.appendChild(el('div', 'onair-header-spacer'));
    }

    const actions = el('div', 'onair-modal-header-actions');

    if (this.activeTab === 'week' || this.activeTab === 'list') {
      const hiatusToggle = el('button', 'onair-ghost-pill');
      hiatusToggle.type = 'button';
      hiatusToggle.title = plan.preferences.hideHiatus ? 'Show hiatus shows' : 'Hide hiatus shows';
      hiatusToggle.setAttribute('aria-pressed', String(plan.preferences.hideHiatus));
      hiatusToggle.classList.toggle('is-active', plan.preferences.hideHiatus);
      hiatusToggle.append(ICONS.eyeOff(), el('span', '', 'Hiatus'));
      hiatusToggle.addEventListener('click', async () => {
        const updatedPrefs: UserPreferences = {
          ...plan.preferences,
          hideHiatus: !plan.preferences.hideHiatus,
        };
        plan.preferences = updatedPrefs;
        this.render();
        try {
          await onAirApi.updatePreferences(updatedPrefs);
          this.callbacks.onPlanMutated();
        } catch {
          // Non-fatal; keep UI responsive.
        }
      });
      actions.appendChild(hiatusToggle);
    }

    const moviesBtn = el('button', 'onair-header-icon-btn');
    moviesBtn.type = 'button';
    moviesBtn.title = 'Evening Movie Picker';
    moviesBtn.setAttribute('aria-label', 'Open Evening Movie Picker');
    moviesBtn.appendChild(ICONS.film());
    moviesBtn.addEventListener('click', () => {
      this.close();
      this.callbacks.onSwitchToMovies();
    });

    const settingsBtn = el('button', 'onair-header-icon-btn');
    settingsBtn.type = 'button';
    settingsBtn.title = 'Planner Settings';
    settingsBtn.setAttribute('aria-label', 'Planner Settings');
    settingsBtn.setAttribute('aria-pressed', String(this.activeTab === 'settings'));
    settingsBtn.classList.toggle('is-active', this.activeTab === 'settings');
    settingsBtn.appendChild(ICONS.settings());
    settingsBtn.addEventListener('click', () => {
      this.activeTab = this.activeTab === 'settings' ? 'week' : 'settings';
      this.searchOpen = false;
      this.render();
    });

    const closeBtn = el('button', 'onair-header-icon-btn');
    closeBtn.type = 'button';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', 'Close Weekly TV Planner');
    closeBtn.appendChild(ICONS.close());
    closeBtn.addEventListener('click', () => this.close());

    actions.append(moviesBtn, settingsBtn, closeBtn);
    header.appendChild(actions);

    // Search results flyout anchored cleanly right under the header
    const searchDropdown = el('div', 'onair-search-dropdown');
    searchDropdown.id = 'onair-tv-search-dropdown';
    if (this.searchOpen && (this.activeTab === 'week' || this.activeTab === 'list')) {
      this.populateSearchDropdown(searchDropdown);
    }

    // 2. Main workspace area (Seamless hairline Matrix / List / Waiting / Settings + Flush Inspector)
    const workspace = el('div', 'onair-planner-workspace');
    const mainPane = el('div', 'onair-planner-main');
    if (this.activeTab === 'week') {
      mainPane.classList.add('is-flush-grid');
    }

    if (this.activeTab === 'week') {
      mainPane.appendChild(
        renderMatrixView(plan, {
          selectedSeriesId: this.selectedSeriesId,
          selectedDay: this.selectedDay,
          onSelectTile: (seriesId, weekday) => {
            if (this.selectedSeriesId === seriesId && this.selectedDay === weekday) {
              this.selectedSeriesId = null;
              this.selectedDay = null;
            } else {
              this.selectedSeriesId = seriesId;
              this.selectedDay = weekday;
            }
            this.render();
          },
          onRemoveSlot: (seriesId, slot) => {
            void this.handleRemoveSlot(seriesId, slot);
          },
          onDropOnCell: (payload, target, forceDuplicate) => {
            void this.handleDropOnCell(payload, target, forceDuplicate);
          },
          onOpenMovies: () => {
            this.close();
            this.callbacks.onSwitchToMovies();
          },
        }),
      );
    } else if (this.activeTab === 'list') {
      mainPane.appendChild(
        renderListView(plan.activeShows, plan.preferences.hideHiatus, {
          selectedSeriesId: this.selectedSeriesId,
          sessionAddedIds: this.sessionAddedIds,
          onSelectShow: (seriesId, day) => {
            this.selectedSeriesId = seriesId;
            this.selectedDay = day;
            this.render();
          },
          onMoveToWaiting: (seriesId) => {
            void this.handleStatusChange(seriesId, 'waiting');
          },
        }),
      );
    } else if (this.activeTab === 'waiting') {
      mainPane.appendChild(
        renderWaitingView(plan.waitingShows, plan.tmdbConfigured, {
          onRestoreShow: (seriesId) => {
            void this.handleStatusChange(seriesId, 'active');
          },
          onRemoveShow: (seriesId) => {
            void this.handleDeleteShow(seriesId);
          },
        }),
      );
    } else {
      mainPane.appendChild(
        renderSettingsView(plan.preferences, plan.tmdbConfigured, {
          onSavePreferences: async (updated) => {
            await onAirApi.updatePreferences(updated);
            this.plan = await onAirApi.getWeekPlan();
            this.callbacks.onPlanMutated();
            this.render();
          },
          onBack: () => {
            this.activeTab = 'week';
            this.render();
          },
          onRunSetupWizard: this.callbacks.onOpenSetupWizard
            ? () => {
                this.close();
                this.callbacks.onOpenSetupWizard?.();
              }
            : undefined,
          onResetPlan: this.callbacks.onResetPlan
            ? async () => {
                await this.callbacks.onResetPlan?.();
                this.close();
              }
            : undefined,
        }),
      );
    }

    workspace.appendChild(mainPane);

    // Flush hairline docked Right Inspector when a show is selected on Week or List
    if (selectedShow && (this.activeTab === 'week' || this.activeTab === 'list')) {
      workspace.appendChild(
        renderInspectorPanel(selectedShow, this.selectedDay, {
          onClose: () => {
            this.selectedSeriesId = null;
            this.selectedDay = null;
            this.render();
          },
          onUpdateShow: (seriesId, req) => {
            void this.handleUpsertShow(seriesId, req);
          },
          onMoveToWaiting: (seriesId) => {
            void this.handleStatusChange(seriesId, 'waiting');
          },
          onRemoveShow: (seriesId) => {
            void this.handleDeleteShow(seriesId);
          },
        }),
      );
    }

    dialog.replaceChildren(header, searchDropdown, workspace);
  }

  private makeTabButton(tab: ModalTab, label: string): HTMLButtonElement {
    const btn = el('button', 'onair-tab-btn', label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(this.activeTab === tab));
    btn.classList.toggle('is-active', this.activeTab === tab);
    btn.addEventListener('click', () => {
      this.activeTab = tab;
      this.render();
    });
    return btn;
  }

  private makeWaitingTabButton(count: number, hasNewSeason: boolean): HTMLButtonElement {
    const btn = el('button', 'onair-tab-btn');
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(this.activeTab === 'waiting'));
    btn.classList.toggle('is-active', this.activeTab === 'waiting');
    btn.append(el('span', '', `Waiting (${count})`));
    if (hasNewSeason) {
      const dot = el('span', 'onair-new-season-dot');
      dot.title = 'New season available!';
      dot.setAttribute('aria-label', 'New season available');
      btn.appendChild(dot);
    }
    btn.addEventListener('click', () => {
      this.activeTab = 'waiting';
      this.searchOpen = false;
      this.render();
    });
    return btn;
  }

  private renderHeaderSearchInput(): HTMLElement {
    const inputWrap = el('div', 'onair-header-search');
    inputWrap.appendChild(ICONS.search());

    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'onair-search-input';
    input.setAttribute('aria-label', 'Search Jellyfin TV library to add or drag onto grid');
    input.placeholder = 'Search library to drag onto grid…';
    input.value = this.searchQuery;

    input.addEventListener('focus', () => {
      this.searchOpen = true;
      if (this.searchResults.length === 0) {
        void this.runSearch(this.searchQuery);
      } else {
        this.renderSearchDropdown();
      }
    });

    input.addEventListener('input', () => {
      this.searchQuery = input.value;
      this.searchOpen = true;
      if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => {
        void this.runSearch(this.searchQuery);
      }, 180);
    });

    inputWrap.appendChild(input);
    return inputWrap;
  }

  private async runSearch(query: string): Promise<void> {
    try {
      this.searchResults = await onAirApi.searchShows(query, 24);
      this.renderSearchDropdown();
    } catch {
      // Ignore transient search errors.
    }
  }

  private renderSearchDropdown(): void {
    const dropdown = this.managedDialog?.element.querySelector<HTMLElement>('#onair-tv-search-dropdown');
    if (!dropdown) return;
    if (!this.searchOpen) {
      dropdown.classList.remove('is-open');
      dropdown.replaceChildren();
      return;
    }
    this.populateSearchDropdown(dropdown);
  }

  private populateSearchDropdown(dropdown: HTMLElement): void {
    dropdown.replaceChildren();
    if (this.searchResults.length === 0) {
      dropdown.classList.add('is-open');
      dropdown.appendChild(el('div', 'onair-search-empty', 'No matching TV shows in your Jellyfin library.'));
      return;
    }

    dropdown.classList.add('is-open');
    const headerRow = el('div', 'onair-search-drop-head');
    headerRow.appendChild(
      el('span', 'onair-search-drop-tip', 'Drag onto any grid cell, or click to add'),
    );
    const dismissBtn = el('button', 'onair-search-drop-close', 'Hide');
    dismissBtn.type = 'button';
    dismissBtn.addEventListener('click', () => {
      this.searchOpen = false;
      this.renderSearchDropdown();
    });
    headerRow.appendChild(dismissBtn);
    dropdown.appendChild(headerRow);

    const strip = el('div', 'onair-search-results-strip');
    for (const item of this.searchResults) {
      const chip = el('button', 'onair-search-result-card');
      chip.type = 'button';
      chip.draggable = true;
      chip.title = `${item.title} (${formatDuration(item.defaultRuntimeMinutes)}) — drag onto any cell`;

      chip.appendChild(
        createPosterElement(item.seriesId, item.imageTag, item.title, 'onair-search-poster', 96),
      );

      const meta = el('div', 'onair-search-meta');
      meta.appendChild(el('div', 'onair-search-title', item.title));
      const subParts = [formatDuration(item.defaultRuntimeMinutes)];
      if (item.productionYear) subParts.push(String(item.productionYear));
      if (item.isTracked) subParts.push(item.trackedStatus === 'waiting' ? 'Waiting' : 'Scheduled');
      meta.appendChild(el('div', 'onair-search-sub', subParts.join(' · ')));
      chip.appendChild(meta);

      const suggestedMode = item.seriesStatus === 'Continuing' ? 'airing' : 'library';
      chip.addEventListener('dragstart', (e) => {
        serializeDragPayload(e.dataTransfer, {
          kind: 'add-from-search',
          seriesId: item.seriesId,
          modeHint: suggestedMode,
        });
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'copy';
        }
        window.setTimeout(() => {
          dropdown.classList.remove('is-open');
        }, 0);
      });

      chip.addEventListener('click', () => {
        const targetDay: IsoWeekday = this.plan?.currentIsoWeekday ?? 1;
        void this.handleDropOnCell(
          { kind: 'add-from-search', seriesId: item.seriesId, modeHint: 'library' },
          { weekday: targetDay, dayPart: 'evening' },
          false,
        );
        this.searchOpen = false;
      });

      strip.appendChild(chip);
    }

    dropdown.appendChild(strip);
  }

  private findShow(seriesId: string): TrackedShowView | undefined {
    if (!this.plan) return undefined;
    return (
      this.plan.activeShows.find((s) => s.seriesId === seriesId) ??
      this.plan.waitingShows.find((s) => s.seriesId === seriesId)
    );
  }

  private async handleDropOnCell(
    payload: DragPayload,
    target: SlotCoord,
    forceDuplicate: boolean,
  ): Promise<void> {
    const existing = this.findShow(payload.seriesId);

    if (payload.kind === 'add-from-search' || !existing) {
      if (existing) {
        const next = duplicateShowIntoSlot(existing, target);
        this.selectedSeriesId = payload.seriesId;
        this.selectedDay = target.weekday;
        await this.handleUpsertShow(payload.seriesId, next);
      } else {
        const next = createShowAtSlot(target, 'library');
        this.sessionAddedIds.add(payload.seriesId);
        this.selectedSeriesId = payload.seriesId;
        this.selectedDay = target.weekday;
        await this.handleUpsertShow(payload.seriesId, next);
      }
      return;
    }

    if (forceDuplicate || payload.kind === 'duplicate' || !payload.source) {
      const next = duplicateShowIntoSlot(existing, target);
      this.selectedSeriesId = payload.seriesId;
      this.selectedDay = target.weekday;
      await this.handleUpsertShow(payload.seriesId, next);
      return;
    }

    const moved = moveShowSlot(existing, payload.source, target);
    if (!moved) return;
    this.selectedSeriesId = payload.seriesId;
    this.selectedDay = target.weekday;
    await this.handleUpsertShow(payload.seriesId, moved);
  }

  private async handleRemoveSlot(seriesId: string, slot: SlotCoord): Promise<void> {
    const existing = this.findShow(seriesId);
    if (!existing) return;

    const result = removeShowSlot(existing, slot);
    if (result === 'delete') {
      await this.handleDeleteShow(seriesId);
    } else {
      await this.handleUpsertShow(seriesId, result);
    }
  }

  private async handleUpsertShow(seriesId: string, request: UpsertShowRequest): Promise<void> {
    try {
      this.plan = await onAirApi.upsertShow(seriesId, request);
      this.callbacks.onPlanMutated();
      this.render();
    } catch {
      // Keep UI responsive on network error.
    }
  }

  private async handleStatusChange(seriesId: string, status: 'active' | 'waiting'): Promise<void> {
    try {
      this.plan = await onAirApi.updateShowStatus(seriesId, status);
      if (status === 'waiting' && this.selectedSeriesId === seriesId) {
        this.selectedSeriesId = null;
        this.selectedDay = null;
      }
      this.callbacks.onPlanMutated();
      this.render();
    } catch {
      // Ignore transient failure.
    }
  }

  private async handleDeleteShow(seriesId: string): Promise<void> {
    try {
      this.plan = await onAirApi.deleteShow(seriesId);
      if (this.selectedSeriesId === seriesId) {
        this.selectedSeriesId = null;
        this.selectedDay = null;
      }
      this.callbacks.onPlanMutated();
      this.render();
    } catch {
      // Ignore transient failure.
    }
  }
}
