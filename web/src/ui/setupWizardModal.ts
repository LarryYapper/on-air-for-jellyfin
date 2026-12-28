import { onAirApi } from '../api/client';
import { AUDIO_LANGUAGE_OPTIONS, SUBTITLE_LANGUAGE_OPTIONS } from '../core/languagePrefs';
import {
  applyRhythmPreset,
  autoSpreadLibraryShows,
  buildApplySelections,
  buildDraftForShow,
  buildInitialShowDrafts,
  buildSkippedSeriesIds,
  computeWizardWeekPreview,
  detectMatchingPreset,
  getDraftSlotsForWeekday,
  RHYTHM_PRESETS,
  shiftWeekday,
  toggleDraftWeekday,
  toggleDraftWeekdaySlot,
  type WizardShowDraft,
} from '../core/onboarding';
import {
  ALL_DAY_PARTS,
  ALL_WEEKDAYS,
  DAY_PART_LABEL,
  formatDuration,
  formatHour,
  WEEKDAY_SHORT,
} from '../core/time';
import type {
  DayPlanResponse,
  HomeSectionPosition,
  IsoWeekday,
  LibraryShowSearchItem,
  MovieEveningBehavior,
  OnboardingDiscoveryResponse,
  OnboardingShowAction,
  OnboardingShowCandidate,
  UserPreferences,
} from '../core/types';
import { createManagedDialog, type ManagedDialog } from './dialogUtils';
import { createClearableSearchBar, createPosterElement, dayPartIcon, el, ICONS } from './dom';

export interface SetupWizardCallbacks {
  onCompleted: (freshDayPlan: DayPlanResponse) => void;
}

type WizardStepId = 'tmdb' | 'rhythm' | 'shows' | 'review';
type ShowFilter = 'all' | 'watching' | 'airing' | 'caughtUp';

const WEEKDAY_LETTER: Record<IsoWeekday, string> = {
  1: 'M',
  2: 'T',
  3: 'W',
  4: 'T',
  5: 'F',
  6: 'S',
  7: 'S',
};

export class SetupWizardModalController {
  private managedDialog: ManagedDialog | null = null;
  private discovery: OnboardingDiscoveryResponse | null = null;
  private discoveryLoading = false;
  private discoveryError: string | null = null;
  private seededDetectedCount: number | null = null;
  private prefs: UserPreferences | null = null;
  private shows: OnboardingShowCandidate[] = [];
  private showsById = new Map<string, OnboardingShowCandidate>();
  private drafts = new Map<string, WizardShowDraft>();
  private selectedMovieIds = new Set<string>();
  private steps: WizardStepId[] = ['rhythm', 'shows', 'review'];
  private stepIndex = 0;
  private lastRenderedStepIndex = -1;

  // Step 1 (TMDB) local state
  private tmdbInput = '';
  private tmdbShowSecret = false;
  private tmdbBusy = false;
  private tmdbStatus: { ok: boolean; message: string } | null = null;
  private tmdbReplaceOpen = false;

  // Step 3 (Shows) local state
  private showFilter: ShowFilter = 'all';
  private autoSpreadFeedback: string | null = null;
  private fallbackSearchQuery = '';
  private fallbackSearchResults: LibraryShowSearchItem[] = [];
  private fallbackSearchTimer: number | null = null;

  // Step 4 (Finish) state
  private saving = false;
  private saveError: string | null = null;

  private readonly callbacks: SetupWizardCallbacks;

  constructor(callbacks: SetupWizardCallbacks) {
    this.callbacks = callbacks;
  }

  public async open(initialStep?: WizardStepId, seedDayPlan?: DayPlanResponse | null): Promise<void> {
    this.tmdbInput = '';
    this.tmdbShowSecret = false;
    this.tmdbBusy = false;
    this.tmdbStatus = null;
    this.tmdbReplaceOpen = false;
    this.showFilter = 'all';
    this.autoSpreadFeedback = null;
    this.fallbackSearchQuery = '';
    this.fallbackSearchResults = [];
    this.saving = false;
    this.saveError = null;
    this.discoveryError = null;
    this.discoveryLoading = true;
    this.seededDetectedCount = seedDayPlan?.detectedWatchingCount ?? null;

    this.mountDialog();

    if (seedDayPlan) {
      // Open immediately (0ms wait!) using the Home DayPlan metadata while candidates load in the background.
      const seedDiscovery: OnboardingDiscoveryResponse = {
        isAdmin: Boolean(seedDayPlan.isAdmin),
        tmdbConfigured: Boolean(seedDayPlan.tmdbConfigured),
        setupCompleted: Boolean(seedDayPlan.preferences.setupCompleted),
        preferences: seedDayPlan.preferences,
        shows: [],
        movies: [],
      };
      this.hydrateDiscovery(seedDiscovery, true);
      if (initialStep) {
        const idx = this.steps.indexOf(initialStep);
        this.stepIndex = idx >= 0 ? idx : 0;
      } else {
        this.stepIndex = 0;
      }
      this.render();
    } else {
      this.renderLoading();
    }

    try {
      const data = await onAirApi.getOnboardingCandidates();
      this.discoveryLoading = false;
      this.hydrateDiscovery(data, !seedDayPlan);
      if (!seedDayPlan) {
        if (initialStep) {
          const idx = this.steps.indexOf(initialStep);
          this.stepIndex = idx >= 0 ? idx : 0;
        } else {
          this.stepIndex = 0;
        }
      }
      if (this.managedDialog) {
        const curStep = this.steps[this.stepIndex];
        if (!seedDayPlan || curStep === 'shows' || curStep === 'review') {
          this.render();
        } else {
          // Update the "Your Shows (N)" step pill in-place without disturbing focus in Step 1/2 inputs.
          const showsIdx = this.steps.indexOf('shows');
          const pills = this.managedDialog.element.querySelectorAll<HTMLButtonElement>('.onair-wizard-step-pill');
          const labelSpan = showsIdx >= 0 ? pills[showsIdx]?.querySelectorAll('span')[1] : null;
          if (labelSpan) {
            labelSpan.textContent = `Your Shows (${this.shows.length})`;
          }
        }
      }
    } catch {
      this.discoveryLoading = false;
      if (seedDayPlan) {
        this.discoveryError = 'Could not scan your library automatically. You can still search shows below.';
        if (this.managedDialog) {
          this.render();
        }
      } else {
        this.renderError('Could not load your Jellyfin library for setup. Make sure you are signed in.');
      }
    }
  }

  public close(): void {
    if (this.fallbackSearchTimer !== null) {
      window.clearTimeout(this.fallbackSearchTimer);
      this.fallbackSearchTimer = null;
    }
    const dlg = this.managedDialog;
    this.managedDialog = null;
    void dlg?.close();
  }

