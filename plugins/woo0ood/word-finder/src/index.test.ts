import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestApi } from "@phi-ai/athena-plugin-sdk/testing";
import { plugin } from "./index";

const KEY = "test-key-Fx9Qr7Lm2Vz";

/** Runs a tool as Athena does, with `answer` in the place of the real service. */
async function run(
  name: string,
  input: Record<string, unknown>,
  answer: (request: Request) => Response | Promise<Response>,
  signal = new AbortController().signal,
) {
  const { api, tools, account } = createTestApi({
    manifest: plugin.manifest,
    secrets: { apiKey: KEY },
    fetch: async (url, init) => answer(new Request(url, init)),
  });
  await plugin.activate(api);
  return tools.get(name)!(input, {
    account,
    signal,
    language: "en",
  });
}

test("a word is looked up with the person's key", async () => {
  const result = await run("look_up_word", { word: "tide & time" }, (request) => {
    assert.equal(request.url, "https://api.example.com/v1/words/tide%20%26%20time");
    assert.equal(request.headers.get("authorization"), `Bearer ${KEY}`);
    return Response.json({ meaning: "The rise and fall of the sea." });
  });
  assert.deepEqual(result, { text: "The rise and fall of the sea." });
});

test("a failure is thrown, in words the model can pass on", async () => {
  await assert.rejects(
    run("look_up_word", { word: "tide" }, () => new Response("", { status: 401 })),
    /API key/,
  );
  await assert.rejects(
    run("look_up_word", { word: "tied" }, () => new Response("", { status: 404 })),
    /does not have this word/,
  );
  await assert.rejects(
    run("look_up_word", { word: "tide" }, () => new Response("", { status: 503 })),
    /503/,
  );
});

test("an answer that cannot be read is not repeated in the error", async () => {
  await assert.rejects(
    run("look_up_word", { word: "tide" }, () => new Response("a-private-thing")),
    (error: Error) => {
      assert.equal(error.message, "The dictionary's answer could not be read.");
      assert.equal(error.cause, undefined);
      return true;
    },
  );
});

test("the request ends when the person stops", { timeout: 5_000 }, async () => {
  const asked = Promise.withResolvers<AbortSignal>();
  const stop = new AbortController();
  const answer = ({ signal }: Request) => {
    asked.resolve(signal);
    return new Promise<Response>((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  };
  const stopped = assert.rejects(
    run("look_up_word", { word: "tide" }, answer, stop.signal),
    /^Error: enough$/,
  );
  const signal = await asked.promise;
  stop.abort(new Error("enough"));
  await stopped;
  assert.ok(signal.aborted);
});
