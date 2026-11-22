// Cloudflare Pages Function：備援的暫時資料網址（https://<專案>.pages.dev/v1/events.json）。
// 和 Worker（主要網址）讀同一份 KV、回同樣的內容；Worker 的網址連不上時，APP 自動改讀這裡。
import { handleRequest } from "../../worker/src/http";
import type { Env } from "../../worker/src/types";

export const onRequest = (ctx: { request: Request; env: Env }): Promise<Response> => handleRequest(ctx.request, ctx.env, "pages");
