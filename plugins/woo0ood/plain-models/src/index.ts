import type { AthenaPlugin } from "@phi-ai/athena-plugin-sdk/athena-plugin";
import { bundledManifest } from "@phi-ai/athena-plugin-shared/manifest";
import manifest from "../athena-plugin.json";
import { createExampleProvider } from "./provider";

export const plugin: AthenaPlugin = {
  manifest: bundledManifest(manifest),
  activate(api) {
    api.providers.register(createExampleProvider(api));
  },
};
