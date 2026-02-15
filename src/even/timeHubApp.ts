// src/even/timeHubApp.ts
// CORRECTED VERSION with all requested improvements
import {
  waitForEvenAppBridge,
  OsEventTypeList,
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerProperty,
  type EvenHubEvent
} from "@evenrealities/even_hub_sdk";

type UiLog = (msg: string) => void;

type View =
  | "MAIN_MENU"
  | "TIMER"
  | "STOPWATCH"
  | "COUNTER_MENU"
  | "COUNTER_UP"
  | "COUNTER_DOWN_SETUP"
  | "COUNTER_DOWN"
  | "COUNTER_CONFIRM_RESET"
  | "SETTINGS_MENU"
  | "SET_SCALE"
  | "SET_ALIGN"
  | "SET_CONTROLS";

type MainMenuItem = "TIMER" | "STOPWATCH" | "COUNTER" | "SETTINGS";
type SettingsItem = "SCALE" | "ALIGN" | "MINIMIZE" | "REVERSE_TIMER" | "CONTROLS";
type AlignAnchor = "CENTER" | "BOTTOM_LEFT" | "BOTTOM_RIGHT" | "TOP_LEFT" | "TOP_RIGHT";

type CounterMode = "UP" | "DOWN";
type ConfirmChoice = "Y" | "N";

// IMPROVEMENT: Added digit selection mode for countdown setup
type CountdownField = "HUNDREDS" | "TENS" | "ONES" | "START";

// Timer presets (minutes)
const TIMER_MINUTES = [1, 3, 5, 10, 15, 20, 30, 45, 60];
const TIMER_MS = TIMER_MINUTES.map((m) => m * 60_000);

// Canvas + fixed rows
const CANVAS_W = 576;
const CANVAS_H = 288;
const ROW_H = 96;

// Keep a hard safe margin so nothing clips at edges regardless of scale/alignment
const SAFE_MARGIN = 16;

// IMPROVEMENT: Simplified to 3 scale levels instead of 5
const SCALE_LABELS = ["Small", "Medium", "Large"] as const;
const SCALE_INSETS = [90, 60, 36]; // Small, Medium, Large

// IMPROVEMENT: Minimize scale multiplier for when counting (makes HUD much smaller)
const MINIMIZE_SCALE_MULTIPLIER = 0.35; // Reduces to 35% of normal size when minimized

// Icons: use ASCII-only so LVGL default font never triggers "glyph not found" (U+23F1, U+23F2, U+23F3, U+2699)
const ICON_STOPWATCH = "[S]";
const ICON_TIMER = "[T]";
const ICON_SETTINGS = "[*]";
const ICON_PLAY = ">";
const ICON_UP = "^";
const ICON_DOWN = "v";
const ICON_COUNTER = "[C]";

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}
function pad2(n: number) {
  return String(n).padStart(2, "0");
}
function formatHMS(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return pad2(h) + ":" + pad2(m) + ":" + pad2(s);
}
function digitWrap(n: number): number {
  if (n < 0) return 9;
  if (n > 9) return 0;
  return n;
}

export class TimeHubApp {
  constructor(private uiLog: UiLog) {}

  private bridge: any = null;

  private view: View = "MAIN_MENU";

  private mainMenu: MainMenuItem[] = ["TIMER", "STOPWATCH", "COUNTER", "SETTINGS"];
  private mainIndex = 0;

  private settingsMenu: SettingsItem[] = ["SCALE", "ALIGN", "MINIMIZE", "REVERSE_TIMER", "CONTROLS"];
  private setIndex = 0;

  // Settings
  private scaleIndex = 1; // Medium (now 0-2 instead of 0-4)
  private alignment: AlignAnchor = "CENTER";
  private minimizeWhenCounting = false;
  private reverseTimerDirection = false;

  // IMPROVEMENT: Updated controls pages with Counter controls included
  private controlsPage = 0;
  private controlsPages: string[] = [
    "MAIN MENU\nUp/Down: move\nClick: enter",
    "TIMER\nUp/Down: minutes\nClick: start/stop\nDouble: reset/back",
    "STOPWATCH\nClick: start/stop\nDouble: reset/back",
    "COUNTER UP\nClick: increment\nDouble: reset dialog\n(N default)",
    "COUNTER DOWN\nUp/Down: field/digit\nClick: select/change\nDouble: reset dialog",
    "SETTINGS\nUp/Down: move\nClick: select/toggle\nDouble: back"
  ];

