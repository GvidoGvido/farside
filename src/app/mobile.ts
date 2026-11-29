// Farside on a phone: the soft keyboard, bottom sheets you can swipe away, one panel at a time, and the AI status as a
// dot you tap for its words. Layout itself is CSS (app.css, "phones"); this keeps the few things CSS can't know.
//
// --kb   how much of the page the soft keyboard covers (px), from visualViewport: the ask bar and the card's box sit on it
// --vvh  the height still visible (px), so panels fit above the keyboard
// body.kb while the keyboard is up

/** Phone-sized layout (as the CSS: narrow, or a short landscape screen). */
export const small = () => matchMedia("(max-width: 760px), (max-height: 500px)").matches;
/** The object card is a bottom sheet (narrow and tall enough; a short landscape screen has it at the side). */
export const cardSheet = () => matchMedia("(max-width: 899px) and (min-height: 501px)").matches;

/**
 * Drag a bottom sheet down to close it (touch only, and only while its content is scrolled to the top, so scrolling
 * the content still scrolls). `scroller` is the element that scrolls inside it, if not the sheet itself.
 */
export function swipeToClose(el: HTMLElement, close: () => void, scroller: () => HTMLElement | null = () => el, active: () => boolean = small) {
  let y0 = -1, dy = 0, t0 = 0, id = -1;
  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch" || !active()) return;
    if ((e.target as HTMLElement).closest("input, button, a, .suggest, .t-list")) {
      // buttons and fields keep their taps; only the sheet's own surface (and its top edge) drags
      if (!(e.target as HTMLElement).closest("header")) return;
    }
    const s = scroller(); if (s && s.scrollTop > 2) return;
    y0 = e.clientY; dy = 0; t0 = performance.now(); id = e.pointerId;
  });
  el.addEventListener("pointermove", (e) => {
    if (e.pointerId !== id || y0 < 0) return;
    dy = Math.max(0, e.clientY - y0);
    if (dy > 6) { el.style.transition = "none"; el.style.transform = `translateY(${dy}px)`; }
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id || y0 < 0) return;
    const v = dy / Math.max(1, performance.now() - t0); y0 = -1; id = -1;
    el.style.transition = "transform .2s ease-out";
    if (dy > 90 || (dy > 30 && v > 0.6)) { el.style.transform = "translateY(110%)"; setTimeout(() => { close(); el.style.transform = ""; el.style.transition = ""; }, 180); }
    else { el.style.transform = ""; setTimeout(() => { el.style.transition = ""; }, 220); }
  };
  el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}

export function initMobile(opts: { phone: boolean }) {
  const root = document.documentElement, body = document.body, vv = window.visualViewport;
  // ---------------------------------------------------------------- the soft keyboard
  const fit = () => {
    const h = vv ? vv.height : innerHeight, top = vv ? vv.offsetTop : 0;
    const kb = Math.max(0, Math.round(innerHeight - h - top));
    root.style.setProperty("--kb", `${kb}px`);
    root.style.setProperty("--vvh", `${Math.round(h)}px`);
    body.classList.toggle("kb", kb > 80);
  };
  vv?.addEventListener("resize", fit); vv?.addEventListener("scroll", fit); addEventListener("resize", fit);
  addEventListener("focusin", () => setTimeout(fit, 50)); addEventListener("focusout", () => setTimeout(fit, 50));
  fit();
  // the start screen's own field (changing your town) and others: never a zoom-in on focus (iOS zooms under 16px)
  if (opts.phone) body.classList.add("touch");

  // ---------------------------------------------------------------- one panel at a time
  const tools = document.getElementById("tools"), layersBtn = document.getElementById("layers-btn");
  const closeTools = () => { if (tools && !tools.hidden) layersBtn?.click(); };
  if (tools) {
    swipeToClose(tools, closeTools);
    // a tap outside the Layers sheet closes it (on a phone it covers the view's foot)
    addEventListener("pointerdown", (e) => {
      if (!small() || tools.hidden) return;
      const t = e.target as HTMLElement;
      if (!t.closest("#tools, #layers-btn")) closeTools();
    }, true);
  }
  // an object's card opening, or the map, takes the screen: the Layers sheet and the AI note step aside
  new MutationObserver(() => {
    if (!small()) return;
    if (body.classList.contains("obj-open") || body.classList.contains("mapping")) { closeTools(); aiOpen(false); }
  }).observe(body, { attributes: true, attributeFilter: ["class"] });

  // ---------------------------------------------------------------- the AI status: a dot on a phone, its words on a tap
  const ai = document.getElementById("ai");
  const aiOpen = (on: boolean) => { if (!ai) return; ai.classList.toggle("open", on); ai.setAttribute("aria-expanded", String(on)); };
  if (ai) {
    ai.setAttribute("role", "button"); ai.tabIndex = 0; ai.setAttribute("aria-expanded", "false");
    ai.setAttribute("aria-label", "AI status");
    ai.addEventListener("click", (e) => {
      if (!small() || (e.target as HTMLElement).closest(".link")) return;
      aiOpen(!ai.classList.contains("open"));
    });
    ai.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ai.click(); } });
    addEventListener("pointerdown", (e) => { if (!(e.target as HTMLElement).closest("#ai")) aiOpen(false); }, true);
  }
  // the ask bar's prompt, short enough to read whole on a phone
  const q = document.getElementById("q") as HTMLInputElement | null;
  const prompt = () => { if (q) q.placeholder = small() ? "Ask, or name a place to go…" : "Ask anything, or name a place to go…"; };
  prompt(); addEventListener("resize", prompt);
  // touch wording for the corner hint (landscape phones show it)
  const hint = document.getElementById("hint");
  if (hint && opts.phone) hint.textContent = "drag to look · tap to open · pinch to zoom";
}
