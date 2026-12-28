import { AUDIO_LANGUAGE_OPTIONS, SUBTITLE_LANGUAGE_OPTIONS } from '../core/languagePrefs';
import { DEFAULT_DAILY_BUDGET_MINUTES } from '../core/matrix';
import { ALL_DAY_PARTS, ALL_WEEKDAYS, DAY_PART_LABEL, formatDuration, formatHour, WEEKDAY_SHORT } from '../core/time';
import type { HomeSectionPosition, MovieEveningBehavior, TitleDisplayMode, UserPreferences } from '../core/types';
import { createNumberStepper, dayPartIcon, el, ICONS } from './dom';

export interface SettingsViewCallbacks {
  onSavePreferences: (prefs: UserPreferences) => Promise<void>;
  onBack: () => void;
  onRunSetupWizard?: () => void;
  onResetPlan?: () => Promise<void>;
}

export function renderSettingsView(
  initialPrefs: UserPreferences,
  tmdbConfigured: boolean,
  callbacks: SettingsViewCallbacks,
): HTMLElement {
  const prefs: UserPreferences = {
    slotBudgets: { ...initialPrefs.slotBudgets },
    dailyBudgets: {
      defaultMinutes: initialPrefs.dailyBudgets?.defaultMinutes ?? DEFAULT_DAILY_BUDGET_MINUTES,
      perDayOverrides: { ...(initialPrefs.dailyBudgets?.perDayOverrides ?? {}) },
    },
    timeWindows: { ...initialPrefs.timeWindows },
    titleDisplay: initialPrefs.titleDisplay,
    hideHiatus: initialPrefs.hideHiatus,
    homePosition: initialPrefs.homePosition,
    hideHomeWhenBothDaysEmpty: initialPrefs.hideHomeWhenBothDaysEmpty,
    movieEveningBehavior: initialPrefs.movieEveningBehavior ?? 'pauseEveningTv',
    defaultMovieDayPart: initialPrefs.defaultMovieDayPart ?? 'evening',
    preferredAudioLanguage: initialPrefs.preferredAudioLanguage ?? 'original',
    preferredSubtitleLanguage: initialPrefs.preferredSubtitleLanguage ?? 'off',
    defaultAirOffsetDays: initialPrefs.defaultAirOffsetDays ?? 0,
    setupCompleted: initialPrefs.setupCompleted,
    setupDismissed: initialPrefs.setupDismissed,
  };

  const wrap = el('div', 'onair-settings-view');
  let activeSection: 'budgets' | 'windows' | 'display' = 'budgets';

  const nav = el('div', 'onair-settings-tabs');
  nav.setAttribute('role', 'tablist');
  nav.setAttribute('aria-label', 'Settings sections');

  const sections: Array<{ id: 'budgets' | 'windows' | 'display'; label: string }> = [
    { id: 'budgets', label: 'Slot & Daily Limits' },
    { id: 'windows', label: 'Time Windows' },
    { id: 'display', label: 'Display & Home' },
  ];

  const panel = el('div', 'onair-settings-panel');
  const statusMsg = el('span', 'onair-settings-status');
  statusMsg.setAttribute('role', 'status');
  statusMsg.setAttribute('aria-live', 'polite');

  function renderTabs(): void {
    nav.replaceChildren();
    for (const s of sections) {
      const btn = el('button', 'onair-settings-tab', s.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(activeSection === s.id));
      btn.classList.toggle('is-active', activeSection === s.id);
      btn.addEventListener('click', () => {
        activeSection = s.id;
        renderTabs();
        renderPanel();
      });
      nav.appendChild(btn);
    }
  }

  function renderPanel(): void {
    panel.replaceChildren();

    if (activeSection === 'budgets') {
      // Subsection 1: Slot budgets
      panel.appendChild(el('h2', 'onair-settings-subhead', 'Slot Budgets (Per Time of Day)'));
      panel.appendChild(
        el(
          'p',
          'onair-settings-desc',
          'Target viewing minutes for each cell. Micro-bars scale against these budgets and flag over-budget slots.',
        ),
      );

      const slotGrid = el('div', 'onair-settings-grid');
      slotGrid.append(
        numberField('onair-budget-morning', 'Morning (min)', prefs.slotBudgets.morning, 10, 480, (v) => {
          prefs.slotBudgets.morning = v;
        }),
        numberField('onair-budget-afternoon', 'Afternoon (min)', prefs.slotBudgets.afternoon, 10, 480, (v) => {
          prefs.slotBudgets.afternoon = v;
        }),
        numberField('onair-budget-evening', 'Evening (min)', prefs.slotBudgets.evening, 10, 480, (v) => {
          prefs.slotBudgets.evening = v;
        }),
      );
      panel.appendChild(slotGrid);

      // Subsection 2: General & Per-Day Daily Limits
      panel.appendChild(el('h2', 'onair-settings-subhead', 'Daily Limits'));
      panel.appendChild(
        el(
          'p',
          'onair-settings-desc',
          'Set a general daily viewing limit (shown under each weekday on the grid) and optional per-day overrides for weekends or lighter days. Enter 0 for unlimited.',
        ),
      );

      const dailyWrap = el('div', 'onair-daily-limits-group');
      const generalRow = el('div', 'onair-general-daily-row');

      const genField = el('div', 'onair-field');
      const genLabel = el('label', 'onair-field-label', 'General daily limit (min)');
      genLabel.htmlFor = 'onair-daily-general';

      const perDaySyncFns: Array<() => void> = [];
      const genHint = el(
        'span',
        'onair-field-hint',
        prefs.dailyBudgets!.defaultMinutes > 0
          ? `${formatDuration(prefs.dailyBudgets!.defaultMinutes)} per day`
          : 'Unlimited',
      );

      const updatePerDayPlaceholders = () => {
        const gen = prefs.dailyBudgets!.defaultMinutes;
        genHint.textContent = gen > 0 ? `${formatDuration(gen)} per day` : 'Unlimited';
        for (const sync of perDaySyncFns) sync();
      };

      const genStepper = createNumberStepper({
        id: 'onair-daily-general',
        ariaLabel: 'General daily limit in minutes',
        min: 15,
        max: 720,
        step: 5,
        value: prefs.dailyBudgets!.defaultMinutes,
        getBaseline: () => DEFAULT_DAILY_BUDGET_MINUTES,
        allowEmpty: false,
        allowZero: true,
        onCommit: (val) => {
          prefs.dailyBudgets!.defaultMinutes = val ?? DEFAULT_DAILY_BUDGET_MINUTES;
          updatePerDayPlaceholders();
        },
      });

      genField.append(genLabel, genStepper.root);
      generalRow.append(genField, genHint);
      dailyWrap.appendChild(generalRow);

      // 7-day per-day override strip (Mon-Sun) — stepping down from blank inherits & lowers general limit (e.g. 120 -> 115)!
      const perDayLabel = el('div', 'onair-field-label', 'Per-day overrides (blank inherits general limit)');
      dailyWrap.appendChild(perDayLabel);

      const perDayGrid = el('div', 'onair-perday-grid');
      for (const day of ALL_WEEKDAYS) {
        const cell = el('div', 'onair-perday-cell');
        const id = `onair-daily-day-${day}`;
        const existingOverride = prefs.dailyBudgets!.perDayOverrides[String(day)] ?? null;

        const lblRow = el('div', 'onair-perday-label-row');
        const lbl = el('label', 'onair-perday-label', WEEKDAY_SHORT[day]);
        lbl.htmlFor = id;

        const resetBtn = el('button', 'onair-perday-reset');
        resetBtn.type = 'button';
        resetBtn.title = `Reset ${WEEKDAY_SHORT[day]} to inherit general limit`;
        resetBtn.setAttribute('aria-label', `Reset ${WEEKDAY_SHORT[day]} override`);
        resetBtn.appendChild(ICONS.reset(10));
        resetBtn.hidden = existingOverride === null;

        const stepper = createNumberStepper({
          id,
          ariaLabel: `${WEEKDAY_SHORT[day]} daily limit override in minutes`,
          min: 15,
          max: 720,
          step: 5,
          value: existingOverride,
          getBaseline: () => prefs.dailyBudgets!.defaultMinutes || DEFAULT_DAILY_BUDGET_MINUTES,
          allowEmpty: true,
          compact: true,
          className: 'onair-perday-stepper',
          onCommit: (next) => {
            if (next === null || next <= 0) {
              delete prefs.dailyBudgets!.perDayOverrides[String(day)];
              resetBtn.hidden = true;
            } else {
              prefs.dailyBudgets!.perDayOverrides[String(day)] = next;
              resetBtn.hidden = false;
            }
          },
        });

        resetBtn.addEventListener('click', () => {
          delete prefs.dailyBudgets!.perDayOverrides[String(day)];
          stepper.input.value = '';
          stepper.syncPlaceholder();
          resetBtn.hidden = true;
        });

        perDaySyncFns.push(stepper.syncPlaceholder);
        lblRow.append(lbl, resetBtn);
        cell.append(lblRow, stepper.root);
        perDayGrid.appendChild(cell);
      }
      dailyWrap.appendChild(perDayGrid);
      panel.appendChild(dailyWrap);
    } else if (activeSection === 'windows') {
      panel.appendChild(
        el(
          'p',
          'onair-settings-desc',
          'Define when Morning, Afternoon, and Evening begin in your local time. The active window is subtly highlighted on your Jellyfin Home screen.',
        ),
      );

      const grid = el('div', 'onair-settings-grid');
      grid.append(
        hourField('onair-win-morning', 'Morning starts', prefs.timeWindows.morningStartHour, (v) => {
          prefs.timeWindows.morningStartHour = v;
        }),
        hourField('onair-win-afternoon', 'Afternoon starts', prefs.timeWindows.afternoonStartHour, (v) => {
          prefs.timeWindows.afternoonStartHour = v;
        }),
        hourField('onair-win-evening', 'Evening starts', prefs.timeWindows.eveningStartHour, (v) => {
          prefs.timeWindows.eveningStartHour = v;
        }),
      );
      panel.appendChild(grid);

      const offsetWrap = el('div', 'onair-settings-offset-row');
      offsetWrap.appendChild(el('div', 'onair-field-label', 'Default Airing Release Offset (New Shows)'));
      offsetWrap.appendChild(
        el(
          'p',
          'onair-settings-desc',
          'Shifts newly tracked Airing shows forward by 0–3 days if episodes typically arrive overnight in your timezone.',
        ),
      );
      const offsetSeg = el('div', 'onair-seg-control');
      const curOff = prefs.defaultAirOffsetDays ?? 0;
      for (const d of [0, 1, 2, 3]) {
        const b = el('button', 'onair-seg-opt', d === 0 ? '+0d Same day' : `+${d}d`);
        b.type = 'button';
        b.classList.toggle('is-active', curOff === d);
        b.addEventListener('click', () => {
          prefs.defaultAirOffsetDays = d;
          renderPanel();
        });
        offsetSeg.appendChild(b);
      }
      offsetWrap.appendChild(offsetSeg);
      panel.appendChild(offsetWrap);

      const movieSlotWrap = el('div', 'onair-settings-offset-row');
      movieSlotWrap.appendChild(el('div', 'onair-field-label', 'Default Movie Time Slot'));
      movieSlotWrap.appendChild(
        el(
          'p',
          'onair-settings-desc',
          'Choose which part of the day planned movies appear in on your Home screen and Weekly Planner.',
        ),
      );
      const movieSlotSeg = el('div', 'onair-seg-control');
      const curMovieSlot = prefs.defaultMovieDayPart ?? 'evening';
      for (const part of ALL_DAY_PARTS) {
        const b = el('button', 'onair-seg-opt');
        b.type = 'button';
        b.classList.toggle('is-active', curMovieSlot === part);
        b.append(dayPartIcon(part, 13), el('span', '', DAY_PART_LABEL[part]));
        b.addEventListener('click', () => {
          prefs.defaultMovieDayPart = part;
          renderPanel();
        });
        movieSlotSeg.appendChild(b);
      }
      movieSlotWrap.appendChild(movieSlotSeg);
      panel.appendChild(movieSlotWrap);
    } else {
      panel.appendChild(
        el(
          'p',
          'onair-settings-desc',
          'Customize title language, hiatus visibility, and where On Air appears on your Jellyfin Home screen.',
        ),
      );

      const stack = el('div', 'onair-settings-stack');

      const titleField = el('div', 'onair-field');
      const titleLabel = el('label', 'onair-field-label', 'Show & Movie Titles');
      titleLabel.htmlFor = 'onair-pref-title';
      const titleSelect = document.createElement('select');
      titleSelect.id = 'onair-pref-title';
      titleSelect.className = 'onair-select';
      for (const opt of [
        { value: 'localized', label: 'Localized (Jellyfin display title)' },
        { value: 'original', label: 'Original title (when available)' },
      ]) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        o.selected = prefs.titleDisplay === opt.value;
        titleSelect.appendChild(o);
      }
      titleSelect.addEventListener('change', () => {
        prefs.titleDisplay = titleSelect.value as TitleDisplayMode;
      });
      titleField.append(titleLabel, titleSelect);
      stack.appendChild(titleField);

      const audioField = el('div', 'onair-field');
      const audioLabel = el('label', 'onair-field-label', 'Preferred Audio Track');
      audioLabel.htmlFor = 'onair-pref-audio-lang';
      const audioSelect = document.createElement('select');
      audioSelect.id = 'onair-pref-audio-lang';
      audioSelect.className = 'onair-select';
      const curAudio = (prefs.preferredAudioLanguage ?? 'original').toLowerCase();
      for (const opt of AUDIO_LANGUAGE_OPTIONS) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        o.selected = curAudio === opt.value;
        audioSelect.appendChild(o);
      }
      audioSelect.addEventListener('change', () => {
        prefs.preferredAudioLanguage = audioSelect.value;
      });
      audioField.append(audioLabel, audioSelect);
      stack.appendChild(audioField);

      const subField = el('div', 'onair-field');
      const subLabel = el('label', 'onair-field-label', 'Preferred Subtitle Language');
      subLabel.htmlFor = 'onair-pref-sub-lang';
      const subSelect = document.createElement('select');
      subSelect.id = 'onair-pref-sub-lang';
      subSelect.className = 'onair-select';
      const curSub = (prefs.preferredSubtitleLanguage ?? 'off').toLowerCase();
      for (const opt of SUBTITLE_LANGUAGE_OPTIONS) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        o.selected = curSub === opt.value;
        subSelect.appendChild(o);
      }
      subSelect.addEventListener('change', () => {
        prefs.preferredSubtitleLanguage = subSelect.value;
      });
      subField.append(subLabel, subSelect);
      stack.appendChild(subField);

      const posField = el('div', 'onair-field');
      const posLabel = el('label', 'onair-field-label', 'Home Screen Position');
      posLabel.htmlFor = 'onair-pref-home-pos';
      const posSelect = document.createElement('select');
      posSelect.id = 'onair-pref-home-pos';
      posSelect.className = 'onair-select';
      for (const opt of [
        { value: 'afterMyMedia', label: 'Below My Media / above Continue Watching (Default)' },
        { value: 'top', label: 'Very top of Home screen' },
        { value: 'afterContinueWatching', label: 'Below Continue Watching' },
      ]) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        o.selected = prefs.homePosition === opt.value;
        posSelect.appendChild(o);
      }
      posSelect.addEventListener('change', () => {
        prefs.homePosition = posSelect.value as HomeSectionPosition;
      });
      posField.append(posLabel, posSelect);
      stack.appendChild(posField);

      const movieClashField = el('div', 'onair-field');
      const movieClashLabel = el('label', 'onair-field-label', 'Movie Night TV Clash Behavior');
      movieClashLabel.htmlFor = 'onair-pref-movie-behavior';
      const movieClashSelect = document.createElement('select');
      movieClashSelect.id = 'onair-pref-movie-behavior';
      movieClashSelect.className = 'onair-select';
      for (const opt of [
        { value: 'pauseEveningTv', label: 'Pause evening Library TV on Movie Nights (Default — overrideable per movie)' },
        { value: 'coexist', label: 'Coexist alongside evening TV on Home (overrideable per movie)' },
      ]) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        o.selected = (prefs.movieEveningBehavior ?? 'pauseEveningTv') === opt.value;
        movieClashSelect.appendChild(o);
      }
      movieClashSelect.addEventListener('change', () => {
        prefs.movieEveningBehavior = movieClashSelect.value as MovieEveningBehavior;
      });
      movieClashField.append(movieClashLabel, movieClashSelect);
      stack.appendChild(movieClashField);

      stack.appendChild(
        checkboxField(
          'onair-pref-hide-hiatus',
          'Hide hiatus shows on Weekly Planner by default',
          prefs.hideHiatus,
          (checked) => {
            prefs.hideHiatus = checked;
          },
        ),
      );

      stack.appendChild(
        checkboxField(
          'onair-pref-hide-empty',
          'Hide On Air Home row completely when both Today and Tomorrow are empty',
          prefs.hideHomeWhenBothDaysEmpty,
          (checked) => {
            prefs.hideHomeWhenBothDaysEmpty = checked;
          },
        ),
      );

      const tmdbInfo = el(
        'div',
        'onair-settings-note',
        tmdbConfigured
          ? 'TMDB enrichment is active on this server (configured by admin) for upcoming air dates and new-season detection.'
          : 'TMDB enrichment is not configured on this server. Admins can add a TMDB API key in the Setup Wizard or under Dashboard → Plugins → On Air.',
      );
      stack.appendChild(tmdbInfo);

      if (callbacks.onRunSetupWizard || callbacks.onResetPlan) {
        const wizardRow = el('div', 'onair-settings-wizard-row');
        const wizText = el('div', '');
        wizText.append(
          el('div', 'onair-field-label', 'Setup Wizard & Reset'),
          el(
            'div',
            'onair-field-hint',
            'Re-run the Setup Wizard to adjust your shows & TMDB, or reset your personal watch plan to start fresh.',
          ),
        );
        const wizActions = el('div', 'onair-settings-wizard-actions');
        if (callbacks.onRunSetupWizard) {
          const wizBtn = el('button', 'onair-btn-secondary', 'Run Setup Wizard');
          wizBtn.type = 'button';
          wizBtn.addEventListener('click', () => callbacks.onRunSetupWizard?.());
          wizActions.appendChild(wizBtn);
        }
        if (callbacks.onResetPlan) {
          let armed = false;
          const resetBtn = el('button', 'onair-btn-danger-outline', 'Reset My Plan');
          resetBtn.type = 'button';
          resetBtn.title = 'Clear your shows, movies, and setup flag to start fresh (keeps server TMDB key)';
          resetBtn.addEventListener('click', async () => {
            if (!armed) {
              armed = true;
              resetBtn.textContent = 'Confirm Reset?';
              resetBtn.classList.add('is-armed');
              window.setTimeout(() => {
                if (armed) {
                  armed = false;
                  resetBtn.textContent = 'Reset My Plan';
                  resetBtn.classList.remove('is-armed');
                }
              }, 4500);
              return;
            }
            armed = false;
            resetBtn.disabled = true;
            resetBtn.textContent = 'Resetting…';
            try {
              await callbacks.onResetPlan?.();
            } catch {
              resetBtn.disabled = false;
              resetBtn.textContent = 'Reset My Plan';
              resetBtn.classList.remove('is-armed');
              statusMsg.textContent = 'Failed to reset plan.';
            }
          });
          wizActions.appendChild(resetBtn);
        }
        wizardRow.append(wizText, wizActions);
        stack.appendChild(wizardRow);
      }

      panel.appendChild(stack);
    }
  }

  const footer = el('div', 'onair-settings-footer');
  const left = el('div', 'onair-settings-footer-left');
  const backBtn = el('button', 'onair-btn-quiet', 'Back to Planner');
  backBtn.type = 'button';
  backBtn.addEventListener('click', () => callbacks.onBack());
  left.appendChild(backBtn);

  if (callbacks.onRunSetupWizard) {
    const wizQuickBtn = el('button', 'onair-btn-secondary', 'Setup Wizard');
    wizQuickBtn.type = 'button';
    wizQuickBtn.title = 'Open the On Air Setup Wizard';
    wizQuickBtn.addEventListener('click', () => callbacks.onRunSetupWizard?.());
    left.appendChild(wizQuickBtn);
  }

  const right = el('div', 'onair-settings-footer-right');
  const saveBtn = el('button', 'onair-btn-primary', 'Save Preferences');
  saveBtn.type = 'button';
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    statusMsg.textContent = 'Saving...';
    try {
      await callbacks.onSavePreferences(prefs);
      statusMsg.textContent = 'Saved';
    } catch {
      statusMsg.textContent = 'Failed to save preferences.';
    } finally {
      saveBtn.disabled = false;
    }
  });
  right.append(statusMsg, saveBtn);
  footer.append(left, right);

  renderTabs();
  renderPanel();
  wrap.append(nav, panel, footer);
  return wrap;
}

