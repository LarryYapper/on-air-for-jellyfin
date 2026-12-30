import { onAirApi } from '../api/client';
import {
  createShowAtSlot,
  type DragPayload,
  duplicateShowIntoSlot,
  moveShowSlot,
  removeShowSlot,
  type SlotCoord,
} from '../core/dragDrop';
import { preloadWeekPlanArtwork } from '../core/imagePreloader';
import { addDaysIso } from '../core/movieSchedule';
import {
  applyOptimisticDeleteShow,
  applyOptimisticDismissUnassigned,
  applyOptimisticShowStatus,
  applyOptimisticUpsertShow,
  type OptimisticShowSeed,
} from '../core/optimistic';
import { formatDuration, formatShortDate, getLocalDateString } from '../core/time';
import type {
  IsoWeekday,
  LibraryShowSearchItem,
  ShowSortBy,
  TrackedShowView,
  UnassignedWatchingShow,
  UpsertShowRequest,
  UserPreferences,
  WeekPlanResponse,
} from '../core/types';
import { createManagedDialog, type ManagedDialog } from './dialogUtils';
import { createClearableSearchBar, createModeSwitcher, createPosterElement, el, ICONS } from './dom';
import { openAddExternalShowModal } from './externalShowModal';
import { renderInspectorPanel } from './inspectorPanel';
import { createLibraryFilterButton } from './libraryFilter';
import { renderListView } from './listView';
import { clearActiveDragPayload, renderMatrixView, serializeDragPayload } from './matrixView';
import { renderSettingsView } from './settingsView';
import { renderUnassignedPanel } from './unassignedPanel';
import { renderWaitingView } from './waitingView';

export interface PlannerModalCallbacks {
  onPlanMutated: () => void;
  onSwitchToMovies: () => void;
  onOpenSetupWizard?: () => void;
  onResetPlan?: () => Promise<void>;
}

type ModalTab = 'week' | 'list' | 'browse' | 'waiting' | 'settings';

const SHOW_BROWSE_PAGE_SIZE = 48;

export class PlannerModalController {
  private managedDialog: ManagedDialog | null = null;
  private plan: WeekPlanResponse | null = null;
  private activeTab: ModalTab = 'week';
  private selectedSeriesId: string | null = null;
  private selectedDay: IsoWeekday | null = null;
  private unassignedRailOpen: boolean | null = null; // null = auto-open when unassigned shows exist
  private searchQuery = '';
  private searchResults: LibraryShowSearchItem[] = [];
  private searchOpen = false;
  private searchTimer: number | null = null;
  private searchAbort: AbortController | null = null;
  // TV Shows Browse Library state
  private browseShows: LibraryShowSearchItem[] = [];
  private browseQuery = '';
  private browseUnwatchedOnly = true;
  private browseExcludeTracked = true;
  private browseSortBy: ShowSortBy = 'dateAdded';
  private browseLoading = false;
  private browseLoaded = false;
  private browseHasMore = false;
  private browseSearchTimer: number | null = null;
  private browseAbort: AbortController | null = null;
  // Week Grid navigation (0 = This week, 1 = Next week, etc.)
  private weekOffset = 0;
  private weekLoading = false;
  private mutationSeq = 0;
  private mutationChain: Promise<void> = Promise.resolve();
  private transientNotice: { message: string; actionLabel?: string; onAction?: () => void } | null = null;
  private noticeTimer: number | null = null;
  private savedMainScrollTop = 0;
  private savedInspScrollTop = 0;
  private readonly sessionAddedIds = new Set<string>();
  private readonly callbacks: PlannerModalCallbacks;

  constructor(callbacks: PlannerModalCallbacks) {
    this.callbacks = callbacks;
  }

  public async open(initialTab?: ModalTab): Promise<void> {
    if (initialTab) {
      this.activeTab = initialTab;
    }
    // Always refresh Browse TV shows on modal open so recently watched shows stay in sync.
    this.browseLoaded = false;
    this.mountDialog();

    // Instant 0ms SWR render from cached WeekPlan with zero spinner flash;
    // only silently revalidate in background when cache is missing, stale, or >60s old.
    const cached = onAirApi.peekWeekPlan();
    const isFresh = onAirApi.isWeekPlanFresh(60_000);
    const openSeq = this.mutationSeq;
    if (cached) {
      this.plan = cached;
      this.render();
      this.restoreSavedScroll();
      if (isFresh) {
        this.prefetchAdjacentWeek(1);
        return;
      }
    } else {
      this.renderLoading();
    }

    try {
      const fresh = await onAirApi.getWeekPlan();
      preloadWeekPlanArtwork(fresh);
      // Only overwrite if no optimistic mutation occurred while the background refresh was in flight.
      if (this.managedDialog && this.mutationSeq === openSeq) {
        this.plan = fresh;
        this.render();
        if (!cached) this.restoreSavedScroll();
      }
      this.prefetchAdjacentWeek(1);
    } catch {
      if (!this.plan) {
        this.renderError('Could not load your Watch Plan. Make sure you are signed in to Jellyfin.');
      }
    }
  }

  private captureScrollPositions(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const main = dialog.querySelector<HTMLElement>('.onair-planner-main');
    if (main) this.savedMainScrollTop = main.scrollTop;
    const insp = dialog.querySelector<HTMLElement>('.onair-inspector-body');
    if (insp) this.savedInspScrollTop = insp.scrollTop;
  }