  // Stopwatch
  private swRunning = false;
  private swStart = 0;
  private swElapsed = 0;

  // Timer
  private timerRunning = false;
  private timerPresetIndex = 2; // 5 min
  private timerEnd = 0;
  private timerRemaining = TIMER_MS[this.timerPresetIndex];
  private timerDoneLatch = false;

  // Counter
  private counterMenuIndex = 0; // 0 up, 1 down
  private counterMode: CounterMode = "UP";
  private countValue = 0;

  // IMPROVEMENT: Enhanced count-down setup with field navigation and editing mode
  private cdNavigating = true; // true = navigating fields, false = editing digit
  private cdField: CountdownField = "HUNDREDS"; // Current field when navigating
  private cdHundreds = 0;
  private cdTens = 0;
  private cdOnes = 1;
  // IMPROVEMENT: Remember last countdown value
  private cdLastHundreds = 0;
  private cdLastTens = 0;
  private cdLastOnes = 1;

  // IMPROVEMENT: Default to "N" for reset confirmations
  private confirmChoice: ConfirmChoice = "N";
  private confirmReturnTo: View = "COUNTER_UP";

  private containers: TextContainerProperty[] = [];

  // Layout refresh control (prevents simulator freeze)
  private lastLayoutKey = "";
  private layoutRefreshInFlight = false;
  private layoutRefreshQueued = false;

  async start() {
    // Render immediately (browser fallback), do NOT block on bridge
    this.containers = this.buildContainers("", "", "");
    this.renderBrowserFallback("Loading...");

    // Connect bridge in the background (non-blocking)
    this.connectBridgeLoop();
  }

  private async connectBridgeLoop() {
    const startMs = Date.now();
    while (!this.bridge) {
      try {
        const b = await Promise.race([
          waitForEvenAppBridge(),
          new Promise<null>((r) => setTimeout(() => r(null), 1200))
        ]);
        if (b) {
          this.bridge = b;
          break;
        }
      } catch {
        // ignore and retry
      }

      const sec = Math.floor((Date.now() - startMs) / 1000);
      this.renderBrowserFallback("Waiting for bridge (" + sec + "s)...");
    }

    // Bridge attached: create containers on device/simulator
    try {
      if (typeof this.bridge.setScreen === "function") this.bridge.setScreen(true);
    } catch {}

    // Apply initial layout + content
    this.invalidateLayout();
    await this.forceCreateLayout(); // one-time, awaited
    this.safeRebuildAll();

    if (typeof this.bridge.onEvenHubEvent === "function") {
      this.bridge.onEvenHubEvent((event: EvenHubEvent) => this.onEvenHubEvent(event));
      this.uiLog("onEvenHubEvent attached.");
    } else {
      this.uiLog("ERROR: bridge.onEvenHubEvent missing.");
    }

    // Start render loop
    this.render();
    window.setInterval(() => this.render(), 250);
  }

  private onEvenHubEvent(event: any) {
    if (event && event.textEvent) {
      const t = event.textEvent.eventType;
      if (t === OsEventTypeList.SCROLL_TOP_EVENT) this.onSwipeUp();
      else if (t === OsEventTypeList.SCROLL_BOTTOM_EVENT) this.onSwipeDown();
      return;
    }

    if (event && event.sysEvent) {
      const t = event.sysEvent.eventType;
      const isClick = t === OsEventTypeList.CLICK_EVENT || t === undefined;
      const isDouble = t === OsEventTypeList.DOUBLE_CLICK_EVENT;

      if (isDouble) this.onDoubleClick();
      else if (isClick) this.onSingleClick();
    }
  }

  // ---------------- INPUT ----------------

