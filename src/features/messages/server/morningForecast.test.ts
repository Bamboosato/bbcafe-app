import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDailyGreetingMessage } from "./gemini";

const today = new Date("2026-12-28T07:00:00+09:00");
const amedas = "https://www.jma.go.jp/bosai/amedas/data/point/51106/20261228_06.json";
const forecast = [{
  timeSeries: [
    { timeDefines: ["2026-12-28T05:00:00+09:00"], areas: [{ area: { code: "230010" }, weathers: ["晴れ"] }] },
    {},
    {
      timeDefines: ["2026-12-28T09:00:00+09:00", "2026-12-28T00:00:00+09:00"],
      areas: [{ area: { code: "51106" }, temps: ["9", "9"] }],
    },
  ],
}];

function mockGreeting(observations: unknown, sentence = "", forecastAvailable = true) {
  vi.stubEnv("GEMINI_API_KEY", "test");
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === amedas) {
      if (!observations) throw new Error("unavailable");
      return Response.json(observations);
    }
    if (url.includes("230000.json") && forecastAvailable) return Response.json(forecast);
    if (!url.includes("generateContent")) return new Response("", { status: 404 });
    const text = `今日は年の瀬ですね。今日は晴れそうです。${sentence}暖かくしてお過ごしくださいね。`;
    return Response.json({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });
  });
}

describe("Nagoya morning forecast", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("uses the most recent valid observation available at send time and includes the forecast once", async () => {
    const phrase = "今朝は−1℃まで冷え込みました。日中は最高9℃の予想です。";
    const fetchMock = mockGreeting({
      "20261228064000": { minTemp: [-0.3, 0] },
      "20261228065000": { temp: [-0.9, 0], minTemp: [-1.4, 0] },
      "20261228070000": { minTemp: [null, 2] },
      "20261228071000": { minTemp: [-3, 0] },
    }, phrase);
    const result = await generateDailyGreetingMessage({ today });
    expect(fetchMock).toHaveBeenCalledWith(amedas, expect.objectContaining({ cache: "no-store" }));
    expect(String(fetchMock.mock.calls.at(-1)?.[1]?.body)).toContain(phrase);
    expect(result.text.split(phrase)).toHaveLength(2);
  });

  it.each([
    [0, "今朝は0℃まで冷え込みました。"],
    [15.6, "今朝の最低気温は16℃でした。"],
  ] as const)("inserts omitted temperatures before advice for %s°C", async (low, expected) => {
    mockGreeting({ "20261228070000": { minTemp: [low, 0] } });
    const result = await generateDailyGreetingMessage({ today });
    expect(result.text).toContain(expected + "日中は最高9℃の予想です。暖かく");
  });

  it.each([null, {
    "20261227070000": { minTemp: [2, 0] },
    "20261228062000": { minTemp: [3, 0] },
    "20261228070000": { minTemp: [4, 1] },
  }])("keeps the high alone if observations are unavailable or invalid", async (observations) => {
    mockGreeting(observations);
    const result = await generateDailyGreetingMessage({ today });
    expect(result.text).toContain("日中は最高9℃の予想です。");
    expect(result.text).not.toContain("今朝");
  });

  it("can report the observation alone if the forecast fails", async () => {
    mockGreeting({ "20261228065000": { minTemp: [2, 0] } }, "", false);
    const result = await generateDailyGreetingMessage({ today });
    expect(result.text).toContain("今朝は2℃まで冷え込みました。暖かく");
    expect(result.text).not.toContain("最高");
  });

  it("keeps the occasion and advice when the model rewrites the temperature", async () => {
    mockGreeting({ "20261228070000": { minTemp: [2, 0] } }, "今日は記念日ですね。最高気温は12度です。");
    const result = await generateDailyGreetingMessage({ today });
    expect(result.text).toContain("今日は記念日ですね。今朝は2℃まで冷え込みました。日中は最高9℃の予想です。暖かく");
    expect(result.text).not.toContain("12度");
  });
});
