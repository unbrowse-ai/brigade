#!/usr/bin/env bun
/**
 * Standing contract: live E2E verification of brigade's Unbrowse search, fetch,
 * and browse client against local unbrowse-node (http://127.0.0.1:7788).
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { keccak256Hex } from '../../src/agents/extensions/modules/unbrowse-sign';
import {
  extractOrganicResults,
  fetchPage,
  searchWeb,
} from '../../src/agents/extensions/modules/unbrowse-client';

function resolveToken(): string {
  const fromEnv = (process.env.UNBROWSE_AGENT_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  const bin = '/Applications/Unbrowse.app/Contents/MacOS/unbrowse-node';
  if (existsSync(bin)) {
    return execFileSync(bin, ['agent', 'token'], { encoding: 'utf8', timeout: 10000 }).trim();
  }
  return '';
}

async function main() {
  if (keccak256Hex(Buffer.from('')) !== 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470') {
    throw new Error('keccak256("") vector mismatch');
  }
  const unitRows = extractOrganicResults({
    links: [
      {
        text: 'Rust Programming Language Rust Programming Language https://www.rust-lang.org › en-US',
        url: 'https://www.google.com/goto?url=CAES_BRIGADE',
      },
    ],
  });
  if (unitRows.length !== 1 || unitRows[0].url !== 'https://www.rust-lang.org/en-US') {
    throw new Error(`breadcrumb decode failed: ${JSON.stringify(unitRows)}`);
  }

  process.env.UNBROWSE_NODE = process.env.UNBROWSE_NODE || 'http://127.0.0.1:7788';
  const tok = resolveToken();
  if (tok) process.env.UNBROWSE_AGENT_TOKEN = tok;

  const hits = await searchWeb('rust programming language', { count: 5, timeoutMs: 60_000 });
  if (hits.length < 2 || !hits.some((h) => h.url.includes('rust-lang.org'))) {
    throw new Error(`unexpected live searchWeb hits: ${JSON.stringify(hits)}`);
  }

  const page = await fetchPage('https://www.rust-lang.org', { timeoutMs: 60_000 });
  if (!page.title.toLowerCase().includes('rust') || page.text.length < 100) {
    throw new Error(`unexpected live fetchPage result: title=${page.title} len=${page.text.length}`);
  }

  console.log(
    `PASS: brigade Unbrowse live E2E verified (search_hits=${hits.length}, top_url=${JSON.stringify(hits[0].url)}, fetch_title=${JSON.stringify(page.title)}, fetch_chars=${page.text.length}, how=${page.how})`
  );
}

main().catch((err) => {
  console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
