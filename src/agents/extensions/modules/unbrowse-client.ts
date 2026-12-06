/**
 * Zero-dependency mutual-auth Unbrowse client for Brigade (Unbrowse-only).
 *
 * Talks directly to a local Unbrowse node (`UNBROWSE_NODE` / `UNBROWSE_URL`,
 * default `http://127.0.0.1:7788`) using `/v1/node/proof`, `unbrowse/request/v2`
 * HMAC-SHA256 signing, and `unbrowse/reply/v1` constant-time reply verification.
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
	proveUnbrowseNode,
	signUnbrowseRequest,
	verifyUnbrowseReply,
} from "./unbrowse-sign.js";

export const DEFAULT_NODE_URL = "http://127.0.0.1:7788";
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_UNAVAILABLE_RETRIES = 3;

const GOOGLE_ORGANIC_GOAL =
	"Google organic search results for a keyword (titles, urls, snippets, people also ask)";
const PAGE_CONTENT_GOAL = "Read page title, text content, headings, and links";

const CHALLENGE_TITLES = [
	"just a moment",
	"attention required",
	"verify you are human",
	"are you a robot",
	"access denied",
	"security check",
];
const NOISE_TEXT =
	/^(read more|privacy policy|terms|about|settings|help|feedback|sign in|more results from |next|previous|images|videos|news|shopping|maps|books|flights|finance)$/i;
const CRUMB_RE = /(https?:\/\/[^\s›]+(?:\s*›\s*[^\s›]+)*)/i;
const REDDIT_CARD_RE = /^(.*?)\s+Reddit\s*·\s*(r\/[A-Za-z0-9_]+)/i;
const PREFERRED_KEYS = ["organic_results", "organic", "search_results", "results", "items", "links"];
const SKIP_KEYS = new Set(["people_also_ask", "related_questions", "ads", "ad_results", "knowledge_graph", "state"]);

const DOM_EXTRACT_JS =
	'JSON.stringify({title:document.title||"",url:location.href,' +
	'description:(document.querySelector("meta[name=\\"description\\"]")||{}).content||"",' +
	'text:(document.body?document.body.innerText:"").slice(0,50000)})';

export interface UnbrowseOptions {
	nodeUrl?: string;
	agentToken?: string;
	timeoutMs?: number;
	signal?: AbortSignal;
	env?: NodeJS.ProcessEnv;
}

export interface SearchHit {
	title: string;
	url: string;
	snippet: string;
	domain: string;
	position: number;
}

export interface FetchedPageResult {
	url: string;
	title: string;
	description: string;
	text: string;
	how: string;
	status: number;
}

export function resolveNodeUrl(opts?: { nodeUrl?: string; env?: NodeJS.ProcessEnv }): string {
	const e = opts?.env ?? process.env;
	const raw = (opts?.nodeUrl || e.UNBROWSE_NODE || e.UNBROWSE_URL || DEFAULT_NODE_URL).trim();
	return new URL(raw).origin;
}

export function resolveAgentToken(opts?: { agentToken?: string; env?: NodeJS.ProcessEnv }): string {
	const e = opts?.env ?? process.env;
	const direct = (opts?.agentToken || e.UNBROWSE_AGENT_TOKEN || "").trim();
	if (direct && direct !== "your_agent_token_here") return direct;
	const macBin = "/Applications/Unbrowse.app/Contents/MacOS/unbrowse-node";
	if (existsSync(macBin)) {
		try {
			const out = execFileSync(macBin, ["agent", "token"], { encoding: "utf8", timeout: 5000 }).trim();
			if (out) return out.split(/\r?\n/).pop()?.trim() || "";
		} catch {
			// fall through
		}
	}
	return "";
}

function isGoogleHost(host: string): boolean {
	const h = host.toLowerCase();
	return h === "google.com" || h.endsWith(".google.com");
}

function normalizeDomain(url: string): string {
	try {
		const h = new URL(url).hostname.toLowerCase();
		return h.startsWith("www.") ? h.slice(4) : h;
	} catch {
		return "";
	}
}

function collapseDoubled(text: string): string {
	const cleaned = text.replace(/\s+/g, " ").trim();
	const words = cleaned.split(" ");
	if (words.length >= 2 && words.length % 2 === 0) {
		const half = words.length / 2;
		if (words.slice(0, half).join(" ").toLowerCase() === words.slice(half).join(" ").toLowerCase()) {
			return words.slice(0, half).join(" ");
		}
	}
	return cleaned;
}

function parseDomLink(text: string): { title: string; url: string } | null {
	const trimmed = text.replace(/\s+/g, " ").trim();
	if (!trimmed || NOISE_TEXT.test(trimmed)) return null;
	const m = CRUMB_RE.exec(trimmed);
	if (m) {
		const before = trimmed.slice(0, m.index).trim();
		const parts = m[1].split(/\s*›\s*/).map((s) => s.trim()).filter(Boolean);
		const basePart = parts[0].replace(/(\.\.\.|…)$/, "");
		try {
			const u = new URL(basePart);
			if ((u.protocol === "http:" || u.protocol === "https:") && !isGoogleHost(u.hostname)) {
				const segs = parts.slice(1).filter((s) => s && !s.includes("...") && !s.includes("…"));
				const prefix = u.pathname.replace(/\/+$/, "");
				const path = segs.length ? `${prefix}/${segs.map((s) => encodeURIComponent(s)).join("/")}` : u.pathname || "/";
				return { title: collapseDoubled(before || u.hostname), url: `${u.origin}${path}` };
			}
		} catch {
			return null;
		}
		return null;
	}
	const rm = REDDIT_CARD_RE.exec(trimmed);
	if (rm) return { title: collapseDoubled(rm[1] || rm[2]), url: `https://www.reddit.com/${rm[2]}` };
	return null;
}

