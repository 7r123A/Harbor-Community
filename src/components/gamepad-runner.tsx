import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GamepadCursor } from "@/components/gamepad-cursor";
import { tvHover } from "@/lib/keyboard-navigation";
import { useGamepadCapture } from "@/lib/gamepad/capture";
import { liveAxes, subscribeLive, useLiveButtons, useLiveSelect } from "@/lib/gamepad/live";
import { playerKey } from "@/lib/gamepad/mapping";
import { gamepadPointerActive, setGamepadPointer } from "@/lib/gamepad/pointer";
import { useGamepads } from "@/lib/gamepad/store";
import { CLOSE_CONTROLLER_KEYBOARD, press, useGamepad } from "@/lib/gamepad/use-gamepad";
import { isAndroid, isMobilePhoneLayout } from "@/lib/platform";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";

function hoverCss(rules: CSSRuleList): string {
  return Array.from(rules)
    .map((rule) => {
      if (rule instanceof CSSKeyframesRule) return "";
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(":hover")) {
        return `${rule.selectorText.replaceAll(":hover", "[data-gamepad-hover]")}{${rule.style.cssText}${hoverCss(rule.cssRules)}}`;
      }
      if (!("cssRules" in rule)) return "";
      const inner = hoverCss((rule as CSSGroupingRule).cssRules);
      return inner ? `${rule.cssText.slice(0, rule.cssText.indexOf("{"))}{${inner}}` : "";
    })
    .join("");
}

type TextField = HTMLInputElement | HTMLTextAreaElement;
const isTextField = (el: unknown): el is TextField =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement &&
    ["text", "search", "email", "url", "tel", "password", "number"].includes(el.type));

