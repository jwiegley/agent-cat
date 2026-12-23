// Test fixture only. Pi owns the agent loop, command dispatch, tool pipeline,
// dialogs and session. Only the provider's replies are scripted.
export default async function fixture(pi) {
  const { createFauxCore, fauxAssistantMessage: answer } = await import(
    `${process.env.PI_PACKAGE_DIR}/node_modules/@earendil-works/pi-ai/dist/providers/faux.js`
  );
  const core = createFauxCore({ models: [{ id: "one" }, { id: "two" }], tokensPerSecond: 100000 });
  pi.registerProvider("faux", {
    api: core.api, baseUrl: "http://unused.invalid", apiKey: "unused", models: core.models,
    streamSimple(model, context, options) {
      const last = context.messages.at(-1);
      const text = typeof last.content === "string" ? last.content : last.content.map((c) => c.text).join("");
      const n = context.messages.filter((m) => m.role === "user").length;
      const result = text === "fail" ? answer([], { stopReason: "error", errorMessage: "test failure" })
        : answer(`${model.id}:${n}:${text}`);
      core.appendResponses([result]);
      return core.streamSimple(model, context, options);
    },
  });
}
