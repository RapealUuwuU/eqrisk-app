// 寬表格的「左右滑動」提示（2026-11-22 人因檢查 #15）。
// 表格在 375 px、130% 字級下都放得下；字再放大（約 160%）或更窄的手機才會超出。
// 所以只在「真的超出」時，於表格上方加一行提示；表格本身維持 <table>，螢幕閱讀器照常讀。
// 用 ResizeObserver：字級改變、轉向、展開收合（<details>）都會重新判斷。

export const SCROLL_HINT = "← 表格可以左右滑動 →";

let ro: ResizeObserver | null = null;

function update(t: HTMLElement) {
  const over = t.clientWidth > 0 && t.scrollWidth > t.clientWidth + 1;
  const prev = t.previousElementSibling;
  const has = prev?.classList.contains("scroll-hint") ?? false;
  if (over && !has) {
    const p = document.createElement("p");
    p.className = "scroll-hint";
    p.setAttribute("aria-hidden", "true"); // 螢幕閱讀器不受寬度影響，不用讀這行
    p.textContent = SCROLL_HINT;
    t.before(p);
  } else if (!over && has) prev!.remove();
}

/** 每次整頁重畫後呼叫 */
export function watchWideTables(root: ParentNode) {
  if (typeof ResizeObserver === "undefined") return;
  ro?.disconnect();
  ro = new ResizeObserver((es) => es.forEach((e) => update(e.target as HTMLElement)));
  root.querySelectorAll<HTMLElement>("table.tbl").forEach((t) => {
    update(t); // 先判斷一次，不等第一個畫面
    ro!.observe(t);
  });
}
