import { describe, expect, it } from "vitest";
import { giphyUrl, parseGiphy } from "../src/client/room/giphy";
import { cleanGif, cleanGiphyKey } from "../src/worker/gifs";

const GOOD = "https://media2.giphy.com/media/v1.Y2lkPTc5/xT9IgG50Fb7Mi0prBC/200.webp?cid=79&rid=200.webp&ct=g";

describe("cleanGif", () => {
  it("keeps GIPHY media links", () => {
    expect(cleanGif({ url: GOOD, w: 356, h: 200, title: "Party Parrot GIF" })).toEqual({ url: GOOD, w: 356, h: 200, title: "Party Parrot GIF" });
    expect(cleanGif({ url: "https://i.giphy.com/media/abc123/giphy.gif", w: 200, h: 200 })?.title).toBe("GIF");
  });
  it("refuses other hosts, schemes, files and sizes", () => {
    for (const url of [
      "http://media.giphy.com/media/a/200.gif",
      "https://media.giphy.com.evil.example/media/a/200.gif",
      "https://evil.example/media/a/200.gif",
      "https://media.giphy.com/media/a/200.html",
      "https://media.giphy.com/media/a/200.mp4",
      "https://user:pw@media.giphy.com/media/a/200.gif",
      "https://media.giphy.com:8443/media/a/200.gif",
      "javascript:alert(1)",
    ]) {
      expect(cleanGif({ url, w: 200, h: 200 })).toBeNull();
    }
    expect(cleanGif({ url: GOOD, w: 0, h: 200 })).toBeNull();
    expect(cleanGif({ url: GOOD, w: 200, h: 5000 })).toBeNull();
    expect(cleanGif(null)).toBeNull();
  });
  it("strips control characters from titles", () => {
    expect(cleanGif({ url: GOOD, w: 1, h: 1, title: `hi${String.fromCharCode(0)}there` })?.title).toBe("hithere");
  });
});

describe("cleanGiphyKey", () => {
  it("accepts long alphanumeric keys only", () => {
    expect(cleanGiphyKey(" abcDEF1234567890abcdEF1234567890 ")).toBe("abcDEF1234567890abcdEF1234567890");
    expect(cleanGiphyKey("short")).toBeNull();
    expect(cleanGiphyKey("abc def 1234567890abcdef1234567890")).toBeNull();
    expect(cleanGiphyKey(42)).toBeNull();
  });
});

describe("parseGiphy", () => {
  it("prefers WebP and skips results without sizes", () => {
    const out = parseGiphy({
      data: [
        {
          id: "x1",
          title: "Wave ",
          images: {
            fixed_width_downsampled: { url: "https://media.giphy.com/media/x1/200w_d.gif", webp: "https://media.giphy.com/media/x1/200w_d.webp", width: "200", height: "150" },
            fixed_height: { url: "https://media.giphy.com/media/x1/200.gif", width: "267", height: "200" },
          },
        },
        { id: "x2", images: { fixed_height: { url: "https://media.giphy.com/media/x2/200.gif" } } },
      ],
    });
    expect(out).toEqual([
      {
        id: "x1",
        title: "Wave",
        thumb: { url: "https://media.giphy.com/media/x1/200w_d.webp", w: 200, h: 150 },
        send: { url: "https://media.giphy.com/media/x1/200.gif", w: 267, h: 200 },
      },
    ]);
    expect(parseGiphy({})).toEqual([]);
  });
  it("searches or shows trending", () => {
    expect(giphyUrl("K", "  cats ")).toBe("https://api.giphy.com/v1/gifs/search?api_key=K&limit=24&rating=pg&q=cats&lang=en");
    expect(giphyUrl("K", "")).toBe("https://api.giphy.com/v1/gifs/trending?api_key=K&limit=24&rating=pg");
  });
});