function numberField(
  id: string,
  label: string,
  value: number,
  min: number,
  max: number,
  onChange: (val: number) => void,
): HTMLElement {
  const field = el('div', 'onair-field');
  const lbl = el('label', 'onair-field-label', label);
  lbl.htmlFor = id;
  const stepper = createNumberStepper({
    id,
    ariaLabel: label,
    min,
    max,
    step: 5,
    value,
    getBaseline: () => value,
    allowEmpty: false,
    onCommit: (val) => {
      if (val !== null) onChange(val);
    },
  });
  field.append(lbl, stepper.root);
  return field;
}

function hourField(id: string, label: string, value: number, onChange: (val: number) => void): HTMLElement {
  const field = el('div', 'onair-field');
  const lbl = el('label', 'onair-field-label', label);
  lbl.htmlFor = id;
  const select = document.createElement('select');
  select.id = id;
  select.className = 'onair-select';
  for (let h = 0; h < 24; h++) {
    const opt = document.createElement('option');
    opt.value = String(h);
    opt.textContent = formatHour(h);
    opt.selected = h === value;
    select.appendChild(opt);
  }
  select.addEventListener('change', () => {
    onChange(parseInt(select.value, 10));
  });
  field.append(lbl, select);
  return field;
}

function checkboxField(
  id: string,
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
): HTMLElement {
  const row = el('div', 'onair-checkbox-row');
  const input = document.createElement('input');
  input.id = id;
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  const lbl = el('label', 'onair-checkbox-label', label);
  lbl.htmlFor = id;
  row.append(input, lbl);
  return row;
}
