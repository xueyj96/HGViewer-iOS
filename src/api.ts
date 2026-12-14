import { invoke } from "@tauri-apps/api/core";
import type {
  Author, AuthorProfile, CommentPage, Detail, Paged, PlayInfo, Post, RankItem, User, VideoCard,
} from "./types";

/* ── 运行环境 ───────────────────────────────────────────── */

/** 应用版本（构建时由 vite.config.ts 从 package.json 注入） */
export const APP_VERSION = __APP_VERSION__;

const ua = navigator.userAgent;
export const isAndroid = /Android/i.test(ua);
export const isIos = import.meta.env.TAURI_ENV_PLATFORM === "ios" || /iPhone|iPad|iPod/i.test(ua);
export const APP_NAME = isIos ? "HGViewer" : "HGhub";
export const isMacos = !isIos && /Macintosh|Mac OS X/i.test(ua);
export const platform = isIos ? "ios" : isAndroid ? "android" : isMacos ? "macos" : "windows";
export const isMobile = isIos || isAndroid;
export const platformLabel = { ios: "iOS", android: "Android", macos: "macOS", windows: "Windows" }[platform];

/** 自定义协议地址随平台不同（见 tauri `register_asynchronous_uri_scheme_protocol` 文档）：
 *  Windows / Android → `http://<scheme>.localhost`
 *  macOS / iOS / Linux → `<scheme>://localhost`
 *  Rust 侧 `src-tauri/src/lib.rs` 里改写 m3u8 用的 scheme 必须与此一致。 */
export const LOCAL = (isMacos || isIos) ? "hg://localhost" : "http://hg.localhost";

/** src 是否已是本地协议地址（避免在详情页把代理地址再包一层） */
export const isLocalMedia = (src: string) => src.startsWith(`${LOCAL}/`);

/** 封面：经本地协议解密（站点封面是 AES 密文）。 */
export const cover = (url?: string, _w = 480) =>
  url ? `${LOCAL}/img?u=${encodeURIComponent(url)}` : "";

/** 播放列表：经本地协议改写分片地址，规避 CORS 与防盗链。 */
export const playlist = (url: string) => `${LOCAL}/hls?u=${encodeURIComponent(url)}`;

/* ── 调用封装 ───────────────────────────────────────────── */

/** 写一行到应用数据目录 debug.log（用户反馈「打不开」时要的就是它） */
export const logLine = (msg: string) => invoke("debug_log", { msg }).catch(() => {});

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return (await invoke(cmd, args)) as T;
  } catch (e) {
    const msg = typeof e === "string" ? e : "请求失败，请检查网络";
    const status = /^HTTP (\d{3})\b/i.exec(msg)?.[1];
    if (status) {
      logLine(`[api] ${cmd} → HTTP ${status}`);
      throw new Error(status.startsWith("5") ? "服务暂时不可用，请稍后重试" : "请求未成功，请稍后重试");
    }
    if (/doctype|<[/!?a-z][^>]*(?:>|$)/i.test(msg)) {
      logLine(`[api] ${cmd} → 服务响应格式异常`);
      throw new Error("服务返回的数据格式异常，请稍后重试");
    }
    const connectionMessage = /\btunnel\b|proxy (?:connect|error|authentication)|代理连接/i.test(msg)
      ? "VPN 或代理连接失败"
      : /timed out|\btimeout\b|请求超时/i.test(msg)
        ? "连接超时"
        : /error sending request|tls handshake|dns (?:解析|error)|connection (?:refused|reset)|network is unreachable|无法连接当前线路/i.test(msg)
          ? "网络连接失败"
          : undefined;
    if (connectionMessage) {
      logLine(`[api] ${cmd} → ${connectionMessage}`);
      throw new Error(connectionMessage);
    }
    logLine(`[api] ${cmd} → ${msg}`);
    throw new Error(msg.length > 140 ? `${msg.slice(0, 140)}…` : msg);
  }
}

/* ── 接口 ───────────────────────────────────────────────── */

export type OfflineEpisode = { id: number; ep: number; title: string; bytes: number; mp4: boolean; media_file?: string };
export type RecentPlayback = { key: number; id: number; ep: number; title: string; bytes: number; needs_fill?: boolean };
export type OfflineJob = {
  id: number; title: string; cover?: string | null; ep: number; done: number; total: number; message: string;
  transfer_done?: number; transfer_total?: number; bytes_per_second?: number | null; episode_eta_seconds?: number | null;
  network_bytes_per_second?: number | null;
  finalizing?: boolean;
  running: boolean; queued: boolean; paused: boolean; stopping: boolean; watch_key?: number | null; needs_fill?: boolean;
};
export type DownloadSettings = { limit: number; segments: number; allow_background: boolean; background_supported: boolean };
export type DownloadBackground = "disabled" | "unsupported" | "idle" | "waiting" | "running" | "unavailable" | "expired";
export type OfflineShow = { episodes: number[]; cover: boolean; author?: Pick<Author, "id" | "name"> };
export type OfflineState = {
  items: OfflineEpisode[]; bytes: number; shows: Record<number, OfflineShow>;
  recent: RecentPlayback[];
  jobs: OfflineJob[];
  last?: OfflineJob | null;
  background?: DownloadBackground;
};

