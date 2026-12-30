import {
  setAiringImmediate,
  toggleShowDaySlot,
  toggleShowWeekday,
  toUpsertRequest,
} from '../core/dragDrop';
import { computeShowWeeklyStats, getShowDaySlots } from '../core/matrix';
import {
  ALL_DAY_PARTS,
  ALL_WEEKDAYS,
  DAY_PART_LABEL,
  formatDuration,
  formatShortDate,
  WEEKDAY_SHORT,
} from '../core/time';
import type { IsoWeekday, TrackedShowView, UpsertShowRequest } from '../core/types';
import { createNumberStepper, createPosterElement, dayPartIcon, el, ICONS } from './dom';
import { clearActiveDragPayload, serializeDragPayload } from './matrixView';

export interface InspectorCallbacks {
  onClose: () => void;
  onUpdateShow: (seriesId: string, request: UpsertShowRequest) => void;
  onMoveToWaiting: (seriesId: string) => void;
  onRemoveShow: (seriesId: string) => void;
  unassignedCount?: number;
  onBackToUnassigned?: () => void;
}

export function renderInspectorPanel(
  show: TrackedShowView,
  highlightedDay: IsoWeekday | null,
  callbacks: InspectorCallbacks,
): HTMLElement {
  const aside = el('aside', 'onair-inspector');
  aside.setAttribute('aria-label', `${show.title} schedule details`);
  const stats = computeShowWeeklyStats(show);
  const isEnded = Boolean(show.isEnded);

  // Optional subtle top bar to hop right back to the Unassigned drag-and-drop shelf
  if (callbacks.onBackToUnassigned && (callbacks.unassignedCount ?? 0) > 0) {
    const backBar = el('div', 'onair-inspector-backbar');
    const backBtn = el('button', 'onair-inspector-back-btn');
    backBtn.type = 'button';
    backBtn.append(
      ICONS.arrowLeft(12),
      el('span', '', `Unassigned (${callbacks.unassignedCount})`),
    );
    backBtn.addEventListener('click', () => callbacks.onBackToUnassigned?.());
    backBar.appendChild(backBtn);
    aside.appendChild(backBar);
  }

  // Header: draggable poster + title + weekly stats + close button
  const head = el('div', 'onair-inspector-head');

  const posterBox = el('div', 'onair-inspector-poster-wrap');
  posterBox.draggable = true;
  posterBox.title = 'Drag onto any day/slot to duplicate';
  posterBox.appendChild(
    createPosterElement(show.seriesId, show.imageTag, show.title, 'onair-inspector-poster', 140, 'auto', show.externalPosterUrl),
  );
  const dupBadge = el('span', 'onair-inspector-poster-plus');
  dupBadge.setAttribute('aria-hidden', 'true');
  dupBadge.appendChild(ICONS.plus());
  posterBox.appendChild(dupBadge);

  posterBox.addEventListener('dragstart', (e) => {
    serializeDragPayload(e.dataTransfer, {
      kind: 'duplicate',
      seriesId: show.seriesId,
    });
  });
  posterBox.addEventListener('dragend', () => {
    clearActiveDragPayload();
  });

  const info = el('div', 'onair-inspector-title-wrap');
  const titleEl = el('h2', 'onair-inspector-title', show.title);
  titleEl.title = show.title;

  const subParts: string[] = [];
  if (show.mode === 'airing' && show.isHiatus) {
    subParts.push(show.nextAirDate ? `Hiatus · Next ${formatShortDate(show.nextAirDate)}` : 'Hiatus · Date TBA');
  } else if (stats.slotCount > 0) {
    subParts.push(`${stats.slotCount}× · ${formatDuration(stats.totalMinutes)} / wk`);
  } else {
    subParts.push('Unassigned');
  }
  if (show.isExternal && show.externalService) {
    subParts.unshift(show.externalService);
  }
  if (isEnded) {
    subParts.push('Ended');
  }
  const subEl = el('div', 'onair-inspector-sub', subParts.join(' · '));
  info.append(titleEl, subEl);

  const closeBtn = el('button', 'onair-inspector-close');
  closeBtn.type = 'button';
  closeBtn.title = 'Close inspector';
  closeBtn.setAttribute('aria-label', 'Close show inspector');
  closeBtn.appendChild(ICONS.close());
  closeBtn.addEventListener('click', () => callbacks.onClose());

  head.append(posterBox, info, closeBtn);
  aside.appendChild(head);

  // Body (scrollable cleanly if needed)
  const body = el('div', 'onair-inspector-body');

  // 1. Mode toggle (Library | Airing — Airing disabled for ended shows!)
  if (show.isExternal) {
    const extSection = el('div', 'onair-inspector-section');
    extSection.appendChild(el('div', 'onair-inspector-label', 'External Source & Progress'));

    const epRow = el('div', '');
    epRow.style.display = 'grid';
    epRow.style.gridTemplateColumns = '1fr 1fr';
    epRow.style.gap = '6px';
    epRow.style.marginBottom = '6px';

    const seasonInput = document.createElement('input');
    seasonInput.type = 'number';
    seasonInput.className = 'onair-input';
    seasonInput.min = '1';
    seasonInput.max = '9999';
    seasonInput.value = String(show.externalCurrentSeason ?? 1);
    seasonInput.title = 'Current Season (supports year e.g. 2026)';
    seasonInput.setAttribute('aria-label', 'Current Season');

    const epInput = document.createElement('input');
    epInput.type = 'number';
    epInput.className = 'onair-input';
    epInput.min = '1';
    epInput.max = '999';
    epInput.value = String(show.externalCurrentEpisode ?? 1);
    epInput.title = 'Next Episode';
    epInput.setAttribute('aria-label', 'Next Episode');

    const commitExt = () => {
      const req = toUpsertRequest(show);
      req.isExternal = true;
      req.externalService = svcInput.value.trim() || 'External';
      req.externalUrl = urlInput.value.trim() || '';
      req.externalPosterUrl = posterInput.value.trim() || '';
      req.externalNextAirDate = nextDateInput.value.trim() || '';
      const sVal = parseInt(seasonInput.value, 10);
      const eVal = parseInt(epInput.value, 10);
      if (Number.isFinite(sVal) && sVal > 0) req.externalCurrentSeason = sVal;
      if (Number.isFinite(eVal) && eVal > 0) req.externalCurrentEpisode = eVal;
      callbacks.onUpdateShow(show.seriesId, req);
    };

    seasonInput.addEventListener('change', commitExt);
    epInput.addEventListener('change', commitExt);
    epRow.append(seasonInput, epInput);

    const svcInput = document.createElement('input');
    svcInput.type = 'text';
    svcInput.className = 'onair-input';
    svcInput.value = show.externalService ?? '';
    svcInput.placeholder = 'Service (e.g. iVysílání, BBC iPlayer)';
    svcInput.style.marginBottom = '6px';
    svcInput.addEventListener('change', commitExt);

    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'onair-input';
    urlInput.value = show.externalUrl ?? '';
    urlInput.placeholder = 'Watch URL (https://...)';
    urlInput.style.marginBottom = '6px';
    urlInput.addEventListener('change', commitExt);

    const posterInput = document.createElement('input');
    posterInput.type = 'url';
    posterInput.className = 'onair-input';
    posterInput.value = show.externalPosterUrl ?? '';
    posterInput.placeholder = 'Poster URL (https://...)';
    posterInput.style.marginBottom = '6px';
    posterInput.addEventListener('change', commitExt);

    const nextDateLabel = el('div', 'onair-inspector-hint', 'Next available episode date (optional):');
    nextDateLabel.style.marginBottom = '3px';
    const nextDateInput = document.createElement('input');
    nextDateInput.type = 'date';
    nextDateInput.className = 'onair-input';
    nextDateInput.value = show.externalNextAirDate ?? '';
    nextDateInput.title = 'Hold show as hiatus until this date (press Enter or click outside to save)';
    const commitNextDateIfValid = () => {
      const val = nextDateInput.value.trim();
      const prev = (show.externalNextAirDate ?? '').trim();
      if (val === prev) return;
      // Ignore partial year values while typing (e.g. "0002-01-04")
      if (val && !/^(19|20)\d{2}-\d{2}-\d{2}$/.test(val)) return;
      commitExt();
    };
    nextDateInput.addEventListener('blur', commitNextDateIfValid);
    nextDateInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        nextDateInput.blur();
      }
    });

    extSection.append(epRow, svcInput, urlInput, posterInput, nextDateLabel, nextDateInput);
    body.appendChild(extSection);
  }

  const modeSection = el('div', 'onair-inspector-section');
  modeSection.appendChild(el('div', 'onair-inspector-label', 'Mode'));
  const modeSeg = el('div', 'onair-inspector-segmented');

  const libBtn = el('button', 'onair-seg-opt', 'Library');
  libBtn.type = 'button';
  libBtn.setAttribute('aria-pressed', String(show.mode === 'library'));
  libBtn.classList.toggle('is-active', show.mode === 'library');
  libBtn.addEventListener('click', () => {
    if (show.mode === 'library') return;
    const req = toUpsertRequest(show);
    req.mode = 'library';
    if (req.weekdays.length === 0) {
      const seedDay: IsoWeekday = highlightedDay ?? 1;
      req.weekdays = [seedDay];
      req.weekdayTimeSlots = { [seedDay]: [req.preferredTimeOfDay] };
    }
    callbacks.onUpdateShow(show.seriesId, req);
  });

  const airBtn = el('button', 'onair-seg-opt', 'Airing');
  airBtn.type = 'button';
  airBtn.disabled = isEnded;
  airBtn.setAttribute('aria-pressed', String(show.mode === 'airing'));
  airBtn.classList.toggle('is-active', show.mode === 'airing');
  if (isEnded) {
    airBtn.title = 'This show has already ended and cannot use Airing mode';
  }
  airBtn.addEventListener('click', () => {
    if (isEnded || show.mode === 'airing') return;
    // Default Airing behavior is "On air day" (empty weekdays) unless user picks "Hold for days".
    callbacks.onUpdateShow(show.seriesId, setAiringImmediate(show));
  });

  modeSeg.append(libBtn, airBtn);
  modeSection.appendChild(modeSeg);
  if (isEnded) {
    modeSection.appendChild(
      el('div', 'onair-inspector-hint', 'Series has ended — schedule on your own weekly Library days.'),
    );
  }
  body.appendChild(modeSection);

  // 2. Episode runtime custom stepper (starts stepping from Jellyfin's default runtime, never from min=5!)
  const runtimeSection = el('div', 'onair-inspector-section onair-inspector-inline');
  const runtimeLabel = el('label', 'onair-inspector-label', 'Episode runtime');
  runtimeLabel.htmlFor = 'onair-insp-runtime';
  runtimeSection.appendChild(runtimeLabel);

  const runtimeWrap = el('div', 'onair-runtime-input-wrap');
  const stepper = createNumberStepper({
    id: 'onair-insp-runtime',
    ariaLabel: 'Episode runtime in minutes',
    min: 5,
    max: 240,
    step: 1,
    value: show.runtimeOverrideMinutes ?? null,
    getBaseline: () => show.defaultRuntimeMinutes,
    allowEmpty: true,
    compact: true,
    onCommit: (parsed) => {
      const normalized = parsed === show.defaultRuntimeMinutes ? null : parsed;
      if (normalized === (show.runtimeOverrideMinutes ?? null)) return;
      const req = toUpsertRequest(show);
      req.runtimeOverrideMinutes = normalized;
      callbacks.onUpdateShow(show.seriesId, req);
    },
  });
  stepper.root.title = `Default from Jellyfin: ${show.defaultRuntimeMinutes}m`;
  runtimeWrap.append(stepper.root, el('span', 'onair-runtime-unit', 'min'));
  runtimeSection.appendChild(runtimeWrap);
  body.appendChild(runtimeSection);

  // 3. Airing release timing: crystal-clear "On air day" vs "Hold for days"
  if (show.mode === 'airing') {
    const isConstrained = show.weekdays.length > 0;

    const timingSection = el('div', 'onair-inspector-section');
    timingSection.appendChild(el('div', 'onair-inspector-label', 'When new episodes appear'));

    const timingSeg = el('div', 'onair-inspector-segmented');

    const onAirBtn = el('button', 'onair-seg-opt', 'On air day');
    onAirBtn.type = 'button';
    onAirBtn.setAttribute('aria-pressed', String(!isConstrained));
    onAirBtn.classList.toggle('is-active', !isConstrained);
    onAirBtn.title = 'Appear automatically on the weekday the episode airs (+ optional delay)';
    onAirBtn.addEventListener('click', () => {
      if (!isConstrained) return;
      callbacks.onUpdateShow(show.seriesId, setAiringImmediate(show));
    });

    const holdBtn = el('button', 'onair-seg-opt', 'Hold for days');
    holdBtn.type = 'button';
    holdBtn.setAttribute('aria-pressed', String(isConstrained));
    holdBtn.classList.toggle('is-active', isConstrained);
    holdBtn.title = 'Hold newly aired episodes until the next weekday you pick below';
    holdBtn.addEventListener('click', () => {
      if (isConstrained) return;
      const req = toUpsertRequest(show);
      const seedDay: IsoWeekday = highlightedDay ?? 6;
      req.weekdays = [seedDay];
      req.weekdayTimeSlots = { [seedDay]: [req.preferredTimeOfDay] };
      req.constrainAiringWeekdays = true;
      callbacks.onUpdateShow(show.seriesId, req);
    });

    timingSeg.append(onAirBtn, holdBtn);
    timingSection.appendChild(timingSeg);

    timingSection.appendChild(
      el(
        'div',
        'onair-inspector-hint',
        isConstrained
          ? 'Holds new episodes until your next picked day below (e.g. Wed air → Sat).'
          : 'Appears automatically on the episode’s release day (+ delay below).',
      ),
    );

    // Release delay (+0d..+3d)
    const delayRow = el('div', 'onair-inspector-inline-row');
    delayRow.appendChild(el('span', 'onair-inspector-sublabel', 'Release delay'));
    const offsetRow = el('div', 'onair-pill-row');
    for (const offset of [0, 1, 2, 3]) {
      const btn = el('button', 'onair-mini-pill', offset === 0 ? 'Same day' : `+${offset}d`);
      btn.type = 'button';
      btn.title = offset === 0
        ? 'No delay — show on original air date'
        : `Shift ${offset} day${offset > 1 ? 's' : ''} later (useful for overnight/timezone drops)`;
      btn.setAttribute('aria-pressed', String(show.airOffsetDays === offset));
      btn.classList.toggle('is-active', show.airOffsetDays === offset);
      btn.addEventListener('click', () => {
        if (show.airOffsetDays === offset) return;
        const req = toUpsertRequest(show);
        req.airOffsetDays = offset;
        callbacks.onUpdateShow(show.seriesId, req);
      });
      offsetRow.appendChild(btn);
    }
    delayRow.appendChild(offsetRow);
    timingSection.appendChild(delayRow);

    // If "On air day" (Immediate), choose time of day cleanly (symbol + full label)
    if (!isConstrained) {
      const prefRow = el('div', 'onair-inspector-pref-col');
      prefRow.appendChild(el('span', 'onair-inspector-sublabel', 'Time of day'));
      const slotPills = el('div', 'onair-day-slot-pills is-stretch');
      for (const part of ALL_DAY_PARTS) {
        const pBtn = el('button', 'onair-slot-chip onair-slot-chip-labeled');
        pBtn.type = 'button';
        pBtn.append(dayPartIcon(part, 12), el('span', '', DAY_PART_LABEL[part]));
        pBtn.setAttribute('aria-pressed', String(show.preferredTimeOfDay === part));
        pBtn.classList.toggle('is-active', show.preferredTimeOfDay === part);
        pBtn.addEventListener('click', () => {
          if (show.preferredTimeOfDay === part) return;
          const req = toUpsertRequest(show);
          req.preferredTimeOfDay = part;
          callbacks.onUpdateShow(show.seriesId, req);
        });
        slotPills.appendChild(pBtn);
      }
      prefRow.appendChild(slotPills);
      timingSection.appendChild(prefRow);
    }

    body.appendChild(timingSection);
  }

  // 4. Unified 7-Row Schedule Matrix (Mon–Sun shown ONCE — click any icon to add/toggle slot!)
  const showScheduleMatrix = show.mode === 'library' || show.weekdays.length > 0;
  if (showScheduleMatrix) {
    const scheduleSection = el('div', 'onair-inspector-section');
    const secHead = el('div', 'onair-inspector-sched-head');
    secHead.appendChild(
      el(
        'div',
        'onair-inspector-label',
        show.mode === 'airing' ? 'Hold for days' : 'Schedule',
      ),
    );

    const legend = el('div', 'onair-daypart-legend is-compact');
    legend.setAttribute('aria-hidden', 'true');
    for (const part of ALL_DAY_PARTS) {
      const item = el('span', 'onair-daypart-legend-item');
      item.append(dayPartIcon(part, 11), el('span', '', DAY_PART_LABEL[part]));
      legend.appendChild(item);
    }
    secHead.appendChild(legend);
    scheduleSection.appendChild(secHead);

    const matrix = el('div', 'onair-unified-day-grid');
    matrix.setAttribute('role', 'group');
    matrix.setAttribute('aria-label', 'Weekly days and time-of-day slots');

    for (const day of ALL_WEEKDAYS) {
      const isDayActive = show.weekdays.includes(day);
      const slots = isDayActive ? getShowDaySlots(show, day) : [];
      const row = el('div', 'onair-unified-day-row');
      row.classList.toggle('is-active', isDayActive);
      if (highlightedDay === day && isDayActive) {
        row.classList.add('is-highlighted');
      }

      const dayBtn = el('button', 'onair-unified-day-btn', WEEKDAY_SHORT[day]);
      dayBtn.type = 'button';
      dayBtn.setAttribute('aria-pressed', String(isDayActive));
      const isOnlyLibraryDay = show.mode === 'library' && isDayActive && show.weekdays.length <= 1;
      dayBtn.title = isOnlyLibraryDay
        ? `${WEEKDAY_SHORT[day]} (add another day or use Remove below)`
        : isDayActive
          ? `Clear ${WEEKDAY_SHORT[day]}`
          : `Add ${WEEKDAY_SHORT[day]} (${DAY_PART_LABEL[show.preferredTimeOfDay]})`;
      dayBtn.addEventListener('click', () => {
        const next = toggleShowWeekday(show, day);
        if (next) callbacks.onUpdateShow(show.seriesId, next);
      });
      row.appendChild(dayBtn);

      const pillGroup = el('div', 'onair-day-slot-pills is-unified');
      for (const part of ALL_DAY_PARTS) {
        const isActive = slots.includes(part);
        const chip = el('button', 'onair-slot-chip onair-slot-chip-icon');
        chip.type = 'button';
        chip.title = isActive
          ? `Remove ${WEEKDAY_SHORT[day]} ${DAY_PART_LABEL[part]}`
          : `Add ${WEEKDAY_SHORT[day]} ${DAY_PART_LABEL[part]}`;
        chip.setAttribute('aria-label', `${WEEKDAY_SHORT[day]} ${DAY_PART_LABEL[part]}`);
        chip.setAttribute('aria-pressed', String(isActive));
        chip.classList.toggle('is-active', isActive);
        chip.appendChild(dayPartIcon(part, 13));
        chip.addEventListener('click', () => {
          const next = toggleShowDaySlot(show, day, part);
          if (next) callbacks.onUpdateShow(show.seriesId, next);
        });
        pillGroup.appendChild(chip);
      }
      row.appendChild(pillGroup);
      matrix.appendChild(row);
    }

    scheduleSection.appendChild(matrix);
    body.appendChild(scheduleSection);
  }

  aside.appendChild(body);

  // Footer: Waiting for season (left) + Remove (right)
  const footer = el('div', 'onair-inspector-footer');

  const waitBtn = el('button', 'onair-btn-quiet', 'Waiting for season');
  waitBtn.type = 'button';
  waitBtn.title = 'Move to Waiting tab while preserving your saved weekdays & slots';
  waitBtn.addEventListener('click', () => callbacks.onMoveToWaiting(show.seriesId));

  const delBtn = el('button', 'onair-btn-danger-text', 'Remove');
  delBtn.type = 'button';
  delBtn.title = 'Remove show from planner';
  delBtn.addEventListener('click', () => callbacks.onRemoveShow(show.seriesId));

  footer.append(waitBtn, delBtn);
  aside.appendChild(footer);

  return aside;
}
