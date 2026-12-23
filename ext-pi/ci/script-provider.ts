// Test fixture only. Pi owns the agent loop, command dispatch, tool pipeline,
// dialogs and session. Only the provider's replies are scripted.
export default async function fixture(pi) {
  const { createFauxCore, fauxAssistantMessage: answer, fauxToolCall: call } = await import(
    `${process.env.PI_PACKAGE_DIR}/node_modules/@earendil-works/pi-ai/dist/providers/faux.js`
  );
  const core = createFauxCore({ models: [{ id: "one" }, { id: "two" }], tokensPerSecond: 100000 });
  pi.on("input", (event) => event.text === "consumed" ? { action: "handled" } : { action: "continue" });
  pi.on("tool_call", (event) => {
    if (event.toolName === "read" && event.input.path === "blocked.txt") return { block: true, reason: "test refusal" };
  });
  pi.registerProvider("faux", {
    api: core.api, baseUrl: "http://unused.invalid", apiKey: "unused", models: core.models,
    streamSimple(model, context, options) {
      const last = context.messages.at(-1);
      const text = typeof last.content === "string" ? last.content : last.content.map((c) => c.text).join("");
      if (/^(Review this draft|Evaluate progress)/.test(text) &&
          (context.tools?.length || context.messages.length !== 1 || context.systemPrompt)) {
        throw new Error("A reviewer received more than its isolated prompt.");
      }
      const n = context.messages.filter((m) => m.role === "user").length;
      const result = last.role === "user" && text.startsWith("excerpt ") ?
        answer(call("wf_excerpt", { path: text.slice(8) }), { stopReason: "toolUse" })
        : text === "fail" ? answer([], { stopReason: "error", errorMessage: "test failure" })
        : answer(`${model.id}:${n}:${text}`);
      core.appendResponses([text === "interrupt" ? async () => {
        if (!options.signal.aborted) await new Promise((resolve) => options.signal.addEventListener("abort", resolve, { once: true }));
        return result;
      } : result]);
      return core.streamSimple(model, context, options);
    },
  });
}
