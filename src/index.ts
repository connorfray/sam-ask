#!/usr/bin/env node
/**
 * Entry point. Starts the MCP server on stdio (stdin and stdout).
 * Nothing may be printed to stdout here, because stdout carries the protocol.
 * Log to stderr instead.
 *
 * Set SAM_ASK_DATA to the path of another contracts JSON file to use
 * your own records in place of data/contracts.json.
 *
 * Set SAM_ASK_APPS=1 to also offer the read-only tools that ask SAM Runway
 * and SAM Daybook on this computer. They are off unless you turn them on.
 */
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { appsConfigFromEnv } from "./apps.ts";
import { DEFAULT_DATA_PATH, loadContracts } from "./contracts.ts";
import { createServer } from "./server.ts";
import { makeContext } from "./tools.ts";

const dataPath = process.env.SAM_ASK_DATA || DEFAULT_DATA_PATH;
const contracts = loadContracts(dataPath);
const ctx = makeContext(contracts);

const apps = process.env.SAM_ASK_APPS === "1" ? appsConfigFromEnv() : undefined;

void serveStdio(() => createServer(ctx, { apps }));
console.error(`SAM Ask MCP server running on stdio (${contracts.length} contracts loaded, app tools ${apps ? "on" : "off"})`);
