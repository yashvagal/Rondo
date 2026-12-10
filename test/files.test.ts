import { describe, expect, it } from "vitest";
import { cleanFileName, contentDisposition, fileLinkOk, isInline, signFileLink, typeFor } from "../src/worker/files";

const SECRET = "test-secret-0123456789";

describe("file names and types", () => {
  it("cleans names", () => {
    expect(cleanFileName(encodeURIComponent("Q4 plan.pdf"))).toBe("Q4 plan.pdf");
    expect(cleanFileName(encodeURIComponent("../../etc/passwd"))).toBe("-..-etc-passwd");
    expect(cleanFileName(encodeURIComponent(`a${String.fromCharCode(0)}b.txt`))).toBe("ab.txt");
    expect(cleanFileName(encodeURIComponent(".hidden.png"))).toBe("hidden.png");
    expect(cleanFileName(null)).toBeNull();
    expect(cleanFileName("%E0%A4%A")).toBeNull();
    const long = cleanFileName(encodeURIComponent(`${"x".repeat(200)}.docx`))!;
    expect(long.length).toBe(120);
    expect(long.endsWith(".docx")).toBe(true);
  });
  it("picks the type from the extension and refuses pages and scripts", () => {
    expect(typeFor("photo.JPG")).toBe("image/jpeg");
    expect(typeFor("clip.mov")).toBe("video/quicktime");
    expect(typeFor("deck.pptx")).toContain("presentationml");
    for (const bad of ["x.html", "x.htm", "x.svg", "x.js", "x.exe", "noext", "x.xhtml"]) expect(typeFor(bad)).toBeNull();
  });
  it("only shows media inline", () => {
    expect(isInline("image/png")).toBe(true);
    expect(isInline("video/mp4")).toBe(true);
    expect(isInline("application/pdf")).toBe(false);
    expect(isInline("video/quicktime")).toBe(false);
    expect(contentDisposition('na"me é.pdf', false)).toBe(`attachment; filename="na_me _.pdf"; filename*=UTF-8''na%22me%20%C3%A9.pdf`);
  });
});

describe("signed links", () => {
  it("accepts its own link until it expires", async () => {
    const link = await signFileLink(SECRET, "abc-def-ghi", "f1234567", 1000);
    const u = new URL(link, "https://x");
    const e = u.searchParams.get("e");
    const s = u.searchParams.get("s");
    expect(await fileLinkOk(SECRET, "abc-def-ghi", "f1234567", e, s, 1001)).toBe(true);
    expect(await fileLinkOk(SECRET, "abc-def-ghi", "f1234567", e, s, 1000 + 25 * 3600)).toBe(false);
    expect(await fileLinkOk(SECRET, "abc-def-ghi", "other123", e, s, 1001)).toBe(false);
    expect(await fileLinkOk(SECRET, "zzz-def-ghi", "f1234567", e, s, 1001)).toBe(false);
    expect(await fileLinkOk("other-secret-0123", "abc-def-ghi", "f1234567", e, s, 1001)).toBe(false);
    expect(await fileLinkOk(SECRET, "abc-def-ghi", "f1234567", String(Number(e) + 100), s, 1001)).toBe(false);
    expect(await fileLinkOk(SECRET, "abc-def-ghi", "f1234567", "999999999", s, 1001)).toBe(false);
  });
});