  private onSwipeUp() {
    if (this.view === "MAIN_MENU") {
      this.mainIndex = (this.mainIndex - 1 + this.mainMenu.length) % this.mainMenu.length;
      this.render();
      return;
    }

    if (this.view === "TIMER") {
      const dir = this.reverseTimerDirection ? -1 : +1;
      this.shiftTimerPreset(dir);
      this.render();
      return;
    }

    if (this.view === "COUNTER_MENU") {
      this.counterMenuIndex = (this.counterMenuIndex - 1 + 2) % 2;
      this.render();
      return;
    }

    // IMPROVEMENT: New countdown navigation logic
    if (this.view === "COUNTER_DOWN_SETUP") {
      if (this.cdNavigating) {
        // Navigate between fields
        this.cdField = this.cycleCdFieldUp(this.cdField);
      } else {
        // Edit current digit
        if (this.cdField === "HUNDREDS") this.cdHundreds = digitWrap(this.cdHundreds + 1);
        else if (this.cdField === "TENS") this.cdTens = digitWrap(this.cdTens + 1);
        else if (this.cdField === "ONES") this.cdOnes = digitWrap(this.cdOnes + 1);
      }
      this.render();
      return;
    }

    if (this.view === "COUNTER_CONFIRM_RESET") {
      this.confirmChoice = this.confirmChoice === "Y" ? "N" : "Y";
      this.render();
      return;
    }

    if (this.view === "SETTINGS_MENU") {
      this.setIndex = (this.setIndex - 1 + this.settingsMenu.length) % this.settingsMenu.length;
      this.render();
      return;
    }

    if (this.view === "SET_SCALE") {
      this.scaleIndex = clamp(this.scaleIndex + 1, 0, SCALE_LABELS.length - 1);
      this.invalidateLayout();
      this.render();
      return;
    }

    if (this.view === "SET_ALIGN") {
      this.cycleAlign(-1);
      this.invalidateLayout();
      this.render();
      return;
    }

    if (this.view === "SET_CONTROLS") {
      this.controlsPage = (this.controlsPage - 1 + this.controlsPages.length) % this.controlsPages.length;
      this.render();
      return;
    }
  }

  private onSwipeDown() {
    if (this.view === "MAIN_MENU") {
      this.mainIndex = (this.mainIndex + 1) % this.mainMenu.length;
      this.render();
      return;
    }

    if (this.view === "TIMER") {
      const dir = this.reverseTimerDirection ? +1 : -1;
      this.shiftTimerPreset(dir);
      this.render();
      return;
    }

    if (this.view === "COUNTER_MENU") {
      this.counterMenuIndex = (this.counterMenuIndex + 1) % 2;
      this.render();
      return;
    }

    // IMPROVEMENT: New countdown navigation logic
    if (this.view === "COUNTER_DOWN_SETUP") {
      if (this.cdNavigating) {
        // Navigate between fields
        this.cdField = this.cycleCdFieldDown(this.cdField);
      } else {
        // Edit current digit
        if (this.cdField === "HUNDREDS") this.cdHundreds = digitWrap(this.cdHundreds - 1);
        else if (this.cdField === "TENS") this.cdTens = digitWrap(this.cdTens - 1);
        else if (this.cdField === "ONES") this.cdOnes = digitWrap(this.cdOnes - 1);
      }
      this.render();
      return;
    }

    if (this.view === "COUNTER_CONFIRM_RESET") {
      this.confirmChoice = this.confirmChoice === "Y" ? "N" : "Y";
      this.render();
      return;
    }

    if (this.view === "SETTINGS_MENU") {
      this.setIndex = (this.setIndex + 1) % this.settingsMenu.length;
      this.render();
      return;
    }

    if (this.view === "SET_SCALE") {
      this.scaleIndex = clamp(this.scaleIndex - 1, 0, SCALE_LABELS.length - 1);
      this.invalidateLayout();
      this.render();
      return;
    }

    if (this.view === "SET_ALIGN") {
      this.cycleAlign(+1);
      this.invalidateLayout();
      this.render();
      return;
    }

    if (this.view === "SET_CONTROLS") {
      this.controlsPage = (this.controlsPage + 1) % this.controlsPages.length;
      this.render();
      return;
    }
  }