export function extractOrganicResults(data: unknown): SearchHit[] {
	const out: SearchHit[] = [];
	const fromList = (items: unknown[]): SearchHit[] => {
		const rows: SearchHit[] = [];
		for (const item of items) {
			if (!item || typeof item !== "object") continue;
			const rec = item as Record<string, unknown>;
			const rt = typeof rec.title === "string" ? rec.title.trim() : "";
			const rx = typeof rec.text === "string" ? rec.text.trim() : "";
			const ru =
				(typeof rec.url === "string" && rec.url) ||
				(typeof rec.link === "string" && rec.link) ||
				(typeof rec.href === "string" && rec.href) ||
				"";
			const sn =
				(typeof rec.description === "string" && rec.description) ||
				(typeof rec.snippet === "string" && rec.snippet) ||
				(typeof rec.summary === "string" && rec.summary) ||
				"";
			let url = ru;
			let title = rt;
			if (url) {
				try {
					const u = new URL(url);
					if (isGoogleHost(u.hostname)) {
						if (u.pathname === "/url") {
							const tgt = u.searchParams.get("q") || u.searchParams.get("url") || "";
							if (/^https?:\/\//i.test(tgt)) url = tgt;
							else {
								const p = parseDomLink(rx || rt);
								if (!p) continue;
								title = rt || p.title;
								url = p.url;
							}
						} else if (u.pathname === "/goto") {
							const p = parseDomLink(rx || rt);
							if (!p) continue;
							title = rt || p.title;
							url = p.url;
						} else continue;
					}
				} catch {
					continue;
				}
			}
			if (!title && rx) {
				if (NOISE_TEXT.test(rx)) continue;
				const p = parseDomLink(rx);
				title = p ? p.title : collapseDoubled(rx);
			}
			if (!title || !/^https?:\/\//i.test(url)) continue;
			rows.push({ title, url, snippet: sn, domain: normalizeDomain(url), position: rows.length + 1 });
		}
		return rows;
	};
	const walk = (node: unknown, key: string, depth: number): void => {
		if (depth > 8 || node == null || SKIP_KEYS.has(key)) return;
		if (Array.isArray(node)) {
			const r = fromList(node);
			if (r.length) out.push(...r);
			else for (const ch of node) walk(ch, key, depth + 1);
			return;
		}
		if (typeof node !== "object") return;
		const rec = node as Record<string, unknown>;
		for (const pref of PREFERRED_KEYS) {
			if (pref in rec) {
				const b = out.length;
				walk(rec[pref], pref, depth + 1);
				if (out.length > b) return;
			}
		}
		for (const [k, v] of Object.entries(rec)) {
			if (!PREFERRED_KEYS.includes(k)) {
				const b = out.length;
				walk(v, k, depth + 1);
				if (out.length > b) return;
			}
		}
	};
	walk(data, "", 0);
	const seen = new Set<string>();
	const uniq: SearchHit[] = [];
	for (const r of out) {
		const k = r.url.replace(/\/+$/, "").toLowerCase();
		if (seen.has(k)) continue;
		seen.add(k);
		uniq.push({ ...r, position: uniq.length + 1 });
	}
	return uniq;
}

function unwrapEvalJson(raw: unknown): Record<string, unknown> {
	let cur = raw;
	for (let i = 0; i < 3; i++) {
		if (cur && typeof cur === "object" && !Array.isArray(cur)) return cur as Record<string, unknown>;
		if (typeof cur === "string") {
			const s = cur.trim();
			if (!s) return {};
			try {
				cur = JSON.parse(s);
				continue;
			} catch {
				return { text: s };
			}
		}
		break;
	}
	return {};
}

async function postNode(
	origin: string,
	token: string,
	path: string,
	payload: Record<string, unknown>,
	timeoutMs: number,
	outerSignal?: AbortSignal,
): Promise<Record<string, unknown>> {
	if (token) {
		await proveUnbrowseNode(token, origin, fetch, Math.min(timeoutMs, 15_000));
	}
	const url = `${origin}${path}`;
	const rawBody = JSON.stringify(payload);
	const { headers: sigHeaders, nonce } = signUnbrowseRequest(token, url, rawBody);
	const tSig = typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined;
	const signal = outerSignal && tSig && typeof AbortSignal?.any === "function"
		? AbortSignal.any([outerSignal, tSig])
		: outerSignal ?? tSig;
	const res = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...sigHeaders },
		body: rawBody,
		redirect: "manual",
		signal,
	});
	const text = await res.text();
	if (token && nonce && !verifyUnbrowseReply(token, res.status, res.headers, text, nonce)) {
		throw new Error("Unbrowse node reply signature verification failed");
	}
	const parsed = JSON.parse(text) as Record<string, unknown>;
	if (!res.ok) {
		const err = new Error(`Unbrowse node error (${String(parsed.code || res.status)}): ${String(parsed.message || parsed.error || res.statusText)}`);
		(err as { code?: string }).code = String(parsed.code || "");
		throw err;
	}
	return parsed;
}