  private restoreSavedScroll(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const main = dialog.querySelector<HTMLElement>('.onair-planner-main');
    if (main && this.savedMainScrollTop > 0) main.scrollTop = this.savedMainScrollTop;
    const insp = dialog.querySelector<HTMLElement>('.onair-inspector-body');
    if (insp && this.savedInspScrollTop > 0) insp.scrollTop = this.savedInspScrollTop;
  }

  public close(): void {
    this.captureScrollPositions();
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    this.searchAbort?.abort();
    this.searchAbort = null;
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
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

  private showNotice(
    msg: string,
    opts?: { actionLabel?: string; onAction?: () => void; durationMs?: number },
  ): void {
    this.transientNotice = {
      message: msg,
      actionLabel: opts?.actionLabel,
      onAction: opts?.onAction,
    };
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => {
      this.transientNotice = null;
      this.managedDialog?.element.querySelector('.onair-inline-toast')?.remove();
    }, opts?.durationMs ?? (opts?.onAction ? 6500 : 3200));
    this.render();
  }

  private getUnassignedLists(plan: WeekPlanResponse): {
    unassignedTracked: TrackedShowView[];
    watchingUnassigned: UnassignedWatchingShow[];
    totalCount: number;
  } {
    const unassignedTracked = plan.activeShows.filter(
      (s) => s.mode === 'library' && s.weekdays.length === 0,
    );
    const watchingUnassigned = plan.unassignedWatchingShows ?? [];
    return {
      unassignedTracked,
      watchingUnassigned,
      totalCount: unassignedTracked.length + watchingUnassigned.length,
    };
  }

  private render(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog || !this.plan) return;
    const plan = this.plan;

    // Preserve scroll positions across fast re-renders
    const prevMainScroll = dialog.querySelector<HTMLElement>('.onair-planner-main')?.scrollTop ?? 0;
    const prevInspScroll = dialog.querySelector<HTMLElement>('.onair-inspector-body')?.scrollTop ?? 0;

    // Preserve selection only if show is still active
    const selectedShow = this.selectedSeriesId
      ? plan.activeShows.find((s) => s.seriesId === this.selectedSeriesId) ?? null
      : null;
    if (!selectedShow) {
      this.selectedSeriesId = null;
      this.selectedDay = null;
    }

    const { unassignedTracked, watchingUnassigned, totalCount: unassignedCount } =
      this.getUnassignedLists(plan);

    // Auto-show the Unassigned rail on Week view when unassigned shows exist unless the user explicitly closed it
    const shouldShowUnassignedRail =
      this.activeTab === 'week' &&
      !selectedShow &&
      (this.unassignedRailOpen === true || (this.unassignedRailOpen === null && unassignedCount > 0));

    // 1. Unified single-row studio header
    const header = el('header', 'onair-modal-header');

    const titleWrap = el('div', 'onair-modal-brand');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    const heading = el('h1', 'onair-modal-title', 'On Air');
    heading.id = 'onair-planner-title';
    titleWrap.append(lamp, heading);

    const modeSwitcher = createModeSwitcher('tv', {
      onSelectTv: () => {
        if (this.activeTab === 'settings') {
          this.activeTab = 'week';
          this.render();
        }
      },
      onSelectMovies: () => {
        this.close();
        this.callbacks.onSwitchToMovies();
      },
    });

    const divider = el('span', 'onair-header-divider');
    divider.setAttribute('aria-hidden', 'true');

