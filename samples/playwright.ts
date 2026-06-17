import { googleAI } from "@genkit-ai/google-genai";
import { genkit } from "genkit";
import { playwright } from "../src/index.js";

const ai = genkit({
  plugins: [
    googleAI(),
    // Register the browser-level config once.
    playwright.plugin({ browser: "chromium", headless: true }),
  ],
});

async function main() {
  const { text } = await ai.generate({
    model: googleAI.model("gemini-flash-latest"),
    prompt:
      "Go to https://example.com, take an accessibility snapshot, and tell " +
      "me the main heading and the text of any link on the page. " +
      "Also, navigate to the learn more link, take a screenshot and describe it to me.",
    use: [
      playwright({
        // Keep it safe: restrict to a single domain and observe-only.
        allowedDomains: ["example.com"],
      }),
    ],
  });

  console.log("\n=== Result ===\n");
  console.log(text);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
