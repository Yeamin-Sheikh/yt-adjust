/**
 * YT Adjust: Popup Tab Navigation Controller (v2.6.0)
 * ====================================================
 * Implements WAI-ARIA tabs with roving tabindex, Arrow/Home/End keyboard
 * navigation, and selection-follows-focus for instant 0ms panel switches.
 * Inactive panels use the native `hidden` attribute so every form control
 * remains mounted in the DOM for settings hydration and deterministic tests.
 */

/**
 * Wires accessible tab switching on a tablist container.
 *
 * @param {HTMLElement | null} tablistEl - Container with role="tablist"
 * @param {(panelId: string) => void} [onSelect] - Optional callback after panel switch
 * @returns {{ selectTab: (tabEl: HTMLElement, moveFocus?: boolean) => void, getActiveTabId: () => string }}
 */
export function initTabs(tablistEl, onSelect) {
  /** @type {HTMLElement[]} */
  const tabs =
    tablistEl && typeof tablistEl.querySelectorAll === "function"
      ? Array.from(tablistEl.querySelectorAll('[role="tab"]'))
      : [];

  let activeTabId = tabs[0]?.id || "tab-controls";

  /**
   * Activates a tab button and reveals its matching panel while hiding siblings.
   *
   * @param {HTMLElement} nextTab
   * @param {boolean} [moveFocus=false]
   * @returns {void}
   */
  function selectTab(nextTab, moveFocus = false) {
    if (!nextTab || tabs.length === 0) return;

    const targetPanelId = nextTab.dataset ? nextTab.dataset.panel || "" : "";
    activeTabId = nextTab.id || activeTabId;

    for (let i = 0; i < tabs.length; i++) {
      const tab = tabs[i];
      const isSelected = tab === nextTab;
      if (typeof tab.setAttribute === "function") {
        tab.setAttribute("aria-selected", String(isSelected));
        tab.setAttribute("tabindex", isSelected ? "0" : "-1");
      }
      const panelId = tab.dataset ? tab.dataset.panel : "";
      if (panelId && typeof document !== "undefined" && typeof document.getElementById === "function") {
        const panel = document.getElementById(panelId);
        if (panel) {
          panel.hidden = !isSelected;
        }
      }
    }

    if (moveFocus && typeof nextTab.focus === "function") {
      nextTab.focus();
    }

    if (typeof onSelect === "function" && targetPanelId) {
      onSelect(targetPanelId);
    }
  }

  if (tablistEl && typeof tablistEl.addEventListener === "function" && tabs.length > 0) {
    // Delegated click handler avoids attaching N separate click listeners
    tablistEl.addEventListener("click", (event) => {
      const target = /** @type {HTMLElement | null} */ (event.target);
      const tab = target && typeof target.closest === "function" ? /** @type {HTMLElement | null} */ (target.closest('[role="tab"]')) : null;
      if (tab && tabs.includes(tab)) {
        selectTab(tab, false);
      }
    });

    // Roving tabindex keyboard navigation (ArrowLeft/Right wrap, Home/End jump)
    tablistEl.addEventListener("keydown", (event) => {
      const key = event.key;
      if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "Home" && key !== "End") {
        return;
      }

      const currentIndex = tabs.findIndex(
        (tab) => tab === event.target || tab.getAttribute("aria-selected") === "true"
      );
      if (currentIndex === -1) return;

      let nextIndex = currentIndex;
      if (key === "ArrowRight") {
        nextIndex = (currentIndex + 1) % tabs.length;
      } else if (key === "ArrowLeft") {
        nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      } else if (key === "Home") {
        nextIndex = 0;
      } else if (key === "End") {
        nextIndex = tabs.length - 1;
      }

      if (typeof event.preventDefault === "function") {
        event.preventDefault();
      }
      selectTab(tabs[nextIndex], true);
    });
  }

  return {
    selectTab,
    getActiveTabId: () => activeTabId,
  };
}
