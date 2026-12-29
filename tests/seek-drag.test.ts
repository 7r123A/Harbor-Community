import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useSeekDrag } from "../src/components/player/transport/use-seek-drag.ts";

test("touch seeks follow the captured finger through release and discard interrupted drags", async (t) => {
  const dom = new JSDOM("<div id='root'></div>");
  for (const [name, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const seeks: number[] = [];
  function Bar() {
    const { scrub, handlers } = useSeekDrag(
      (x) => x / 2,
      (time) => seeks.push(time),
    );
    return createElement("div", { id: "bar", ...handlers }, scrub ?? "idle");
  }
  const root = createRoot(document.getElementById("root")!);
  try {
    await act(() => root.render(createElement(Bar)));
    const bar = document.getElementById("bar")!;
    const captured: number[] = [];
    bar.setPointerCapture = (id) => {
      captured.push(id);
    };
    const fire = (type: string, clientX: number, pointerId = 1) =>
      act(() => {
        bar.dispatchEvent(
          new dom.window.PointerEvent(type, {
            bubbles: true,
            pointerId,
            pointerType: "touch",
            clientX,
            button: 0,
          }),
        );
      });
    assert.equal(bar.style.touchAction, "none");
    await fire("pointerdown", 10);
    await fire("pointermove", 60);
    await fire("pointerdown", 100, 2);
    await fire("pointerup", 120, 2);
    assert.deepEqual(captured, [1]);
    assert.equal(bar.textContent, "30");
    await fire("pointerup", 80);
    assert.deepEqual(seeks, [40]);
    assert.equal(bar.textContent, "idle");
    for (const event of ["pointercancel", "lostpointercapture", "blur"]) {
      await fire("pointerdown", 20);
      if (event === "blur")
        await act(() => {
          dom.window.dispatchEvent(new dom.window.Event("blur"));
        });
      else await fire(event, 22);
      await fire("pointerup", 52);
      assert.equal(bar.textContent, "idle");
    }
    await fire("pointerdown", 30);
    await fire("pointerup", 30);
    assert.deepEqual(seeks, [40, 15]);
  } finally {
    await act(() => root.unmount());
    dom.window.close();
  }
});