  private hydrateDiscovery(data: OnboardingDiscoveryResponse, resetDrafts: boolean): void {
    this.discovery = data;
    this.steps = data.isAdmin
      ? ['tmdb', 'rhythm', 'shows', 'review']
      : ['rhythm', 'shows', 'review'];

    if (resetDrafts || !this.prefs) {
      this.prefs = {
        slotBudgets: { ...data.preferences.slotBudgets },
        dailyBudgets: {
          defaultMinutes: data.preferences.dailyBudgets?.defaultMinutes ?? 120,
          perDayOverrides: { ...(data.preferences.dailyBudgets?.perDayOverrides ?? {}) },
        },
        timeWindows: { ...data.preferences.timeWindows },
        titleDisplay: data.preferences.titleDisplay,
        hideHiatus: data.preferences.hideHiatus,
        homePosition: data.preferences.homePosition,
        hideHomeWhenBothDaysEmpty: data.preferences.hideHomeWhenBothDaysEmpty,
        movieEveningBehavior: data.preferences.movieEveningBehavior ?? 'pauseEveningTv',
        defaultAirOffsetDays: data.preferences.defaultAirOffsetDays ?? 0,
        setupCompleted: data.preferences.setupCompleted,
        setupDismissed: data.preferences.setupDismissed,
      };
    }

    this.shows = [...data.shows];
    this.showsById = new Map(this.shows.map((s) => [s.seriesId, s]));

    if (resetDrafts) {
      this.drafts = buildInitialShowDrafts(this.shows, this.prefs.defaultAirOffsetDays ?? 0);
      this.selectedMovieIds = new Set(
        data.movies.filter((m) => !m.alreadyInWatchlist).slice(0, 6).map((m) => m.movieId),
      );
    } else {
      // Populate freshly arrived background candidates without resetting the user's Step 1/2 prefs or manual picks.
      const defaultOffset = this.prefs.defaultAirOffsetDays ?? 0;
      for (const show of this.shows) {
        const existing = this.drafts.get(show.seriesId);
        if (!existing) {
          this.drafts.set(show.seriesId, buildDraftForShow(show, defaultOffset));
        } else if (
          !show.alreadyTracked &&
          existing.weekdays.length === 0 &&
          show.isAiringNow &&
          existing.action === 'library'
        ) {
          existing.action = 'airing';
        }
      }

      if (this.selectedMovieIds.size === 0 && data.movies.length > 0) {
        this.selectedMovieIds = new Set(
          data.movies.filter((m) => !m.alreadyInWatchlist).slice(0, 6).map((m) => m.movieId),
        );
      }
    }
  }

  private mountDialog(): void {
    if (this.managedDialog) {
      this.managedDialog.element.remove();
      this.managedDialog = null;
    }

    const managed = createManagedDialog({
      className: 'onair-modal onair-wizard-modal',
      labelledById: 'onair-wizard-title',
      onClosed: () => {
        if (this.managedDialog === managed) {
          this.managedDialog = null;
        }
      },
    });

    this.managedDialog = managed;
    managed.open();
  }

  private renderLoading(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const title = el('h1', 'onair-visually-hidden', 'On Air Setup Wizard');
    title.id = 'onair-wizard-title';
    dialog.replaceChildren(
      title,
      el('div', 'onair-modal-loading', 'Scanning Continue Watching & Next Up...'),
    );
  }

