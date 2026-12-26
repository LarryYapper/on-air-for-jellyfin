/**
 * Native <dialog> modal lifecycle helper following Modern Web Guidance:
 * - Uses native showModal() (top-layer, inert background, focus return, Esc dismissal).
 * - Progressive light-dismiss via closedby="any" + pointer-bounds fallback when unsupported.
 * - Top-layer exit animation fallback (data-closing + getAnimations()) for Firefox/Safari.
 */

let cachedSupportsDisplayTransition: boolean | undefined;

function canTransitionDisplay(): boolean {
  if (cachedSupportsDisplayTransition !== undefined) return cachedSupportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  cachedSupportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return cachedSupportsDisplayTransition;
}

function supportsTopLayerExit(): boolean {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

function isOutsideDialog(e: PointerEvent, dialog: HTMLDialogElement): boolean {
  const r = dialog.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

export interface ManagedDialogOptions {
  className: string;
  labelledById: string;
  /** Optional hook called on native cancel (Esc / light dismiss); return true to consume without closing. */
  onCancelIntercept?: () => boolean;
  /** Called after the dialog finishes closing and is removed from the DOM. */
  onClosed?: () => void;
}

export interface ManagedDialog {
  element: HTMLDialogElement;
  open: () => void;
  close: () => Promise<void>;
}

export function createManagedDialog(options: ManagedDialogOptions): ManagedDialog {
  const dialog = document.createElement('dialog');
  dialog.className = options.className;
  dialog.setAttribute('closedby', 'any');
  dialog.setAttribute('aria-labelledby', options.labelledById);

  let closing = false;
  let cleanedUp = false;

  const finalizeRemoval = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    dialog.returnValue = '';
    dialog.remove();
    options.onClosed?.();
  };

  const closeAnimated = async (): Promise<void> => {
    if (closing || cleanedUp) return;
    closing = true;

    if (dialog.open && !supportsTopLayerExit()) {
      dialog.setAttribute('data-closing', '');
      const animations = typeof dialog.getAnimations === 'function'
        ? dialog.getAnimations({ subtree: true })
        : [];
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise<void>((resolve) => window.setTimeout(resolve, 350)),
        ]);
      }
      dialog.removeAttribute('data-closing');
    }

    if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
      finalizeRemoval();
    }
  };

  // Handle native close event (Esc, closedby="any", or dialog.close()).
  dialog.addEventListener('close', () => {
    finalizeRemoval();
  });

  // Intercept native cancel so sub-overlays (search dropdown / inspector) or exit animation can run.
  dialog.addEventListener('cancel', (event) => {
    if (options.onCancelIntercept?.()) {
      event.preventDefault();
      return;
    }
    if (!supportsTopLayerExit()) {
      event.preventDefault();
      void closeAnimated();
    }
  });

  // Fallback light-dismiss for browsers without HTMLDialogElement.prototype.closedBy (e.g. Safari).
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutsideDialog(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutsideDialog(e, dialog)) {
        pressedOutside = false;
        void closeAnimated();
      } else {
        pressedOutside = false;
      }
    });
  }

  return {
    element: dialog,
    open: () => {
      document.body.appendChild(dialog);
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        // Fallback for test environments (jsdom) without showModal().
        dialog.setAttribute('open', '');
      }
    },
    close: closeAnimated,
  };
}
