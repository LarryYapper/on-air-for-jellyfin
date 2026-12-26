import { installMockJellyfinEnvironment } from './mockServer';

// 1. Install mock Jellyfin ApiClient + /OnAir/* fetch handlers BEFORE loading On Air.
installMockJellyfinEnvironment();

// 2. Load the real unmodified On Air client bundle entry point!
await import('../main');

// 3. Optional URL param for automated visual captures (?open=setup | wizard-1..4 | planner | settings | movies | movies-plan | waiting)
const params = new URLSearchParams(window.location.search);
const openMode = params.get('open');
if (openMode === 'setup') {
  window.setTimeout(() => {
    document.documentElement.dataset.previewReady = '1';
  }, 450);
} else if (openMode?.startsWith('wizard')) {
  const stepNum = parseInt(openMode.split('-')[1] ?? '1', 10) || 1;
  const tryOpenWizard = () => {
    const startBtn = document.querySelector<HTMLButtonElement>('.onair-setup-start-btn');
    if (startBtn) {
      startBtn.click();
      window.setTimeout(() => {
        if (stepNum > 1) {
          const pills = document.querySelectorAll<HTMLButtonElement>('.onair-wizard-step-pill');
          pills[stepNum - 1]?.click();
        }
        window.setTimeout(() => {
          if (openMode === 'wizard-3-spread') {
            const spreadBtn = document.querySelector<HTMLButtonElement>('.onair-wizard-spread-btn');
            spreadBtn?.click();
          }
          window.setTimeout(() => {
            document.documentElement.dataset.previewReady = '1';
          }, 260);
        }, 260);
      }, 320);
      return;
    }
    window.setTimeout(tryOpenWizard, 100);
  };
  window.setTimeout(tryOpenWizard, 220);
} else if (
  openMode === 'planner' ||
  openMode === 'planner-unassigned' ||
  openMode === 'planner-airing' ||
  openMode === 'settings' ||
  openMode === 'movies' ||
  openMode === 'movies-plan' ||
  openMode === 'movies-browse' ||
  openMode === 'waiting'
) {
  const tryOpen = () => {
    if (openMode === 'movies' || openMode === 'movies-plan' || openMode === 'movies-browse') {
      const movieBtn = document.querySelector<HTMLButtonElement>('button[title="Evening Movie Picker"]');
      if (movieBtn) {
        movieBtn.click();
        window.setTimeout(() => {
          if (openMode === 'movies-plan') {
            const firstCard = document.querySelector<HTMLElement>('.onair-mcard');
            firstCard?.click();
          } else if (openMode === 'movies-browse') {
            const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.onair-movie-shelf-tabs .onair-tab-btn'));
            tabs.find((b) => b.textContent?.includes('Browse'))?.click();
          }
          window.setTimeout(() => {
            document.documentElement.dataset.previewReady = '1';
          }, 400);
        }, 320);
        return;
      }
      window.setTimeout(tryOpen, 100);
      return;
    }

    const trigger = document.getElementById('onair-header-trigger-btn');
    if (trigger) {
      trigger.click();
      window.setTimeout(() => {
        if (openMode === 'settings') {
          const settingsBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Planner Settings"]');
          settingsBtn?.click();
        } else if (openMode === 'waiting') {
          const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.onair-tab-btn'));
          const waitingTab = tabs.find((b) => b.textContent?.includes('Waiting'));
          waitingTab?.click();
        } else if (openMode === 'planner-unassigned') {
          // Leave Unassigned right column open!
        } else if (openMode === 'planner-airing') {
          const airTile = document.querySelector<HTMLElement>('.onair-poster-tile.is-airing');
          airTile?.click();
        } else {
          const firstTile = document.querySelector<HTMLElement>('.onair-poster-tile.is-library');
          firstTile?.click();
        }
      }, 280);
    } else {
      window.setTimeout(tryOpen, 100);
    }
  };
  window.setTimeout(tryOpen, 220);
}