  private renderError(message: string): void {
    const dialog = this.managedDialog?.element;
    if (!dialog) return;
    const title = el('h1', 'onair-visually-hidden', 'On Air Setup Wizard');
    title.id = 'onair-wizard-title';
    const body = el('div', 'onair-modal-loading', message);
    const closeBtn = el('button', 'onair-btn-quiet', 'Close');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.close());
    body.appendChild(closeBtn);
    dialog.replaceChildren(title, body);
  }

  private render(): void {
    const dialog = this.managedDialog?.element;
    if (!dialog || !this.discovery || !this.prefs) return;

    // Preserve scroll position on same-step re-renders (e.g., toggling weekday or daypart pills in Step 3!).
    const sameStep = this.lastRenderedStepIndex === this.stepIndex;
    const prevBodyScroll = sameStep
      ? (dialog.querySelector<HTMLElement>('.onair-wizard-body')?.scrollTop ?? 0)
      : 0;
    const prevMovieScroll = sameStep
      ? (dialog.querySelector<HTMLElement>('.onair-wizard-movie-grid')?.scrollTop ?? 0)
      : 0;
    this.lastRenderedStepIndex = this.stepIndex;

    const currentStep = this.steps[this.stepIndex] ?? 'rhythm';

    // Header
    const header = el('header', 'onair-modal-header onair-wizard-header');
    const brand = el('div', 'onair-modal-brand');
    const lamp = el('span', 'onair-lamp');
    lamp.setAttribute('aria-hidden', 'true');
    const title = el('h1', 'onair-modal-title', 'On Air');
    title.id = 'onair-wizard-title';
    const badge = el('span', 'onair-wizard-head-tag', 'Setup Guide');
    brand.append(lamp, title, badge);

    const stepper = el('nav', 'onair-wizard-stepper');
    stepper.setAttribute('aria-label', 'Setup steps');
    const showsCountLabel = this.discoveryLoading
      ? (this.seededDetectedCount ? `Your Shows (${this.seededDetectedCount}…)` : 'Your Shows (…) ')
      : `Your Shows (${this.shows.length})`;

    const stepLabels: Record<WizardStepId, string> = {
      tmdb: 'TMDB',
      rhythm: 'Rhythm & Home',
      shows: showsCountLabel,
      review: 'Movies & Finish',
    };

    this.steps.forEach((id, idx) => {
      const btn = el('button', 'onair-wizard-step-pill');
      btn.type = 'button';
      btn.classList.toggle('is-active', idx === this.stepIndex);
      btn.classList.toggle('is-done', idx < this.stepIndex);
      btn.append(
        el('span', 'onair-wizard-step-num', String(idx + 1)),
        el('span', '', stepLabels[id]),
      );
      btn.addEventListener('click', () => {
        this.stepIndex = idx;
        this.render();
      });
      stepper.appendChild(btn);
    });

    const closeBtn = el('button', 'onair-header-icon-btn');
    closeBtn.type = 'button';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', 'Close Setup Wizard');
    closeBtn.appendChild(ICONS.close());
    closeBtn.addEventListener('click', () => this.close());

    header.append(brand, stepper, closeBtn);

    // Body
    const body = el('div', 'onair-wizard-body');
    if (currentStep === 'tmdb') {
      body.appendChild(this.renderTmdbStep());
    } else if (currentStep === 'rhythm') {
      body.appendChild(this.renderRhythmStep());
    } else if (currentStep === 'shows') {
      body.appendChild(this.renderShowsStep());
    } else {
      body.appendChild(this.renderReviewStep());
    }

    // Footer
    const footer = el('footer', 'onair-wizard-footer');
    const leftGroup = el('div', 'onair-wizard-footer-left');
    if (this.stepIndex > 0) {
      const backBtn = el('button', 'onair-btn-quiet', '← Back');
      backBtn.type = 'button';
      backBtn.addEventListener('click', () => {
        this.stepIndex = Math.max(0, this.stepIndex - 1);
        this.render();
      });
      leftGroup.appendChild(backBtn);
    } else {
      leftGroup.appendChild(
        el('span', 'onair-wizard-foot-hint', 'You can change any of this later in Settings.'),
      );
    }

    const rightGroup = el('div', 'onair-wizard-footer-right');
    if (this.saveError) {
      rightGroup.appendChild(el('span', 'onair-wizard-err-inline', this.saveError));
    }

    if (currentStep === 'tmdb' && !this.discovery.tmdbConfigured) {
      const skipBtn = el('button', 'onair-btn-quiet', 'Skip (Jellyfin only)');
      skipBtn.type = 'button';
      skipBtn.addEventListener('click', () => {
        this.stepIndex++;
        this.render();
      });
      rightGroup.appendChild(skipBtn);
    }

    if (this.stepIndex < this.steps.length - 1) {
      const nextBtn = el('button', 'onair-btn-primary', 'Next →');
      nextBtn.type = 'button';
      nextBtn.addEventListener('click', () => {
        this.stepIndex = Math.min(this.steps.length - 1, this.stepIndex + 1);
        this.render();
      });
      rightGroup.appendChild(nextBtn);
    } else {
      const finishBtn = el(
        'button',
        'onair-btn-primary onair-wizard-finish-btn',
        this.saving ? 'Saving Schedule…' : 'Finish & Show on Home',
      );
      finishBtn.type = 'button';
      finishBtn.disabled = this.saving;
      finishBtn.addEventListener('click', () => {
        void this.handleFinish();
      });
      rightGroup.appendChild(finishBtn);
    }

    footer.append(leftGroup, rightGroup);
    dialog.replaceChildren(header, body, footer);

    if (prevBodyScroll > 0) {
      body.scrollTop = prevBodyScroll;
    }
    if (prevMovieScroll > 0) {
      const mg = body.querySelector<HTMLElement>('.onair-wizard-movie-grid');
      if (mg) mg.scrollTop = prevMovieScroll;
    }
  }

  // ---------- Step 1: Admin TMDB Connection ----------
  private renderTmdbStep(): HTMLElement {
    const wrap = el('section', 'onair-wizard-step');
    const configured = this.discovery?.tmdbConfigured ?? false;

    wrap.append(
      el('h2', 'onair-wizard-step-title', 'Connect TMDB for Live Air Dates'),
      el(
        'p',
        'onair-wizard-step-desc',
        'Optional, server-wide admin setting. Connecting a free TMDB API key lets On Air automatically detect currently airing episodes, show exact upcoming air dates, and light up "New season available!" on Waiting shows before files land on disk.',
      ),
    );

    const card = el('div', 'onair-wizard-card');

    if (configured && !this.tmdbReplaceOpen) {
      const okRow = el('div', 'onair-wizard-tmdb-ok');
      const dot = el('span', 'onair-wizard-ok-dot');
      const txtWrap = el('div', 'onair-wizard-tmdb-ok-text');
      txtWrap.append(
        el('strong', '', 'TMDB is connected on this server'),
        el('span', '', 'Stored server-side only (never exposed to browsers).'),
      );
      const replaceBtn = el('button', 'onair-btn-quiet', 'Update key');
      replaceBtn.type = 'button';
      replaceBtn.addEventListener('click', () => {
        this.tmdbReplaceOpen = true;
        this.tmdbStatus = null;
        this.render();
      });
      okRow.append(dot, txtWrap, replaceBtn);
      card.appendChild(okRow);
    } else {
      const lbl = el('label', 'onair-field-label', 'TMDB v3 API Key or v4 Read Access Token');
      lbl.htmlFor = 'onair-wizard-tmdb-input';

      const inputRow = el('div', 'onair-wizard-tmdb-row');
      const input = document.createElement('input');
      input.id = 'onair-wizard-tmdb-input';
      input.type = this.tmdbShowSecret ? 'text' : 'password';
      input.className = 'onair-input onair-wizard-tmdb-input';
      input.placeholder = 'Paste your TMDB API key or v4 token…';
      input.autocomplete = 'off';
      input.value = this.tmdbInput;
      input.addEventListener('input', () => {
        this.tmdbInput = input.value;
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          void this.handleTestSaveTmdb();
        }
      });

      const toggleVis = el('button', 'onair-btn-quiet', this.tmdbShowSecret ? 'Hide' : 'Show');
      toggleVis.type = 'button';
      toggleVis.addEventListener('click', () => {
        this.tmdbShowSecret = !this.tmdbShowSecret;
        this.render();
      });

      const testBtn = el(
        'button',
        'onair-btn-primary',
        this.tmdbBusy ? 'Testing…' : 'Test & Save',
      );
      testBtn.type = 'button';
      testBtn.disabled = this.tmdbBusy;
      testBtn.addEventListener('click', () => {
        void this.handleTestSaveTmdb();
      });

      inputRow.append(input, toggleVis, testBtn);
      card.append(lbl, inputRow);

      const hint = el('p', 'onair-wizard-card-hint');
      hint.append(
        document.createTextNode('Get a free key in ~1 minute at '),
      );
      const link = document.createElement('a');
      link.href = 'https://www.themoviedb.org/settings/api';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'onair-wizard-link';
      link.textContent = 'themoviedb.org/settings/api';
      hint.append(
        link,
        document.createTextNode('. Saved securely in Jellyfin plugin configuration — never sent back to browsers.'),
      );
      card.appendChild(hint);
    }

    if (this.tmdbStatus) {
      const banner = el(
        'div',
        `onair-wizard-status-banner ${this.tmdbStatus.ok ? 'is-ok' : 'is-err'}`,
        this.tmdbStatus.message,
      );
      card.appendChild(banner);
    }

    wrap.appendChild(card);

    // Benefits micro-list
    const perks = el('div', 'onair-wizard-perks');
    for (const [heading, detail] of [
      ['Smart Airing Detection', 'Automatically distinguishes actively airing shows from bingeable library shows in Step 3.'],
      ['Upcoming Drop Dates', 'Displays exact next episode air dates and hiatus return tooltips across your week.'],
      ['Waiting Shelf Alerts', 'Flags returning shows the moment a new season premieres.'],
    ]) {
      const p = el('div', 'onair-wizard-perk');
      p.append(el('div', 'onair-wizard-perk-title', heading), el('div', 'onair-wizard-perk-desc', detail));
      perks.appendChild(p);
    }
    wrap.appendChild(perks);

    return wrap;
  }

  private async handleTestSaveTmdb(): Promise<void> {
    if (this.tmdbBusy) return;
    this.tmdbBusy = true;
    this.tmdbStatus = null;
    this.render();

    try {
      const res = await onAirApi.testAndSaveTmdbKey(this.tmdbInput.trim());
      this.tmdbStatus = { ok: res.valid, message: res.message };
      if (res.valid && res.saved && this.discovery) {
        this.discovery.tmdbConfigured = res.configured;
        this.tmdbReplaceOpen = false;
        // Refresh candidates with live TMDB airing data right away!
        try {
          const refreshed = await onAirApi.getOnboardingCandidates();
          this.hydrateDiscovery(refreshed, false);
          this.tmdbStatus = {
            ok: true,
            message: `${res.message} Show air dates refreshed.`,
          };
        } catch {
          // Non-fatal if candidate refresh fails.
        }
      }
    } catch {
      this.tmdbStatus = { ok: false, message: 'Failed to contact server TMDB check endpoint.' };
    } finally {
      this.tmdbBusy = false;
      this.render();
    }
  }

  // ---------- Step 2: Watch Rhythm, Air Offset & Home Layout ----------
  private renderRhythmStep(): HTMLElement {
    const prefs = this.prefs!;
    const wrap = el('section', 'onair-wizard-step');

    wrap.append(
      el('h2', 'onair-wizard-step-title', 'Set Your Watch Rhythm & Home Layout'),
      el(
        'p',
        'onair-wizard-step-desc',
        'Pick a pacing preset to power your weekly budget bars and auto-spread suggestions, plus choose where On Air lives on Home.',
      ),
    );

    const activePreset = detectMatchingPreset(prefs);
    const presetGrid = el('div', 'onair-wizard-preset-grid');

    for (const preset of RHYTHM_PRESETS) {
      const btn = el('button', 'onair-wizard-preset-card');
      btn.type = 'button';
      btn.classList.toggle('is-active', activePreset === preset.id);
      btn.setAttribute('aria-pressed', String(activePreset === preset.id));

      const top = el('div', 'onair-wizard-preset-top');
      top.append(
        el('span', 'onair-wizard-preset-name', preset.label),
        el('span', 'onair-wizard-preset-tag', preset.tagline),
      );
      btn.append(top, el('div', 'onair-wizard-preset-detail', preset.detail));

      btn.addEventListener('click', () => {
        this.prefs = applyRhythmPreset(prefs, preset.id);
        this.render();
      });
      presetGrid.appendChild(btn);
    }
    wrap.appendChild(presetGrid);

    // Compact 2x2 tuning grid
    const grid = el('div', 'onair-wizard-opts-grid');

    // 1. Default Air Offset
    const offsetCard = el('div', 'onair-wizard-opt-card');
    offsetCard.append(
      el('div', 'onair-field-label', 'Default Airing Release Offset'),
      el(
        'div',
        'onair-wizard-opt-hint',
        'Choose +1d if shows typically drop overnight in your timezone.',
      ),
    );
    const offsetSeg = el('div', 'onair-seg-control');
    const currentOffset = prefs.defaultAirOffsetDays ?? 0;
    for (const d of [0, 1, 2, 3]) {
      const b = el('button', 'onair-seg-opt', d === 0 ? '+0d Same day' : `+${d}d`);
      b.type = 'button';
      b.classList.toggle('is-active', currentOffset === d);
      b.addEventListener('click', () => {
        prefs.defaultAirOffsetDays = d;
        for (const draft of this.drafts.values()) {
          draft.airOffsetDays = d;
        }
        this.render();
      });
      offsetSeg.appendChild(b);
    }
    offsetCard.appendChild(offsetSeg);
    grid.appendChild(offsetCard);

    // 2. Home Row Placement
    const homeCard = el('div', 'onair-wizard-opt-card');
    const homeLabel = el('label', 'onair-field-label', 'Home Screen Placement');
    homeLabel.htmlFor = 'onair-wiz-home-pos';
    const homeSel = document.createElement('select');
    homeSel.id = 'onair-wiz-home-pos';
    homeSel.className = 'onair-select';
    for (const opt of [
      { value: 'afterMyMedia', label: 'After My Media (Recommended)' },
      { value: 'top', label: 'Very top of Home screen' },
      { value: 'afterContinueWatching', label: 'After Continue Watching' },
    ]) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      o.selected = prefs.homePosition === opt.value;
      homeSel.appendChild(o);
    }
    homeSel.addEventListener('change', () => {
      prefs.homePosition = homeSel.value as HomeSectionPosition;
    });

    const hideEmptyRow = el('label', 'onair-wizard-check-inline');
    const hideEmptyCb = document.createElement('input');
    hideEmptyCb.type = 'checkbox';
    hideEmptyCb.checked = prefs.hideHomeWhenBothDaysEmpty;
    hideEmptyCb.addEventListener('change', () => {
      prefs.hideHomeWhenBothDaysEmpty = hideEmptyCb.checked;
    });
    hideEmptyRow.append(hideEmptyCb, el('span', '', 'Hide row when both Today & Tomorrow are empty'));
    homeCard.append(homeLabel, homeSel, hideEmptyRow);
    grid.appendChild(homeCard);

    // 3. Movie Night Clash Rule
    const movieCard = el('div', 'onair-wizard-opt-card');
    movieCard.append(
      el('div', 'onair-field-label', 'Movie Night TV Clash Rule'),
      el('div', 'onair-wizard-opt-hint', 'What happens to regular evening Library TV when a movie is planned?'),
    );
    const movieSeg = el('div', 'onair-seg-control');
    const currentMovieBehavior = prefs.movieEveningBehavior ?? 'pauseEveningTv';
    for (const opt of [
      { value: 'pauseEveningTv' as MovieEveningBehavior, label: 'Pause evening TV' },
      { value: 'coexist' as MovieEveningBehavior, label: 'Show both' },
    ]) {
      const b = el('button', 'onair-seg-opt', opt.label);
      b.type = 'button';
      b.classList.toggle('is-active', currentMovieBehavior === opt.value);
      b.addEventListener('click', () => {
        prefs.movieEveningBehavior = opt.value;
        this.render();
      });
      movieSeg.appendChild(b);
    }
    movieCard.appendChild(movieSeg);
    grid.appendChild(movieCard);

    // 4. Time Windows
    const winCard = el('div', 'onair-wizard-opt-card');
    winCard.append(
      el('div', 'onair-field-label', 'Daypart Start Hours'),
      el('div', 'onair-wizard-opt-hint', 'Highlights the active part of the day on Home.'),
    );
    const winRow = el('div', 'onair-wizard-win-row');
    winRow.append(
      this.makeHourMini('Morning', prefs.timeWindows.morningStartHour, (h) => {
        prefs.timeWindows.morningStartHour = h;
      }),
      this.makeHourMini('Afternoon', prefs.timeWindows.afternoonStartHour, (h) => {
        prefs.timeWindows.afternoonStartHour = h;
      }),
      this.makeHourMini('Evening', prefs.timeWindows.eveningStartHour, (h) => {
        prefs.timeWindows.eveningStartHour = h;
      }),
    );
    winCard.appendChild(winRow);
    grid.appendChild(winCard);

    // 5. Preferred Audio & Subtitle Languages
    const langCard = el('div', 'onair-wizard-opt-card');
    langCard.append(
      el('div', 'onair-field-label', 'Audio & Subtitles'),
      el('div', 'onair-wizard-opt-hint', 'Auto-selected when playing shows and movies in On Air.'),
    );

    const audioLbl = el('label', 'onair-wizard-win-lbl', 'Preferred audio track');
    audioLbl.htmlFor = 'onair-wiz-audio-lang';
    const audioSel = document.createElement('select');
    audioSel.id = 'onair-wiz-audio-lang';
    audioSel.className = 'onair-select onair-select-compact';
    const curAudio = (prefs.preferredAudioLanguage ?? 'original').toLowerCase();
    for (const opt of AUDIO_LANGUAGE_OPTIONS) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      o.selected = curAudio === opt.value;
      audioSel.appendChild(o);
    }
    audioSel.addEventListener('change', () => {
      prefs.preferredAudioLanguage = audioSel.value;
    });

    const subLbl = el('label', 'onair-wizard-win-lbl', 'Preferred subtitle language');
    subLbl.htmlFor = 'onair-wiz-sub-lang';
    const subSel = document.createElement('select');
    subSel.id = 'onair-wiz-sub-lang';
    subSel.className = 'onair-select onair-select-compact';
    const curSub = (prefs.preferredSubtitleLanguage ?? 'off').toLowerCase();
    for (const opt of SUBTITLE_LANGUAGE_OPTIONS) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      o.selected = curSub === opt.value;
      subSel.appendChild(o);
    }
    subSel.addEventListener('change', () => {
      prefs.preferredSubtitleLanguage = subSel.value;
    });

    langCard.append(audioLbl, audioSel, subLbl, subSel);
    grid.appendChild(langCard);

    wrap.appendChild(grid);
    return wrap;
  }

  private makeHourMini(label: string, value: number, onChange: (h: number) => void): HTMLElement {
    const col = el('div', 'onair-wizard-win-col');
    col.appendChild(el('span', 'onair-wizard-win-lbl', label));
    const sel = document.createElement('select');
    sel.className = 'onair-select onair-select-compact';
    sel.setAttribute('aria-label', `${label} start hour`);
    for (let h = 0; h < 24; h++) {
      const o = document.createElement('option');
      o.value = String(h);
      o.textContent = formatHour(h);
      o.selected = h === value;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => onChange(parseInt(sel.value, 10)));
    col.appendChild(sel);
    return col;
  }

  // ---------- Step 3: Auto-Recognized Shows ----------
  private renderShowsStep(): HTMLElement {
    const prefs = this.prefs!;
    const wrap = el('section', 'onair-wizard-step onair-wizard-shows-step');

    const summary = computeWizardWeekPreview(this.drafts, this.showsById, prefs);

    const topRow = el('div', 'onair-wizard-shows-head');
    const titleBlock = el('div', '');
    titleBlock.append(
      el('h2', 'onair-wizard-step-title', 'Assign Your Watching Shows'),
      el(
        'p',
        'onair-wizard-step-desc',
        'Auto-discovered from Continue Watching, Next Up, and caught-up returning shows. Assign weekly days, keep airing shows automatic, park finished seasons in Waiting, or Skip anything you don’t want scheduled.',
      ),
    );
    topRow.appendChild(titleBlock);
    wrap.appendChild(topRow);

    if (this.discoveryLoading) {
      wrap.appendChild(
        el('div', 'onair-wizard-card onair-wizard-empty-inline', 'Loading your Continue Watching & Next Up shows…'),
      );
      return wrap;
    }

    if (this.discoveryError) {
      wrap.appendChild(el('div', 'onair-wizard-status-banner is-err', this.discoveryError));
    }

    if (this.shows.length === 0) {
      wrap.appendChild(this.renderEmptyShowsFallback());
      return wrap;
    }

    // Filter bar + 1-click Auto-Spread action
    const toolbar = el('div', 'onair-wizard-shows-toolbar');
    const filters = el('div', 'onair-wizard-filter-group');

    const watchingCount = this.shows.filter((s) => s.source !== 'caughtUp').length;
    const airingCount = this.shows.filter((s) => s.isAiringNow).length;
    const caughtUpCount = this.shows.filter((s) => s.source === 'caughtUp').length;

    const filterDefs: Array<{ id: ShowFilter; label: string }> = [
      { id: 'all', label: `All (${this.shows.length})` },
      { id: 'watching', label: `Watching (${watchingCount})` },
      { id: 'airing', label: `Airing (${airingCount})` },
      { id: 'caughtUp', label: `Caught Up (${caughtUpCount})` },
    ];

    for (const f of filterDefs) {
      const btn = el('button', 'onair-wizard-filter-btn', f.label);
      btn.type = 'button';
      btn.classList.toggle('is-active', this.showFilter === f.id);
      btn.addEventListener('click', () => {
        this.showFilter = f.id;
        this.render();
      });
      filters.appendChild(btn);
    }

    const actions = el('div', 'onair-wizard-shows-actions');
    const spreadBtn = el('button', 'onair-btn-secondary onair-wizard-spread-btn');
    spreadBtn.type = 'button';
    spreadBtn.title = 'Distribute all Library shows evenly across Mon–Sun within your daily budget';
    spreadBtn.append(ICONS.calendarGrid(), el('span', '', 'Auto-spread Library shows'));
    spreadBtn.disabled = summary.libraryCount === 0;
    spreadBtn.addEventListener('click', () => {
      this.drafts = autoSpreadLibraryShows(this.drafts, this.showsById, prefs, true);
      this.autoSpreadFeedback = `Spread ${summary.libraryCount} Library show(s) evenly across your week.`;
      this.render();
    });
    actions.appendChild(spreadBtn);

    toolbar.append(filters, actions);
    wrap.appendChild(toolbar);

    // Live count strip + feedback
    const metaStrip = el('div', 'onair-wizard-counts-strip');
    metaStrip.append(
      el('span', 'onair-wizard-count-chip', `${summary.libraryCount} Library`),
      el('span', 'onair-wizard-count-chip is-airing', `${summary.airingCount} Airing`),
      el('span', 'onair-wizard-count-chip is-waiting', `${summary.waitingCount} Waiting`),
      el('span', 'onair-wizard-count-chip is-muted', `${summary.skippedCount} Skipped`),
    );
    if (this.autoSpreadFeedback) {
      metaStrip.appendChild(el('span', 'onair-wizard-spread-toast', this.autoSpreadFeedback));
    } else if (summary.unassignedLibraryCount > 0) {
      metaStrip.appendChild(
        el(
          'span',
          'onair-wizard-unassigned-hint',
          `${summary.unassignedLibraryCount} Library show(s) still need days — click pills or Auto-spread`,
        ),
      );
    }
    wrap.appendChild(metaStrip);

    // Filtered list of show cards
    const filtered = this.shows.filter((s) => {
      if (this.showFilter === 'watching') return s.source !== 'caughtUp';
      if (this.showFilter === 'airing') return s.isAiringNow;
      if (this.showFilter === 'caughtUp') return s.source === 'caughtUp';
      return true;
    });

    const list = el('div', 'onair-wizard-show-list');
    if (filtered.length === 0) {
      list.appendChild(el('div', 'onair-wizard-empty-inline', 'No shows match this filter.'));
    } else {
      for (const show of filtered) {
        const draft = this.drafts.get(show.seriesId);
        if (draft) {
          list.appendChild(this.renderShowCandidateRow(show, draft));
        }
      }
    }
    wrap.appendChild(list);

    return wrap;
  }

  private renderShowCandidateRow(show: OnboardingShowCandidate, draft: WizardShowDraft): HTMLElement {
    const row = el('article', 'onair-wizard-show-row');
    row.classList.toggle('is-skipped', draft.action === 'skip');
    row.classList.toggle('is-airing', draft.action === 'airing');
    row.classList.toggle('is-waiting', draft.action === 'waiting');

    // Poster
    row.appendChild(
      createPosterElement(show.seriesId, show.imageTag, show.title, 'onair-wizard-show-poster', 100),
    );

    // Main content column
    const content = el('div', 'onair-wizard-show-main');

    const topLine = el('div', 'onair-wizard-show-top');
    const titleGroup = el('div', 'onair-wizard-show-title-group');
    titleGroup.appendChild(el('div', 'onair-wizard-show-title', show.title));

    const badges = el('div', 'onair-wizard-show-badges');
    const sourceText =
      show.source === 'continueWatching'
        ? show.resumePercent
          ? `Continue Watching · ${show.resumePercent}%`
          : 'Continue Watching'
        : show.source === 'caughtUp'
          ? 'Caught Up'
          : show.nextEpisodeCode
            ? `Next Up · ${show.nextEpisodeCode}`
            : 'Next Up';
    badges.appendChild(el('span', `onair-wizard-source-pill is-${show.source}`, sourceText));

    if (show.isAiringNow) {
      const airDayStr = show.detectedAirWeekday
        ? ` · ${WEEKDAY_SHORT[shiftWeekday(show.detectedAirWeekday, draft.airOffsetDays)]}`
        : '';
      const airPill = el('span', 'onair-wizard-airing-pill');
      airPill.append(el('span', 'onair-airing-inline-dot'), document.createTextNode(`Airing${airDayStr}`));
      badges.appendChild(airPill);
    } else if (show.nextAirDate) {
      badges.appendChild(el('span', 'onair-wizard-return-pill', `Returns ${show.nextAirDate}`));
    }

    badges.appendChild(
      el('span', 'onair-wizard-runtime-pill', formatDuration(show.defaultRuntimeMinutes)),
    );
    titleGroup.appendChild(badges);

    // 4-way mode selector (Airing disabled when series has ended)
    const isEnded = Boolean(show.isEnded);
    const modeSeg = el('div', 'onair-wizard-mode-seg');
    const modes: Array<{ id: OnboardingShowAction; label: string }> = [
      { id: 'library', label: 'Library' },
      { id: 'airing', label: 'Airing' },
      { id: 'waiting', label: 'Waiting' },
      { id: 'skip', label: 'Skip' },
    ];
    for (const m of modes) {
      const btn = el('button', 'onair-wizard-mode-btn', m.label);
      btn.type = 'button';
      const disabled = m.id === 'airing' && isEnded;
      btn.disabled = disabled;
      if (disabled) {
        btn.title = 'This show has ended and cannot use Airing mode';
      }
      btn.classList.toggle('is-active', draft.action === m.id);
      btn.setAttribute('aria-pressed', String(draft.action === m.id));
      btn.addEventListener('click', () => {
        if (disabled) return;
        draft.action = m.id;
        if (m.id === 'airing') {
          draft.constrainAiringDays = false;
        }
        this.autoSpreadFeedback = null;
        this.render();
      });
      modeSeg.appendChild(btn);
    }

    topLine.append(titleGroup, modeSeg);
    content.appendChild(topLine);

    // Contextual assignment bar
    const controls = el('div', 'onair-wizard-show-controls');

    if (draft.action === 'library') {
      const dayStrip = el('div', 'onair-wizard-day-pills');
      for (const wd of ALL_WEEKDAYS) {
        const active = draft.weekdays.includes(wd);
        const btn = el('button', 'onair-wizard-day-pill', WEEKDAY_LETTER[wd]);
        btn.type = 'button';
        btn.title = WEEKDAY_SHORT[wd];
        btn.setAttribute('aria-label', `${show.title}: ${WEEKDAY_SHORT[wd]}`);
        btn.setAttribute('aria-pressed', String(active));
        btn.classList.toggle('is-active', active);
        btn.addEventListener('click', () => {
          toggleDraftWeekday(draft, wd);
          this.autoSpreadFeedback = null;
          this.render();
        });
        dayStrip.appendChild(btn);
      }

      controls.appendChild(dayStrip);
      if (draft.weekdays.length === 0) {
        controls.appendChild(el('span', 'onair-wizard-pick-note', 'Pick day(s) or Auto-spread'));
      } else {
        const legend = el('span', 'onair-daypart-legend is-inline');
        legend.setAttribute('aria-hidden', 'true');
        for (const part of ALL_DAY_PARTS) {
          const item = el('span', 'onair-daypart-legend-item');
          item.append(dayPartIcon(part, 11), el('span', '', DAY_PART_LABEL[part]));
          legend.appendChild(item);
        }
        controls.appendChild(legend);
      }
    } else if (draft.action === 'airing') {
      const autoLabel = show.detectedAirWeekday
        ? `On air day · ${WEEKDAY_SHORT[shiftWeekday(show.detectedAirWeekday, draft.airOffsetDays)]}${draft.airOffsetDays > 0 ? ` (+${draft.airOffsetDays}d)` : ''}`
        : `On air day${draft.airOffsetDays > 0 ? ` (+${draft.airOffsetDays}d)` : ''}`;

      const autoBtn = el('button', 'onair-wizard-air-toggle', autoLabel);
      autoBtn.type = 'button';
      autoBtn.title = 'Appear automatically on the weekday each episode releases';
      autoBtn.classList.toggle('is-active', !draft.constrainAiringDays);
      autoBtn.addEventListener('click', () => {
        draft.constrainAiringDays = false;
        draft.weekdays = [];
        draft.weekdayTimeSlots = {};
        this.render();
      });

      const limitBtn = el('button', 'onair-wizard-air-toggle', 'Hold for specific days');
      limitBtn.type = 'button';
      limitBtn.title = 'Wait until your next chosen weekday after the episode airs';
      limitBtn.classList.toggle('is-active', draft.constrainAiringDays);
      limitBtn.addEventListener('click', () => {
        draft.constrainAiringDays = true;
        if (draft.weekdays.length === 0) {
          draft.weekdays = [6, 7];
          draft.weekdayTimeSlots = { 6: [draft.dayPart], 7: [draft.dayPart] };
        }
        this.render();
      });

      controls.append(autoBtn, limitBtn);

      if (draft.constrainAiringDays) {
        const dayStrip = el('div', 'onair-wizard-day-pills');
        for (const wd of ALL_WEEKDAYS) {
          const active = draft.weekdays.includes(wd);
          const btn = el('button', 'onair-wizard-day-pill', WEEKDAY_LETTER[wd]);
          btn.type = 'button';
          btn.title = WEEKDAY_SHORT[wd];
          btn.classList.toggle('is-active', active);
          btn.addEventListener('click', () => {
            toggleDraftWeekday(draft, wd);
            this.render();
          });
          dayStrip.appendChild(btn);
        }
        controls.appendChild(dayStrip);
      } else {
        controls.appendChild(this.renderSlotMiniToggle(draft));
      }
    } else if (draft.action === 'waiting') {
      const waitMsg = show.nextAirDate
        ? `Parked in Waiting tab — alerts when new episodes arrive (next: ${show.nextAirDate}).`
        : 'Parked in Waiting tab — stays out of your weekly grid until a new season drops.';
      controls.appendChild(el('span', 'onair-wizard-wait-note', waitMsg));
    } else {
      controls.appendChild(
        el('span', 'onair-wizard-skip-note', 'Excluded — won’t be scheduled or added to On Air.'),
      );
    }

    content.appendChild(controls);

    // Per-weekday multi-daypart chips (lets each weekday pick 1, 2, or 3 parts of the day independently!)
    const showPerDaySlots =
      (draft.action === 'library' || (draft.action === 'airing' && draft.constrainAiringDays)) &&
      draft.weekdays.length > 0;
    if (showPerDaySlots) {
      content.appendChild(this.renderPerDaySlotChips(show, draft));
    }

    row.appendChild(content);
    return row;
  }

  private renderPerDaySlotChips(show: OnboardingShowCandidate, draft: WizardShowDraft): HTMLElement {
    const strip = el('div', 'onair-wizard-perday-slots');
    for (const wd of draft.weekdays) {
      const activeSlots = getDraftSlotsForWeekday(draft, wd);
      const chip = el('div', 'onair-wizard-day-slot-group');
      chip.appendChild(el('span', 'onair-wizard-day-slot-label', WEEKDAY_SHORT[wd]));

      const seg = el('div', 'onair-wizard-slot-seg');
      for (const part of ALL_DAY_PARTS) {
        const isActive = activeSlots.includes(part);
        const btn = el('button', 'onair-wizard-slot-btn onair-wizard-slot-icon');
        btn.type = 'button';
        btn.title = `${show.title}: ${WEEKDAY_SHORT[wd]} ${DAY_PART_LABEL[part]}`;
        btn.setAttribute('aria-label', `${show.title}: ${WEEKDAY_SHORT[wd]} ${DAY_PART_LABEL[part]}`);
        btn.setAttribute('aria-pressed', String(isActive));
        btn.classList.toggle('is-active', isActive);
        btn.appendChild(dayPartIcon(part, 13));
        btn.addEventListener('click', () => {
          toggleDraftWeekdaySlot(draft, wd, part);
          this.autoSpreadFeedback = null;
          this.render();
        });
        seg.appendChild(btn);
      }
      chip.appendChild(seg);
      strip.appendChild(chip);
    }
    return strip;
  }

  private renderSlotMiniToggle(draft: WizardShowDraft): HTMLElement {
    const seg = el('div', 'onair-wizard-slot-seg');
    for (const part of ALL_DAY_PARTS) {
      const btn = el('button', 'onair-wizard-slot-btn onair-wizard-slot-labeled');
      btn.type = 'button';
      btn.title = DAY_PART_LABEL[part];
      btn.setAttribute('aria-pressed', String(draft.dayPart === part));
      btn.classList.toggle('is-active', draft.dayPart === part);
      btn.append(dayPartIcon(part, 12), el('span', '', DAY_PART_LABEL[part]));
      btn.addEventListener('click', () => {
        draft.dayPart = part;
        this.render();
      });
      seg.appendChild(btn);
    }
    return seg;
  }

  private renderEmptyShowsFallback(): HTMLElement {
    const box = el('div', 'onair-wizard-card onair-wizard-empty-shows');
    box.append(
      el('div', 'onair-wizard-empty-title', 'No shows in Continue Watching or Next Up yet'),
      el(
        'p',
        'onair-wizard-card-hint',
        'Search your Jellyfin TV library below to add a few starter shows right now, or skip straight to finish and drag shows onto the grid later.',
      ),
    );

    const { root: searchRoot } = createClearableSearchBar({
      className: 'onair-wizard-fallback-search',
      placeholder: 'Search your Jellyfin TV shows…',
      ariaLabel: 'Search your Jellyfin TV shows',
      value: this.fallbackSearchQuery,
      onInput: (val) => {
        this.fallbackSearchQuery = val;
        if (this.fallbackSearchTimer !== null) window.clearTimeout(this.fallbackSearchTimer);
        this.fallbackSearchTimer = window.setTimeout(() => {
          void this.runFallbackShowSearch(this.fallbackSearchQuery);
        }, 120);
      },
      onClear: () => {
        this.fallbackSearchQuery = '';
        this.fallbackSearchResults = [];
        this.render();
      },
    });
    box.appendChild(searchRoot);

    if (this.fallbackSearchResults.length > 0) {
      const strip = el('div', 'onair-wizard-fallback-results');
      for (const item of this.fallbackSearchResults) {
        const chip = el('button', 'onair-wizard-fallback-chip');
        chip.type = 'button';
        chip.append(
          createPosterElement(item.seriesId, item.imageTag, item.title, 'onair-wizard-chip-poster', 64),
          el('span', '', item.title),
          el('span', 'onair-wizard-chip-add', '+ Add'),
        );
        chip.addEventListener('click', () => {
          const added: OnboardingShowCandidate = {
            seriesId: item.seriesId,
            title: item.title,
            name: item.name,
            originalTitle: item.originalTitle,
            productionYear: item.productionYear,
            imageTag: item.imageTag,
            defaultRuntimeMinutes: item.defaultRuntimeMinutes,
            source: 'nextUp',
            isContinuing: item.seriesStatus === 'Continuing',
            isAiringNow: false,
            suggestedAction: 'library',
            alreadyTracked: item.isTracked,
          };
          this.shows.push(added);
          this.showsById.set(added.seriesId, added);
          this.drafts.set(added.seriesId, {
            seriesId: added.seriesId,
            action: 'library',
            weekdays: [],
            weekdayTimeSlots: {},
            dayPart: 'evening',
            airOffsetDays: this.prefs?.defaultAirOffsetDays ?? 0,
            constrainAiringDays: false,
          });
          this.fallbackSearchResults = this.fallbackSearchResults.filter((r) => r.seriesId !== item.seriesId);
          this.render();
        });
        strip.appendChild(chip);
      }
      box.appendChild(strip);
    }

    return box;
  }

  private async runFallbackShowSearch(query: string): Promise<void> {
    try {
      const results = await onAirApi.searchShows(query, 12);
      this.fallbackSearchResults = results.filter((r) => !this.showsById.has(r.seriesId));
      this.render();
    } catch {
      // Non-fatal.
    }
  }

  // ---------- Step 4: Movies Watchlist Seed & 7-Day Review ----------
  private renderReviewStep(): HTMLElement {
    const prefs = this.prefs!;
    const movies = this.discovery?.movies ?? [];
    const summary = computeWizardWeekPreview(this.drafts, this.showsById, prefs);

    const wrap = el('section', 'onair-wizard-step');
    wrap.append(
      el('h2', 'onair-wizard-step-title', 'Movies & Weekly Preview'),
      el(
        'p',
        'onair-wizard-step-desc',
        'Add any in-progress or favorite Jellyfin movies to your Movie Watchlist for future Movie Nights, then review your weekly pace before launching On Air on Home.',
      ),
    );

    // Optional Movie Watchlist Import
    if (movies.length > 0) {
      const movieCard = el('div', 'onair-wizard-card');
      const mHead = el('div', 'onair-wizard-card-head');
      mHead.appendChild(
        el('div', 'onair-field-label', `Add to Your Movie Watchlist (${this.selectedMovieIds.size} selected)`),
      );
      const mBtns = el('div', 'onair-wizard-mini-btns');
      const selAll = el('button', 'onair-btn-quiet', 'Select all');
      selAll.type = 'button';
      selAll.addEventListener('click', () => {
        this.selectedMovieIds = new Set(movies.map((m) => m.movieId));
        this.render();
      });
      const clearAll = el('button', 'onair-btn-quiet', 'Skip movies');
      clearAll.type = 'button';
      clearAll.addEventListener('click', () => {
        this.selectedMovieIds.clear();
        this.render();
      });
      mBtns.append(selAll, clearAll);
      mHead.appendChild(mBtns);
      movieCard.appendChild(mHead);

      const movieGrid = el('div', 'onair-wizard-movie-grid');
      for (const m of movies) {
        const selected = this.selectedMovieIds.has(m.movieId);
        const btn = el('button', 'onair-wizard-movie-chip');
        btn.type = 'button';
        btn.classList.toggle('is-selected', selected);
        btn.setAttribute('aria-pressed', String(selected));

        btn.appendChild(
          createPosterElement(m.movieId, m.imageTag, m.title, 'onair-wizard-movie-poster', 96),
        );
        const info = el('div', 'onair-wizard-movie-info');
        info.appendChild(el('div', 'onair-wizard-movie-title', m.title));
        const metaParts = [];
        if (m.productionYear) metaParts.push(String(m.productionYear));
        metaParts.push(formatDuration(m.runtimeMinutes));
        metaParts.push(
          m.source === 'continueWatching'
            ? m.resumePercent
              ? `In progress ${m.resumePercent}%`
              : 'In progress'
            : 'Favorite',
        );
        info.appendChild(el('div', 'onair-wizard-movie-sub', metaParts.join(' · ')));

        const check = el('span', 'onair-wizard-movie-check', selected ? '✓' : '+');
        btn.append(info, check);
        btn.addEventListener('click', () => {
          if (this.selectedMovieIds.has(m.movieId)) {
            this.selectedMovieIds.delete(m.movieId);
          } else {
            this.selectedMovieIds.add(m.movieId);
          }
          this.render();
        });
        movieGrid.appendChild(btn);
      }
      movieCard.appendChild(movieGrid);
      wrap.appendChild(movieCard);
    }

    // 7-Day Load Preview
    const previewCard = el('div', 'onair-wizard-card');
    const pHead = el('div', 'onair-wizard-card-head');
    pHead.appendChild(el('div', 'onair-field-label', 'Weekly Pace Preview'));
    const stats = el('div', 'onair-wizard-summary-pills');
    stats.append(
      el('span', 'onair-wizard-count-chip', `${summary.libraryCount - summary.unassignedLibraryCount} Library`),
      el('span', 'onair-wizard-count-chip is-airing', `${summary.airingCount} Airing`),
      el('span', 'onair-wizard-count-chip is-waiting', `${summary.waitingCount} Waiting`),
      el('span', 'onair-wizard-count-chip is-movie', `${this.selectedMovieIds.size} Watchlist`),
    );
    pHead.appendChild(stats);
    previewCard.appendChild(pHead);

    const bars = el('div', 'onair-wizard-week-bars');
    for (const day of summary.days) {
      const col = el('div', 'onair-wizard-bar-col');
      const cap = day.dailyLimit > 0 ? day.dailyLimit : 120;
      const pct = Math.min(100, Math.round((day.minutes / cap) * 100));

      const track = el('div', 'onair-wizard-bar-track');
      const fill = el('div', 'onair-wizard-bar-fill');
      fill.style.height = `${pct}%`;
      if (day.isOverBudget) fill.classList.add('is-over');
      track.appendChild(fill);

      col.append(
        el('div', 'onair-wizard-bar-val', day.minutes > 0 ? formatDuration(day.minutes) : '—'),
        track,
        el('div', 'onair-wizard-bar-day', WEEKDAY_SHORT[day.weekday]),
        el(
          'div',
          'onair-wizard-bar-lim',
          day.dailyLimit > 0 ? `/${formatDuration(day.dailyLimit)}` : '∞',
        ),
      );
      bars.appendChild(col);
    }
    previewCard.appendChild(bars);

    if (summary.unassignedLibraryCount > 0) {
      const warnRow = el('div', 'onair-wizard-unassigned-banner');
      warnRow.appendChild(
        el(
          'span',
          '',
          `${summary.unassignedLibraryCount} Library show(s) have no days assigned yet (they’ll be skipped unless you assign days).`,
        ),
      );
      const fixBtn = el('button', 'onair-btn-secondary', 'Auto-spread them now');
      fixBtn.type = 'button';
      fixBtn.addEventListener('click', () => {
        this.drafts = autoSpreadLibraryShows(this.drafts, this.showsById, prefs, false);
        this.render();
      });
      warnRow.appendChild(fixBtn);
      previewCard.appendChild(warnRow);
    }

    wrap.appendChild(previewCard);
    return wrap;
  }

  private async handleFinish(): Promise<void> {
    if (this.saving || !this.prefs) return;
    this.saving = true;
    this.saveError = null;
    this.render();

    try {
      const freshPlan = await onAirApi.completeOnboarding({
        preferences: {
          ...this.prefs,
          setupCompleted: true,
          setupDismissed: false,
        },
        shows: buildApplySelections(this.drafts),
        skippedSeriesIds: buildSkippedSeriesIds(this.drafts),
        watchlistMovieIds: Array.from(this.selectedMovieIds),
        markSetupCompleted: true,
      });
      this.close();
      this.callbacks.onCompleted(freshPlan);
    } catch (err) {
      this.saving = false;
      const reason = err instanceof Error && err.message ? ` (${err.message})` : '';
      this.saveError = `Could not save your schedule${reason}. Please try again.`;
      console.warn('[On Air] Setup Wizard save failed:', err);
      this.render();
    }
  }
}