  private onSingleClick() {
    const now = Date.now();

    if (this.view === "MAIN_MENU") {
      const item = this.mainMenu[this.mainIndex];
      if (item === "TIMER") this.view = "TIMER";
      else if (item === "STOPWATCH") this.view = "STOPWATCH";
      else if (item === "COUNTER") this.view = "COUNTER_MENU";
      else this.view = "SETTINGS_MENU";
      this.render();
      return;
    }

    if (this.view === "TIMER") {
      if (!this.timerRunning) {
        this.timerRunning = true;
        this.timerDoneLatch = false;
        this.timerEnd = now + this.timerRemaining;
      } else {
        this.timerRunning = false;
        this.timerRemaining = Math.max(0, this.timerEnd - now);
      }
      this.invalidateLayout(); // minimize might apply
      this.render();
      return;
    }

    if (this.view === "STOPWATCH") {
      if (!this.swRunning) {
        this.swRunning = true;
        this.swStart = now;
      } else {
        this.swRunning = false;
        this.swElapsed += now - this.swStart;
      }
      this.invalidateLayout();
      this.render();
      return;
    }

    if (this.view === "COUNTER_MENU") {
      if (this.counterMenuIndex === 0) {
        this.counterMode = "UP";
        this.view = "COUNTER_UP";
      } else {
        this.counterMode = "DOWN";
        this.view = "COUNTER_DOWN_SETUP";
        // IMPROVEMENT: Remember last countdown value
        this.cdHundreds = this.cdLastHundreds;
        this.cdTens = this.cdLastTens;
        this.cdOnes = this.cdLastOnes;
        this.cdField = "HUNDREDS";
        this.cdNavigating = true;
      }
      this.render();
      return;
    }

    if (this.view === "COUNTER_UP") {
      this.countValue += 1;
      this.render();
      return;
    }

    // IMPROVEMENT: New countdown setup click logic
    if (this.view === "COUNTER_DOWN_SETUP") {
      if (this.cdNavigating) {
        // Select field to edit
        if (this.cdField === "START") {
          // Start countdown
          const v = this.cdHundreds * 100 + this.cdTens * 10 + this.cdOnes;
          this.countValue = clamp(v, 1, 999);
          // Save as last value
          this.cdLastHundreds = this.cdHundreds;
          this.cdLastTens = this.cdTens;
          this.cdLastOnes = this.cdOnes;
          this.view = "COUNTER_DOWN";
        } else {
          // Enter edit mode for this digit
          this.cdNavigating = false;
        }
      } else {
        // Accept digit and return to navigation
        this.cdNavigating = true;
        // Auto-advance to next field
        this.cdField = this.cycleCdFieldDown(this.cdField);
        // If we reached START, stay in navigate mode
      }
      this.render();
      return;
    }

    if (this.view === "COUNTER_DOWN") {
      if (this.countValue > 0) this.countValue -= 1;
      this.render();
      return;
    }

    // IMPROVEMENT: Fixed reset behavior for counter, timer, and stopwatch modes
    if (this.view === "COUNTER_CONFIRM_RESET") {
      if (this.confirmChoice === "Y") {
        // Handle reset based on what we're resetting
        if (this.confirmReturnTo === "TIMER") {
          // Reset timer to preset value
          const preset = TIMER_MS[this.timerPresetIndex];
          this.timerRemaining = preset;
          this.timerDoneLatch = false;
          this.timerEnd = Date.now();
          this.view = "TIMER";
        } else if (this.confirmReturnTo === "STOPWATCH") {
          // Reset stopwatch to zero
          this.swElapsed = 0;
          this.swStart = 0;
          this.view = "STOPWATCH";
        } else if (this.counterMode === "UP") {
          // Reset counter up
          this.countValue = 0;
          this.view = "COUNTER_UP";
        } else {
          // Reset countdown - go back to setup screen
          this.countValue = 0;
          this.view = "COUNTER_DOWN_SETUP";
          this.cdField = "HUNDREDS";
          this.cdNavigating = true;
        }
      } else {
        // Return to where we came from
        this.view = this.confirmReturnTo;
      }
      this.render();
      return;
    }

    if (this.view === "SETTINGS_MENU") {
      const item = this.settingsMenu[this.setIndex];

      if (item === "SCALE") this.view = "SET_SCALE";
      else if (item === "ALIGN") this.view = "SET_ALIGN";
      else if (item === "MINIMIZE") {
        this.minimizeWhenCounting = !this.minimizeWhenCounting;
        this.invalidateLayout();
      } else if (item === "REVERSE_TIMER") {
        this.reverseTimerDirection = !this.reverseTimerDirection;
      } else if (item === "CONTROLS") {
        this.controlsPage = 0;
        this.view = "SET_CONTROLS";
      }
      this.render();
      return;
    }

    // Removed - SET_ALIGN should exit via double-click in the main double-click handler below
  }