    const tabs = el('div', 'onair-modal-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'TV Planner views');

    const weekTab = this.makeTabButton('week', 'Week');
    const listTab = this.makeTabButton('list', 'List');
    const browseTab = this.makeTabButton('browse', 'Browse');
    const waitingTab = this.makeWaitingTabButton(plan.waitingShows.length, plan.hasWaitingNewSeason);
    const tabButtons = [weekTab, listTab, browseTab, waitingTab];

    tabs.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const idx = tabButtons.indexOf(document.activeElement as HTMLButtonElement);
      if (idx < 0) return;
      e.preventDefault();
      const nextIdx = (idx + (e.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length;
      tabButtons[nextIdx].focus();
      tabButtons[nextIdx].click();
    });

    tabs.append(weekTab, listTab, browseTab, waitingTab);
    header.append(titleWrap, modeSwitcher, divider, tabs);

    // Inline library search field with 1-click clear button (Week & List tabs)
    if (this.activeTab === 'week' || this.activeTab === 'list') {
      header.appendChild(this.renderHeaderSearchInput());
    } else {
      header.appendChild(el('div', 'onair-header-spacer'));
    }

    const actions = el('div', 'onair-modal-header-actions');

    if (this.activeTab === 'week' || this.activeTab === 'list') {
      const addExtBtn = el('button', 'onair-ghost-pill');
      addExtBtn.type = 'button';
      addExtBtn.title = 'Add a show outside Jellyfin (iVysílání, BBC iPlayer, Netflix, etc.)';
      addExtBtn.append(ICONS.plus(12), el('span', '', 'External'));
      addExtBtn.addEventListener('click', () => {
        openAddExternalShowModal({
          tmdbConfigured: Boolean(plan.tmdbConfigured),
          customServices: plan.preferences.customExternalServices ?? [],
          onCreated: (updatedPlan) => {
            this.plan = updatedPlan;
            this.render();
            this.callbacks.onPlanMutated();
          },
        });
      });
      actions.appendChild(addExtBtn);
    }

    if (this.activeTab === 'week') {
      const unassignedBtn = el('button', 'onair-ghost-pill');
      unassignedBtn.type = 'button';
      unassignedBtn.title = shouldShowUnassignedRail
        ? 'Hide unassigned shows column'
        : 'Show unassigned shows in right column to drag onto the grid';
      unassignedBtn.setAttribute('aria-pressed', String(shouldShowUnassignedRail));
      unassignedBtn.classList.toggle('is-active', shouldShowUnassignedRail);
      unassignedBtn.append(
        ICONS.inbox(13),
        el('span', '', unassignedCount > 0 ? `Unassigned (${unassignedCount})` : 'Unassigned'),
      );
      unassignedBtn.addEventListener('click', () => {
        if (this.selectedSeriesId) {
          this.selectedSeriesId = null;
          this.selectedDay = null;
          this.unassignedRailOpen = true;
        } else {
          this.unassignedRailOpen = !shouldShowUnassignedRail;
        }
        this.render();
      });
      actions.appendChild(unassignedBtn);
    }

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

    const settingsBtn = el('button', 'onair-header-icon-btn');
    settingsBtn.type = 'button';
    settingsBtn.title = 'Schedule Preferences';
    settingsBtn.setAttribute('aria-label', 'Schedule Preferences');
    settingsBtn.setAttribute('aria-pressed', String(this.activeTab === 'settings'));
    settingsBtn.classList.toggle('is-active', this.activeTab === 'settings');
    settingsBtn.appendChild(ICONS.sliders());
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

    actions.append(settingsBtn, closeBtn);
    header.appendChild(actions);

    // Search results flyout anchored cleanly right under the header
    const searchDropdown = el('div', 'onair-search-dropdown');
    searchDropdown.id = 'onair-tv-search-dropdown';
    if (this.searchOpen && (this.activeTab === 'week' || this.activeTab === 'list')) {
      this.populateSearchDropdown(searchDropdown);
    }

    // 2. Main workspace area
    const workspace = el('div', 'onair-planner-workspace');
    const mainPane = el('div', 'onair-planner-main');
    if (this.activeTab === 'week') {
      mainPane.classList.add('is-flush-grid');
    }

    if (this.activeTab === 'week') {
      mainPane.appendChild(this.renderWeekNavBar(plan));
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
    } else if (this.activeTab === 'browse') {
      if (!this.browseLoaded && !this.browseLoading) {
        void this.ensureShowBrowseLoaded('initial');
      }
      mainPane.appendChild(this.renderShowBrowseView(plan));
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

    // Flush hairline docked Right Rail: either Show Inspector OR Unassigned Shows drag-and-drop shelf!
    if (selectedShow && (this.activeTab === 'week' || this.activeTab === 'list' || this.activeTab === 'browse')) {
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
          unassignedCount: this.activeTab === 'week' ? unassignedCount : 0,
          onBackToUnassigned: this.activeTab === 'week'
            ? () => {
                this.selectedSeriesId = null;
                this.selectedDay = null;
                this.unassignedRailOpen = true;
                this.render();
              }
            : undefined,
        }),
      );
    } else if (shouldShowUnassignedRail) {
      workspace.appendChild(
        renderUnassignedPanel(unassignedTracked, watchingUnassigned, {
          onClose: () => {
            this.unassignedRailOpen = false;
            this.render();
          },
          onSelectTrackedShow: (seriesId) => {
            this.selectedSeriesId = seriesId;
            this.selectedDay = null;
            this.render();
          },
          onQuickAddWatchingShow: (show) => {
            // Clicking an unassigned watching show opens it in the Inspector immediately (ready to pick days)
            // without forcing an arbitrary weekday!
            const req: UpsertShowRequest = {
              mode: 'library',
              status: 'active',
              weekdays: [],
              weekdayTimeSlots: {},
              preferredTimeOfDay: 'evening',
              airOffsetDays: plan.preferences.defaultAirOffsetDays ?? 0,
              runtimeOverrideMinutes: null,
            };
            this.sessionAddedIds.add(show.seriesId);
            this.selectedSeriesId = show.seriesId;
            this.selectedDay = null;
            void this.handleUpsertShow(show.seriesId, req, {
              title: show.title,
              name: show.name,
              imageTag: show.imageTag,
              defaultRuntimeMinutes: show.defaultRuntimeMinutes,
              productionYear: show.productionYear,
              seriesStatus: show.seriesStatus,
              isEnded: show.isEnded,
            });
          },
          onDismissUnassignedShow: (seriesId, isTracked) => {
            void this.handleDismissUnassignedShow(seriesId, isTracked);
          },
        }),
      );
    }

    const nodes: HTMLElement[] = [header, searchDropdown, workspace];
    if (this.transientNotice) {
      const notice = this.transientNotice;
      const toast = el('div', 'onair-inline-toast');
      toast.setAttribute('role', 'status');
      toast.appendChild(el('span', 'onair-inline-toast-msg', notice.message));
      if (notice.actionLabel && notice.onAction) {
        const actionBtn = el('button', 'onair-inline-toast-action', notice.actionLabel);
        actionBtn.type = 'button';
        actionBtn.addEventListener('click', () => {
          this.transientNotice = null;
          if (this.noticeTimer !== null) {
            window.clearTimeout(this.noticeTimer);
            this.noticeTimer = null;
          }
          notice.onAction?.();
        });
        toast.appendChild(actionBtn);
      }
      nodes.push(toast);
    }

    dialog.replaceChildren(...nodes);

    // Restore scroll offsets smoothly
    const nextMain = dialog.querySelector<HTMLElement>('.onair-planner-main');
    if (nextMain && prevMainScroll > 0) nextMain.scrollTop = prevMainScroll;
    const nextInsp = dialog.querySelector<HTMLElement>('.onair-inspector-body');
    if (nextInsp && prevInspScroll > 0) nextInsp.scrollTop = prevInspScroll;
  }

  private async ensureShowBrowseLoaded(mode: 'initial' | 'reset' | 'more' = 'initial'): Promise<void> {
    if (this.browseLoading) return;
    if (mode === 'initial' && this.browseLoaded) return;
    this.browseAbort?.abort();
    const ctrl = new AbortController();
    this.browseAbort = ctrl;
    this.browseLoading = true;
    const isReset = mode === 'reset' || mode === 'initial';
    const skip = isReset ? 0 : this.browseShows.length;
    if (isReset) {
      this.browseShows = [];
      this.browseHasMore = false;
    }
    if (this.managedDialog && this.activeTab === 'browse') {
      this.render();
    }
    try {
      const trimmed = this.browseQuery.trim();
      const page = await onAirApi.searchShows(trimmed, SHOW_BROWSE_PAGE_SIZE, {
        unwatchedOnly: this.browseUnwatchedOnly,
        excludeTracked: !trimmed && this.browseExcludeTracked,
        sortBy: this.browseSortBy,
        skip,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      if (isReset) {
        this.browseShows = page;
      } else {
        const seen = new Set(this.browseShows.map((s) => s.seriesId));
        const fresh = page.filter((s) => !seen.has(s.seriesId));
        this.browseShows = [...this.browseShows, ...fresh];
      }
      this.browseHasMore = page.length === SHOW_BROWSE_PAGE_SIZE;
      this.browseLoaded = true;
    } catch {
      // Non-fatal / aborted.
    } finally {
      if (this.browseAbort === ctrl) {
        this.browseLoading = false;
        if (this.managedDialog && this.activeTab === 'browse') {
          this.render();
        }
      }
    }
  }

  private renderShowBrowseView(plan: WeekPlanResponse): HTMLElement {
    const wrap = el('div', 'onair-show-browse-wrap');

    const toolbar = el('div', 'onair-show-browse-toolbar');
    const { root: searchRoot } = createClearableSearchBar({
      className: 'onair-show-browse-search',
      placeholder: 'Filter TV library…',
      ariaLabel: 'Filter Jellyfin TV show library',
      value: this.browseQuery,
      onInput: (val) => {
        this.browseQuery = val;
        if (this.browseSearchTimer !== null) window.clearTimeout(this.browseSearchTimer);
        this.browseSearchTimer = window.setTimeout(() => {
          this.browseLoaded = false;
          void this.ensureShowBrowseLoaded('reset');
        }, 180);
      },
      onClear: () => {
        this.browseQuery = '';
        this.browseLoaded = false;
        void this.ensureShowBrowseLoaded('reset');
      },
    });

    const controls = el('div', 'onair-movie-shelf-controls');

    const unwatchedBtn = el(
      'button',
      `onair-movie-filter-pill ${this.browseUnwatchedOnly ? 'is-active' : ''}`,
      this.browseUnwatchedOnly ? 'Unwatched only ✓' : 'Unwatched only',
    );
    unwatchedBtn.type = 'button';
    unwatchedBtn.setAttribute('aria-pressed', String(this.browseUnwatchedOnly));
    unwatchedBtn.addEventListener('click', () => {
      this.browseUnwatchedOnly = !this.browseUnwatchedOnly;
      this.browseLoaded = false;
      void this.ensureShowBrowseLoaded('reset');
    });

    const hideTrackedBtn = el(
      'button',
      `onair-movie-filter-pill ${this.browseExcludeTracked ? 'is-active' : ''}`,
      this.browseExcludeTracked ? 'Hide tracked ✓' : 'Hide tracked',
    );
    hideTrackedBtn.type = 'button';
    hideTrackedBtn.setAttribute('aria-pressed', String(this.browseExcludeTracked));
    hideTrackedBtn.addEventListener('click', () => {
      this.browseExcludeTracked = !this.browseExcludeTracked;
      this.browseLoaded = false;
      void this.ensureShowBrowseLoaded('reset');
    });

    const libFilterBtn = createLibraryFilterButton({
      kind: 'tvshows',
      onChanged: () => {
        this.browseLoaded = false;
        void this.ensureShowBrowseLoaded('reset');
      },
    });

    const sortSel = document.createElement('select');
    sortSel.className = 'onair-movie-sort-select';
    sortSel.setAttribute('aria-label', 'Sort TV shows by');
    for (const opt of [
      { value: 'dateAdded' as ShowSortBy, label: 'Latest added' },
      { value: 'name' as ShowSortBy, label: 'A – Z' },
      { value: 'year' as ShowSortBy, label: 'Release year' },
    ]) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      o.selected = this.browseSortBy === opt.value;
      sortSel.appendChild(o);
    }
    sortSel.addEventListener('change', () => {
      this.browseSortBy = sortSel.value as ShowSortBy;
      this.browseLoaded = false;
      void this.ensureShowBrowseLoaded('reset');
    });

    controls.append(unwatchedBtn, hideTrackedBtn, libFilterBtn, sortSel);
    toolbar.append(searchRoot, controls);
    wrap.appendChild(toolbar);

    const trackedIds = new Set<string>([
      ...plan.activeShows.map((s) => s.seriesId),
      ...plan.waitingShows.map((s) => s.seriesId),
    ]);

    const visibleShows = this.browseShows.filter((s) => {
      if (this.browseUnwatchedOnly && s.isPlayed) return false;
      if (!this.browseQuery.trim() && this.browseExcludeTracked && trackedIds.has(s.seriesId)) {
        return false;
      }
      return true;
    });

    if (this.browseLoading && visibleShows.length === 0) {
      wrap.appendChild(el('div', 'onair-movie-empty', 'Loading TV show library…'));
      return wrap;
    }

    if (visibleShows.length === 0) {
      wrap.appendChild(
        el(
          'div',
          'onair-movie-empty',
          this.browseQuery.trim()
            ? 'No matching TV shows found in your selected libraries.'
            : 'No TV shows found matching your current filters. Adjust Unwatched, Hide tracked, or Libraries above.',
        ),
      );
      return wrap;
    }

    const formatAddedRel = (isoUtc?: string | null): string | null => {
      if (!isoUtc) return null;
      const dt = new Date(isoUtc);
      if (Number.isNaN(dt.getTime())) return null;
      const diffDays = Math.floor((Date.now() - dt.getTime()) / 86_400_000);
      if (diffDays <= 0) return 'Added today';
      if (diffDays === 1) return 'Added yesterday';
      if (diffDays < 30) return `Added ${diffDays}d ago`;
      return `Added ${formatShortDate(isoUtc.slice(0, 10))}`;
    };

    const showAddedDate = this.browseSortBy === 'dateAdded';
    const grid = el('div', 'onair-movie-grid onair-show-browse-grid');
    for (const show of visibleShows) {
      const isTracked = trackedIds.has(show.seriesId) || show.isTracked;
      const card = el('div', `onair-movie-card${this.selectedSeriesId === show.seriesId ? ' is-selected' : ''}`);

      const poster = createPosterElement(
        show.seriesId,
        show.imageTag,
        show.title,
        'onair-movie-card-poster',
        180,
      );

      const info = el('div', 'onair-movie-card-info');
      const titleEl = el('div', 'onair-movie-card-title', show.title);
      titleEl.title = show.title;

      const metaParts: string[] = [];
      if (show.productionYear) metaParts.push(String(show.productionYear));
      if (show.defaultRuntimeMinutes > 0) metaParts.push(`${formatDuration(show.defaultRuntimeMinutes)}/ep`);
      if (showAddedDate) {
        const added = formatAddedRel(show.dateCreatedUtc);
        if (added) metaParts.push(added);
      } else if (show.seriesStatus) {
        metaParts.push(show.seriesStatus);
      }
      const metaEl = el('div', 'onair-movie-card-meta', metaParts.join(' · '));

      const actRow = el('div', 'onair-movie-card-actions');
      const watchedBtn = el('button', `onair-mcard-watched ${show.isPlayed ? 'is-played' : ''}`);
      watchedBtn.type = 'button';
      watchedBtn.title = show.isPlayed ? 'Mark show as unwatched' : 'Mark show as watched';
      watchedBtn.setAttribute(
        'aria-label',
        show.isPlayed ? `Mark ${show.title} as unwatched` : `Mark ${show.title} as watched`,
      );
      watchedBtn.setAttribute('aria-pressed', String(Boolean(show.isPlayed)));
      watchedBtn.appendChild(ICONS.check());
      watchedBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.handleToggleBrowseShowPlayed(show, !show.isPlayed);
      });

      if (isTracked) {
        const openBtn = el('button', 'onair-btn-quiet onair-btn-xs', 'Scheduled ✓');
        openBtn.type = 'button';
        openBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.activeTab = 'week';
          this.selectedSeriesId = show.seriesId;
          this.selectedDay = null;
          this.render();
        });
        actRow.append(watchedBtn, openBtn);
      } else {
        const trackBtn = el('button', 'onair-btn-primary onair-btn-xs', '+ Track');
        trackBtn.type = 'button';
        trackBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          void this.handleTrackFromBrowse(show);
        });
        actRow.append(watchedBtn, trackBtn);
      }

      info.append(titleEl, metaEl, actRow);
      card.append(poster, info);
      card.addEventListener('click', () => {
        if (isTracked) {
          this.activeTab = 'week';
          this.selectedSeriesId = show.seriesId;
          this.selectedDay = null;
          this.render();
        } else {
          void this.handleTrackFromBrowse(show);
        }
      });
      grid.appendChild(card);
    }

    wrap.appendChild(grid);

    if (this.browseHasMore) {
      const moreWrap = el('div', 'onair-movie-load-more-wrap');
      const moreBtn = el(
        'button',
        'onair-btn-quiet onair-movie-load-more',
        this.browseLoading ? 'Loading…' : 'Load more shows',
      );
      moreBtn.type = 'button';
      moreBtn.disabled = this.browseLoading;
      moreBtn.addEventListener('click', () => {
        void this.ensureShowBrowseLoaded('more');
      });
      moreWrap.appendChild(moreBtn);
      wrap.appendChild(moreWrap);
    }

    return wrap;
  }

  private async handleToggleBrowseShowPlayed(
    show: LibraryShowSearchItem,
    nextPlayed: boolean,
  ): Promise<void> {
    const prevList = this.browseShows;
    this.browseShows = this.browseShows.map((s) =>
      s.seriesId === show.seriesId ? { ...s, isPlayed: nextPlayed } : s,
    );
    this.render();
    try {
      await onAirApi.setShowPlayed(show.seriesId, nextPlayed);
      this.callbacks.onPlanMutated();
      this.showNotice(
        nextPlayed ? `Marked "${show.title}" as watched` : `Marked "${show.title}" as unwatched`,
      );
    } catch {
      this.browseShows = prevList;
      this.showNotice('Could not update watched status.');
    }
  }

  private async handleTrackFromBrowse(show: LibraryShowSearchItem): Promise<void> {
    if (!this.plan) return;
    const defaultWeekday = (this.plan.currentIsoWeekday || 1) as IsoWeekday;
    const req: UpsertShowRequest = {
      mode: 'library',
      status: 'active',
      weekdays: [defaultWeekday],
      weekdayTimeSlots: { [defaultWeekday]: ['evening'] },
      preferredTimeOfDay: 'evening',
      airOffsetDays: this.plan.preferences.defaultAirOffsetDays ?? 0,
      runtimeOverrideMinutes: null,
    };
    this.sessionAddedIds.add(show.seriesId);
    // Switch straight to the 7x3 visual Weekly Planner so the user sees full context while placing the show.
    this.activeTab = 'week';
    this.selectedSeriesId = show.seriesId;
    this.selectedDay = defaultWeekday;
    await this.handleUpsertShow(show.seriesId, req, {
      title: show.title,
      name: show.name,
      imageTag: show.imageTag,
      productionYear: show.productionYear,
      defaultRuntimeMinutes: show.defaultRuntimeMinutes,
      seriesStatus: show.seriesStatus,
      isEnded: show.isEnded,
    });
  }

  private renderWeekNavBar(plan: WeekPlanResponse): HTMLElement {
    const bar = el('div', 'onair-week-nav-bar');

    const labelText = this.weekOffset === 0
      ? 'This week'
      : this.weekOffset === 1
        ? 'Next week'
        : this.weekOffset === -1
          ? 'Last week'
          : this.weekOffset > 1
            ? `In ${this.weekOffset} weeks`
            : `${Math.abs(this.weekOffset)} weeks ago`;

    const rangeText =
      plan.weekStartDate && plan.weekEndDate
        ? `${formatShortDate(plan.weekStartDate)} – ${formatShortDate(plan.weekEndDate)}`
        : '';

    const left = el('div', 'onair-week-nav-left');
    left.appendChild(el('span', 'onair-week-nav-title', labelText));
    if (rangeText) {
      left.appendChild(el('span', 'onair-week-nav-range', rangeText));
    }

    const navWrap = el('div', 'onair-week-nav-right');
    if (this.weekLoading) {
      const spinner = el('span', 'onair-week-nav-spinner');
      spinner.setAttribute('role', 'status');
      spinner.setAttribute('aria-label', 'Loading week');
      navWrap.appendChild(spinner);
    }

    const nav = el('div', 'onair-movie-cal-nav');
    const prevBtn = el('button', 'onair-cal-nav-btn');
    prevBtn.type = 'button';
    prevBtn.disabled = this.weekLoading || this.weekOffset <= 0;
    prevBtn.title = 'Previous week';
    prevBtn.setAttribute('aria-label', 'Previous week');
    prevBtn.appendChild(ICONS.chevronLeft(13));
    prevBtn.addEventListener('click', () => {
      if (this.weekOffset > 0) {
        void this.switchWeekOffset(this.weekOffset - 1);
      }
    });

    const todayBtn = el('button', 'onair-cal-nav-today', 'This week');
    todayBtn.type = 'button';
    todayBtn.disabled = this.weekLoading || this.weekOffset === 0;
    todayBtn.addEventListener('click', () => {
      void this.switchWeekOffset(0);
    });

    const nextBtn = el('button', 'onair-cal-nav-btn');
    nextBtn.type = 'button';
    nextBtn.disabled = this.weekLoading;
    nextBtn.title = 'Next week';
    nextBtn.setAttribute('aria-label', 'Next week');
    nextBtn.appendChild(ICONS.chevronRight(13));
    nextBtn.addEventListener('click', () => {
      void this.switchWeekOffset(this.weekOffset + 1);
    });

    nav.append(prevBtn, todayBtn, nextBtn);
    navWrap.appendChild(nav);
    bar.append(left, navWrap);
    return bar;
  }

  private prefetchAdjacentWeek(offset: number): void {
    if (offset <= 0) return;
    const targetDate = addDaysIso(getLocalDateString(new Date()), offset * 7);
    if (onAirApi.peekWeekPlan(targetDate)) return;
    window.setTimeout(() => {
      if (!this.managedDialog) return;
      void onAirApi.getWeekPlan(targetDate).catch(() => {});
    }, 250);
  }

  private async switchWeekOffset(nextOffset: number): Promise<void> {
    if (this.weekLoading) return;
    this.weekOffset = Math.max(0, nextOffset);
    const targetDate =
      this.weekOffset === 0
        ? undefined
        : addDaysIso(getLocalDateString(new Date()), this.weekOffset * 7);

    // 0ms instant swap if already prefetched/cached!
    const cached = onAirApi.peekWeekPlan(targetDate);
    if (cached) {
      this.plan = cached;
      this.render();
      this.prefetchAdjacentWeek(this.weekOffset + 1);
      return;
    }

    this.weekLoading = true;
    this.render();
    try {
      const fresh = await onAirApi.getWeekPlan(targetDate);
      if (this.managedDialog) {
        this.plan = fresh;
      }
      this.prefetchAdjacentWeek(this.weekOffset + 1);
    } catch {
      this.showNotice('Could not load that week.');
    } finally {
      this.weekLoading = false;
      if (this.managedDialog) {
        this.render();
      }
    }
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
    const { root } = createClearableSearchBar({
      placeholder: 'Search library to drag onto grid…',
      ariaLabel: 'Search Jellyfin TV library to add or drag onto grid',
      value: this.searchQuery,
      onFocus: () => {
        this.searchOpen = true;
        if (this.searchResults.length === 0) {
          void this.runSearch(this.searchQuery);
        } else {
          this.renderSearchDropdown();
        }
      },
      onInput: (val) => {
        this.searchQuery = val;
        this.searchOpen = true;
        if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
        this.searchTimer = window.setTimeout(() => {
          void this.runSearch(this.searchQuery);
        }, 100);
      },
      onClear: () => {
        this.searchQuery = '';
        if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
        this.searchAbort?.abort();
        this.searchOpen = true;
        void this.runSearch('');
      },
    });
    return root;
  }

  private async runSearch(query: string): Promise<void> {
    this.searchAbort?.abort();
    const ctrl = new AbortController();
    this.searchAbort = ctrl;
    try {
      this.searchResults = await onAirApi.searchShows(query, 24, ctrl.signal);
      if (!ctrl.signal.aborted) {
        this.renderSearchDropdown();
      }
    } catch {
      // Ignore aborted / transient search errors.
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
      const chip = el('div', 'onair-search-result-card');
      chip.setAttribute('role', 'button');
      chip.tabIndex = 0;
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

      const suggestedMode = !item.isEnded && item.seriesStatus === 'Continuing' ? 'airing' : 'library';
      chip.addEventListener('dragstart', (e) => {
        serializeDragPayload(e.dataTransfer, {
          kind: 'add-from-search',
          seriesId: item.seriesId,
          modeHint: suggestedMode,
          sourceOrigin: 'search',
        });
        window.setTimeout(() => {
          dropdown.classList.remove('is-open');
        }, 0);
      });
      chip.addEventListener('dragend', () => {
        clearActiveDragPayload();
        this.searchOpen = false;
      });

      const addByClick = () => {
        const targetDay: IsoWeekday = this.plan?.currentIsoWeekday ?? 1;
        void this.handleDropOnCell(
          {
            kind: 'add-from-search',
            seriesId: item.seriesId,
            modeHint: 'library',
            sourceOrigin: 'search',
          },
          { weekday: targetDay, dayPart: 'evening' },
          false,
        );
      };
      chip.addEventListener('click', addByClick);
      chip.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          addByClick();
        }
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

  private findSeedMeta(seriesId: string): OptimisticShowSeed | undefined {
    const fromSearch = this.searchResults.find((s) => s.seriesId === seriesId);
    if (fromSearch) {
      return {
        title: fromSearch.title,
        name: fromSearch.name,
        imageTag: fromSearch.imageTag,
        defaultRuntimeMinutes: fromSearch.defaultRuntimeMinutes,
        productionYear: fromSearch.productionYear,
        seriesStatus: fromSearch.seriesStatus,
        isEnded: fromSearch.isEnded,
      };
    }
    const fromWatching = this.plan?.unassignedWatchingShows?.find((s) => s.seriesId === seriesId);
    if (fromWatching) {
      return {
        title: fromWatching.title,
        name: fromWatching.name,
        imageTag: fromWatching.imageTag,
        defaultRuntimeMinutes: fromWatching.defaultRuntimeMinutes,
        productionYear: fromWatching.productionYear,
        seriesStatus: fromWatching.seriesStatus,
        isEnded: fromWatching.isEnded,
      };
    }
    return undefined;
  }

  private clearAndCloseSearch(): void {
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    this.searchAbort?.abort();
    this.searchAbort = null;
    this.searchQuery = '';
    this.searchResults = [];
    this.searchOpen = false;

    const dialog = this.managedDialog?.element;
    if (dialog) {
      const input = dialog.querySelector<HTMLInputElement>('.onair-search-input');
      if (input) {
        input.value = '';
        input.blur();
      }
      const clearBtn = dialog.querySelector<HTMLButtonElement>('.onair-search-clear-btn');
      if (clearBtn) {
        clearBtn.hidden = true;
      }
      dialog.querySelector('.onair-header-search')?.classList.remove('has-value');
    }

    this.renderSearchDropdown();
  }

  private async handleDropOnCell(
    payload: DragPayload,
    target: SlotCoord,
    forceDuplicate: boolean,
  ): Promise<void> {
    const existing = this.findShow(payload.seriesId);
    const seed = this.findSeedMeta(payload.seriesId);
    const isFromUnassigned = payload.sourceOrigin === 'unassigned';
    const isFromSearch =
      payload.sourceOrigin === 'search' ||
      (payload.kind === 'add-from-search' && !isFromUnassigned);

    if (isFromSearch) {
      this.clearAndCloseSearch();
    }

    if (isFromUnassigned) {
      // Keep the Unassigned rail open after dragging onto the grid instead of auto-opening Inspector.
      this.unassignedRailOpen = true;
    }

    if (payload.kind === 'add-from-search' || !existing) {
      if (existing) {
        const next = duplicateShowIntoSlot(existing, target);
        await this.handleUpsertShow(payload.seriesId, next);
      } else {
        const next = createShowAtSlot(target, 'library');
        this.sessionAddedIds.add(payload.seriesId);
        await this.handleUpsertShow(payload.seriesId, next, seed);
      }
      return;
    }

    if (forceDuplicate || payload.kind === 'duplicate' || !payload.source) {
      const next = duplicateShowIntoSlot(existing, target);
      if (!isFromUnassigned && !isFromSearch && this.selectedSeriesId === payload.seriesId) {
        this.selectedDay = target.weekday;
      }
      await this.handleUpsertShow(payload.seriesId, next);
      return;
    }

    const moved = moveShowSlot(existing, payload.source, target);
    if (!moved) return;
    if (this.selectedSeriesId === payload.seriesId) {
      this.selectedDay = target.weekday;
    }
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

  /**
   * Executes a 0ms optimistic state update immediately, then commits sequentially to the server.
   * Only the latest mutation reconciles the UI so rapid multi-clicks never jitter or overwrite each other!
   */
  private enqueueOptimisticMutation(
    applyOptimistic: (current: WeekPlanResponse) => WeekPlanResponse,
    commitServer: () => Promise<WeekPlanResponse>,
    errorMessage: string,
  ): Promise<void> {
    if (!this.plan) return Promise.resolve();
    const rollbackPlan = this.plan;
    const seq = ++this.mutationSeq;

    // 1. Instant 0ms local render
    this.plan = applyOptimistic(this.plan);
    this.render();

    // 2. Serialized server commit
    const job = this.mutationChain.then(async () => {
      try {
        const fresh = await commitServer();
        this.callbacks.onPlanMutated();
        if (this.managedDialog && this.mutationSeq === seq) {
          this.plan = fresh;
          this.render();
        }
      } catch {
        if (this.managedDialog && this.mutationSeq === seq) {
          this.plan = rollbackPlan;
          this.showNotice(errorMessage);
        }
      }
    });

    this.mutationChain = job.catch(() => {});
    return job;
  }

  private handleUpsertShow(
    seriesId: string,
    request: UpsertShowRequest,
    seed?: OptimisticShowSeed,
  ): Promise<void> {
    return this.enqueueOptimisticMutation(
      (cur) => applyOptimisticUpsertShow(cur, seriesId, request, seed),
      () => onAirApi.upsertShow(seriesId, request),
      'Could not save schedule change. Please try again.',
    );
  }

  private handleStatusChange(seriesId: string, status: 'active' | 'waiting'): Promise<void> {
    if (status === 'waiting' && this.selectedSeriesId === seriesId) {
      this.selectedSeriesId = null;
      this.selectedDay = null;
    }
    return this.enqueueOptimisticMutation(
      (cur) => applyOptimisticShowStatus(cur, seriesId, status),
      () => onAirApi.updateShowStatus(seriesId, status),
      'Could not update show status.',
    );
  }

  private handleDeleteShow(seriesId: string): Promise<void> {
    const removed =
      this.plan?.activeShows.find((s) => s.seriesId === seriesId) ??
      this.plan?.waitingShows.find((s) => s.seriesId === seriesId) ??
      null;

    if (this.selectedSeriesId === seriesId) {
      this.selectedSeriesId = null;
      this.selectedDay = null;
    }

    const promise = this.enqueueOptimisticMutation(
      (cur) => applyOptimisticDeleteShow(cur, seriesId),
      () => onAirApi.deleteShow(seriesId),
      'Could not remove show.',
    );

    if (removed) {
      const restoredSlots: Record<number, ('morning' | 'afternoon' | 'evening')[]> = {};
      for (const [k, v] of Object.entries(removed.weekdayTimeSlots ?? {})) {
        const dayNum = Number(k);
        if (!Number.isNaN(dayNum) && v && v.length > 0) {
          restoredSlots[dayNum] = [...v];
        }
      }
      const restoreReq: UpsertShowRequest = {
        mode: removed.mode,
        status: removed.status,
        weekdays: [...removed.weekdays],
        weekdayTimeSlots: restoredSlots,
        preferredTimeOfDay: removed.preferredTimeOfDay,
        airOffsetDays: removed.airOffsetDays,
        runtimeOverrideMinutes: removed.runtimeOverrideMinutes ?? null,
        constrainAiringWeekdays: removed.mode === 'airing' ? removed.weekdays.length > 0 : undefined,
      };
      const restoreSeed: OptimisticShowSeed = {
        title: removed.title,
        name: removed.name,
        imageTag: removed.imageTag,
        defaultRuntimeMinutes: removed.defaultRuntimeMinutes,
        productionYear: removed.productionYear,
        seriesStatus: removed.seriesStatus,
        isEnded: removed.isEnded,
      };

      this.showNotice(`Removed "${removed.title}"`, {
        actionLabel: 'Undo',
        durationMs: 7000,
        onAction: () => {
          void this.handleUpsertShow(removed.seriesId, restoreReq, restoreSeed);
        },
      });
    }

    return promise;
  }

  private handleDismissUnassignedShow(seriesId: string, isTracked: boolean): Promise<void> {
    if (this.selectedSeriesId === seriesId) {
      this.selectedSeriesId = null;
      this.selectedDay = null;
    }
    return this.enqueueOptimisticMutation(
      (cur) => applyOptimisticDismissUnassigned(cur, seriesId),
      async () => {
        if (isTracked) {
          await onAirApi.deleteShow(seriesId);
        }
        return await onAirApi.dismissUnassignedShow(seriesId);
      },
      'Could not skip unassigned show.',
    );
  }
}