export async function browseCommand(
	args: string[],
	opts: UnbrowseOptions & { site?: string; goal?: string } = {},
): Promise<{ output: string; needs_owner?: boolean }> {
	const origin = resolveNodeUrl(opts);
	const token = resolveAgentToken(opts);
	const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const payload: Record<string, unknown> = { do: args };
	if (opts.site) payload.site = opts.site;
	if (opts.goal) payload.goal = opts.goal;
	payload.timeout = Math.max(5, Math.floor(timeoutMs / 1000));
	const reply = await postNode(origin, token, "/v1/browse", payload, timeoutMs, opts.signal);
	return {
		output: String(reply.output ?? ""),
		needs_owner: Boolean(reply.needs_owner),
	};
}

export async function searchWeb(
	query: string,
	opts: UnbrowseOptions & { count?: number; gl?: string; hl?: string } = {},
): Promise<SearchHit[]> {
	const origin = resolveNodeUrl(opts);
	const token = resolveAgentToken(opts);
	const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const count = Math.min(Math.max(opts.count ?? 10, 1), 25);
	const gl = (opts.gl || "us").toLowerCase();
	const hl = (opts.hl || "en").toLowerCase();
	const targetUrl = `https://www.google.com/search?q=${encodeURIComponent(query.trim())}&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}&num=${Math.max(count, 10)}`;

	let lastErr: unknown;
	for (let attempt = 0; attempt < MAX_UNAVAILABLE_RETRIES; attempt++) {
		try {
			const reply = await postNode(
				origin,
				token,
				"/v1/do",
				{ goal: GOOGLE_ORGANIC_GOAL, url: targetUrl, fields: ["*"], wait_ms: Math.min(timeoutMs, 180_000) },
				timeoutMs,
				opts.signal,
			);
			const inner = reply.result as Record<string, unknown> | undefined;
			if (!inner || inner.ok === false) {
				throw new Error(String(inner?.error || reply.error || "empty Unbrowse response"));
			}
			const data = inner.data;
			if (data && typeof data === "object" && typeof (data as Record<string, unknown>).title === "string") {
				const t = String((data as Record<string, unknown>).title).toLowerCase();
				if (CHALLENGE_TITLES.some((c) => t.includes(c))) {
					throw new Error(`Challenge page returned for ${targetUrl}`);
				}
			}
			return extractOrganicResults(data).slice(0, count);
		} catch (err) {
			lastErr = err;
			const code = String((err as { code?: string })?.code || "").toLowerCase();
			if (code === "unavailable" && attempt + 1 < MAX_UNAVAILABLE_RETRIES) {
				await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
				continue;
			}
			throw err;
		}
	}
	throw lastErr;
}

