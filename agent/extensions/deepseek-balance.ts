/**
 * DeepSeek Balance Status Extension
 *
 * Shows the DeepSeek account balance in the footer while a deepseek model
 * is active. The balance refreshes at session start, on model change, and
 * after each turn — throttled to one request per minute. Failures stay
 * silent: the status clears and pi keeps running.
 *
 * Requires a DeepSeek API key in ~/.pi/agent/auth.json (`deepseek.key`) or
 * in the DEEPSEEK_API_KEY environment variable.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	getAgentDir,
	type ExtensionAPI,
	type ExtensionContext,
	type Theme,
} from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "deepseek-balance";
const API_URL = "https://api.deepseek.com/user/balance";
const PROVIDER = "deepseek";
const PREFIX = "ds ";
const THROTTLE_MS = 60_000;
const FETCH_TIMEOUT_MS = 5_000;

interface BalanceInfo {
	currency?: unknown;
	total_balance?: unknown;
}

interface BalanceResponse {
	is_available?: unknown;
	balance_infos?: unknown;
}

let lastFetchedAt = 0;
let inFlight = false;

function readDeepseekKey(): string | undefined {
	try {
		const raw = readFileSync(join(getAgentDir(), "auth.json"), "utf8");
		const auth = JSON.parse(raw) as Record<string, unknown>;
		const entry = auth[PROVIDER];
		if (entry && typeof entry === "object") {
			const key = (entry as Record<string, unknown>).key;
			if (typeof key === "string" && key) return key;
		}
	} catch {
		// No or unreadable auth.json: fall back to the environment.
	}
	const envKey = process.env.DEEPSEEK_API_KEY;
	return envKey && envKey.length > 0 ? envKey : undefined;
}

function formatAmount(info: BalanceInfo): string | undefined {
	const { currency, total_balance: total } = info;
	if (typeof currency !== "string" || currency.length === 0) return undefined;
	const amount = typeof total === "string" || typeof total === "number" ? Number(total) : Number.NaN;
	if (!Number.isFinite(amount)) return undefined;
	try {
		return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
	} catch {
		return undefined;
	}
}

function formatBalance(payload: BalanceResponse, theme: Theme): string | undefined {
	const infos = Array.isArray(payload.balance_infos) ? payload.balance_infos : [];
	const parts: string[] = [];
	for (const info of infos) {
		if (!info || typeof info !== "object") continue;
		const formatted = formatAmount(info as BalanceInfo);
		if (formatted) parts.push(formatted);
	}
	if (parts.length === 0) return undefined;
	const text = parts.join(" ");
	return payload.is_available === false
		? theme.fg("warning", `${PREFIX}${text}`)
		: `${theme.fg("dim", PREFIX)}${text}`;
}

function render(ctx: ExtensionContext, text: string | undefined): void {
	if (!ctx.hasUI) return;
	try {
		ctx.ui.setStatus(STATUS_KEY, text);
	} catch {
		// The session may be shutting down; status updates are best-effort.
	}
}

async function fetchBalance(): Promise<BalanceResponse | undefined> {
	const key = readDeepseekKey();
	if (!key) return undefined;
	const response = await fetch(API_URL, {
		headers: { Authorization: `Bearer ${key}` },
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	});
	if (!response.ok) return undefined;
	const payload = (await response.json()) as BalanceResponse;
	return payload && typeof payload === "object" ? payload : undefined;
}

async function refresh(ctx: ExtensionContext): Promise<void> {
	if (!ctx.hasUI || ctx.model?.provider !== PROVIDER) return;
	if (inFlight || Date.now() - lastFetchedAt < THROTTLE_MS) return;
	inFlight = true;
	try {
		const payload = await fetchBalance();
		render(ctx, payload ? formatBalance(payload, ctx.ui.theme) : undefined);
	} catch {
		render(ctx, undefined);
	} finally {
		inFlight = false;
		lastFetchedAt = Date.now();
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		await refresh(ctx);
	});

	pi.on("model_select", async (event, ctx) => {
		if (event.model?.provider !== PROVIDER) {
			// Forget the throttle so switching back always fetches fresh.
			lastFetchedAt = 0;
			render(ctx, undefined);
			return;
		}
		await refresh(ctx);
	});

	pi.on("turn_end", async (_event, ctx) => {
		await refresh(ctx);
	});
}