export function GamepadRunner() {
  useGamepad();
  const buttons = useLiveButtons();
  const { settings } = useSettings();
  const cursor = useRef<HTMLDivElement>(null);
  const position = useRef({ x: innerWidth / 2, y: innerHeight / 2 });
  const cursorEnabled = useRef(settings.controllerCursorEnabled);
  cursorEnabled.current = settings.controllerCursorEnabled;
  const cursorHideMs = useRef(settings.controllerCursorHideMs);
  cursorHideMs.current = settings.controllerCursorHideMs;
  const lastActivity = useRef(0);
  const hovered = useRef<HTMLElement>(null);
  const hoverPath = useRef<HTMLElement[]>([]);
  const controllerField = useRef<TextField | null>(null);
  const [keyboard, setKeyboard] = useState<TextField | null>(null);
  const pads = useGamepads();
  const captured = useGamepadCapture();
  const capturedRef = useRef(captured);
  capturedRef.current = captured;
  const padConnected = pads.length > 0;
  const select = useLiveSelect();
  const selectTaken = useRef(false);

  // Mirroring every :hover rule means walking every rule in every stylesheet. These styles
  // only do anything once a pad is driving hover, and re-running the walk per inserted
  // <style> made it quadratic while the app was still loading its sheets. A handheld's own pad
  // is always connected, so being there is not enough: the pointer has to be in use.
  const [pointerUsed, setPointerUsed] = useState(false);
  const mirrorHover = padConnected && pointerUsed;
  useEffect(() => {
    if (!mirrorHover) return;
    const style = document.createElement("style");
    style.setAttribute("data-gamepad-hover-styles", "");
    document.head.appendChild(style);
    let frame = 0;
    const apply = () => {
      frame = 0;
      style.textContent = Array.from(document.styleSheets)
        .filter((sheet) => sheet.ownerNode !== style)
        .map((sheet) => {
          try {
            return hoverCss(sheet.cssRules);
          } catch {
            return "";
          }
        })
        .join("");
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    apply();
    const observer = new MutationObserver(schedule);
    observer.observe(document.head, { childList: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      style.remove();
    };
  }, [mirrorHover]);

  const putAway = useRef(() => {
    setGamepadPointer(false);
    lastActivity.current = 0;
    cursor.current?.style.setProperty("opacity", "0");
    for (const el of hoverPath.current) el.removeAttribute("data-gamepad-hover");
    hoverPath.current = [];
    hovered.current = null;
  }).current;
  const leaveHover = useRef(() => {
    putAway();
    tvHover(null);
  }).current;

  useEffect(() => {
    if (!padConnected) return;
    let frame = 0;
    let previous = performance.now();
    let refreshHover = false;
    const refresh = () => {
      refreshHover = true;
    };
    window.addEventListener("blur", refresh);
    const deadzone = settings.controllerDeadzone;
    const pushed = () => {
      const { ly, rx, ry } = liveAxes();
      return [ly, rx, ry].some((value) => Math.abs(value) >= deadzone);
    };
    const tick = (now: number) => {
      frame = 0;
      const dt = Math.min((now - previous) / 1000, 0.05);
      previous = now;
      if (capturedRef.current) {
        cursor.current?.style.setProperty("opacity", "0");
        return;
      }
      const { ly, rx, ry } = liveAxes();
      const x = Math.abs(rx) < deadzone ? 0 : rx;
      const y = Math.abs(ry) < deadzone ? 0 : ry;
      if (cursorEnabled.current && (x || y)) {
        setGamepadPointer(true);
        setPointerUsed(true);
        lastActivity.current = now;
        position.current.x = Math.max(
          0,
          Math.min(innerWidth, position.current.x + x * settings.controllerCursorSpeed * dt),
        );
        position.current.y = Math.max(
          0,
          Math.min(innerHeight, position.current.y + y * settings.controllerCursorSpeed * dt),
        );
        const hit = document.elementFromPoint(
          position.current.x,
          position.current.y,
        ) as HTMLElement | null;
        if (refreshHover || hit !== hoverPath.current[0]) {
          refreshHover = false;
          const previousHit = hoverPath.current[0];
          for (const el of hoverPath.current) el.removeAttribute("data-gamepad-hover");
          hoverPath.current = [];
          for (let el = hit; el; el = el.parentElement) hoverPath.current.push(el);
          for (const el of hoverPath.current) el.setAttribute("data-gamepad-hover", "");
          previousHit?.dispatchEvent(
            new PointerEvent("pointerout", { bubbles: true, relatedTarget: hit }),
          );
          previousHit?.dispatchEvent(new PointerEvent("pointerleave", { relatedTarget: hit }));
          previousHit?.dispatchEvent(
            new MouseEvent("mouseout", { bubbles: true, relatedTarget: hit }),
          );
          previousHit?.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: hit }));
          hit?.dispatchEvent(
            new PointerEvent("pointerover", { bubbles: true, relatedTarget: previousHit }),
          );
          hit?.dispatchEvent(new PointerEvent("pointerenter", { relatedTarget: previousHit }));
          hit?.dispatchEvent(
            new MouseEvent("mouseover", { bubbles: true, relatedTarget: previousHit }),
          );
          hit?.dispatchEvent(new MouseEvent("mouseenter", { relatedTarget: previousHit }));
        }
        hit?.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: position.current.x,
            clientY: position.current.y,
          }),
        );
        hit?.dispatchEvent(
          new MouseEvent("mousemove", {
            bubbles: true,
            clientX: position.current.x,
            clientY: position.current.y,
          }),
        );
        const target =
          hit?.closest<HTMLElement>(
            "a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex='-1']),[data-focusable='true']",
          ) ?? null;
        if (target && document.activeElement !== target) target.focus({ preventScroll: true });
        if (target !== hovered.current) {
          tvHover((hovered.current = target));
        }
      }
      // Once it has faded, Select belongs to the highlight again and not to a spot nobody sees.
      if (gamepadPointerActive() && now - lastActivity.current >= cursorHideMs.current)
        leaveHover();
      // A direction ended it, and the highlight that direction moved has to stay.
      else if (!gamepadPointerActive() && hoverPath.current.length > 0) putAway();
      cursor.current?.style.setProperty(
        "opacity",
        cursorEnabled.current &&
          gamepadPointerActive() &&
          !(
            document.documentElement.hasAttribute("data-player-chrome-mounted") &&
            !document.documentElement.hasAttribute("data-player-chrome-visible")
          )
          ? "1"
          : "0",
      );
      cursor.current?.style.setProperty(
        "transform",
        `translate(${position.current.x}px,${position.current.y}px) translate(-50%,-50%)`,
      );
      // Big Picture scrolls to its highlight, which the same stick moves.
      if (Math.abs(ly) >= deadzone && document.documentElement.dataset.bigPicture !== "true") {
        let el = document.elementFromPoint(
          position.current.x,
          position.current.y,
        ) as HTMLElement | null;
        while (
          el &&
          el !== document.body &&
          (!/(auto|scroll)/.test(getComputedStyle(el).overflowY) ||
            el.scrollHeight <= el.clientHeight)
        )
          el = el.parentElement;
        (el ?? document.scrollingElement)?.scrollBy({ top: ly * 600 * dt });
      }
      if (gamepadPointerActive() || pushed()) frame = requestAnimationFrame(tick);
    };
    const wake = () => {
      if (frame || !pushed()) return;
      previous = performance.now();
      frame = requestAnimationFrame(tick);
    };
    wake();
    const unsubscribe = subscribeLive(wake);
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      window.removeEventListener("blur", refresh);
      leaveHover();
    };
  }, [
    padConnected,
    settings.controllerDeadzone,
    settings.controllerCursorSpeed,
    leaveHover,
    putAway,
  ]);

  // Yield the pointer to the mouse/keyboard. Only real user input counts: the
  // runner dispatches synthetic events itself, filtered via `isTrusted`.
  useEffect(() => {
    const hide = (e: Event) => {
      if (e.isTrusted && gamepadPointerActive()) leaveHover();
    };
    window.addEventListener("mousemove", hide, true);
    window.addEventListener("mousedown", hide, true);
    window.addEventListener("keydown", hide, true);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("wheel", hide, true);
    window.addEventListener("touchstart", hide, true);
    return () => {
      window.removeEventListener("mousemove", hide, true);
      window.removeEventListener("mousedown", hide, true);
      window.removeEventListener("keydown", hide, true);
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("wheel", hide, true);
      window.removeEventListener("touchstart", hide, true);
    };
  }, [leaveHover]);

  useEffect(() => {
    // One press clicks once. Held on a controller test or a game it belongs to that, so its end
    // must not turn the same press into a click: it started the test again.
    const taken = selectTaken.current;
    selectTaken.current = select;
    if (captured || !select || taken) return;
    const selectedField =
      document.activeElement === controllerField.current ? controllerField.current : null;
    if (!gamepadPointerActive() && !selectedField) return;
    if (
      keyboard &&
      document.activeElement instanceof HTMLButtonElement &&
      document.activeElement.closest("[data-controller-keyboard]")
    ) {
      document.activeElement.click();
      return;
    }
    const target = gamepadPointerActive()
      ? document.elementFromPoint(position.current.x, position.current.y)
      : null;
    const field = isTextField(target) ? target : selectedField;
    if (field) {
      // A page-owned keyboard must not stack with the generic controller one.
      if (field.hasAttribute("data-controller-keyboard-managed")) {
        setKeyboard(null);
        field.click();
      } else {
        setKeyboard(field);
      }
      return;
    }
    const seek = target?.closest<HTMLElement>("[data-player-seekbar]");
    if (seek) {
      seek.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          clientX: position.current.x,
          clientY: position.current.y,
        }),
      );
      return;
    }
    const stage = target?.closest<HTMLElement>("[data-player-click-stage]");
    if (stage) {
      // On a phone a tap on the film only shows the controls. The button is still Play there.
      const play =
        isAndroid() &&
        isMobilePhoneLayout() &&
        playerKey("playerPlayPause", settings.hotkeys ?? {});
      if (play) {
        press("keydown", play);
        return () => void press("keyup", play);
      }
      stage.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: position.current.x,
          clientY: position.current.y,
        }),
      );
      window.dispatchEvent(
        new MouseEvent("mouseup", {
          button: 0,
          clientX: position.current.x,
          clientY: position.current.y,
        }),
      );
      return;
    }
    const clickable = target?.closest<HTMLElement>(
      "button,a,input,select,textarea,[role='button'],[tabindex]",
    );
    (clickable ?? (target instanceof HTMLElement ? target : null))?.click();
  }, [select, captured]);

  useEffect(() => {
    if (!captured && buttons.west && keyboard) typeInto(keyboard, "Backspace");
  }, [buttons.west, keyboard, captured]);

  useEffect(() => {
    if (!captured && buttons.north && keyboard) typeInto(keyboard, " ");
  }, [buttons.north, keyboard, captured]);

  useEffect(() => {
    if (!keyboard) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setKeyboard(null);
    };
    const observer = new MutationObserver(() => {
      if (!keyboard.isConnected) setKeyboard(null);
    });
    const back = () => {
      setKeyboard(null);
      keyboard.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", close);
    window.addEventListener(CLOSE_CONTROLLER_KEYBOARD, back);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener(CLOSE_CONTROLLER_KEYBOARD, back);
      observer.disconnect();
    };
  }, [keyboard]);

  useEffect(() => {
    const note = (e: Event) => {
      controllerField.current = isTextField(e.target) ? e.target : null;
    };
    document.addEventListener("harbor-controller-focus", note);
    return () => document.removeEventListener("harbor-controller-focus", note);
  }, []);

  useEffect(() => {
    if (
      !captured &&
      buttons.west &&
      !keyboard &&
      document.documentElement.hasAttribute("data-player-chrome-mounted")
    )
      document.querySelector<HTMLElement>("[data-player-subtitles]")?.click();
  }, [buttons.west, keyboard, captured]);

  return createPortal(
    <>
      {keyboard?.isConnected && (
        <ControllerKeyboard
          input={keyboard}
          size={settings.controllerKeyboardSize}
          onClose={() => setKeyboard(null)}
        />
      )}
      <div
        ref={cursor}
        className="pointer-events-none fixed left-0 top-0 z-[2147483647] text-accent opacity-0 drop-shadow-lg"
        style={{ width: settings.controllerCursorSize, height: settings.controllerCursorSize }}
      >
        <GamepadCursor
          id={settings.controllerCursor}
          image={settings.controllerCursorImage}
          className="h-full w-full"
        />
      </div>
    </>,
    document.body,
  );
}

