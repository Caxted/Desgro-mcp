// A scripted stand-in for the Anthropic client: each call to messages.stream() plays the next prepared turn.
// A turn is { content: [blocks], stop_reason } or an Error to throw. Nothing here touches the network or costs money.
export function scriptedModel(turns) {
  const queue = [...turns];
  const calls = [];
  return {
    calls,
    client: {
      messages: {
        stream(params, options) {
          // Deep copy: the real client serialises the request, so later changes to `messages` must not leak back in.
          calls.push({ params: structuredClone(params), options });
          let onText = () => {};
          return {
            on(event, cb) {
              if (event === "text") onText = cb;
              return this;
            },
            async finalMessage() {
              const turn = queue.shift();
              if (!turn) throw new Error("the script ran out of turns");
              if (turn instanceof Error) throw turn;
              if (options?.signal?.aborted) throw new Error("aborted");
              for (const block of turn.content) if (block.type === "text") onText(block.text);
              return { id: "msg_test", role: "assistant", model: params.model, ...turn };
            },
          };
        },
      },
    },
  };
}

export const say = (text, stop_reason = "end_turn") => ({ content: [{ type: "text", text }], stop_reason });

let n = 0;
/** A turn in which the model asks for tools. `calls` is [[name, input], ...]; `text` is what it says first. */
export function useTools(calls, text = "") {
  return {
    stop_reason: "tool_use",
    content: [
      ...(text ? [{ type: "text", text }] : []),
      ...calls.map(([name, input]) => ({ type: "tool_use", id: `toolu_${++n}`, name, input })),
    ],
  };
}

/** The tool_result blocks the app sent back after a turn, from the request the model saw next. */
export function resultsSentAfter(call) {
  const last = call.params.messages[call.params.messages.length - 1];
  return last.content.filter((b) => b.type === "tool_result");
}