  private onDoubleClick() {
    const now = Date.now();

    if (this.view === "TIMER") {
      if (this.timerRunning) return; // Can't reset while running

      const preset = TIMER_MS[this.timerPresetIndex];
      const isAtPreset = this.timerRemaining === preset && !this.timerDoneLatch;

      if (isAtPreset) {
        // Already at preset value, double-click goes back to menu
        this.view = "MAIN_MENU";
      } else {
        // Has changed from preset, show reset confirmation
        this.confirmChoice = "N"; // Default to N
        this.confirmReturnTo = "TIMER";
        this.view = "COUNTER_CONFIRM_RESET"; // Reuse the same reset dialog
      }
      this.render();
      return;
    }

    if (this.view === "STOPWATCH") {
      if (this.swRunning) return; // Can't reset while running

      if (this.swElapsed > 0) {
        // Has elapsed time, show reset confirmation
        this.confirmChoice = "N"; // Default to N
        this.confirmReturnTo = "STOPWATCH";
        this.view = "COUNTER_CONFIRM_RESET"; // Reuse the same reset dialog
      } else {
        // Already at zero, double-click goes back to menu
        this.view = "MAIN_MENU";
      }
      this.render();
      return;
    }

    // IMPROVEMENT: Only show reset dialog if counter > 0, otherwise go back to menu
    if (this.view === "COUNTER_UP") {
      if (this.countValue > 0) {
        this.confirmChoice = "N"; // Default to N
        this.confirmReturnTo = "COUNTER_UP";
        this.counterMode = "UP";
        this.view = "COUNTER_CONFIRM_RESET";
      } else {
        this.view = "COUNTER_MENU";
      }
      this.render();
      return;
    }

    if (this.view === "COUNTER_DOWN" || this.view === "COUNTER_DOWN_SETUP") {
      if (this.countValue > 0) {
        this.confirmChoice = "N"; // Default to N
        this.confirmReturnTo = this.view;
        this.counterMode = "DOWN";
        this.view = "COUNTER_CONFIRM_RESET";
      } else {
        this.view = "COUNTER_MENU";
      }
      this.render();
      return;
    }

    if (this.view === "COUNTER_MENU") {
      this.view = "MAIN_MENU";
      this.render();
      return;
    }

    if (this.view === "COUNTER_CONFIRM_RESET") {
      this.view = this.confirmReturnTo;
      this.render();
      return;
    }

    if (this.view === "SETTINGS_MENU") {
      this.view = "MAIN_MENU";
      this.render();
      return;
    }

    if (this.view === "SET_SCALE" || this.view === "SET_ALIGN" || this.view === "SET_CONTROLS") {
      this.view = "SETTINGS_MENU";
      this.render();
      return;
    }
  }

  // IMPROVEMENT: Helper functions for countdown field navigation
  private cycleCdFieldUp(field: CountdownField): CountdownField {
    const order: CountdownField[] = ["HUNDREDS", "TENS", "ONES", "START"];
    const idx = order.indexOf(field);
    const newIdx = (idx - 1 + order.length) % order.length;
    return order[newIdx];
  }

  private cycleCdFieldDown(field: CountdownField): CountdownField {
    const order: CountdownField[] = ["HUNDREDS", "TENS", "ONES", "START"];
    const idx = order.indexOf(field);
    const newIdx = (idx + 1) % order.length;
    return order[newIdx];
  }

  private shiftTimerPreset(delta: number) {
    const n = TIMER_MS.length;
    this.timerPresetIndex = (this.timerPresetIndex + delta + n) % n;

    if (!this.timerRunning) {
      this.timerRemaining = TIMER_MS[this.timerPresetIndex];
      this.timerDoneLatch = false;
    }
  }

  private cycleAlign(delta: number) {
    const list: AlignAnchor[] = ["CENTER", "BOTTOM_LEFT", "BOTTOM_RIGHT", "TOP_LEFT", "TOP_RIGHT"];
    let idx = list.indexOf(this.alignment);
    if (idx < 0) idx = 0;
    idx = (idx + delta + list.length) % list.length;
    this.alignment = list[idx];
  }

  // --------------- RENDER ---------------