export const watchedPlaylist = (key: number, url: string) =>
  `${LOCAL}/watch/${key}/hls?u=${encodeURIComponent(url)}`;

export const offlineCover = (id: number) => `${LOCAL}/offline/${id}/cover`;

export function offlineMedia(item: OfflineEpisode) {
  return `${LOCAL}/offline/${item.id}/${item.ep}/${item.mp4 ? "video.mp4" : "index.m3u8"}`;
}

export const api = {
  boot: () =>
    call<{
      user: User | null;
      logged_in: boolean;
      base: string;
      strict_security?: boolean;
      cli_relaxed?: boolean;
    }>("app_boot"),
  securitySet: (strict: boolean) => call<boolean>("security_set", { strict }),
  login: (username: string, password: string) =>
    call<{ user: User }>("api_login", { username, password }),
  register: (username: string, password: string, email = "") =>
    call<{ user: User }>("api_register", { username, password, email }),
  logout: () => call<{ ok: boolean }>("api_logout"),
  me: () => call<User>("api_me"),

  feed: (page = 1, size = 20) => call<Paged<VideoCard>>("api_feed", { page, size }),
  category: (cate: string, page = 1, size = 20, sort: "new" | "popular" = "new") =>
    call<Paged<VideoCard>>("api_category", { cate, page, size, sort }),
  rank: (kind: "hot" | "recommend" | "potential") =>
    call<{ type: string; items: RankItem[] }>("api_rank", { kind }),
  search: (q: string, page = 1, size = 20) =>
    call<{ items: VideoCard[]; pagination: Paged<VideoCard>["pagination"]; keyword: string }>(
      "api_search", { q, page, size },
    ),
  posts: (page = 1, size = 20) => call<Paged<Post>>("api_posts", { page, size }),
  post: (id: number) => call<Post & { content?: string; video_url?: string }>("api_post", { id }),

  video: (id: number) => call<Detail>("api_video", { id }),
  author: (id: number) => call<AuthorProfile>("api_author", { id }),
  authorVideos: (id: number, page = 1, size = 20) => call<Paged<VideoCard>>("api_author_videos", { id, page, size }),
  play: (id: number, ep: number) => call<PlayInfo>("api_play", { id, ep }),

  comments: (id: number, ep: number, page = 1, size = 20) =>
    call<CommentPage>("api_comments", { id, ep, page, size }),
  commentSend: (id: number, ep: number, text: string, replyId?: number) =>
    call<unknown>("api_comment_send", { id, ep, text, replyId: replyId ?? null }),

  watchBegin: (id: number, ep: number, url: string) => call<number | null>("watch_begin", { id, ep, url }),
  watchDetails: (key: number, title: string, episodes: number[], cover?: string, author?: Pick<Author, "id" | "name">) => call<void>("watch_details", { key, title, episodes, cover: cover ?? null, author: author ? { id: author.id, name: author.name } : null }),
  watchSave: (key: number, fill = false) => call<void>("watch_save", { key, fill }),
  watchDiscard: (key: number) => call<void>("watch_discard", { key }),
  offlineRefreshShow: (id: number) => call<void>("offline_refresh_show", { id }),
  offlineShow: (id: number) => call<OfflineShow | null>("offline_show", { id }),
  offlineEpisode: (id: number, ep: number) => call<OfflineEpisode | null>("offline_episode", { id, ep }),
  offlineStatus: () => call<OfflineState>("offline_status"),
  offlineStart: (id: number, ep?: number, title?: string) => call<void>("offline_start", { id, ep: ep ?? null, title: title ?? null }),
  offlineStop: (id: number) => call<void>("offline_stop", { id }),
  offlinePause: (id: number) => call<void>("offline_pause", { id }),
  offlineCancel: (id: number) => call<void>("offline_cancel", { id }),
  offlineResume: (id: number) => call<void>("offline_resume", { id }),
  offlineBackgroundStart: () => call<void>("offline_background_start"),
  offlineDownloadSettings: (changes?: Partial<Omit<DownloadSettings, "background_supported">>) =>
    call<DownloadSettings>("offline_download_settings", {
      limit: changes?.limit ?? null, segments: changes?.segments ?? null, allowBackground: changes?.allow_background ?? null,
    }),
  offlineDelete: (id: number, ep?: number) => call<void>("offline_delete", { id, ep: ep ?? null }),
  clearCache: () => invoke<void>("cache_clear"),
  netDiag: () => invoke<Record<string, unknown>>("net_diag"),
  postLike: (id: number, on: boolean) => invoke<unknown>("api_post_like", { id, on }),
  postCollect: (id: number, on: boolean) => invoke<unknown>("api_post_collect", { id, on }),
  postComments: (id: number, page: number, size: number) => call<CommentPage>("api_post_comments", { id, page, size }),
  like: (id: number, ep: number, on: boolean) => call<unknown>("api_like", { id, ep, on }),
  collect: (id: number, on: boolean) => call<unknown>("api_collect", { id, on }),
  follow: (uid: number, on: boolean) => call<unknown>("api_follow", { uid, on }),

  /* 线路（数据源）：固定线路写死在 Rust 侧，镜像线路按需从地址发布页拉取 */
  lineState: () => call<LineState>("line_state"),
  lineSet: (url: string) => call<string>("line_set", { url }),
  lineMirrors: () => call<LineMirrors>("line_mirrors"),
  lineProbe: (urls: string[]) => call<LineProbe[]>("line_probe", { urls }),

  /* 更新检查：对比 GitHub Release 的 tag */
  checkUpdate: () => call<UpdateInfo>("check_update"),
  openUrl: (url: string) => call<void>("open_url", { url }),
};

