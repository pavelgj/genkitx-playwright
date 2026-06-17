import {
  generateMiddleware,
  z,
  type GenerateMiddleware,
  type MessageData,
} from 'genkit';
import { BrowserSession, type BrowserOptions } from './browser.js';
import {
  ALL_TOOL_NAMES,
  createPlaywrightTools,
  type PlaywrightToolName,
} from './tools.js';


/**
 * Browser-level options for the Playwright plugin, passed to
 * `playwright.plugin(...)`. These apply to every browser launched by the
 * middleware.
 */
export type PlaywrightPluginOptions = BrowserOptions;

/**
 * Per-generation configuration for the Playwright middleware, passed to
 * `playwright(...)` in a `generate({ use: [...] })` call.
 */
export const PlaywrightOptionsSchema = z.object({
  readOnly: z
    .boolean()
    .optional()
    .describe(
      'If true, only observe-only tools are injected (no clicking, typing, etc.).'
    ),
  allowEvaluate: z
    .boolean()
    .optional()
    .describe(
      'If true, the browser_evaluate JS escape-hatch tool is enabled. Off by default.'
    ),
  tools: z
    .array(z.enum(ALL_TOOL_NAMES))
    .optional()
    .describe('Allow-list of tools to inject. Defaults to all tools.'),
  allowedDomains: z
    .array(z.string())
    .optional()
    .describe('If set, navigation is restricted to these hostnames.'),
  blockedDomains: z
    .array(z.string())
    .optional()
    .describe('Navigation to these hostnames is blocked.'),
  toolNamePrefix: z
    .string()
    .optional()
    .describe('Prefix prepended to every injected tool name.'),
});

export type PlaywrightOptions = z.infer<typeof PlaywrightOptionsSchema>;

/**
 * Genkit middleware that gives the model access to a real browser via
 * Playwright.
 *
 * Register the plugin once to configure the browser engine, then opt into the
 * tools per `generate` call:
 *
 * ```ts
 * import { genkit } from 'genkit';
 * import { playwright } from 'genkitx-playwright';
 *
 * const ai = genkit({ plugins: [playwright.plugin({ headless: true })] });
 *
 * await ai.generate({
 *   prompt: 'Go to example.com and tell me the heading.',
 *   use: [playwright()],
 * });
 * ```
 *
 * A fresh browser is launched lazily on the first tool call and closed
 * automatically when the generation completes.
 */
export const playwright: GenerateMiddleware<
  typeof PlaywrightOptionsSchema,
  PlaywrightPluginOptions
> = generateMiddleware<
  PlaywrightPluginOptions,
  typeof PlaywrightOptionsSchema
>(
  {
    name: 'playwright',
    description:
      'Injects browser automation tools (navigate, snapshot, click, type, ' +
      'etc.) backed by a Playwright browser.',
    configSchema: PlaywrightOptionsSchema,
  },
  ({ config, pluginConfig }) => {
    // One browser session per top-level generate call (by design, the
    // middleware factory runs once per generate).
    const session = new BrowserSession(pluginConfig ?? {});

    // Messages enqueued by tools (e.g. screenshots producing media parts) that
    // the generate hook injects into the conversation on the next turn.
    const messageQueue: MessageData[] = [];

    const tools = createPlaywrightTools({
      session,
      messageQueue,
      toolNamePrefix: config?.toolNamePrefix,
      readOnly: config?.readOnly,
      allowEvaluate: config?.allowEvaluate,
      tools: config?.tools as PlaywrightToolName[] | undefined,
      allowedDomains: config?.allowedDomains,
      blockedDomains: config?.blockedDomains,
    });

    return {
      tools,
      generate: async (envelope, ctx, next) => {
        try {
          const { request } = envelope;
          let { messageIndex } = envelope;

          // Drain any queued messages (e.g. screenshots) into the request so
          // media parts enter the model's context as real multimodal content
          // rather than a JSON blob in a tool response.
          if (messageQueue.length > 0) {
            if (ctx.onChunk) {
              for (const msg of messageQueue) {
                ctx.onChunk({
                  role: msg.role,
                  index: messageIndex++,
                  content: msg.content,
                });
              }
            }
            request.messages.push(...messageQueue);
            messageQueue.length = 0;
          }

          return await next({ ...envelope, request, messageIndex }, ctx);
        } finally {
          // Always tear down the browser when the generation finishes,
          // regardless of success/failure.
          await session.close();
        }
      },
    };

  }
);
