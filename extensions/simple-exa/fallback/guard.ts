import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const MAX_URL_CHARS = 2_048;

export type HostLookup = (host: string) => Promise<{ address: string }[]>;

function isPrivateIPv4(host: string): boolean {
	const parts = host.split(".").map(Number);
	if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
	const [a, b, c] = parts;
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 192 && b === 0) ||
		(a === 192 && b === 0 && c === 2) ||
		(a === 198 && (b === 18 || b === 19)) ||
		(a === 198 && b === 51 && c === 100) ||
		(a === 203 && b === 0 && c === 113) ||
		(a === 100 && b >= 64 && b <= 127) ||
		a >= 224
	);
}

function isPrivateIPv6(host: string): boolean {
	if (host === "::" || host === "::1") return true;
	const lower = host.toLowerCase();
	if (lower.startsWith("::ffff:")) {
		const mapped = lower.slice(7);
		if (isIP(mapped) === 4) return isPrivateIPv4(mapped);
		return true;
	}
	const first = Number.parseInt(lower.split(":")[0] ?? "", 16);
	if (!Number.isFinite(first)) return true;
	return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

export function isPrivateAddress(address: string): boolean {
	const clean = address.replace(/^\[/, "").replace(/\]$/, "");
	const version = isIP(clean);
	if (version === 4) return isPrivateIPv4(clean);
	if (version === 6) return isPrivateIPv6(clean);
	return false;
}

function isPrivateHost(host: string): boolean {
	const clean = host.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
	if (
		clean === "localhost" ||
		clean.endsWith(".localhost") ||
		clean.endsWith(".local") ||
		clean.endsWith(".internal") ||
		clean.endsWith(".home.arpa") ||
		clean.endsWith(".lan") ||
		!clean.includes(".")
	) {
		return true;
	}
	return isPrivateAddress(clean);
}

export function parseSafeUrl(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const raw = value.trim();
	if (!raw || raw.length > MAX_URL_CHARS) return null;
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	if (url.href.length > MAX_URL_CHARS) return null;
	if (url.protocol !== "http:" && url.protocol !== "https:") return null;
	if (url.username || url.password) return null;
	if (isPrivateHost(url.hostname)) return null;
	if (url.port && url.port !== "80" && url.port !== "443") return null;
	if (/[\u0000-\u001F\u007F-\u009F"<>]/.test(url.href)) return null;
	url.hash = "";
	return url.href;
}

export async function assertPublicUrl(
	value: string,
	resolve: HostLookup = async (host) => lookup(host, { all: true, verbatim: true }),
): Promise<URL> {
	const safe = parseSafeUrl(value);
	if (!safe) throw new Error("URL rejected: only public http(s) URLs on ports 80 and 443 are fetched.");
	const url = new URL(safe);
	const host = url.hostname.replace(/^\[/, "").replace(/\]$/, "");
	if (isIP(host) === 0) {
		let addresses: { address: string }[];
		try {
			addresses = await resolve(host);
		} catch (error) {
			throw new Error(`Cannot resolve ${host}: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (addresses.length === 0) throw new Error(`Cannot resolve ${host}.`);
		for (const entry of addresses) {
			if (isPrivateAddress(entry.address)) {
				throw new Error(`${host} resolves to a private address; refusing to fetch it.`);
			}
		}
	} else if (isPrivateAddress(host)) {
		throw new Error(`${host} is a private address; refusing to fetch it.`);
	}
	return url;
}