export async function fetchPage(url: string, opts: UnbrowseOptions = {}): Promise<FetchedPageResult> {
	const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
	const origin = resolveNodeUrl(opts);
	const token = resolveAgentToken(opts);
	const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const host = new URL(target).hostname;

	try {
		const cached = await postNode(
			origin,
			token,
			"/v1/do",
			{ goal: PAGE_CONTENT_GOAL, url: target, fields: ["*"], browser: "never" },
			Math.min(timeoutMs, 20_000),
			opts.signal,
		);
		const inner = cached.result as Record<string, unknown> | undefined;
		const data = inner?.data as Record<string, unknown> | undefined;
		if (inner?.ok && data && (data.text || data.title)) {
			const title = String(data.title || "").trim();
			if (!CHALLENGE_TITLES.some((c) => title.toLowerCase().includes(c))) {
				return {
					url: String(data.url || target),
					title,
					description: String(data.description || "").trim(),
					text: String(data.text || "").trim(),
					how: String(cached.how || "called"),
					status: 200,
				};
			}
		}
	} catch {
		// fall back to browse open + eval
	}

	const openR = await browseCommand(["open", target], { ...opts, site: host, goal: PAGE_CONTENT_GOAL, timeoutMs: Math.min(timeoutMs, 45_000) });
	if (openR.needs_owner) {
		throw new Error(`Page requires owner interaction: ${openR.output.slice(0, 160)}`);
	}
	const ev = await browseCommand(["eval", DOM_EXTRACT_JS], { ...opts, site: host, timeoutMs: Math.min(timeoutMs, 30_000) });
	const parsed = unwrapEvalJson(ev.output);
	const title = String(parsed.title || "").trim();
	if (CHALLENGE_TITLES.some((c) => title.toLowerCase().includes(c))) {
		throw new Error(`Challenge page returned for ${target}: ${title}`);
	}
	return {
		url: String(parsed.url || target),
		title,
		description: String(parsed.description || "").trim(),
		text: String(parsed.text || "").trim(),
		how: "browse",
		status: 200,
	};
}
