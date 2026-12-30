import { onAirApi } from '../api/client';
import type {
  CreateExternalShowRequest,
  DayPart,
  ExternalTmdbSearchResult,
  IsoWeekday,
  ShowMode,
  WeekPlanResponse,
} from '../core/types';
import { DAY_PART_LABEL, WEEKDAY_SHORT } from '../core/time';
import { dayPartIcon, el, ICONS } from './dom';

const SERVICE_PRESETS = [
  { name: 'iVysílání', urlHint: 'https://www.ceskatelevize.cz/porady/' },
  { name: 'BBC iPlayer', urlHint: 'https://www.bbc.co.uk/iplayer/' },
  { name: 'Netflix', urlHint: 'https://www.netflix.com/' },
  { name: 'Max', urlHint: 'https://play.max.com/' },
  { name: 'Apple TV+', urlHint: 'https://tv.apple.com/' },
  { name: 'Disney+', urlHint: 'https://www.disneyplus.com/' },
  { name: 'YouTube', urlHint: 'https://www.youtube.com/' },
];

export interface ExternalShowModalOptions {
  tmdbConfigured: boolean;
  onCreated: (updatedPlan: WeekPlanResponse) => void;
}

export function openAddExternalShowModal(opts: ExternalShowModalOptions): void {
  const existing = document.getElementById('onair-external-show-dialog');
  if (existing) existing.remove();

  const dialog = document.createElement('dialog');
  dialog.id = 'onair-external-show-dialog';
  dialog.className = 'onair-modal onair-ext-show-dialog';
  dialog.style.width = 'min(540px, 94vw)';
  dialog.style.maxHeight = '88vh';
  dialog.style.padding = '0';
  dialog.style.borderRadius = '14px';
  dialog.style.border = '1px solid var(--onair-border)';
  dialog.style.background = 'var(--onair-surface)';
  dialog.style.color = 'var(--onair-ivory)';
  dialog.style.overflow = 'hidden';

  const close = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
  };

  let title = '';
  let service = 'iVysílání';
  let watchUrl = '';
  let posterUrl: string | null = null;
  let tmdbId: string | null = null;
  let runtimeMinutes = 45;
  let currentSeason = 1;
  let currentEpisode = 1;
  let mode: ShowMode = 'library';
  const selectedWeekdays = new Set<IsoWeekday>([1]);
  let preferredDayPart: DayPart = 'evening';
  let airOffsetDays = 0;

  let searchQuery = '';
  let searchResults: ExternalTmdbSearchResult[] = [];
  let isSearching = false;
  let searchTimer: number | null = null;
  let submitting = false;
  let errorMsg = '';

  const shell = el('div', 'onair-ext-shell');
  shell.style.display = 'flex';
  shell.style.flexDirection = 'column';
  shell.style.maxHeight = '88vh';

  // Header
  const header = el('div', 'onair-desk-settings-header');
  header.style.display = 'flex';
  header.style.alignItems = 'center';
  header.style.justifyContent = 'space-between';
  header.style.padding = '14px 18px';
  header.style.borderBottom = '1px solid var(--onair-border)';

  const heading = el('h2', '', 'Add External Show');
  heading.style.margin = '0';
  heading.style.fontSize = '16px';
  heading.style.fontWeight = '600';

  const closeBtn = el('button', 'onair-header-icon-btn');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.appendChild(ICONS.close());
  closeBtn.addEventListener('click', close);
  header.append(heading, closeBtn);

  // Body
  const body = el('div', 'onair-ext-body');
  body.style.padding = '16px 18px';
  body.style.overflowY = 'auto';
  body.style.display = 'flex';
  body.style.flexDirection = 'column';
  body.style.gap = '14px';

  // 1. Optional TMDB Search (auto-fills title, poster, TMDB ID for Airing dates)
  if (opts.tmdbConfigured) {
    const tmdbBox = el('div', 'onair-ext-tmdb-box');
    tmdbBox.style.display = 'flex';
    tmdbBox.style.flexDirection = 'column';
    tmdbBox.style.gap = '8px';

    const tmdbLabel = el('label', 'onair-field-label', 'Search TMDB (optional — auto-fills poster & air dates)');
    tmdbLabel.htmlFor = 'onair-ext-tmdb-input';

    const tmdbInput = document.createElement('input');
    tmdbInput.id = 'onair-ext-tmdb-input';
    tmdbInput.type = 'search';
    tmdbInput.className = 'onair-input';
    tmdbInput.placeholder = 'Search any show (e.g. Most!, Doctor Who, Severance)…';

    const resultsList = el('div', 'onair-ext-tmdb-results');
    resultsList.style.display = 'flex';
    resultsList.style.flexDirection = 'column';
    resultsList.style.gap = '6px';
    resultsList.style.maxHeight = '180px';
    resultsList.style.overflowY = 'auto';

    const renderResults = () => {
      resultsList.replaceChildren();
      if (isSearching) {
        resultsList.appendChild(el('div', 'onair-field-hint', 'Searching TMDB…'));
        return;
      }
      if (!searchQuery.trim()) return;
      if (searchResults.length === 0) {
        resultsList.appendChild(el('div', 'onair-field-hint', 'No TMDB matches — fill in the fields below manually.'));
        return;
      }
      for (const item of searchResults) {
        const row = el('button', 'onair-search-result-row');
        row.type = 'button';
        row.style.display = 'flex';
        row.style.alignItems = 'center';
        row.style.gap = '10px';
        row.style.width = '100%';
        row.style.textAlign = 'left';
        row.style.padding = '6px 8px';
        row.style.borderRadius = '8px';
        row.style.border = '1px solid var(--onair-border)';
        row.style.background = 'var(--onair-surface-2, rgba(255,255,255,0.03))';
        row.style.color = 'var(--onair-ivory)';
        row.style.cursor = 'pointer';

        if (item.posterUrl) {
          const img = document.createElement('img');
          img.src = item.posterUrl;
          img.alt = item.title;
          img.style.width = '28px';
          img.style.height = '42px';
          img.style.objectFit = 'cover';
          img.style.borderRadius = '4px';
          img.style.flexShrink = '0';
          row.appendChild(img);
        }

        const meta = el('div', '');
        meta.style.flex = '1';
        meta.style.minWidth = '0';
        const nameEl = el('div', '', item.title);
        nameEl.style.fontWeight = '600';
        nameEl.style.fontSize = '13px';
        const subText = [item.firstAirYear, item.originalTitle].filter(Boolean).join(' · ');
        meta.appendChild(nameEl);
        if (subText) {
          const subEl = el('div', '', subText);
          subEl.style.fontSize = '11px';
          subEl.style.color = 'var(--onair-muted)';
          meta.appendChild(subEl);
        }
        row.appendChild(meta);

        row.addEventListener('click', () => {
          title = item.title;
          titleInput.value = item.title;
          posterUrl = item.posterUrl ?? null;
          tmdbId = item.tmdbId;
          searchResults = [];
          searchQuery = '';
          tmdbInput.value = '';
          renderResults();
          syncTmdbBadge();
          syncAiringState();
        });
        resultsList.appendChild(row);
      }
    };

    tmdbInput.addEventListener('input', () => {
      searchQuery = tmdbInput.value;
      if (searchTimer !== null) window.clearTimeout(searchTimer);
      if (!searchQuery.trim()) {
        searchResults = [];
        isSearching = false;
        renderResults();
        return;
      }
      isSearching = true;
      renderResults();
      searchTimer = window.setTimeout(async () => {
        try {
          searchResults = await onAirApi.searchExternalShows(searchQuery);
        } catch {
          searchResults = [];
        } finally {
          isSearching = false;
          renderResults();
        }
      }, 280);
    });

    tmdbBox.append(tmdbLabel, tmdbInput, resultsList);
    body.appendChild(tmdbBox);
  }

  // Linked TMDB badge (when selected)
  const tmdbLinkedBadge = el('div', 'onair-field-hint');
  tmdbLinkedBadge.style.display = 'none';
  tmdbLinkedBadge.style.alignItems = 'center';
  tmdbLinkedBadge.style.gap = '10px';
  tmdbLinkedBadge.style.padding = '8px 10px';
  tmdbLinkedBadge.style.borderRadius = '8px';
  tmdbLinkedBadge.style.border = '1px solid rgba(114, 186, 160, 0.45)';
  tmdbLinkedBadge.style.background = 'rgba(114, 186, 160, 0.1)';
  const syncTmdbBadge = () => {
    tmdbLinkedBadge.replaceChildren();
    if (!tmdbId) {
      tmdbLinkedBadge.style.display = 'none';
      return;
    }
    tmdbLinkedBadge.style.display = 'flex';
    if (posterUrl) {
      const thumb = document.createElement('img');
      thumb.src = posterUrl;
      thumb.alt = title;
      thumb.style.width = '26px';
      thumb.style.height = '39px';
      thumb.style.borderRadius = '4px';
      thumb.style.objectFit = 'cover';
      tmdbLinkedBadge.appendChild(thumb);
    }
    const txt = el('span', '', `Linked to TMDB #${tmdbId} (poster & air dates enabled)`);
    txt.style.flex = '1';
    txt.style.color = 'var(--onair-green)';
    const clearTmdbBtn = el('button', 'onair-btn-quiet onair-btn-sm', 'Unlink');
    clearTmdbBtn.type = 'button';
    clearTmdbBtn.addEventListener('click', () => {
      tmdbId = null;
      posterUrl = null;
      syncTmdbBadge();
      syncAiringState();
    });
    tmdbLinkedBadge.append(txt, clearTmdbBtn);
  };
  body.appendChild(tmdbLinkedBadge);

  // 2. Title
  const titleField = el('div', 'onair-field');
  const titleLabel = el('label', 'onair-field-label', 'Show Title *');
  titleLabel.htmlFor = 'onair-ext-title';
  const titleInput = document.createElement('input');
  titleInput.id = 'onair-ext-title';
  titleInput.type = 'text';
  titleInput.className = 'onair-input';
  titleInput.placeholder = 'e.g. Most!, Případy 1. oddělení, Doctor Who…';
  titleInput.addEventListener('input', () => {
    title = titleInput.value;
  });
  titleField.append(titleLabel, titleInput);
  body.appendChild(titleField);

  // 3. Service presets + custom service input
  const serviceField = el('div', 'onair-field');
  const serviceLabel = el('label', 'onair-field-label', 'Platform / Service');
  serviceLabel.htmlFor = 'onair-ext-service';

  const presetRow = el('div', '');
  presetRow.style.display = 'flex';
  presetRow.style.flexWrap = 'wrap';
  presetRow.style.gap = '6px';
  presetRow.style.marginBottom = '6px';

  const serviceInput = document.createElement('input');
  serviceInput.id = 'onair-ext-service';
  serviceInput.type = 'text';
  serviceInput.className = 'onair-input';
  serviceInput.value = service;
  serviceInput.placeholder = 'iVysílání, BBC iPlayer, Netflix…';

  const presetBtns: HTMLButtonElement[] = [];
  const syncPresetButtons = () => {
    for (const b of presetBtns) {
      const active = b.dataset.service?.toLowerCase() === service.trim().toLowerCase();
      b.classList.toggle('is-active', active);
    }
  };
  for (const p of SERVICE_PRESETS) {
    const btn = el('button', 'onair-ghost-pill', p.name);
    btn.type = 'button';
    btn.dataset.service = p.name;
    btn.addEventListener('click', () => {
      service = p.name;
      serviceInput.value = p.name;
      if (!watchUrlInput.value.trim()) {
        watchUrlInput.placeholder = p.urlHint;
      }
      syncPresetButtons();
    });
    presetBtns.push(btn);
    presetRow.appendChild(btn);
  }
  serviceInput.addEventListener('input', () => {
    service = serviceInput.value;
    syncPresetButtons();
  });
  serviceField.append(serviceLabel, presetRow, serviceInput);
  body.appendChild(serviceField);

  // 4. Watch URL
  const urlField = el('div', 'onair-field');
  const urlLabel = el('label', 'onair-field-label', 'Watch Link (optional — opens directly on click)');
  urlLabel.htmlFor = 'onair-ext-url';
  const watchUrlInput = document.createElement('input');
  watchUrlInput.id = 'onair-ext-url';
  watchUrlInput.type = 'url';
  watchUrlInput.className = 'onair-input';
  watchUrlInput.placeholder = 'https://www.ceskatelevize.cz/porady/...';
  watchUrlInput.addEventListener('input', () => {
    watchUrl = watchUrlInput.value;
  });
  urlField.append(urlLabel, watchUrlInput);
  body.appendChild(urlField);

  // 5. Runtime + Current Season / Episode row
  const numRow = el('div', '');
  numRow.style.display = 'grid';
  numRow.style.gridTemplateColumns = '1fr 1fr 1fr';
  numRow.style.gap = '10px';

  const makeNumField = (id: string, label: string, initial: number, min: number, max: number, onChange: (v: number) => void) => {
    const wrap = el('div', 'onair-field');
    const lbl = el('label', 'onair-field-label', label);
    lbl.htmlFor = id;
    const inp = document.createElement('input');
    inp.id = id;
    inp.type = 'number';
    inp.className = 'onair-input';
    inp.min = String(min);
    inp.max = String(max);
    inp.value = String(initial);
    inp.addEventListener('input', () => {
      const parsed = parseInt(inp.value, 10);
      if (Number.isFinite(parsed) && parsed >= min) {
        onChange(Math.min(max, parsed));
      }
    });
    wrap.append(lbl, inp);
    return wrap;
  };

  numRow.append(
    makeNumField('onair-ext-runtime', 'Runtime (min)', runtimeMinutes, 5, 240, (v) => {
      runtimeMinutes = v;
    }),
    makeNumField('onair-ext-season', 'Season', currentSeason, 1, 99, (v) => {
      currentSeason = v;
    }),
    makeNumField('onair-ext-episode', 'Next Episode', currentEpisode, 1, 999, (v) => {
      currentEpisode = v;
    }),
  );
  body.appendChild(numRow);

  // 6. Schedule Mode + Weekdays + Part of Day
  const modeField = el('div', 'onair-field');
  modeField.appendChild(el('div', 'onair-field-label', 'Schedule Mode'));
  const modeSeg = el('div', 'onair-inspector-segmented');
  const libModeBtn = el('button', 'onair-seg-opt is-active', 'Weekly Cadence');
  libModeBtn.type = 'button';
  const airModeBtn = el('button', 'onair-seg-opt', 'Airing (TMDB)');
  airModeBtn.type = 'button';

  const daysWrap = el('div', 'onair-field');
  daysWrap.appendChild(el('div', 'onair-field-label', 'Weekdays'));
  const dayChips = el('div', '');
  dayChips.style.display = 'flex';
  dayChips.style.gap = '6px';
  dayChips.style.flexWrap = 'wrap';
  for (const d of [1, 2, 3, 4, 5, 6, 7] as IsoWeekday[]) {
    const chip = el('button', `onair-ghost-pill${selectedWeekdays.has(d) ? ' is-active' : ''}`, WEEKDAY_SHORT[d]);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      if (selectedWeekdays.has(d)) {
        selectedWeekdays.delete(d);
      } else {
        selectedWeekdays.add(d);
      }
      chip.classList.toggle('is-active', selectedWeekdays.has(d));
    });
    dayChips.appendChild(chip);
  }
  daysWrap.appendChild(dayChips);

  const partWrap = el('div', 'onair-field');
  partWrap.appendChild(el('div', 'onair-field-label', 'Part of Day'));
  const partRow = el('div', 'onair-inspector-segmented');
  const partBtns: Array<{ part: DayPart; btn: HTMLButtonElement }> = [];
  for (const p of ['morning', 'afternoon', 'evening'] as DayPart[]) {
    const b = el('button', `onair-seg-opt${preferredDayPart === p ? ' is-active' : ''}`);
    b.type = 'button';
    b.append(dayPartIcon(p, 13), el('span', '', DAY_PART_LABEL[p]));
    b.addEventListener('click', () => {
      preferredDayPart = p;
      for (const entry of partBtns) {
        entry.btn.classList.toggle('is-active', entry.part === preferredDayPart);
      }
    });
    partBtns.push({ part: p, btn: b });
    partRow.appendChild(b);
  }
  partWrap.appendChild(partRow);

  const syncAiringState = () => {
    const canAir = Boolean(tmdbId);
    airModeBtn.disabled = !canAir;
    airModeBtn.title = canAir ? 'Automatically appear on TMDB episode air dates' : 'Link a TMDB show above to enable automatic Airing dates';
    if (!canAir && mode === 'airing') {
      mode = 'library';
    }
    libModeBtn.classList.toggle('is-active', mode === 'library');
    airModeBtn.classList.toggle('is-active', mode === 'airing');
    daysWrap.style.display = mode === 'library' ? '' : 'none';
  };

  libModeBtn.addEventListener('click', () => {
    mode = 'library';
    syncAiringState();
  });
  airModeBtn.addEventListener('click', () => {
    if (!tmdbId) return;
    mode = 'airing';
    syncAiringState();
  });

  modeSeg.append(libModeBtn, airModeBtn);
  modeField.appendChild(modeSeg);
  body.append(modeField, daysWrap, partWrap);

  const errEl = el('div', 'onair-field-hint');
  errEl.style.color = 'var(--onair-accent)';
  errEl.style.display = 'none';
  body.appendChild(errEl);

  syncPresetButtons();
  syncAiringState();

  // Footer
  const footer = el('div', 'onair-desk-settings-footer');
  footer.style.display = 'flex';
  footer.style.justifyContent = 'flex-end';
  footer.style.gap = '10px';
  footer.style.padding = '12px 18px';
  footer.style.borderTop = '1px solid var(--onair-border)';

  const cancelBtn = el('button', 'onair-settings-cancel-btn', 'Cancel');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', close);

  const submitBtn = el('button', 'onair-settings-save-btn', 'Add to Schedule');
  submitBtn.type = 'button';
  submitBtn.addEventListener('click', async () => {
    if (submitting) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      errorMsg = 'Please enter a show title.';
      errEl.textContent = errorMsg;
      errEl.style.display = 'block';
      titleInput.focus();
      return;
    }

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Adding…';
    errEl.style.display = 'none';

    const weekdaysArr = mode === 'library' ? Array.from(selectedWeekdays).sort((a, b) => a - b) : [];
    const weekdayTimeSlots: Record<number, DayPart[]> = {};
    for (const d of weekdaysArr) {
      weekdayTimeSlots[d] = [preferredDayPart];
    }

    const req: CreateExternalShowRequest = {
      title: trimmedTitle,
      service: service.trim() || 'External',
      url: watchUrl.trim() || null,
      posterUrl,
      tmdbId,
      runtimeMinutes,
      currentSeason,
      currentEpisode,
      mode,
      weekdays: weekdaysArr,
      weekdayTimeSlots,
      preferredTimeOfDay: preferredDayPart,
      airOffsetDays,
    };

    try {
      const updated = await onAirApi.createExternalShow(req);
      close();
      opts.onCreated(updated);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Failed to add external show.';
      errEl.textContent = errorMsg;
      errEl.style.display = 'block';
      submitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Add to Schedule';
    }
  });

  footer.append(cancelBtn, submitBtn);
  shell.append(header, body, footer);
  dialog.appendChild(shell);

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });

  document.body.appendChild(dialog);
  dialog.showModal();
  if (opts.tmdbConfigured) {
    dialog.querySelector<HTMLInputElement>('#onair-ext-tmdb-input')?.focus();
  } else {
    titleInput.focus();
  }
}