  private render() {
    if (!this.containers.length) return;

    // IMPROVEMENT: Only minimize when actively running, not during setup or menus
    const isActivelyRunning = 
      (this.timerRunning && this.view === "TIMER") || 
      (this.swRunning && this.view === "STOPWATCH") ||
      (this.view === "COUNTER_UP" || this.view === "COUNTER_DOWN");

    // IMPROVEMENT: Apply scale properly - base scale for everything
    let effScale = this.scaleIndex;
    
    // IMPROVEMENT: Layout key should ONLY depend on layout-related settings
    const layoutKey = [
      "s" + effScale, 
      "a" + this.alignment, 
      "min" + (this.minimizeWhenCounting ? "1" : "0"), 
      "act" + (isActivelyRunning ? "1" : "0")
    ].join("|");
    
    if (layoutKey !== this.lastLayoutKey) {
      this.lastLayoutKey = layoutKey;
      this.applyLayoutUsingInsetIndex(effScale, this.alignment, this.minimizeWhenCounting && isActivelyRunning);
      this.queueLayoutRefresh(); // throttled
    }

    let row1 = "";
    let row2 = "";
    let row3 = "";

    if (this.view === "MAIN_MENU") {
      row1 = "";
      row2 = this.renderMainMenuList();
      row3 = "";
    } else if (this.view === "TIMER") {
      let remaining = this.timerRemaining;
      if (this.timerRunning) {
        remaining = Math.max(0, this.timerEnd - Date.now());
        if (remaining === 0 && !this.timerDoneLatch) {
          this.timerDoneLatch = true;
          this.timerRunning = false;
          this.timerRemaining = 0;
        }
      }

      // Clean rule: if running, numbers only; if stopped, show play only
      if (this.timerRunning) {
        row1 = "";
        row2 = formatHMS(remaining);
        row3 = "";
      } else {
        row1 = ICON_TIMER;
        row2 = formatHMS(remaining);
        row3 = ICON_PLAY;
      }
    } else if (this.view === "STOPWATCH") {
      const extra = this.swRunning ? Date.now() - this.swStart : 0;
      const total = this.swElapsed + extra;

      if (this.swRunning) {
        row1 = "";
        row2 = formatHMS(total);
        row3 = "";
      } else {
        row1 = ICON_STOPWATCH;
        row2 = formatHMS(total);
        row3 = ICON_PLAY;
      }
    } else if (this.view === "COUNTER_MENU") {
      row1 = "COUNTER";
      row2 = this.renderCounterMenu();
      row3 = "";
    } else if (this.view === "COUNTER_UP") {
      row1 = "";
      row2 = String(this.countValue);
      row3 = "";
    } else if (this.view === "COUNTER_DOWN_SETUP") {
      row1 = "COUNT " + ICON_DOWN;
      row2 = this.renderCountdownDigits();
      row3 = this.renderCountdownStartLine();
    } else if (this.view === "COUNTER_DOWN") {
      row1 = "";
      row2 = String(this.countValue);
      row3 = "";
    } else if (this.view === "COUNTER_CONFIRM_RESET") {
      row1 = "RESET?";
      row2 = this.renderConfirmYN();
      row3 = "";
    } else if (this.view === "SETTINGS_MENU") {
      row1 = "SETTINGS";
      row2 = this.renderSettingsMenuBox();
      row3 = "";
    } else if (this.view === "SET_SCALE") {
      row1 = "SCALE";
      row2 = this.renderScaleDropdown();
      row3 = "";
    } else if (this.view === "SET_ALIGN") {
      row1 = "ALIGN";
      row2 = this.renderAlignList(this.alignment);
      row3 = "";
    } else if (this.view === "SET_CONTROLS") {
      row1 = "CONTROLS";
      row2 = this.controlsPages[this.controlsPage];
      row3 = "";
    }

    this.containers[0].content = row1;
    this.containers[1].content = row2;
    this.containers[2].content = row3;

    // Capture events on row1 only
    this.containers[0].isEventCapture = 1;
    this.containers[1].isEventCapture = 0;
    this.containers[2].isEventCapture = 0;

    // If bridge exists, update device
    if (this.bridge) this.safeRebuildAll();
  }

  private renderMainMenuList(): string {
    const items: string[] = ["Timer", "Stopwatch", "Counter", "Settings"];

    const lines: string[] = [];
    for (let i = 0; i < items.length; i++) {
      const label = items[i];
      lines.push(i === this.mainIndex ? "[" + label + "]" : " " + label + " ");
    }

    // Window to 3 lines max (prevents clipping)
    const start = clamp(this.mainIndex - 1, 0, Math.max(0, lines.length - 3));
    return lines.slice(start, start + 3).join("\n");
  }

  private renderCounterMenu(): string {
    const upLine = "Count " + ICON_UP;
    const downLine = "Count " + ICON_DOWN;

    const l1 = this.counterMenuIndex === 0 ? "[" + upLine + "]" : " " + upLine + " ";
    const l2 = this.counterMenuIndex === 1 ? "[" + downLine + "]" : " " + downLine + " ";
    return l1 + "\n" + l2;
  }

