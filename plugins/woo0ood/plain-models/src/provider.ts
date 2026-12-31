import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { AthenaPluginApi, PluginProvider } from "@phi-ai/athena-plugin-sdk/athena-plugin";
import { createAiSdkProvider, PLACEHOLDER_KEY } from "@phi-ai/athena-plugin-shared/ai-sdk/provider";
import { bearer } from "@phi-ai/athena-plugin-shared/bearer";
import { checkKey } from "@phi-ai/athena-plugin-shared/check-key";
import { publicCatalogs } from "@phi-ai/athena-plugin-shared/public-catalogs";
import { modelIds } from "@phi-ai/athena-plugin-shared/site-provider";
import { describeModels } from "@phi-ai/athena-plugin-shared/vendor-models";

/** As athena-plugin.json has it, in the same order. */
const supports = ["responses", "chat"] as const;

/** A vendor that speaks OpenAI's Chat Completions, as many do. */
export function createExampleProvider(api: AthenaPluginApi): PluginProvider {
  const catalogs = publicCatalogs(api);
  return createAiSdkProvider(api, {
    id: "example",
    // Its origin is the key's `sendTo`: Athena sends the key nowhere else.
    address: () => "https://api.example.com/v1",
    language: (model, context) =>
      createOpenAICompatible({
        name: "example",
        // Athena puts the real key on each request; the plugin does not see it.
        apiKey: PLACEHOLDER_KEY,
        baseURL: context.baseUrl,
        fetch: context.fetch(bearer),
        includeUsage: true,
        supportsStructuredOutputs: true,
      })(model),
    // What the vendor's models accept. Go by its documentation, and try it.
    rules: {
      toolChoice: "any",
      structuredOutput: "schema",
      sampling: true,
      images: true,
      files: false,
      strictTools: false,
    },
    // Asks the vendor which models there are, so that no name is in the code.
    async listModels(context, { asked }) {
      catalogs.warm(asked);
      const ids = await modelIds(context, `${context.baseUrl}/models`);
      return describeModels(
        // When the list also has models that do not converse, leave those out here.
        ids.map((id) => ({ id, kinds: [...supports] })),
        // The vendor's key in the list of https://models.dev/api.json, which says what
        // a model can do. For a vendor that is not in it: `vendor: {}`.
        { catalogs, vendor: { modelsDev: "example" }, supports },
      );
    },
    // First make sure that this request fails for a made-up key: some vendors let
    // anyone read their list of models.
    check: (context) => checkKey(() => context.fetch(bearer)(`${context.baseUrl}/models`)),
  });
}
