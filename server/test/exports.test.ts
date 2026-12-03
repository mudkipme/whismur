import { expect, test } from "bun:test";
import { renderTranscript } from "../src/exports";

const segments = [
  { start: 0.2, end: 1.5, text: " Hello. ", speaker: "Speaker 1" },
  { start: 3723.4567, end: 3725, text: "你好", speaker: null },
];

test("renders txt with speaker prefixes", () => {
  expect(renderTranscript(segments, "txt")).toBe("Speaker 1: Hello.\n你好\n");
});

test("renders srt cues with comma milliseconds", () => {
  expect(renderTranscript(segments, "srt")).toBe(
    "1\n00:00:00,200 --> 00:00:01,500\nSpeaker 1: Hello.\n\n2\n01:02:03,457 --> 01:02:05,000\n你好\n",
  );
});

test("renders vtt with header and dot milliseconds", () => {
  expect(renderTranscript(segments, "vtt")).toBe(
    "WEBVTT\n\n00:00:00.200 --> 00:00:01.500\nSpeaker 1: Hello.\n\n01:02:03.457 --> 01:02:05.000\n你好\n",
  );
});