/* ── 更新检查 ───────────────────────────────────────────── */

export type UpdateInfo = {
  current: string;
  latest: string;
  tag?: string;
  has_update: boolean;
  url: string;
  name?: string;
  published_at?: string;
  notes?: string;
};

/* ── 线路（数据源） ─────────────────────────────────────── */

export type LineItem = { name?: string; url: string; host?: string; supports_login?: boolean };
export type LineState = { base: string; default: string; fixed: LineItem[] };
export type LineMirrors = { source: string; script?: string; items: LineItem[] };
export type LineProbe = { url: string; ok: boolean; status?: number; ms: number; error?: string };

/** `https://a.b/c` → `a.b`（线路展示用） */
export const hostOf = (url: string) => {
  try { return new URL(url).host; } catch { return url.replace(/^https?:\/\//, "").replace(/\/.*$/, ""); }
};

/* ── 自检：验证 webview → 本地协议 → 上游 的取流链路 ───────── */
export async function selfTest(): Promise<string> {
  const steps: string[] = [];
  try {
    const info = await api.play(117, 3);
    steps.push(`play:${info?.video_url ? "ok" : "empty"}`);
    if (!info?.video_url) return steps.join(" | ");
    const hlsUrl = `${LOCAL}/hls?u=${encodeURIComponent(info.video_url)}`;
    const r1 = await fetch(hlsUrl);
    const txt = await r1.text();
    steps.push(`hls:${r1.status}/${txt.length}/${txt.startsWith("#EXTM3U") ? "m3u8" : "bad"}`);
    const keyLine = txt.split("\n").find((l) => l.startsWith("#EXT-X-KEY"));
    if (keyLine) {
      const m = keyLine.match(/URI="([^"]+)"/);
      if (m) {
        const rustUrl = m[1];
        // A/B：用 JS 重新编码同一条上游地址
        const inner = decodeURIComponent(rustUrl.split("?u=")[1] || "");
        try {
          const rk = await fetch(rustUrl);
          const bk = await rk.arrayBuffer();
          steps.push(`keyRust:${rk.status}/${bk.byteLength}`);
        } catch (e) { steps.push(`keyRust:throw:${(e as Error).message.slice(0, 30)}`); }
        try {
          const rk2 = await fetch(`${LOCAL}/seg?u=${encodeURIComponent(inner)}`);
          const bk2 = await rk2.arrayBuffer();
          steps.push(`keyJs:${rk2.status}/${bk2.byteLength}`);
        } catch (e) { steps.push(`keyJs:throw:${(e as Error).message.slice(0, 30)}`); }
      }
    }
    const segLine = txt.split("\n").find((l) => l && !l.startsWith("#") && l.includes("/seg?u="));
    if (segLine) {
      try {
        const r2 = await fetch(segLine.trim());
        const buf = await r2.arrayBuffer();
        steps.push(`seg:${r2.status}/${buf.byteLength}`);
      } catch (e) { steps.push(`seg:throw:${(e as Error).message.slice(0, 40)}`); }
    } else steps.push("seg:no-line");
  } catch (e) {
    steps.push(`err:${(e as Error).message.slice(0, 60)}`);
  }
  return steps.join(" | ");
}

/* ── 格式化 ─────────────────────────────────────────────── */

export const fmt = (n: number | undefined) => {
  const v = Number(n) || 0;
  if (v >= 100_000_000) return `${(v / 100_000_000).toFixed(1).replace(/\.0$/, "")}亿`;
  if (v >= 10_000) return `${(v / 10_000).toFixed(1).replace(/\.0$/, "")}万`;
  return String(v);
};

export const fmtTime = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const ss = Math.floor(s % 60);
  return `${m}:${ss.toString().padStart(2, "0")}`;
};

export const dur = (s?: number | string) => {
  const n = Number(s) || 0;
  if (n <= 0) return "";
  const m = Math.floor(n / 60);
  const ss = n % 60;
  return `${m}:${String(ss).padStart(2, "0")}`;
};

/** 非 m3u8 媒体（mp4 等）走 /seg 原样透传 */
export function directMedia(url: string): string {
  return `${LOCAL}/seg?u=${encodeURIComponent(url)}`;
}

/** 按扩展名选择代理方式：m3u8 → 播放列表改写；其它 → 原样透传 */
export function mediaUrl(url: string): string {
  return /\.m3u8(\?|$)/i.test(url) ? playlist(url) : directMedia(url);
}