  private renderConfirmYN(): string {
    const y = this.confirmChoice === "Y" ? "[Y]" : " Y ";
    const n = this.confirmChoice === "N" ? "[N]" : " N ";
    return y + "   " + n;
  }

  // IMPROVEMENT: Updated countdown digits rendering with field indicators
  private renderCountdownDigits(): string {
    const hVal = String(this.cdHundreds);
    const tVal = String(this.cdTens);
    const oVal = String(this.cdOnes);

    let h = hVal;
    let t = tVal;
    let o = oVal;

    if (this.cdNavigating) {
      // Show brackets around current field
      if (this.cdField === "HUNDREDS") h = "[" + hVal + "]";
      if (this.cdField === "TENS") t = "[" + tVal + "]";
      if (this.cdField === "ONES") o = "[" + oVal + "]";
    } else {
      // Show double brackets when editing
      if (this.cdField === "HUNDREDS") h = "[[" + hVal + "]]";
      if (this.cdField === "TENS") t = "[[" + tVal + "]]";
      if (this.cdField === "ONES") o = "[[" + oVal + "]]";
    }

    return h + " " + t + " " + o;
  }

  private renderCountdownStartLine(): string {
    if (this.cdNavigating && this.cdField === "START") {
      return "[START]";
    }
    return " START ";
  }

  private renderSettingsMenuBox(): string {
    const labels: string[] = [];
    for (let i = 0; i < this.settingsMenu.length; i++) {
      const item = this.settingsMenu[i];
      let label = item;
      if (item === "MINIMIZE") label = "MINIMIZE " + (this.minimizeWhenCounting ? "ON" : "OFF");
      if (item === "REVERSE_TIMER") label = "REVERSE " + (this.reverseTimerDirection ? "ON" : "OFF");
      labels.push(i === this.setIndex ? "[" + label + "]" : " " + label + " ");
    }
    const start = clamp(this.setIndex - 1, 0, Math.max(0, labels.length - 3));
    return labels.slice(start, start + 3).join("\n");
  }

  private renderScaleDropdown(): string {
    const idx = this.scaleIndex;
    const prev = SCALE_LABELS[(idx - 1 + SCALE_LABELS.length) % SCALE_LABELS.length];
    const cur = SCALE_LABELS[idx];
    const next = SCALE_LABELS[(idx + 1) % SCALE_LABELS.length];
    return prev + "\n[" + cur + "]\n" + next;
  }

  private renderAlignList(a: AlignAnchor): string {
    const list: AlignAnchor[] = ["CENTER", "BOTTOM_LEFT", "BOTTOM_RIGHT", "TOP_LEFT", "TOP_RIGHT"];
    const idx = list.indexOf(a);
    const prev = list[(idx - 1 + list.length) % list.length];
    const next = list[(idx + 1) % list.length];
    return prev + "\n[" + a + "]\n" + next;
  }

  // --------- LAYOUT (FIXED) ---------
  // IMPROVEMENT: Properly apply scale to ALL elements and minimize when actively counting
  private applyLayoutUsingInsetIndex(scaleIdx: number, align: AlignAnchor, minimize: boolean) {
    let inset = SCALE_INSETS[scaleIdx];
    
    // IMPROVEMENT: When minimizing, dramatically reduce size
    if (minimize) {
      inset = Math.floor(inset + (CANVAS_W - inset * 2) * (1 - MINIMIZE_SCALE_MULTIPLIER) / 2);
    }

    // Width changes with scale; always keep at least SAFE_MARGIN on both sides
    const w = clamp(CANVAS_W - inset * 2, 100, CANVAS_W - SAFE_MARGIN * 2);
    const hTotal = CANVAS_H - SAFE_MARGIN * 2; // available vertical region
    const yTop = SAFE_MARGIN;
    
    // IMPROVEMENT: Scale row height proportionally
    const baseRowH = ROW_H;
    const scaleFactor = w / (CANVAS_W - SCALE_INSETS[1] * 2); // Relative to medium
    const rowH = Math.floor(baseRowH * scaleFactor);

    // CRITICAL FIX: Ensure coordinates are never negative
    let x = this.computeX(w, align);
    let y0 = this.computeY(yTop, hTotal, rowH * 3, align);
    
    // Clamp to prevent negative values that crash the simulator
    x = Math.max(0, Math.min(x, CANVAS_W - w));
    y0 = Math.max(0, Math.min(y0, CANVAS_H - rowH * 3));

    this.setGeom(this.containers[0], 1, "row1", x, y0 + 0 * rowH, w, rowH, true);
    this.setGeom(this.containers[1], 2, "row2", x, y0 + 1 * rowH, w, rowH, false);
    this.setGeom(this.containers[2], 3, "row3", x, y0 + 2 * rowH, w, rowH, false);
  }