const KEYS = {
  English: ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"],
  العربية: ["ضصثقفغعهخحجد", "شسيبلاتنمكط", "ئءؤرلاىةوزظ"],
};

function ControllerKeyboard({
  input,
  size,
  onClose,
}: {
  input: TextField;
  size: number;
  onClose: () => void;
}) {
  const t = useT();
  const [language, setLanguage] = useState<keyof typeof KEYS>("English");
  const [pressed, setPressed] = useState("");
  const flash = (key: string) => {
    setPressed(key);
    window.setTimeout(() => setPressed(""), 120);
  };
  const tap = (key: string) => {
    flash(key);
    typeInto(input, key);
  };
  return (
    <div
      data-controller-keyboard
      className="fixed inset-x-0 bottom-0 z-[2147483646] flex flex-col items-center gap-2 border-t border-edge bg-canvas/95 p-4 shadow-2xl backdrop-blur-xl"
      style={{ transform: `scale(${size / 100})`, transformOrigin: "bottom center" }}
    >
      <div className="flex gap-2">
        {"1234567890".split("").map((key) => (
          <button
            key={key}
            onClick={() => tap(key)}
            className={`h-12 w-12 rounded-full bg-elevated text-lg font-semibold text-ink transition hover:bg-accent/20 hover:ring-4 hover:ring-accent/30 ${pressed === key ? "scale-75 bg-accent text-canvas" : ""}`}
          >
            {key}
          </button>
        ))}
      </div>
      {KEYS[language].map((row) => (
        <div key={row} className="flex gap-2">
          {[...row].map((key) => (
            <button
              key={key}
              onClick={() => tap(key)}
              className={`h-12 w-12 rounded-full bg-elevated text-lg font-semibold text-ink transition hover:bg-accent/20 hover:ring-4 hover:ring-accent/30 ${pressed === key ? "scale-75 bg-accent text-canvas" : ""}`}
            >
              {key}
            </button>
          ))}
        </div>
      ))}
      <div className="flex gap-2">
        <button
          onClick={() => {
            flash("Language");
            setLanguage(language === "English" ? "العربية" : "English");
          }}
          className={`h-12 px-6 rounded-xl bg-elevated font-semibold text-ink transition hover:bg-raised focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/50 ${pressed === "Language" ? "scale-90 bg-accent text-canvas" : ""}`}
        >
          {language === "English" ? "العربية" : t("English")}
        </button>
        <button
          onClick={() => tap(" ")}
          className={`h-12 w-64 rounded-xl bg-elevated font-semibold text-ink transition hover:bg-raised focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/50 ${pressed === " " ? "scale-90 bg-accent text-canvas" : ""}`}
        >
          {t("Space")}
        </button>
        <button
          onClick={() => tap("Backspace")}
          className={`h-12 px-6 rounded-xl bg-elevated font-semibold text-ink transition hover:bg-raised focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/50 ${pressed === "Backspace" ? "scale-90 bg-accent text-canvas" : ""}`}
        >
          {t("Backspace")}
        </button>
        <button
          onClick={() => tap("Enter")}
          className={`h-12 px-6 rounded-xl bg-accent font-semibold text-canvas transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/50 ${pressed === "Enter" ? "scale-90 brightness-75" : ""}`}
        >
          {t("Search")}
        </button>
        <button
          onClick={onClose}
          className="h-12 px-6 rounded-xl bg-elevated font-semibold text-ink transition hover:bg-raised focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/50 active:scale-90"
        >
          {t("Close")}
        </button>
      </div>
    </div>
  );
}

function typeInto(input: TextField, key: string) {
  if (key === "Enter")
    input.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true }));
  else {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const value =
      key === "Backspace"
        ? input.value.slice(0, Math.max(0, start - 1)) + input.value.slice(end)
        : input.value.slice(0, start) + key + input.value.slice(end);
    Object.getOwnPropertyDescriptor(
      input instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : HTMLTextAreaElement.prototype,
      "value",
    )?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.setSelectionRange(
      key === "Backspace" ? Math.max(0, start - 1) : start + key.length,
      key === "Backspace" ? Math.max(0, start - 1) : start + key.length,
    );
  }
}
