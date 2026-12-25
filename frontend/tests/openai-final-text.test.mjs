import assert from "node:assert/strict";
import test from "node:test";
import { finalOutputText } from "../src/lib/openai-final-text.ts";

const message = (text, phase) => ({ type: "message", ...(phase ? { phase } : {}), content: [{ type: "output_text", text }] });

test("a stray early answer before the tool call does not corrupt the final JSON", () => {
  const final = '{"cues":[{"beforeWord":0,"tag":"quiet"}]}';
  const response = {
    output: [message('{"cues":[]}', "commentary"), { type: "shell_call" }, { type: "shell_call_output" }, message(final, "final_answer")],
    output_text: `{"cues":[]}${final}`,
  };
  assert.throws(() => JSON.parse(response.output_text), /position 11/);
  assert.deepEqual(JSON.parse(finalOutputText(response)), JSON.parse(final));
});

test("without phase labels the last message is used", () => {
  assert.equal(finalOutputText({ output: [message("{}"), message('{"a":1}')], output_text: '{}{"a":1}' }), '{"a":1}');
});

test("a single final answer is returned unchanged", () => {
  assert.equal(finalOutputText({ output: [{ type: "reasoning" }, message('{"cues":[]}', "final_answer")], output_text: '{"cues":[]}' }), '{"cues":[]}');
});

test("falls back to output_text when no message items exist", () => {
  assert.equal(finalOutputText({ output: [], output_text: '{"x":1}' }), '{"x":1}');
});