  private computeX(w: number, align: AlignAnchor): number {
    if (align === "TOP_LEFT" || align === "BOTTOM_LEFT") return SAFE_MARGIN;
    if (align === "TOP_RIGHT" || align === "BOTTOM_RIGHT") return CANVAS_W - w - SAFE_MARGIN;
    // CENTER
    return Math.floor((CANVAS_W - w) / 2);
  }

  private computeY(yTop: number, availH: number, contentH: number, align: AlignAnchor): number {
    if (align === "TOP_LEFT" || align === "TOP_RIGHT" || align === "CENTER") return yTop;
    if (align === "BOTTOM_LEFT" || align === "BOTTOM_RIGHT") {
      // Bottom alignment: push content to bottom
      const y = yTop + availH - contentH;
      return Math.max(yTop, y); // Ensure we don't go above top
    }
    // CENTER (fallback, but already handled above)
    return yTop + Math.floor((availH - contentH) / 2);
  }

  private setGeom(
    c: TextContainerProperty,
    id: number,
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
    capture: boolean
  ) {
    c.containerID = id;
    c.containerName = name;
    c.xPosition = x;
    c.yPosition = y;
    c.width = w;
    c.height = h;
    c.paddingLength = 2;
    c.isEventCapture = capture ? 1 : 0;
  }

  private buildContainers(row1: string, row2: string, row3: string): TextContainerProperty[] {
    const c1 = new TextContainerProperty({
      xPosition: 0,
      yPosition: 0,
      width: CANVAS_W,
      height: ROW_H,
      paddingLength: 2,
      containerID: 1,
      containerName: "row1",
      content: row1,
      isEventCapture: 1
    });
    const c2 = new TextContainerProperty({
      xPosition: 0,
      yPosition: ROW_H,
      width: CANVAS_W,
      height: ROW_H,
      paddingLength: 2,
      containerID: 2,
      containerName: "row2",
      content: row2,
      isEventCapture: 0
    });
    const c3 = new TextContainerProperty({
      xPosition: 0,
      yPosition: ROW_H * 2,
      width: CANVAS_W,
      height: ROW_H,
      paddingLength: 2,
      containerID: 3,
      containerName: "row3",
      content: row3,
      isEventCapture: 0
    });
    return [c1, c2, c3];
  }

  // Throttled layout refresh (prevents simulator freeze)
  private queueLayoutRefresh() {
    if (!this.bridge) return;

    if (this.layoutRefreshInFlight) {
      this.layoutRefreshQueued = true;
      return;
    }
    this.layoutRefreshInFlight = true;

    // Delay a bit to coalesce changes
    setTimeout(async () => {
      try {
        await this.forceCreateLayout();
      } finally {
        this.layoutRefreshInFlight = false;
        if (this.layoutRefreshQueued) {
          this.layoutRefreshQueued = false;
          this.queueLayoutRefresh();
        }
      }
    }, 150);
  }

  private invalidateLayout() {
    this.lastLayoutKey = "";
  }

  private async forceCreateLayout() {
    if (!this.bridge) return;
    try {
      await this.bridge.createStartUpPageContainer(
        new CreateStartUpPageContainer({
          containerTotalNum: this.containers.length,
          textObject: this.containers
        })
      );
    } catch (e) {
      console.log("createStartUpPageContainer failed:", e);
    }
    this.safeRebuildAll();
  }

  private async safeRebuildAll() {
    try {
      await this.bridge.rebuildPageContainer(
        new RebuildPageContainer({
          containerTotalNum: this.containers.length,
          textObject: this.containers
        })
      );
    } catch (e) {
      console.log("rebuildPageContainer failed:", e);
    }
  }

  // Browser fallback so it never looks "stuck"
  private renderBrowserFallback(msg: string) {
    const el = document.getElementById("log");
    if (el) el.textContent = msg;
    console.log(msg);
    this.uiLog(msg);
  }
}
