import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type ConsoleMessage,
  type Dialog,
  type LaunchOptions,
  type Page,
} from 'playwright';

export type BrowserType = 'chromium' | 'firefox' | 'webkit';

/** Browser-level configuration, supplied via `playwright.plugin()`. */
export interface BrowserOptions {
  /** Which browser engine to use. Defaults to `chromium`. */
  browser?: BrowserType;
  /** Run the browser without a visible UI. Defaults to `true`. */
  headless?: boolean;
  /** Raw Playwright launch options, merged with the above. */
  launchOptions?: LaunchOptions;
  /** Raw Playwright browser-context options (viewport, userAgent, etc.). */
  contextOptions?: BrowserContextOptions;
}

/** A captured console message. */
export interface ConsoleLogEntry {
  type: string;
  text: string;
}

/** A pending dialog awaiting a decision from the model. */
export interface PendingDialog {
  type: string;
  message: string;
  defaultValue: string;
}

const browserLaunchers = { chromium, firefox, webkit };

/**
 * Manages a single Playwright browser + context for the lifetime of one
 * `ai.generate()` call. The browser is launched lazily on first use and must
 * be closed via {@link close} when generation completes.
 */
export class BrowserSession {
  private browser?: Browser;
  private context?: BrowserContext;
  private launchPromise?: Promise<void>;

  /** Captured console messages for the active page. */
  readonly consoleLogs: ConsoleLogEntry[] = [];
  /** The most recent dialog the page raised, awaiting handling. */
  pendingDialog?: PendingDialog;

  constructor(private readonly options: BrowserOptions = {}) {}

  /** Ensures the browser + context are launched (idempotent). */
  private async ensureLaunched(): Promise<void> {
    if (this.context) return;
    if (!this.launchPromise) {
      this.launchPromise = (async () => {
        const type = this.options.browser ?? 'chromium';
        const launcher = browserLaunchers[type];
        if (!launcher) {
          throw new Error(`Unsupported browser type: ${type}`);
        }
        this.browser = await launcher.launch({
          headless: this.options.headless ?? true,
          ...this.options.launchOptions,
        });
        this.context = await this.browser.newContext(
          this.options.contextOptions
        );
      })();
    }
    await this.launchPromise;
  }

  /** Returns the active page, creating one (and the browser) if needed. */
  async getPage(): Promise<Page> {
    await this.ensureLaunched();
    const pages = this.context!.pages();
    let page = pages[pages.length - 1];
    if (!page) {
      page = await this.newPage();
    }
    return page;
  }

  /** Creates and wires up a new page (tab). */
  async newPage(): Promise<Page> {
    await this.ensureLaunched();
    const page = await this.context!.newPage();
    this.attachListeners(page);
    return page;
  }

  /** Returns all open pages (tabs). */
  async getPages(): Promise<Page[]> {
    await this.ensureLaunched();
    return this.context!.pages();
  }

  private attachListeners(page: Page) {
    page.on('console', (msg: ConsoleMessage) => {
      this.consoleLogs.push({ type: msg.type(), text: msg.text() });
    });
    page.on('dialog', (dialog: Dialog) => {
      // Store the dialog so the model can decide how to respond via the
      // browser_handle_dialog tool. We deliberately do not auto-dismiss.
      this.pendingDialog = {
        type: dialog.type(),
        message: dialog.message(),
        defaultValue: dialog.defaultValue(),
      };
      (this.activeDialog = dialog);
    });
  }

  /** The raw Playwright dialog object awaiting a response, if any. */
  activeDialog?: Dialog;

  /** Closes the browser and releases all resources. Safe to call repeatedly. */
  async close(): Promise<void> {
    try {
      await this.context?.close();
    } catch {
      // ignore
    }
    try {
      await this.browser?.close();
    } catch {
      // ignore
    }
    this.context = undefined;
    this.browser = undefined;
    this.launchPromise = undefined;
  }
}
