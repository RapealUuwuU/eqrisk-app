// 搬到 Cloudflare 之前，本機 live_update.py 在 2026-11-20 累積的暫時事件（破專題 app/live/provisional_events.csv）。
// KV 還是空的時候（第一次部署）用它當起點：CWA 有感報告的 API 只留最新 16 筆，較早的報告已經抓不到了。
// 這些都是公開的地震報告（中央氣象署、USGS），不含任何使用者資料。
import type { StoredEvent } from "../../src/core/events";

export const SEED_EVENTS: StoredEvent[] = [
  { id: "E-A0015-001:115064", source: "CWA", time: "2026-09-21T21:16:13.000Z", lat: 23.21, lon: 120.54, depth: 7.5, ml: 4.2, fetched_at: "2026-11-15T04:39:02.000Z" },
  { id: "E-A0015-001:115065", source: "CWA", time: "2026-09-27T07:33:02.000Z", lat: 23.7, lon: 121.61, depth: 36.9, ml: 4.4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115066", source: "CWA", time: "2026-09-28T18:20:45.000Z", lat: 23.75, lon: 121.81, depth: 16.3, ml: 5.0, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115067", source: "CWA", time: "2026-09-30T05:00:24.000Z", lat: 23.75, lon: 122.93, depth: 13.3, ml: 5.9, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000tyhk", source: "USGS", time: "2026-09-30T05:00:25.000Z", lat: 23.7912, lon: 122.8982, depth: 10.0, ml: 5.5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000u0sh", source: "USGS", time: "2026-09-30T10:37:46.000Z", lat: 23.7788, lon: 122.8538, depth: 10.0, ml: 4.6, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000tyjm", source: "USGS", time: "2026-09-30T12:02:58.000Z", lat: 23.738, lon: 122.8634, depth: 10.0, ml: 4.0, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115068", source: "CWA", time: "2026-10-06T08:41:08.000Z", lat: 22.29, lon: 120.11, depth: 34.1, ml: 4.5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115069", source: "CWA", time: "2026-10-13T09:30:10.000Z", lat: 23.56, lon: 121.45, depth: 33.8, ml: 4.3, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000u2xx", source: "USGS", time: "2026-10-17T03:13:18.000Z", lat: 24.4933, lon: 121.7931, depth: 68.864, ml: 4.4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115070", source: "CWA", time: "2026-10-23T20:48:17.000Z", lat: 23.88, lon: 121.9, depth: 15.4, ml: 5.0, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000u4gm", source: "USGS", time: "2026-10-23T20:48:17.000Z", lat: 23.8739, lon: 121.9086, depth: 18.165, ml: 4.8, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000u4gs", source: "USGS", time: "2026-10-23T20:58:01.000Z", lat: 23.7912, lon: 121.9786, depth: 10.0, ml: 5.0, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115071", source: "CWA", time: "2026-10-23T20:58:03.000Z", lat: 23.89, lon: 121.9, depth: 16.8, ml: 4.8, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115072", source: "CWA", time: "2026-10-24T01:25:57.000Z", lat: 23.18, lon: 120.74, depth: 5.0, ml: 4.0, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000twjn", source: "USGS", time: "2026-10-28T06:19:23.000Z", lat: 23.8619, lon: 122.457, depth: 38.643, ml: 4.5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115073", source: "CWA", time: "2026-10-29T06:38:47.000Z", lat: 23.19, lon: 120.74, depth: 5.0, ml: 4.0, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115074", source: "CWA", time: "2026-10-29T20:37:43.000Z", lat: 24.17, lon: 121.83, depth: 22.7, ml: 4.4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115075", source: "CWA", time: "2026-11-01T08:20:07.000Z", lat: 24.89, lon: 122.11, depth: 119.5, ml: 5.6, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000tunq", source: "USGS", time: "2026-11-01T08:20:07.000Z", lat: 24.8987, lon: 122.075, depth: 123.592, ml: 4.9, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000tutf", source: "USGS", time: "2026-11-02T02:23:08.000Z", lat: 24.2782, lon: 122.2017, depth: 59.124, ml: 4.1, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0016-001:115000:2026-11-03T06:11:56", source: "CWA", time: "2026-11-03T06:11:56.000Z", lat: 23.19, lon: 121.35, depth: 15.3, ml: 3.7, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000tva4", source: "USGS", time: "2026-11-03T15:22:04.000Z", lat: 24.4281, lon: 121.8693, depth: 12.86, ml: 4.3, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115076", source: "CWA", time: "2026-11-03T15:22:05.000Z", lat: 24.44, lon: 121.84, depth: 15.2, ml: 4.5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000twdk", source: "USGS", time: "2026-11-06T00:37:40.000Z", lat: 22.662, lon: 121.1634, depth: 10.0, ml: 4.2, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115077", source: "CWA", time: "2026-11-06T00:37:41.000Z", lat: 22.69, lon: 121.05, depth: 7.9, ml: 4.4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115078", source: "CWA", time: "2026-11-06T04:01:13.000Z", lat: 24.01, lon: 121.63, depth: 23.0, ml: 4.0, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115079", source: "CWA", time: "2026-11-09T04:21:57.000Z", lat: 23.59, lon: 120.72, depth: 11.0, ml: 4.2, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115080", source: "CWA", time: "2026-11-15T23:47:07.000Z", lat: 23.02, lon: 120.14, depth: 14.0, ml: 4.0, fetched_at: "2026-11-20T17:42:54.000Z" },
];
