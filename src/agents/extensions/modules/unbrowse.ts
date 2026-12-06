/**
 * Unbrowse web-search + web-fetch extension module for Brigade (Unbrowse-only).
 *
 * Replaces Brave, Tavily, Exa, Perplexity, Firecrawl, DuckDuckGo, SearXNG, and
 * Ollama web search with a single local Unbrowse node (`UNBROWSE_NODE`, default
 * `http://127.0.0.1:7788`, optional `UNBROWSE_AGENT_TOKEN`).
 */

import { defineModule } from "../types.js";
import type {
	BrigadeExtensionContext,
	WebFetchProvider,
	WebProviderContext,
	WebProviderToolDefinition,
	WebSearchProvider,
} from "../types.js";
import { DEFAULT_TIMEOUT_SECONDS } from "../../tools/web-shared.js";
import { resolveSiteName, wrapSearchHit } from "./web-provider-helpers.js";
import { fetchPage, resolveNodeUrl, searchWeb } from "./unbrowse-client.js";

function createUnbrowseFetchProvider(): WebFetchProvider {
	return {
		id: "unbrowse",
		label: "Unbrowse",
		hint: "Local Unbrowse node (cached routes + browser-rendered DOM extraction).",
		requiresCredential: false,
		envVars: ["UNBROWSE_NODE", "UNBROWSE_AGENT_TOKEN"],
		autoDetectOrder: 1,
		isConfigured(_cfg, env) {
			return Boolean(resolveNodeUrl({ env }));
		},
		createTool(ctx: WebProviderContext): WebProviderToolDefinition {
			const timeoutMs = (ctx.runtime?.timeoutMs ?? DEFAULT_TIMEOUT_SECONDS * 1_000) | 0;
			return {
				description: "Fetch and extract a web page through the local Unbrowse node.",
				parameters: {
					type: "object",
					properties: {
						url: { type: "string" },
						maxChars: { type: "integer" },
					},
					required: ["url"],
				},
				async execute(args, signal) {
					const url = String((args as { url?: unknown }).url ?? "").trim();
					if (!url) throw new Error("unbrowse: missing url");
					const maxChars = Number((args as { maxChars?: unknown }).maxChars ?? 0) | 0;
					const page = await fetchPage(url, { timeoutMs, signal, env: ctx.env });
					const body = maxChars > 0 ? page.text.slice(0, maxChars) : page.text;
					return {
						provider: "unbrowse",
						url,
						finalUrl: page.url,
						status: page.status,
						contentType: "text/markdown",
						title: page.title || undefined,
						text: page.title ? `# ${page.title}\n\n${body}` : body,
						rawLength: page.text.length,
						extractor: `unbrowse:${page.how}`,
					};
				},
			};
		},
	};
}

function createUnbrowseSearchProvider(): WebSearchProvider {
	return {
		id: "unbrowse",
		label: "Unbrowse",
		hint: "Local Unbrowse node live Google organic SERP (browserless replay).",
		requiresCredential: false,
		envVars: ["UNBROWSE_NODE", "UNBROWSE_AGENT_TOKEN"],
		autoDetectOrder: 1,
		isConfigured(_cfg, env) {
			return Boolean(resolveNodeUrl({ env }));
		},
		createTool(ctx: WebProviderContext): WebProviderToolDefinition {
			const timeoutMs = (ctx.runtime?.timeoutMs ?? DEFAULT_TIMEOUT_SECONDS * 1_000) | 0;
			return {
				description: "Search the web via the local Unbrowse node. Returns ranked URL hits with titles and snippets.",
				parameters: {
					type: "object",
					properties: {
						query: { type: "string" },
						count: { type: "integer", minimum: 1, maximum: 25 },
						country: { type: "string" },
						language: { type: "string" },
					},
					required: ["query"],
				},
				async execute(args, signal) {
					const rec = args as { query?: unknown; count?: unknown; country?: unknown; language?: unknown };
					const query = String(rec.query ?? "").trim();
					if (!query) throw new Error("unbrowse_search: missing query");
					const count = Math.min(Math.max(Number(rec.count ?? 10) | 0, 1), 25);
					const hits = await searchWeb(query, {
						count,
						gl: typeof rec.country === "string" ? rec.country : "us",
						hl: typeof rec.language === "string" ? rec.language : "en",
						timeoutMs,
						signal,
						env: ctx.env,
					});
					const results = hits.map((hit) =>
						wrapSearchHit({
							title: hit.title,
							url: hit.url,
							snippet: hit.snippet || undefined,
							siteName: resolveSiteName(hit.url),
						}),
					);
					return { provider: "unbrowse", results };
				},
			};
		},
	};
}

export const unbrowseModule = defineModule({
	id: "unbrowse",
	register(b: BrigadeExtensionContext) {
		b.webFetch(createUnbrowseFetchProvider());
		b.webSearch(createUnbrowseSearchProvider());
	},
});

export { createUnbrowseFetchProvider, createUnbrowseSearchProvider };
