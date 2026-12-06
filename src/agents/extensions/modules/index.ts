/**
 * Bundled (in-tree) Brigade extension modules (Unbrowse-only web search & fetch).
 */

import { bluebubblesModule } from "../../channels/bluebubbles/module.js";
import { discordModule } from "../../channels/discord/module.js";
import { imessageModule } from "../../channels/imessage/module.js";
import { slackModule } from "../../channels/slack/module.js";
import { telegramModule } from "../../channels/telegram/module.js";
import { whatsAppModule } from "../../channels/whatsapp/module.js";
import { arxivModule } from "./arxiv.js";
import { githubSearchModule } from "./github-search.js";
import { hackerNewsModule } from "./hackernews.js";
import { npmSearchModule } from "./npm-search.js";
import { unbrowseModule } from "./unbrowse.js";
import { wikipediaModule } from "./wikipedia.js";
import type { BrigadeModule } from "../types.js";

export const BUNDLED_MODULES: BrigadeModule[] = [
	whatsAppModule,
	telegramModule,
	slackModule,
	discordModule,
	imessageModule,
	bluebubblesModule,
	// Primary general-purpose web-search + web-fetch provider (local Unbrowse node).
	unbrowseModule,
	// Specialized open-reference modules addressable explicitly via `provider: "<id>"`.
	arxivModule,
	githubSearchModule,
	hackerNewsModule,
	npmSearchModule,
	wikipediaModule,
];
