import { describe, expect, it } from "vitest";
import { wakeAudio } from "../src/client/media/wake";

class FakeCtx extends EventTarget {
  state = "suspended";
  resumes = 0;
  allow = false;
  resume() {
    this.resumes++;
    if (!this.allow) return Promise.reject(new Error("needs a gesture"));
    this.state = "running";
    return Promise.resolve();
  }
}

describe("wakeAudio", () => {
  it("tries at once, then resumes on the next tap", async () => {
    const ctx = new FakeCtx();
    const page = new EventTarget();
    wakeAudio(ctx as unknown as AudioContext, page);
    expect(ctx.resumes).toBe(1);
    ctx.allow = true;
    page.dispatchEvent(new Event("pointerdown"));
    await Promise.resolve();
    expect(ctx.state).toBe("running");
    page.dispatchEvent(new Event("keydown"));
    expect(ctx.resumes).toBe(2);
  });

  it("resumes an iOS 'interrupted' context and stops listening when released", () => {
    const ctx = new FakeCtx();
    ctx.state = "interrupted";
    const page = new EventTarget();
    const stop = wakeAudio(ctx as unknown as AudioContext, page);
    expect(ctx.resumes).toBe(1);
    stop();
    page.dispatchEvent(new Event("touchend"));
    expect(ctx.resumes).toBe(1);
  });

  it("leaves a closed context alone", () => {
    const ctx = new FakeCtx();
    ctx.state = "closed";
    wakeAudio(ctx as unknown as AudioContext, new EventTarget());
    expect(ctx.resumes).toBe(0);
  });
});
