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
  WEEKDAY_LETTER,
  WEEKDAY_SHORT,
} from '../core/time';
import type { IsoWeekday, TrackedShowView, UpsertShowRequest } from '../core/types';
import { createPosterElement, dayPartIcon, el, ICONS } from './dom';
import { serializeDragPayload } from './matrixView';

export interface InspectorCallbacks {
  onClose: () => void;
  onUpdateShow: (seriesId: string, request: UpsertShowRequest) => void;
  onMoveToWaiting: (seriesId: string) => void;
  onRemoveShow: (seriesId: string) => void;
}

export function renderInspectorPanel(
  show: TrackedShowView,
  highlightedDay: IsoWeekday | null,
  callbacks: InspectorCallbacks,
): HTMLElement {
  const aside = el('aside', 'onair-inspector');
  aside.setAttribute('aria-label', `${show.title} schedule details`);
  const stats = computeShowWeeklyStats(show);

  // Header: draggable poster + title + weekly stats + close button
  const head = el('div', 'onair-inspector-head');

  const posterBox = el('div', 'onair-inspector-poster-wrap');
  posterBox.draggable = true;
  posterBox.title = 'Drag onto any day/slot to duplicate';
  posterBox.appendChild(
    createPosterElement(show.seriesId, show.imageTag, show.title, 'onair-inspector-poster', 140),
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
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'copy';
    }
  });

  const info = el('div', 'onair-inspector-title-wrap');
  const titleEl = el('h2', 'onair-inspector-title', show.title);
  titleEl.title = show.title;
  const subText =
    show.mode === 'airing' && show.isHiatus
      ? (show.nextAirDate ? `Hiatus · Next ${formatShortDate(show.nextAirDate)}` : 'Hiatus · Date TBA')
      : `${stats.slotCount}× · ${formatDuration(stats.totalMinutes)} / wk`;
  const subEl = el('div', 'onair-inspector-sub', subText);
  info.append(titleEl, subEl);

  const closeBtn = el('button', 'onair-inspector-close');
  closeBtn.type = 'button';
  closeBtn.title = 'Close inspector';
  closeBtn.setAttribute('aria-label', 'Close show inspector');
  closeBtn.appendChild(ICONS.close());
  closeBtn.addEventListener('click', () => callbacks.onClose());

  head.append(posterBox, info, closeBtn);
  aside.appendChild(head);

  // Body (scrollable if many days)
  const body = el('div', 'onair-inspector-body');

  // 1. Mode toggle (Library | Airing)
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
  airBtn.setAttribute('aria-pressed', String(show.mode === 'airing'));
  airBtn.classList.toggle('is-active', show.mode === 'airing');
  airBtn.addEventListener('click', () => {
    if (show.mode === 'airing') return;
    const req = toUpsertRequest(show);
    req.mode = 'airing';
    callbacks.onUpdateShow(show.seriesId, req);
  });

  modeSeg.append(libBtn, airBtn);
  modeSection.appendChild(modeSeg);
  body.appendChild(modeSection);

  // 2. Runtime override (explicit <label for> / id pairing)
  const runtimeSection = el('div', 'onair-inspector-section onair-inspector-inline');
  const runtimeLabel = el('label', 'onair-inspector-label', 'Episode runtime');
  runtimeLabel.htmlFor = 'onair-insp-runtime';
  runtimeSection.appendChild(runtimeLabel);

  const runtimeWrap = el('div', 'onair-runtime-input-wrap');
  const runtimeInput = document.createElement('input');
  runtimeInput.id = 'onair-insp-runtime';
  runtimeInput.type = 'number';
  runtimeInput.className = 'onair-inspector-num';
  runtimeInput.min = '5';
  runtimeInput.max = '240';
  runtimeInput.placeholder = `${show.defaultRuntimeMinutes}`;
  runtimeInput.value = show.runtimeOverrideMinutes ? String(show.runtimeOverrideMinutes) : '';
  runtimeInput.title = `Default from Jellyfin: ${show.defaultRuntimeMinutes}m`;

  const commitRuntime = () => {
    const raw = runtimeInput.value.trim();
    const parsed = raw === '' ? null : Math.max(5, Math.min(240, parseInt(raw, 10) || show.defaultRuntimeMinutes));
    if (parsed === (show.runtimeOverrideMinutes ?? null)) return;
    const req = toUpsertRequest(show);
    req.runtimeOverrideMinutes = parsed;
    callbacks.onUpdateShow(show.seriesId, req);
  };
  runtimeInput.addEventListener('change', commitRuntime);
  runtimeWrap.append(runtimeInput, el('span', 'onair-runtime-unit', 'min'));
  runtimeSection.appendChild(runtimeWrap);
  body.appendChild(runtimeSection);

  // 3. Airing options (+0d..+3d + Immediate + preferred time of day when immediate)
  if (show.mode === 'airing') {
    const airSection = el('div', 'onair-inspector-section');
    airSection.appendChild(el('div', 'onair-inspector-label', 'Release timing'));

    const offsetRow = el('div', 'onair-pill-row');
    for (const offset of [0, 1, 2, 3]) {
      const btn = el('button', 'onair-mini-pill', `+${offset}d`);
      btn.type = 'button';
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

    const immBtn = el('button', 'onair-mini-pill onair-pill-immediate', 'Immediate');
    immBtn.type = 'button';
    immBtn.setAttribute('aria-pressed', String(show.weekdays.length === 0));
    immBtn.classList.toggle('is-active', show.weekdays.length === 0);
    immBtn.title = 'Watch on release day (+offset) without weekday restrictions';
    immBtn.addEventListener('click', () => {
      if (show.weekdays.length === 0) return;
      callbacks.onUpdateShow(show.seriesId, setAiringImmediate(show));
    });
    offsetRow.appendChild(immBtn);
    airSection.appendChild(offsetRow);

    if (show.weekdays.length === 0) {
      const prefRow = el('div', 'onair-inspector-pref-row');
      prefRow.appendChild(el('span', 'onair-inspector-hint', 'Default slot'));
      const slotPills = el('div', 'onair-day-slot-pills');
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
      airSection.appendChild(prefRow);
    }

    body.appendChild(airSection);
  }

  // 4. All scheduled days shown simultaneously in quiet per-day rows
  const scheduleSection = el('div', 'onair-inspector-section');
  scheduleSection.appendChild(
    el(
      'div',
      'onair-inspector-label',
      show.mode === 'airing' ? 'Constrained weekdays' : 'Scheduled days',
    ),
  );

  if (show.weekdays.length > 0) {
    const legend = el('div', 'onair-daypart-legend');
    legend.setAttribute('aria-hidden', 'true');
    for (const part of ALL_DAY_PARTS) {
      const item = el('span', 'onair-daypart-legend-item');
      item.append(dayPartIcon(part, 11), el('span', '', DAY_PART_LABEL[part]));
      legend.appendChild(item);
    }
    scheduleSection.appendChild(legend);

    const dayRows = el('div', 'onair-inspector-day-rows');
    for (const day of show.weekdays) {
      const row = el('div', 'onair-inspector-day-row');
      if (highlightedDay === day) {
        row.classList.add('is-highlighted');
      }

      row.appendChild(el('span', 'onair-day-row-name', WEEKDAY_SHORT[day]));

      const slots = getShowDaySlots(show, day);
      const pillGroup = el('div', 'onair-day-slot-pills');
      for (const part of ALL_DAY_PARTS) {
        const isActive = slots.includes(part);
        const chip = el('button', 'onair-slot-chip onair-slot-chip-icon');
        chip.type = 'button';
        chip.title = DAY_PART_LABEL[part];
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

      const rmDayBtn = el('button', 'onair-day-row-remove');
      rmDayBtn.type = 'button';
      rmDayBtn.title = `Remove ${WEEKDAY_SHORT[day]}`;
      rmDayBtn.setAttribute('aria-label', `Remove ${WEEKDAY_SHORT[day]}`);
      rmDayBtn.appendChild(ICONS.close());
      rmDayBtn.disabled = show.mode === 'library' && show.weekdays.length <= 1;
      rmDayBtn.addEventListener('click', () => {
        const next = toggleShowWeekday(show, day);
        if (next) callbacks.onUpdateShow(show.seriesId, next);
      });
      row.appendChild(rmDayBtn);

      dayRows.appendChild(row);
    }
    scheduleSection.appendChild(dayRows);
  } else {
    scheduleSection.appendChild(
      el('div', 'onair-inspector-hint', 'Following air date automatically. Pick days below to queue for specific weekdays.'),
    );
  }

  // Quiet 7-day toggle strip underneath
  const dayStrip = el('div', 'onair-weekday-strip');
  for (const day of ALL_WEEKDAYS) {
    const active = show.weekdays.includes(day);
    const btn = el('button', 'onair-weekday-pill', WEEKDAY_LETTER[day]);
    btn.type = 'button';
    btn.title = WEEKDAY_SHORT[day];
    btn.setAttribute('aria-label', WEEKDAY_SHORT[day]);
    btn.setAttribute('aria-pressed', String(active));
    btn.classList.toggle('is-active', active);
    btn.addEventListener('click', () => {
      const next = toggleShowWeekday(show, day);
      if (next) callbacks.onUpdateShow(show.seriesId, next);
    });
    dayStrip.appendChild(btn);
  }
  scheduleSection.appendChild(dayStrip);
  body.appendChild(scheduleSection);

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
