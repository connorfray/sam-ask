#!/usr/bin/env node
/**
 * Entry point. Starts the MCP server on stdio (stdin and stdout).
 * Nothing may be printed to stdout here, because stdout carries the protocol.
 * Log to stderr instead.
 *
 * Set RENEWAL_MATH_DATA to the path of another contracts JSON file to use
 * your own records in place of data/contracts.json.
 */
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { DEFAULT_DATA_PATH, loadContracts } from "./contracts.ts";
import { createServer } from "./server.ts";
import { makeContext } from "./tools.ts";

const dataPath = process.env.RENEWAL_MATH_DATA || DEFAULT_DATA_PATH;
const contracts = loadContracts(dataPath);
const ctx = makeContext(contracts);

void serveStdio(() => createServer(ctx));
console.error(`renewal-math MCP server running on stdio (${contracts.length} contracts loaded)`);
