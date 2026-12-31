import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createTestApi } from "@phi-ai/athena-plugin-sdk/testing";
import { plugin } from "./index";

const KEY = "test-key-Fx9Qr7Lm2Vz";

/** The plugin with a saved key, and `answer` in the place of the vendor. */
async function connect(t: TestContext, answer: (request: Request) => Response | Promise<Response>) {
  // An SDK that was not given Athena's `fetch` would use this one, without the key.
  t.mock.method(globalThis, "fetch", () => assert.fail("the global fetch was used"));
  const { api, providers, account } = createTestApi({
    manifest: plugin.manifest,
    secrets: { apiKey: KEY },
    fetch: async (url, init) => answer(new Request(url, init)),
    catalogs: {
      modelsDev: {
        example: {
          models: {
            "fixture-a": {
              id: "fixture-a",
              tool_call: true,
              modalities: { input: ["text", "image"], output: ["text"] },
              limit: { context: 200_000 },
            },
          },
        },
      },
    },
  });
  await plugin.activate(api);
  const provider = providers.get("example")!;
  return {
    /** Asks a model as Athena does, in the form of OpenAI's Responses. */
    ask: (body: object, signal = new AbortController().signal) =>
      provider.call!({
        kind: "responses",
        model: "fixture-a",
        body,
        headers: new Headers(),
        signal,
        account,
      }),
    list: () => provider.listModels!(account, { asked: true }),
    check: () =>
      provider.validateSettings!(
        { settings: {}, fetch: api.fetch, secret: async () => assert.fail("it needs no key") },
        account,
      ),
  };
}

/** Pieces of an answer, as the vendor streams them. */
const streamed = (...pieces: { delta: object; finish_reason?: string }[]) =>
  new Response(
    [
      ...pieces.map((piece) => JSON.stringify({ id: "c1", choices: [{ index: 0, ...piece }] })),
      "[DONE]",
    ]
      .map((data) => `data: ${data}\n\n`)
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  );

/** What Athena gets of a streamed answer. */
const eventsIn = async (response: Response): Promise<any[]> =>
  [...(await response.text()).matchAll(/^data: (\{.*)$/gm)].map(([, data]) => JSON.parse(data!));

test("a question goes to the vendor with the person's key, and the answer comes back", async (t) => {
  const { ask } = await connect(t, async (request) => {
    assert.equal(request.url, "https://api.example.com/v1/chat/completions");
    assert.equal(request.headers.get("authorization"), `Bearer ${KEY}`);
    assert.partialDeepStrictEqual(await request.json(), {
      model: "fixture-a",
      stream: true,
      messages: [{ role: "user", content: "Hi" }],
    });
    return streamed(
      { delta: { role: "assistant", content: "Hel" } },
      { delta: { content: "lo" } },
      { delta: {}, finish_reason: "stop" },
    );
  });
  const events = await eventsIn(await ask({ input: "Hi", stream: true }));
  assert.deepEqual(
    events.filter(({ type }) => type === "response.output_text.delta").map(({ delta }) => delta),
    ["Hel", "lo"],
  );
  assert.equal(events.at(-1).type, "response.completed");
});

test("a picture is sent, and a tool the model wants to use comes back", async (t) => {
  const picture = "data:image/png;base64,iVBORw0KGgo=";
  const { ask } = await connect(t, async (request) => {
    const { messages, tools } = (await request.json()) as any;
    assert.deepEqual(messages[0].content[1], { type: "image_url", image_url: { url: picture } });
    assert.equal(tools[0].function.name, "look_up");
    const call = { name: "look_up", arguments: '{"word":"tide"}' };
    return streamed(
      {
        delta: {
          role: "assistant",
          tool_calls: [{ index: 0, id: "t1", type: "function", function: call }],
        },
      },
      { delta: {}, finish_reason: "tool_calls" },
    );
  });
  const events = await eventsIn(
    await ask({
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: "What is this?" },
            { type: "input_image", image_url: picture },
          ],
        },
      ],
      tools: [{ type: "function", name: "look_up", parameters: { type: "object" } }],
      stream: true,
    }),
  );
  assert.partialDeepStrictEqual(events.at(-1).response.output, [
    { type: "function_call", call_id: "t1", name: "look_up", arguments: '{"word":"tide"}' },
  ]);
});

test("why the vendor refuses is passed on, with its status", async (t) => {
  const { ask } = await connect(t, () =>
    Response.json({ error: { message: "No credit left." } }, { status: 402 }),
  );
  const response = await ask({ input: "Hi", stream: true });
  assert.equal(response.status, 402);
  assert.match(await response.text(), /No credit left\./);
});

test("the vendor's request ends when the person stops", { timeout: 5_000 }, async (t) => {
  const asked = Promise.withResolvers<AbortSignal>();
  const { ask } = await connect(t, ({ signal }) => {
    asked.resolve(signal);
    return new Promise((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason)),
    );
  });
  const stop = new AbortController();
  const stopped = assert.rejects(
    ask({ input: "Hi", stream: true }, stop.signal),
    /^Error: enough$/,
  );
  const signal = await asked.promise;
  stop.abort(new Error("enough"));
  await stopped;
  assert.ok(signal.aborted);
});

test("the models are those of the vendor, described by models.dev", async (t) => {
  const { list } = await connect(t, (request) => {
    assert.equal(request.url, "https://api.example.com/v1/models");
    return Response.json({ data: [{ id: "fixture-a" }, { id: "fixture-new" }] });
  });
  const [known, unknown] = await list();
  assert.partialDeepStrictEqual(known, {
    id: "fixture-a",
    kinds: ["responses", "chat"],
    capabilities: { vision: true, tools: true, contextWindow: 200_000 },
  });
  assert.partialDeepStrictEqual(unknown, { id: "fixture-new", kinds: ["responses", "chat"] });
  // Nobody says so, and `false` would keep it away from pictures.
  assert.equal(unknown!.capabilities.vision, undefined);
});

test("an answer that is no list of models is refused, not taken for an empty one", async (t) => {
  const { list } = await connect(t, () => Response.json({ message: "later" }));
  await assert.rejects(list(), /invalid_model_list/);
});

test("a key is checked before it is saved", async (t) => {
  let answer = Response.json({ data: [] });
  const { check } = await connect(t, (request) => {
    assert.equal(request.headers.get("authorization"), `Bearer ${KEY}`);
    return answer;
  });
  await check();
  answer = Response.json({ error: { message: "Unknown key." } }, { status: 401 });
  await assert.rejects(check(), { code: "key_rejected", detail: "Unknown key." });
  answer = new Response("", { status: 503 });
  await assert.rejects(check(), { code: "vendor_unavailable" });
});
